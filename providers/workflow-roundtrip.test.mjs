import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import path from 'node:path';
import os from 'node:os';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { discoverWorkflows, loadWorkflowCanvas } from '../host/workflows.mjs';
import { generate } from './generate.mjs';

test('a normal canvas can be discovered and submitted with a one-call resolution override', async t => {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'imagen-canvas-'));
  t.after(() => rm(folder, { recursive:true, force:true }));
  const dir = path.join(folder, 'user/default/workflows');
  await mkdir(dir, { recursive:true });
  const canvas = {
    nodes:[{id:1,type:'Draw',widgets_values:['old',1024,1024]}, {id:2,type:'SaveImage',inputs:[{name:'images',link:1}],widgets_values:['Imagen']}],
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
  const selected={...found[0],kind:'comfy',workflowFolder:folder,url:`http://127.0.0.1:${server.address().port}`,resolution:'1K'};
  for (const overrides of [{resolution:'2K'},{}]) {
    const images=await generate(selected,{prompt:'portrait',count:1,...overrides},{signal:AbortSignal.timeout(4000)},{saveImages:async x=>x});
    assert.deepEqual(images[0].data,png);
  }
  assert.deepEqual(submissions.map(g=>g[1].inputs.width),[2048,1024]);
  assert.equal(submissions[0][1].inputs.prompt,'portrait');
  assert.deepEqual(await loadWorkflowCanvas(folder,'Portrait.json'),canvas);
});
