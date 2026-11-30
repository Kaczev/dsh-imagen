import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import {
  discoverWorkflows, loadWorkflowCanvas, loadWorkflowFile, recycleWorkflowFile, saveWorkflowGraph,
  validateWorkflowGraph, workflowHasActiveTrigger, workflowId,
} from './workflows.mjs';

const graph = {
  '2:3': { class_type:'DrawImage', inputs:{ width:640, label:{__value__:['用户', 42]} }, _meta:{title:'画图',cnr_id:'example'} },
  7: { class_type:'SaveImage', inputs:{images:['2:3', 0]} },
};
const canvas = { nodes:[{id:1, type:'PreviewImage'}], links:[] };

async function temporaryFolder(t) {
  const folder = await mkdtemp(path.join(tmpdir(), 'imagen-workflow-'));
  t.after(() => rm(folder, {recursive:true, force:true}));
  return folder;
}

function entry(relative, format) {
  return {id:workflowId(relative), name:path.posix.basename(relative, '.json'), path:relative, format};
}

test('validates API node shapes and links without changing valid graphs', () => {
  const copy = structuredClone(graph);
  validateWorkflowGraph(copy);
  assert.deepEqual(copy, graph);
  for (const bad of [null, [], {}, canvas, { 'bad/id':graph[7] }, { 1:{...graph[7], class_type:' '} },
    { 1:{class_type:'Draw', inputs:[]} }, { 1:{class_type:'Draw', inputs:{}, _meta:'metadata'} }]) {
    assert.throws(() => validateWorkflowGraph(bad), /ComfyUI API workflow/);
  }
  for (const bad of [['missing', 0], ['2:3', -1], ['2:3', 1.5], ['2:3', '0'], ['2:3'], [2, 0], ['2:3', 0, 'extra']]) {
    assert.throws(() => validateWorkflowGraph({...graph, 7:{...graph[7], inputs:{images:bad}}}), /workflow link 7.images/);
  }
});

test('discovers canvas and API files under the selected ComfyUI workflow directory', async t => {
  const folder = await temporaryFolder(t);
  const library = path.join(folder, 'user', 'default', 'workflows');
  await mkdir(path.join(library, 'nested'), {recursive:true});
  await writeFile(path.join(library, 'Canvas.json'), JSON.stringify(canvas));
  await writeFile(path.join(library, 'nested', 'API.json'), '\ufeff' + JSON.stringify(graph));
  await writeFile(path.join(library, 'settings.json'), '{"theme":"dark"}');
  await writeFile(path.join(library, 'missing.json'), '{broken');
  await writeFile(path.join(library, 'large.json'), JSON.stringify(graph));
  await truncate(path.join(library, 'large.json'), 16 * 1024 * 1024 + 1);
  await writeFile(path.join(folder, 'outside.json'), JSON.stringify(graph));
  assert.deepEqual(await discoverWorkflows(folder), [entry('Canvas.json','canvas'), entry('nested/API.json','api')]);
  assert.deepEqual(await loadWorkflowFile(folder, 'nested/API.json'), {format:'api', graph});
  assert.deepEqual(await loadWorkflowFile(folder, 'Canvas.json'), {format:'canvas', canvas});
  assert.deepEqual(await loadWorkflowCanvas(folder, 'Canvas.json'), canvas);
  await assert.rejects(loadWorkflowCanvas(folder, 'nested/API.json'), /canvas workflow/);
  await assert.rejects(loadWorkflowFile(folder, 'large.json'), /file size/);
  assert.equal(workflowHasActiveTrigger({kind:'comfy', path:'nested/API.json', workflowFolder:folder}), false);
});

test('saves raw API JSON with a safe Unicode name and refuses concurrent overwrites', async t => {
  const folder = await temporaryFolder(t);
  const library = path.join(folder, 'workflows');
  await mkdir(library);
  const results = await Promise.allSettled([
    saveWorkflowGraph(folder, '我的图像 (1).json', graph),
    saveWorkflowGraph(folder, '我的图像 (1)', graph),
  ]);
  assert.deepEqual(results.filter(row => row.status === 'fulfilled').map(row => row.value), [entry('我的图像 (1).json','api')]);
  assert.match(results.find(row => row.status === 'rejected').reason.message, /already exists/);
  const contents = await readFile(path.join(library, '我的图像 (1).json'), 'utf8');
  assert.equal(contents, JSON.stringify(graph, null, 2) + '\n');
  await assert.rejects(saveWorkflowGraph(folder, 'invalid', {}), /ComfyUI API workflow/);
  for (const name of ['', '.', '..', '../escape', 'sub/escape', 'sub\\escape', 'C:\\escape', 'foo:bar', 'AUX.name', 'COM¹', 'foo.', '.hidden']) {
    await assert.rejects(saveWorkflowGraph(folder, name, graph), /safe workflow filename/);
  }
  assert.deepEqual(await discoverWorkflows(folder), [entry('我的图像 (1).json','api')]);
});

test('rejects traversal, junctions, and directories across workflow file operations', async t => {
  const folder = await temporaryFolder(t);
  const library = path.join(folder, 'library');
  const outside = path.join(folder, 'outside');
  await mkdir(library);
  await mkdir(outside);
  await writeFile(path.join(outside, 'external.json'), JSON.stringify(graph));
  await symlink(outside, path.join(library, 'alias'), process.platform === 'win32' ? 'junction' : 'dir');
  await mkdir(path.join(library, 'folder.json'));
  assert.deepEqual(await discoverWorkflows(library), []);
  for (const invalid of ['../outside/external.json', '/external.json', 'alias\\external.json', 'external.json:stream']) {
    await assert.rejects(loadWorkflowFile(library, invalid), /Invalid workflow path/);
    await assert.rejects(recycleWorkflowFile(library, invalid), /Invalid workflow path/);
  }
  await assert.rejects(loadWorkflowFile(library, 'alias/external.json'), /outside the selected folder or uses an alias/);
  await assert.rejects(recycleWorkflowFile(library, 'alias/external.json'), /outside the selected folder or uses an alias/);
  await assert.rejects(recycleWorkflowFile(library, 'folder.json'), /regular workflow file/);
  await symlink(outside, path.join(library, 'workflows'), process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(discoverWorkflows(library), /outside the selected folder or uses an alias/);
  await assert.rejects(saveWorkflowGraph(library, 'Escape', graph), /outside the selected folder or uses an alias/);
  assert.deepEqual(JSON.parse(await readFile(path.join(outside, 'external.json'), 'utf8')), graph);
});

test('an unsupported or unavailable Recycle Bin leaves the workflow in place', async t => {
  const folder = await temporaryFolder(t);
  const saved = await saveWorkflowGraph(folder, 'Keep', graph);
  if (process.platform === 'win32') {
    const original = process.env.SystemRoot;
    process.env.SystemRoot = folder; // The verified temp directory has no PowerShell executable.
    try {
      await assert.rejects(recycleWorkflowFile(folder, saved.path), /could not move this workflow to the Recycle Bin/);
    } finally {
      if (original === undefined) delete process.env.SystemRoot;
      else process.env.SystemRoot = original;
    }
  } else {
    await assert.rejects(recycleWorkflowFile(folder, saved.path), /only available on Windows/);
  }
  assert.deepEqual(await loadWorkflowFile(folder, saved.path), {format:'api', graph});
});

test('Windows Shell recycles a real workflow file with spaces and Chinese characters', {
  skip:process.platform !== 'win32' || process.env.IMAGEN_TEST_RECYCLE !== '1',
}, async t => {
  // Opt in on Windows when the temp volume has a working Recycle Bin. The test adds one recoverable file.
  const folder = await temporaryFolder(t);
  const saved = await saveWorkflowGraph(folder, 'Recycle test 我的图像', graph);
  await recycleWorkflowFile(folder, saved.path);
  await assert.rejects(loadWorkflowFile(folder, saved.path), {code:'ENOENT'});
});
