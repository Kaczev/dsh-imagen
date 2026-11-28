import path from 'node:path';
import { readdir, realpath, stat, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

export const workflowId = relative => `wf-${createHash('sha256').update(relative).digest('hex').slice(0, 24)}`;
export function validPath(relative) {
  return typeof relative === 'string' && !/[\\:\x00]/.test(relative) && relative.endsWith('.json') && relative.split('/').every(part => part && part !== '.' && part !== '..');
}
async function workflowRoot(folder) {
  if (typeof folder !== 'string' || !path.isAbsolute(folder)) throw Error('Choose an absolute ComfyUI or workflows folder.');
  const root = await realpath(folder);
  for (const sub of ['user/default/workflows', 'ComfyUI/user/default/workflows', 'workflows']) {
    const candidate = path.join(root, sub);
    if (await stat(candidate).then(s => s.isDirectory(), () => false)) return realpath(candidate);
  }
  return root;
}
async function readCanvas(root, relative) {
  if (!validPath(relative)) throw Error('Invalid workflow path.');
  const file = await realpath(path.join(root, relative));
  const local = path.relative(root, file);
  if (local.startsWith('..' + path.sep) || path.isAbsolute(local)) throw Error('Workflow is outside the selected folder.');
  const metadata = await stat(file);
  if (!metadata.isFile() || metadata.size > 16 * 1024 * 1024) throw Error('Workflow exceeds the supported file size.');
  const canvas = JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
  if (!Array.isArray(canvas?.nodes) || !Array.isArray(canvas?.links)) throw Error('Expected a saved ComfyUI canvas workflow.');
  return canvas;
}
export async function loadWorkflowCanvas(folder, relative) {
  return readCanvas(await workflowRoot(folder), relative);
}
export async function discoverWorkflows(folder) {
  const root = await workflowRoot(folder);
  const workflows = [];
  let entries = 0;
  async function scan(relative = '', depth = 0) {
    for (const item of await readdir(path.join(root, relative), {withFileTypes:true})) {
      if (++entries > 10000) throw Error('Choose a more specific workflows folder.');
      if (item.isSymbolicLink() || item.name.startsWith('.')) continue;
      const file = path.posix.join(relative, item.name);
      if (item.isDirectory() && depth < 8) await scan(file, depth + 1);
      if (!item.isFile() || !validPath(file)) continue;
      try { await readCanvas(root, file); } catch { continue; }
      workflows.push({id:workflowId(file), name:path.posix.basename(file, '.json'), path:file});
    }
  }
  await scan();
  return workflows.sort((a,b) => a.path.localeCompare(b.path));
}
