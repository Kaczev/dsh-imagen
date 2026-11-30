import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import path from 'node:path';
import os from 'node:os';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { discoverWorkflows, loadWorkflowCanvas, saveWorkflowGraph } from '../host/workflows.mjs';
import { compileWorkflowCanvas, generate, prepareWorkflow } from './generate.mjs';

test('a normal canvas can be discovered and submitted with a one-call resolution override', async t => {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'imagen-canvas-'));
  t.after(() => rm(folder, { recursive:true, force:true }));
  const dir = path.join(folder, 'user/default/workflows');
  await mkdir(dir, { recursive:true });
  const canvas = {
    nodes:[{id:1,type:'Draw',widgets_values:['old',800,1200]}, {id:2,type:'SaveImage',inputs:[{name:'images',link:1}],widgets_values:['Imagen']}],
    links:[[1,1,0,2,0,'IMAGE']],
  };
  await writeFile(path.join(dir, 'Portrait.json'), JSON.stringify(canvas));
  await writeFile(path.join(dir, 'settings.json'), '{}');
  const found = await discoverWorkflows(folder);
  assert.deepEqual(found.map(w => w.name), ['Portrait']);
  await assert.rejects(loadWorkflowCanvas(folder, '../settings.json'), /Invalid workflow path/);
  const png = await readFile(new URL('../assets/icon.png', import.meta.url));
  const submissions = [];
  const info = { Draw:{input:{required:{prompt:['STRING'],width:['INT'],height:['INT']}}}, SaveImage:{input:{required:{images:['IMAGE'],filename_prefix:['STRING']}},output_node:true} };
  const server = createServer(async (req,res) => {
    const url = new URL(req.url, 'http://local');
    if (url.pathname.startsWith('/object_info/')) { const key=url.pathname.split('/').pop(); res.end(JSON.stringify({[key]:info[key]})); }
    else if (url.pathname === '/prompt') { let raw=''; for await(const chunk of req) raw+=chunk; submissions.push(JSON.parse(raw).prompt); res.end('{"prompt_id":"test"}'); }
    else if (url.pathname === '/history/test') res.end(JSON.stringify({test:{status:{completed:true},outputs:{2:{images:[{filename:'result.png',type:'output'}]}}}}));
    else if (url.pathname === '/view') res.end(png);
    else { res.statusCode=404; res.end(); }
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  t.after(() => server.close());
  const selected={...found[0],kind:'comfy',workflowFolder:folder,url:`http://127.0.0.1:${server.address().port}`,resolution:768};
  const compiled = await compileWorkflowCanvas(canvas, `${selected.url}/`, AbortSignal.timeout(4000));
  assert.equal(compiled.bindings.prompt, '1.prompt');
  assert.equal(compiled.graph[1].inputs.prompt, 'old');
  for (const overrides of [{resolution:640,aspect_ratio:'7:4'},{}]) {
    const images=await generate(selected,{prompt:'portrait',count:1,...overrides},{signal:AbortSignal.timeout(4000)},{saveImages:async x=>x});
    assert.deepEqual(images[0].data,png);
  }
  assert.deepEqual(submissions.map(g=>[g[1].inputs.width,g[1].inputs.height]),[[1120,640],[768,1152]]);
  assert.equal(submissions[0][1].inputs.prompt,'portrait');
  await assert.rejects(generate(selected,{prompt:'portrait',count:1,lora_trigger_word:'sample'},
    {signal:AbortSignal.timeout(4000)},{saveImages:async x=>x}), /no longer exposes an active LoRA trigger/);
  assert.equal(submissions.length,2);
  assert.deepEqual(await loadWorkflowCanvas(folder,'Portrait.json'),canvas);

  const labels = ['1:1 (Square)', '2:3 (Portrait)'];
  info.ResolutionSelector = {input:{required:{aspect_ratio:[labels],megapixels:['FLOAT'],multiple:['INT']}},output_name:['width','height']};
  canvas.nodes.push({id:3,type:'ResolutionSelector',widgets_values:[labels[1],1,8]});
  canvas.nodes[0].inputs = [{name:'width',link:2,widget:{name:'width'}},{name:'height',link:3,widget:{name:'height'}}];
  canvas.links.push([2,3,0,1,0,'INT'],[3,3,1,1,1,'INT']);
  await writeFile(path.join(dir,'Selector.json'), JSON.stringify(canvas));
  const selector = {...selected,path:'Selector.json',resolution:1024};
  for (const [args,label,area] of [[{},labels[1],1.5],[{resolution:768,aspect_ratio:'1:1'},labels[0],0.5625]]) {
    const {graph} = await prepareWorkflow(selector,{prompt:'test',...args});
    assert.deepEqual({...graph[3].inputs},{aspect_ratio:label,megapixels:area,multiple:8});
    assert.deepEqual(graph[1].inputs.width,['3',0]);
  }
  await assert.rejects(prepareWorkflow(selector,{prompt:'test',aspect_ratio:'7:4'}), /does not support aspect ratio/);
});

test('submits an API workflow without object_info and rejects GIF bytes from ComfyUI image results', async t => {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'imagen-raw-workflow-'));
  t.after(() => rm(folder, {recursive:true, force:true}));
  const graph = {
    '4:1': {class_type:'Draw', inputs:{prompt:'embedded', width:744, height:1000}},
    7: {class_type:'SaveImage', inputs:{images:['4:1', 0]}},
  };
  const saved = await saveWorkflowGraph(folder, 'raw', graph);
  const png = await readFile(new URL('../assets/icon.png', import.meta.url));
  const calls = [];
  const submissions = [];
  let responseImage = png;
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://local');
    calls.push(url.pathname);
    if (url.pathname === '/prompt') {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      submissions.push(JSON.parse(raw).prompt);
      res.end('{"prompt_id":"test"}');
    } else if (url.pathname === '/history/test') {
      res.end(JSON.stringify({test:{status:{completed:true}, outputs:{7:{images:[{filename:'result.png', type:'output'}]}}}}));
    } else if (url.pathname === '/view') res.end(responseImage);
    else { res.statusCode = 404; res.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const selected = {...saved, kind:'comfy', workflowFolder:folder, url:`http://127.0.0.1:${server.address().port}`, resolution:2048, supportsPrompt:false};
  const options = {signal:AbortSignal.timeout(4000)};
  let delivered = 0;
  const attachments = {saveImages:async images => { delivered++; return images; }};
  const images = await generate(selected, {count:1, prompt:'ignore'}, options, attachments);
  assert.deepEqual(images[0].data, png);
  assert.deepEqual(submissions[0], graph);
  const withPrompt = {...selected, supportsPrompt:true, bindings:{prompt:'4:1.prompt'}};
  const prepared = await prepareWorkflow(withPrompt, {prompt:'bound'});
  assert.deepEqual(prepared.graph['4:1'].inputs, {prompt:'bound', width:744, height:1000});
  await assert.rejects(prepareWorkflow(selected, {resolution:640}), /resolution controls/);
  await assert.rejects(prepareWorkflow(selected, {aspect_ratio:'1:1'}), /resolution controls/);
  await assert.rejects(prepareWorkflow(selected, {lora_trigger_word:'trigger'}), /no longer exposes an active LoRA trigger/);
  responseImage = Buffer.from('GIF89aXXWEBP');
  await assert.rejects(generate(selected, {count:1}, options, attachments), /GIF output is only supported/);
  assert.equal(delivered, 1);
  assert.deepEqual(submissions, [graph, graph]);
  assert.deepEqual(calls, ['/prompt', '/history/test', '/view', '/prompt', '/history/test', '/view']);
});
