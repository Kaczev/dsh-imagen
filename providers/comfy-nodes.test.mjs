import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createComfyNodeLookup } from './comfy-nodes.mjs';

async function serve(t, catalog, status = 200) {
  const calls = [];
  const server = createServer((req, res) => {
    calls.push([req.method, req.url]);
    res.writeHead(status, {'Content-Type':'application/json'});
    res.end(JSON.stringify(catalog));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  return {url:`http://127.0.0.1:${server.address().port}/comfy/`, calls};
}

const modelNames = Array.from({length:60}, (_, index) => `models/model-${index}.safetensors`);
const catalog = {
  MultiLoader:{
    display_name:'Load Model And Encoder', category:'model/loaders', search_aliases:['joint loader'],
    input:{
      required:{model_name:[modelNames], clip_type:['COMBO',{options:['krea2','flux2'],default:'krea2'}]},
      optional:{strength:['FLOAT',{default:1,min:0,max:2,step:0.1}]},
      hidden:{prompt:'PROMPT'},
    },
    output:['MODEL','CLIP'], output_name:['model','text encoder'],
  },
  VAELoader:{display_name:'Load VAE', category:'model/loaders', input:{}, output:['VAE']},
  SaveImage:{display_name:'Save Image', category:'image', input:{}, output:['IMAGE'], output_node:true},
};

test('lookup searches a server catalog and returns bounded, wireable node definitions', async t => {
  const {url,calls} = await serve(t, catalog);
  const lookup = createComfyNodeLookup();
  const result = await lookup(url,'model loaders');
  assert.deepEqual(result.matches.map(node => node.class_type),['MultiLoader','VAELoader']);
  const {node,hint} = await lookup(url,'multiloader');
  assert.deepEqual(node.outputs,[{index:0,name:'model',type:'MODEL'},{index:1,name:'text encoder',type:'CLIP'}]);
  assert.deepEqual(node.inputs.required.clip_type,{type:'COMBO',default:'krea2',options:['krea2','flux2']});
  assert.deepEqual(node.inputs.optional.strength,{type:'FLOAT',default:1,min:0,max:2,step:0.1});
  assert.equal(node.inputs.required.prompt,undefined);
  assert.equal(node.inputs.required.model_name.option_count,60);
  assert.equal(node.inputs.required.model_name.options.length,40);
  assert.match(hint,/narrow/);
  const filtered = await lookup(url,'MultiLoader model-59.safetensors');
  assert.deepEqual(filtered.node.inputs.required.model_name.options,['models/model-59.safetensors']);
  assert.equal((await lookup(url,'joint loader')).node.class_type,'MultiLoader');
  assert.equal((await lookup(url,'Save Image')).node.output_node,true);
  assert.deepEqual((await lookup(url,'nonexistent')).matches,[]);
  assert.deepEqual(calls,[['GET','/comfy/object_info']]);
});

test('lookup isolates servers and reports upstream errors and cancellation', async t => {
  const source = await serve(t, catalog);
  const other = await serve(t, {});
  const unavailable = await serve(t, {}, 503);
  const lookup = createComfyNodeLookup();
  await assert.rejects(lookup(source.url,' '),/node search/);
  assert.equal((await lookup(source.url,'SaveImage')).node.class_type,'SaveImage');
  assert.deepEqual((await lookup(other.url,'SaveImage')).matches,[]);
  await assert.rejects(lookup(unavailable.url,'SaveImage'),/HTTP 503/);
  await assert.rejects(lookup(source.url,'SaveImage',AbortSignal.abort()),{name:'AbortError'});
  assert.equal(source.calls.length,1);
});
