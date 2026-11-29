import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { workflowId } from './workflows.mjs';

// Source-only tests exercise config behavior independent of the host's SDK.
const standins = {
  '@deepseek-ai/schemastery': 'const schema=new Proxy({}, {get:()=>()=>schema}); export default schema;',
  '@deepseek-ai/dsh-credentials': 'export const credentialKey=(scope,id)=>`${scope}/${id}`;',
};
registerHooks({resolve(spec,ctx,next){try{return next(spec,ctx);}catch(error){if(!Object.hasOwn(standins,spec))throw error;return {url:`data:text/javascript,${encodeURIComponent(standins[spec])}`,shortCircuit:true};}}});
const { validateConfig, createConfiguration } = await import('./config.mjs');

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
