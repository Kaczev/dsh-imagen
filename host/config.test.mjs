import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { workflowId } from './workflows.mjs';

// Source-only tests exercise config behavior independent of the host's SDK.
const standins = {
  '@deepseek-ai/schemastery': 'const schema=new Proxy({}, {get:()=>()=>schema}); export default schema;',
  '@deepseek-ai/dsh-credentials': 'export const credentialKey=(scope,id)=>`${scope}/${id}`;',
};
registerHooks({resolve(spec,ctx,next){try{return next(spec,ctx);}catch(error){if(!Object.hasOwn(standins,spec))throw error;return {url:`data:text/javascript,${encodeURIComponent(standins[spec])}`,shortCircuit:true};}}});
const { Config, validateConfig, createConfiguration, CUSTOM_WORKFLOW } = await import('./config.mjs');

test('legacy workflows keep their presets and default missing capabilities at startup', () => {
  const legacy = {name:'Legacy', path:'legacy.json', id:workflowId('legacy.json')};
  // Run through the actual Host schema when present, before Imagen validates its output.
  const start = workflows => {
    const stored = {workflowFolder:'C:/ComfyUI', workflows};
    return validateConfig(typeof Config === 'function' ? Config(stored).get() : stored).workflows[0];
  };
  const row = start([legacy]);
  assert.deepEqual(row.outputTypes, ['image']);
  assert.deepEqual(row.resolutions, [1024]);
  assert.equal(row.supportsPrompt, true);
  assert.deepEqual(start([{...legacy, resolutions:[768, 1280]}]).resolutions, [768, 1280]);
  assert.throws(() => start([{...legacy, resolutions:[]}]), /preset/i);
  assert.throws(() => start([{...legacy, outputTypes:[]}]), /image output/i);
  assert.throws(() => start([{...legacy, outputTypes:['gif']}]), /gif|image output/i);
});

test('selection route refreshes only the changed session after a successful save', async () => {
  const { installApi } = await import('./api.mjs');
  const routes = new Map();
  const ctx = {
    connection: {fetch: {register(route) { routes.set(route.path, route.fetch); return () => routes.delete(route.path); }}},
    logger: {warn() {}}, fiber: {entry:'imagen'}, get: () => ({edit: async (_, change) => change({})}),
  };
  const api = installApi(ctx, validateConfig(fixture()));
  const refreshed = [];
  api.attachTools({ refreshSelections(id) { refreshed.push([id, api.state.selection(id).id]); } });
  const post = id => routes.get('/api/imagen/selection')(new Request('http://localhost/api/imagen/selection?session=A', {
    method: 'POST', body: JSON.stringify({id, resolution: 2048}),
  }));
  assert.equal(api.state.selection('B').id, 'api:provider:a');
  assert.equal((await post('off')).status, 200);
  assert.equal(api.state.selection('C').id, 'off');
  assert.equal((await post('missing')).status, 400);
  assert.deepEqual(refreshed, [['A', 'off']]);
  assert.equal(api.state.selection('B').id, 'api:provider:a');
  api.dispose();
});

test('workflow activation streams an invalidation only to the selected session', {timeout:2000}, async t => {
  const { installApi } = await import('./api.mjs');
  const { createWorkflowActions } = await import('./workflow-actions.mjs');
  const routes = new Map();
  const graph = {1:{class_type:'Draw',inputs:{prompt:'test'}}};
  const rows = ['a','b'].map(id => ({id,name:id,graph,bindings:{prompt:'1.prompt'},url:'http://localhost:8188'}));
  const config = validateConfig({workflows:rows,lastSelection:{id:'comfy:a'}});
  const api = installApi({connection:{fetch:{register(route) {
    routes.set(route.path, route.fetch);
    return () => routes.delete(route.path);
  }}},logger:{warn(){}}}, config);
  t.after(() => api.dispose());
  const route = (resource, session, signal) => routes.get(`/api/imagen/${resource}`)(
    new Request(`http://localhost/api/imagen/${resource}?session=${session}`, {signal}),
  );
  assert.equal((await route('selection-events','')).status,400);
  async function listen(session, signal) {
    const response = await route('selection-events',session,signal);
    assert.equal(response.status,200);
    assert.match(response.headers.get('content-type'),/^text\/event-stream/);
    const reader = response.body.getReader();
    assert.match(new TextDecoder().decode((await reader.read()).value),/^:/);
    return reader;
  }
  const abort = new AbortController();
  const [author, other, cancelled] = await Promise.all([listen('author'),listen('other',abort.signal),listen('author')]);
  await cancelled.cancel();
  const actions = createWorkflowActions(api.state, {}, async () => ({bindings:rows[0].bindings}));
  async function execute(args) {
    const selected = api.state.getSelection('author');
    return actions.execute('author',selected,args,new AbortController().signal,() => true);
  }
  const otherUpdate = other.read();
  await assert.rejects(execute({action:'load',workflow_id:'missing'}),/not configured/);
  await assert.rejects(execute({action:'draft',name:'Invalid',graph:{1:{class_type:'Draw',inputs:{link:['99',0]}}}}),/Invalid ComfyUI API workflow link/);
  assert.equal(api.state.selection('author').id,'comfy:a');
  const readEvent = async () => assert.equal(new TextDecoder().decode((await author.read()).value),'data: selection\n\n');
  await execute({action:'load',workflow_id:'b'});
  await readEvent();
  assert.equal((await (await route('selection','author')).json()).id,'comfy:b');
  await execute({action:'draft',name:'Custom draft',graph});
  await readEvent();
  assert.equal((await (await route('selection','author')).json()).id,CUSTOM_WORKFLOW);
  assert.deepEqual(actions.resolveSelection('author',api.state.getSelection('author')).graph,graph);
  assert.equal((await (await route('selection','other')).json()).id,'comfy:a');
  assert.equal((await (await route('selection','new')).json()).id,'comfy:a');
  abort.abort();
  assert.equal((await otherUpdate).done,true);
  api.dispose();
  assert.equal((await author.read()).done,true);
});

test('saving a draft registers and selects the named workflow only in the author session', {timeout:3000}, async t => {
  const { installApi } = await import('./api.mjs');
  const { createWorkflowActions } = await import('./workflow-actions.mjs');
  const folder = await mkdtemp(path.join(tmpdir(), 'imagen-config-'));
  // Only remove the exact, owned temporary directory returned by mkdtemp.
  t.after(() => rm(folder, {recursive:true, force:true}));
  let stored = validateConfig({...fixture(), workflowFolder:folder, workflows:[]});
  const routes = new Map();
  const ctx = {
    connection: {fetch: {register(route) { routes.set(route.path, route.fetch); return () => routes.delete(route.path); }}},
    logger: {warn() {}}, fiber: {entry:'imagen'}, get: () => ({edit: async (_, change) => { stored = change(stored); }}),
  };
  const api = installApi(ctx, stored);
  t.after(() => api.dispose());
  const request = (resource, body) => routes.get(`/api/imagen/${resource.split('?')[0]}`)(
    new Request(`http://localhost/api/imagen/${resource}`, body === undefined ? {} : {method:'POST', body:JSON.stringify(body)}),
  );
  const read = async resource => {
    const response = await request(resource);
    assert.equal(response.status, 200);
    return response.json();
  };
  const picker = 'selection?session=author';
  const manual = {id:'api:provider:a', resolution:4096};
  assert.equal((await request(picker, manual)).status, 200);
  const stale = await read('config');
  assert.deepEqual(stale.workflows, []);
  assert.equal((await request(picker, {id:CUSTOM_WORKFLOW})).status, 200);
  assert.equal((await read(picker)).id, CUSTOM_WORKFLOW);

  const actions = createWorkflowActions(api.state, undefined, async () => ({
    bindings:{prompt:'1.prompt', width:'1.width', height:'1.height'},
  }));
  const signal = new AbortController().signal;
  const execute = args => {
    const selected = api.state.getSelection('author');
    return actions.execute('author', selected, args, signal, () => api.state.getSelection('author')?.selectionRevision === selected.selectionRevision);
  };
  const graph = {
    1:{class_type:'Draw', inputs:{prompt:'Draft caption', width:512, height:768}},
    2:{class_type:'SaveImage', inputs:{images:['1',0]}},
  };
  await execute({action:'draft', name:'Saved graph', graph});
  const response = await request('selection-events?session=author');
  const reader = response.body.getReader();
  await reader.read(); // Initial keep-alive comment.
  const {saved, active, draft} = await execute({action:'save'});
  const savedId = `comfy:${saved.id}`;
  assert.deepEqual(active, {kind:'saved', workflow_id:saved.id, name:'Saved graph'});
  assert.equal(draft, null);
  assert.equal(new TextDecoder().decode((await reader.read()).value), 'data: selection\n\n');
  await reader.cancel();
  assert.deepEqual(JSON.parse(await readFile(path.join(folder, saved.path), 'utf8')), graph);
  assert.equal(stored.workflows[0].id, saved.id);
  assert.ok(!Object.hasOwn(stored.workflows[0], 'graph'));
  assert.deepEqual(stored.workflows[0].bindings, {prompt:'1.prompt', width:'1.width', height:'1.height'});
  assert.equal(stored.workflows[0].resolutionEnabled, false);
  assert.ok(!Object.hasOwn(stored, 'workflowRevision'));

  const settings = await read('config');
  assert.notEqual(settings.workflowRevision, stale.workflowRevision);
  assert.deepEqual(settings.workflows, stored.workflows);
  const selection = await read(picker);
  assert.equal(selection.id, savedId);
  assert.deepEqual(selection.options.find(option => option.id === savedId)?.resolutions, [1024]);
  const other = await read('selection?session=other');
  assert.equal(other.options.some(option => option.id === savedId), true);
  assert.deepEqual({id:other.id, resolution:other.resolution}, manual);
  assert.deepEqual(stored.lastSelection, manual);
  assert.equal((await request('config', stale)).status, 409);
  assert.equal((await request('config', settings)).status, 200);
  assert.deepEqual((await read('config')).workflows, settings.workflows);
  assert.equal(actions.resolveSelection('author', api.state.getSelection('author')).path, saved.path);
});

test('failed saves leave the draft selected and do not overwrite existing files', {timeout:3000}, async t => {
  const { createWorkflowActions } = await import('./workflow-actions.mjs');
  const folder = await mkdtemp(path.join(tmpdir(), 'imagen-save-failure-'));
  t.after(() => rm(folder, {recursive:true, force:true}));
  const original = path.join(folder, 'Existing.json');
  await writeFile(original, 'original contents');
  const stored = validateConfig({workflowFolder:folder});
  let edits = 0;
  const ctx = {fiber:{entry:'imagen'},get:() => ({edit:async () => { edits++; throw Error('profile is read-only'); }})};
  const activated = [];
  const state = createConfiguration(ctx, stored, undefined, sid => activated.push(sid));
  await state.setSelection('author', CUSTOM_WORKFLOW);
  const graph = {1:{class_type:'Draw',inputs:{prompt:'test'}}};
  const actions = createWorkflowActions(state, undefined, async () => ({bindings:{prompt:'1.prompt'}}));
  const execute = args => actions.execute('author',state.getSelection('author'),args,new AbortController().signal,() => true);
  await execute({action:'draft', name:'Unsaved', graph});
  const selection = state.getSelection('author');

  await assert.rejects(execute({action:'save', name:'../Outside'}), /safe workflow filename/);
  await assert.rejects(execute({action:'save', name:'Existing'}), /filename already exists/);
  assert.deepEqual(await readdir(folder), ['Existing.json']);
  assert.equal(await readFile(original,'utf8'), 'original contents');
  assert.equal(edits, 0);
  await assert.rejects(execute({action:'save', name:'Unregistered'}), /Saved Unregistered\.json, but Imagen could not register it: profile is read-only/);
  assert.deepEqual(JSON.parse(await readFile(path.join(folder,'Unregistered.json'),'utf8')), graph);
  assert.equal(edits, 1);
  assert.deepEqual(state.workflowLibrary().workflows, []);
  assert.deepEqual(state.getSelection('author'), selection);
  const outcome = await execute({action:'inspect'});
  assert.equal(outcome.active.kind, 'draft');
  assert.equal(outcome.draft.name, 'Unsaved');
  assert.deepEqual(outcome.graph, graph);
  assert.deepEqual(activated, ['author']);
});

test('discard without an ID turns off only sessions selecting the recycled workflow', async () => {
  const { createWorkflowActions } = await import('./workflow-actions.mjs');
  let stored = validateConfig(fixture());
  const [row, other] = stored.workflows;
  const selectedId = `comfy:${row.id}`;
  const otherId = `comfy:${other.id}`;
  const ctx = {fiber:{entry:'imagen'},get:()=>({edit:async(_,apply)=>{stored=apply(stored);}})};
  const state = createConfiguration(ctx, stored);
  await state.setSelection('other', otherId, 896);
  await state.setSelection('first', selectedId, 1024);
  assert.equal(state.selection('also-selected').id, selectedId);
  let recycleFails = true;
  const actions = createWorkflowActions(state, {
    discoverWorkflows:async () => [row],
    recycleWorkflowFile:async (folder, relative) => {
      assert.equal(folder, stored.workflowFolder);
      assert.equal(relative, row.path);
      assert.equal(state.selection('first').id, selectedId);
      if (recycleFails) throw Error('Cannot recycle');
    },
  });
  const execute = () => actions.execute('first', state.getSelection('first'), {action:'discard'},
    new AbortController().signal, () => state.selection('first').id === selectedId);
  await assert.rejects(execute(), /Cannot recycle/);
  assert.equal(state.selection('first').id, selectedId);
  assert.equal(stored.lastSelection.id, selectedId);
  recycleFails = false;
  assert.equal((await execute()).active, null);
  for (const session of ['first', 'also-selected', 'new']) assert.equal(state.selection(session).id, 'off');
  assert.equal(state.selection('other').id, otherId);
  assert.equal(stored.lastSelection.id, 'off');
  assert.deepEqual(stored.workflows.map(workflow => workflow.id), [other.id]);
});

function fixture() {
  const url = 'http://127.0.0.1:8188';
  const path = 'test.json';
  return { workflowFolder:'C:/ComfyUI', connections:[{id:'provider',name:'Images',url,models:[{id:'a',resolutions:[2048,4096]}]}], workflows:[
    {id:workflowId(path),name:'Canvas',path,resolutions:[1024,1280]},
    {id:'krea-2',name:'Krea 2 Turbo',url,graph:{},bindings:{},resolutions:[896]},
  ] };
}

test('new sessions inherit the last explicit choice after settings saves and host restarts', async () => {
  let stored = fixture();
  const ctx = {fiber:{entry:'imagen'},get:()=>({edit:async(_,apply)=>{stored=apply(stored);}})};
  const start = () => createConfiguration(ctx, validateConfig(structuredClone(stored)));
  const state = start();
  const staleForm = await state.publicConfig();
  for (const [id, resolution] of [['api:provider:a',4096],[`comfy:${workflowId('test.json')}`,1280],['off','']]) {
    await state.setSelection('active', id, resolution);
    await state.save(staleForm);
    const restored = start().selection('new');
    assert.deepEqual([restored.id, restored.resolution], [id,resolution]);
  }
});

test('numeric settings round-trip through selection and save without modifying source data', async () => {
  const original = fixture();
  let persisted;
  const ctx = {fiber:{entry:'imagen'},get:()=>({edit:async(_,apply)=>{persisted=apply(persisted);}})};
  const state = createConfiguration(ctx,validateConfig(original));
  assert.equal(state.getSelection('s').resolution,2048);
  const visible = await state.publicConfig();
  assert.deepEqual(visible.workflows.map(w=>w.resolutions),[[1024,1280],[896]]);
  visible.connections[0].models[0].resolutions.push(1234);
  await state.save(visible);
  await state.setSelection('s','api:provider:a',1234);
  assert.equal(state.getSelection('s').resolution,1234);
  assert.deepEqual(persisted.connections[0].models[0].resolutions,[2048,4096,1234]);
  assert.deepEqual(original.connections[0].models[0].resolutions,[2048,4096]);
});

test('saved credential previews mask short keys and stay out of persisted configuration', async () => {
  let key;
  let persisted;
  const ctx = {
    credentials: {readRecord: async () => key && ({kind:'api-key', key})},
    fiber: {entry:'imagen'}, get: () => ({edit: async (_, apply) => { persisted = apply(); }}),
  };
  const state = createConfiguration(ctx, validateConfig(fixture()));
  for (const [value, expected] of [[undefined, ''], ['short', '••••'], ['123456789012', '••••'], ['abcdefgh-hidden-wxyz', 'abcdefgh••••wxyz']]) {
    key = value;
    const visible = await state.publicConfig();
    assert.equal(visible.connections[0].hasKey, Boolean(key));
    assert.equal(visible.connections[0].keyPreview, expected);
    if (key) assert.ok(!JSON.stringify(visible).includes(key));
    await state.save(visible);
    assert.ok(!Object.hasOwn(persisted.connections[0], 'keyPreview'));
  }
});

test('replacing a saved key scopes its preview to the saved endpoint', async () => {
  const records = new Map();
  const ctx = {
    credentials: {
      readRecord: async id => records.get(id),
      modifyRecord: async (id, update) => records.set(id, await update(records.get(id))),
      deleteRecord: async id => records.delete(id),
    },
    fiber: {entry:'imagen'}, get: () => ({edit: async (_, apply) => apply()}),
  };
  const state = createConfiguration(ctx, validateConfig(fixture()));
  const config = await state.publicConfig();
  config.connections[0].apiKey = 'abcdefgh-first-wxyz';
  const saved = await state.save(config);
  const row = saved.connections[0];
  assert.equal(row.keyPreview, 'abcdefgh••••wxyz');
  assert.equal(await state.getApiKey(row.id, row.url), config.connections[0].apiKey);
  assert.ok(!Object.hasOwn(row, 'apiKey'));
  row.url = 'https://other.example.invalid';
  const moved = await state.save(saved);
  assert.equal(moved.connections[0].keyPreview, '');
  assert.equal(records.size, 0);
});

test('model IDs are trimmed and unique within each connection', () => {
  const config = fixture();
  config.connections[0].models[0].id = ' a ';
  assert.equal(validateConfig(config).connections[0].models[0].id, 'a');
  config.connections[0].models.push({id:'a'});
  assert.throws(() => validateConfig(config), /duplicate/i);
});

test('API output capabilities default to images and persist the chosen options', async () => {
  const original = fixture();
  const previous = validateConfig(original);
  let saved;
  const ctx = {fiber:{entry:'imagen'},get:()=>({edit:async(_,apply)=>{saved=apply(saved);}})};
  const state = createConfiguration(ctx,previous);
  assert.deepEqual(state.getSelection('session').outputTypes,['image']);
  const config = await state.publicConfig();
  config.connections[0].models[0].outputTypes = ['gif','image'];
  await state.save(config);
  assert.deepEqual(saved.connections[0].models[0].outputTypes,['image','gif']);
  assert.deepEqual(state.getSelection('session').outputTypes,['image','gif']);
  config.connections[0].models[0].outputTypes = ['gif'];
  await state.save(config);
  assert.deepEqual(state.getSelection('session').outputTypes,['gif']);
  for (const value of [null,[],['gif','gif'],['png']]) {
    config.connections[0].models[0].outputTypes = value;
    await assert.rejects(state.save(config), /output type/i);
  }
});

test('model and workflow presets accept only distinct positive integers', () => {
  for (const values of [[],[1024,1024],['1K'],['2K'],['4K'],[''],['1280'],[0],[1.5],[null]]) {
    for (const target of ['api','canvas','graph']) {
      const config = fixture();
      const row = target === 'api' ? config.connections[0].models[0] : config.workflows[target === 'canvas' ? 0 : 1];
      row.resolutions=values;
      assert.throws(()=>validateConfig(config), /preset/i);
    }
  }
});

test('a serialized prompt graph is rejected and unused size tables do not supply presets', () => {
  const config = fixture();
  const row = config.workflows[1];
  delete row.resolutions;
  row.sizes = {'4K':{'1:1':[4096,4096]}};
  const clean = validateConfig(config);
  assert.deepEqual(clean.workflows[1].resolutions,[1024]);
  assert.ok(!Object.hasOwn(clean.workflows[1],'sizes'));
  row.graph = '{}';
  assert.throws(()=>validateConfig(config),/prompt graph object/);
});
