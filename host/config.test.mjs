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
const { applySavedDefaults } = await import('./api.mjs');
const { validateConfig, createConfiguration } = await import('./config.mjs');

function fixture() {
  const url = 'http://localhost:8188';
  const path = 'test.json';
  return { workflowFolder:'C:/ComfyUI', connections:[{id:'provider',name:'Images',url,models:[{id:'a',resolutions:['2K','4K']}]}], workflows:[
    {id:workflowId(path),name:'Canvas',path,resolutions:['1K',1280]},
    {id:'custom',name:'Custom',url,graph:{},bindings:{},sizes:{'1K':{'3:2':[1216,832]}}},
  ] };
}

test('legacy settings load as short-edge numbers and save without changing custom size tables', async () => {
  const original = fixture();
  const loaded = await applySavedDefaults(original);
  let persisted;
  const ctx = {fiber:{entry:'imagen'},get:()=>({edit:async(_,apply)=>{persisted=apply();}})};
  const state = createConfiguration(ctx,loaded);
  assert.equal(state.getSelection('s').resolution,2048);
  const visible = await state.publicConfig();
  assert.deepEqual(visible.workflows.map(w=>w.resolutions),[[1024,1280],[1024]]);
  visible.connections[0].models[0].resolutions.push(1234);
  await state.save(visible);
  await state.setSelection('s','api:provider:a',1234);
  assert.equal(state.getSelection('s').resolution,1234);
  assert.deepEqual(persisted.workflows[1].sizes,original.workflows[1].sizes);
  assert.deepEqual(persisted.connections[0].models[0].resolutions,[2048,4096,1234]);
  assert.deepEqual(original.connections[0].models[0].resolutions,['2K','4K']);
});

test('config rejects invalid or repeated presets for models and both workflow formats', () => {
  for (const values of [[],[1024,1024],[''],['1280'],[0],[1.5],[null]]) {
    for (const target of ['api','canvas','graph']) {
      const config = fixture();
      const row = target === 'api' ? config.connections[0].models[0] : config.workflows[target === 'canvas' ? 0 : 1];
      row.resolutions=values;
      assert.throws(()=>validateConfig(config), /preset/i);
    }
  }
});
