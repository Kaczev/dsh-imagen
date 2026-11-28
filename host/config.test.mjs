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

function fixture() {
  const url = 'http://127.0.0.1:8188';
  const path = 'test.json';
  return { workflowFolder:'C:/ComfyUI', connections:[{id:'provider',name:'Images',url,models:[{id:'a',resolutions:[2048,4096]}]}], workflows:[
    {id:workflowId(path),name:'Canvas',path,resolutions:[1024,1280]},
    {id:'krea-2',name:'Krea 2 Turbo',url,graph:{},bindings:{},resolutions:[896]},
  ] };
}

test('numeric settings round-trip through selection and save without modifying source data', async () => {
  const original = fixture();
  let persisted;
  const ctx = {fiber:{entry:'imagen'},get:()=>({edit:async(_,apply)=>{persisted=apply();}})};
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
