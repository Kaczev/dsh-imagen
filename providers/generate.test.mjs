import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { compileWorkflowCanvas, detectWorkflowBindings, generate, listModels, pixels, prepareWorkflow, resolveWorkflowBinding } from './generate.mjs';

test('short-edge sizing rounds both axes to 16 and guards unsafe dimensions', () => {
  assert.deepEqual(pixels(777, '5:3'), [1296, 784]);
  assert.deepEqual(pixels(777, '3:5'), [784, 1296]);
  assert.deepEqual(pixels(1), [16, 16]);
  for (const edge of [undefined, null, '768', 0, -1, 1.5, Infinity, 2 ** 53]) assert.throws(() => pixels(edge));
  for (const ratio of ['', null, 1, '1', '01:2', '0:1', '1:1.5', '1:2:3', ' 1:2', '9007199254740992:1']) assert.throws(() => pixels(768, ratio));
  assert.throws(() => pixels(Number.MAX_SAFE_INTEGER), /safe integer range/);
  assert.throws(() => pixels(1024, `${Number.MAX_SAFE_INTEGER}:1`), /safe integer range/);
});

test('inline graph keeps its saved ratio and accepts unlisted sizes and ratios', async () => {
  const s = {graph:{1:{inputs:{prompt:'old',width:600,height:900}}}, bindings:{prompt:'1.prompt',width:'1.width',height:'1.height'}, resolution:768};
  const defaults = await prepareWorkflow(s, {prompt:'a'});
  assert.deepEqual(defaults.graph[1].inputs, {prompt:'a',width:768,height:1152});
  const override = await prepareWorkflow(s, {prompt:'b',resolution:640,aspect_ratio:'7:4'});
  assert.deepEqual(override.graph[1].inputs, {prompt:'b',width:1120,height:640});
  assert.deepEqual(s.graph[1].inputs, {prompt:'old',width:600,height:900});
});

test('resolution selector bindings work for inline graphs with optional prompt support', async () => {
  const labels = {'1:1':'Square', '3:2':'Landscape'};
  const s = {
    graph:{'3.1':{inputs:{ratio:'Landscape', megapixels:3, 'options.prompt':'embedded'}}},
    bindings:{ratio:'3.1.ratio', megapixels:'3.1.megapixels', ratioValues:labels, prompt:'3.1.options.prompt'},
    supportsPrompt:false,
    resolution:1024,
  };
  const defaults = await prepareWorkflow(s, {prompt:'ignored'});
  assert.deepEqual(defaults.graph['3.1'].inputs, {ratio:'Landscape', megapixels:1.5, 'options.prompt':'embedded'});
  const override = await prepareWorkflow({...s, supportsPrompt:true}, {prompt:'use me', resolution:768, aspect_ratio:'1:1'});
  assert.deepEqual(override.graph['3.1'].inputs, {ratio:'Square', megapixels:0.5625, 'options.prompt':'use me'});
  assert.deepEqual(s.graph['3.1'].inputs, {ratio:'Landscape', megapixels:3, 'options.prompt':'embedded'});
  await assert.rejects(prepareWorkflow(s, {aspect_ratio:'9:16'}), /does not support aspect ratio/);
});

test('binding resolution rejects ambiguous input paths', () => {
  const graph = {3:{inputs:{'1.prompt':'other'}}, '3.1':{inputs:{prompt:'embedded'}}};
  assert.throws(() => resolveWorkflowBinding(graph, '3.1.prompt'), /Ambiguous workflow binding/);
  assert.deepEqual(resolveWorkflowBinding({'3.1':graph['3.1']}, '3.1.prompt'), {inputs:graph['3.1'].inputs, key:'prompt'});
  assert.throws(() => resolveWorkflowBinding(graph, '3.1.missing'), /Invalid workflow binding/);
});

test('inspecting an editor canvas flattens competing prompt inputs through the public compiler', async t => {
  const canvas = {
    nodes:[
      {id:1, type:'Draw', widgets_values:['first']},
      {id:2, type:'Draw', widgets_values:['second']},
      {id:3, type:'SaveImage', inputs:[{name:'images', link:1}]},
      {id:4, type:'SaveImage', inputs:[{name:'images', link:2}]},
    ],
    links:[[1, 1, 0, 3, 0], [2, 2, 0, 4, 0]],
  };
  const definitions = {
    Draw:{input:{required:{prompt:['STRING']}}},
    SaveImage:{output_node:true, input:{required:{images:['IMAGE']}}},
  };
  const server = createServer((req, res) => {
    const type = req.url.split('/').pop();
    res.end(JSON.stringify({[type]:definitions[type]}));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const signal = AbortSignal.timeout(4000);
  await assert.rejects(compileWorkflowCanvas(canvas, base, signal), /positive prompt; found 2/);
  const inspected = await compileWorkflowCanvas(canvas, base, signal, {inspect:true});
  assert.deepEqual(Object.keys(inspected), ['graph']);
  assert.equal(inspected.graph[1].inputs.prompt, 'first');
  assert.equal(inspected.graph[2].inputs.prompt, 'second');
});

test('raw standard API graphs work offline without metadata and ignore disconnected nodes', async () => {
  const graph = {
    1:{class_type:'CLIPTextEncode', inputs:{text:'native prompt'}},
    2:{class_type:'CLIPTextEncode', inputs:{text:'native negative'}},
    3:{class_type:'EmptyLatentImage', inputs:{width:832, height:1216, batch_size:1}},
    4:{class_type:'KSampler', inputs:{positive:['1', 0], negative:['2', 0], latent_image:['3', 0], seed:11}},
    5:{class_type:'VAEDecode', inputs:{samples:['4', 0]}},
    6:{class_type:'PreviewImage', inputs:{images:['5', 0]}},
    7:{class_type:'LoadImage', inputs:{image:'unused.png'}},
    8:{class_type:'KSampler', inputs:{seed:13}},
    9:{class_type:'LoraLoader', inputs:{trigger_word:'keep this'}},
  };
  const before = structuredClone(graph);
  const {bindings, warnings} = await detectWorkflowBindings(graph, 'http://127.0.0.1:1');
  assert.deepEqual(bindings, {prompt:'1.text', seed:'4.seed', width:'3.width', height:'3.height'});
  assert.deepEqual(warnings, ['No reference image input was identified.']);
  assert.deepEqual(graph, before);
});

test('raw binding detection omits ambiguous and missing capabilities independently', async () => {
  const graph = {
    1:{class_type:'Draw', inputs:{prompt:'a', negative_prompt:'negative', width:768, height:1024}},
    2:{class_type:'Draw', inputs:{positive_prompt:'b', width:1024, height:768}},
    3:{class_type:'LoadImage', inputs:{image:'a.png'}},
    4:{class_type:'ImageBatch', inputs:{image1:['1', 0], image2:['2', 0]}},
    5:{class_type:'ImageBatch', inputs:{image1:['3', 0], image2:['4', 0]}},
    6:{class_type:'SaveImage', inputs:{images:['5', 0], filename_prefix:'native'}},
  };
  const {bindings, warnings} = await detectWorkflowBindings(graph);
  assert.deepEqual(bindings, {images:['3.image']});
  assert.ok(warnings.some(note => /multiple positive prompt/i.test(note)));
  assert.ok(warnings.some(note => /no seed/i.test(note)));
  assert.ok(warnings.some(note => /multiple resolution/i.test(note)));

  // Dotted input names and node IDs can both resolve to the same candidate slot.
  const ambiguous = {
    1:{class_type:'Other', inputs:{'x.prompt':'other'}},
    '1.x':{class_type:'Draw', inputs:{prompt:'native', width:512, height:512}},
    2:{class_type:'SaveImage', inputs:{images:['1.x', 0]}},
  };
  const result = await detectWorkflowBindings(ambiguous);
  assert.deepEqual(result.bindings, {width:'1.x.width', height:'1.x.height'});
  assert.ok(result.warnings.some(note => /ambiguous positive prompt/i.test(note)));
  await assert.rejects(detectWorkflowBindings({1:{class_type:'SaveImage', inputs:{images:['missing', 0]}}}), /invalid.*link/i);

  const branched = {
    1:{class_type:'CLIPTextEncode', inputs:{text:'native positive'}},
    2:{class_type:'OtherEncoder', inputs:{prompt:'native negative'}},
    3:{class_type:'KSampler', inputs:{positive:['1', 0], negative:['2', 0], seed:1}},
    4:{class_type:'KSampler', inputs:{positive_prompt:'competing positive', latent_image:['3', 0], seed:2}},
    5:{class_type:'SaveImage', inputs:{images:['4', 0]}},
  };
  const competing = await detectWorkflowBindings(branched);
  assert.deepEqual(competing.bindings, {});
  assert.ok(competing.warnings.some(note => /multiple positive prompt/i.test(note)));
  assert.ok(competing.warnings.some(note => /multiple seed/i.test(note)));
  delete branched[4].inputs.positive_prompt;
  assert.deepEqual((await detectWorkflowBindings(branched)).bindings, {prompt:'1.text'});
});

test('raw detection accepts custom image output and selector definitions when available', async t => {
  const graph = {
    1:{class_type:'CustomSelector', inputs:{aspect_ratio:'2:3 Portrait', megapixels:1.5}},
    2:{class_type:'Draw', inputs:{prompt:'native', width:['1', 1], height:['1', 0]}},
    3:{class_type:'CustomOutput', inputs:{rendered:['2', 0], caption:['4', 0]}},
    4:{class_type:'Caption', inputs:{prompt:'output caption'}},
  };
  const definitions = {
    CustomOutput:{output_node:true, input:{required:{rendered:['IMAGE'], caption:['STRING']}}},
    CustomSelector:{output_name:['height', 'width'], input:{required:{aspect_ratio:[['1:1 Square', '2:3 Portrait']]}}},
  };
  const calls = [];
  const server = createServer((req, res) => {
    calls.push([req.method, req.url]);
    const type = req.url.split('/').pop();
    res.end(JSON.stringify({[type]:definitions[type]}));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const {bindings} = await detectWorkflowBindings(graph, base);
  assert.deepEqual(bindings, {
    prompt:'2.prompt', ratio:'1.aspect_ratio', megapixels:'1.megapixels',
    ratioValues:{'1:1':'1:1 Square', '2:3':'2:3 Portrait'},
  });
  assert.deepEqual(calls.sort(), [['GET', '/object_info/CustomOutput'], ['GET', '/object_info/CustomSelector']]);
  assert.equal(graph[1].inputs.megapixels, 1.5);
  assert.deepEqual(graph[2].inputs.width, ['1', 1]);

  // A missing custom output has no offline proof that it is an image output.
  const offline = await detectWorkflowBindings(graph);
  assert.deepEqual(offline.bindings, {});
  assert.ok(offline.warnings.some(note => /no image output/i.test(note)));
  delete definitions.CustomSelector;
  const partial = await detectWorkflowBindings(graph, base);
  assert.deepEqual(partial.bindings, {prompt:'2.prompt'});
  assert.ok(partial.warnings.some(note => /resolution.*unavailable/i.test(note)));

  definitions.CustomSelector = {
    output_name:['height', 'width'], input:{required:{aspect_ratio:[['2:3 Portrait']]}},
    description:'x'.repeat(600 * 1024),
  };
  assert.deepEqual(await detectWorkflowBindings(graph, base), partial);
});

test('raw binding discovery propagates cancellation while fetching optional definitions', async t => {
  const controller = new AbortController();
  let calls = 0;
  const server = createServer(() => {
    calls++;
    controller.abort(new Error('cancel discovery'));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  const base = `http://127.0.0.1:${server.address().port}`;
  const graph = {
    1:{class_type:'Draw', inputs:{prompt:'native'}},
    2:{class_type:'CustomOutput', inputs:{images:['1', 0]}},
  };
  await assert.rejects(detectWorkflowBindings(graph, base, controller.signal), /cancel discovery/);
  assert.equal(calls, 1);
  await assert.rejects(detectWorkflowBindings(graph, base, controller.signal), /cancel discovery/);
  assert.equal(calls, 1);
});

test('disabled image support rejects references even when the graph has an image binding', async () => {
  const s = {graph:{1:{inputs:{image:'provided.png'}}}, bindings:{images:['1.image']}, supportsPrompt:false, supportsImages:false};
  await assert.rejects(prepareWorkflow(s, {images:[{name:'new.png'}]}), /does not accept input images/);
  const compiled = await prepareWorkflow(s, {images:[]});
  assert.equal(compiled.graph[1].inputs.image, 'provided.png');
});

test('disabled legacy resolution overrides still use the workflow baseline', async () => {
  const s = {
    graph:{1:{inputs:{width:600, height:900}}}, bindings:{width:'1.width', height:'1.height'},
    resolutions:[768], resolutionEnabled:false, supportsPrompt:false,
  };
  const defaults = await prepareWorkflow(s, {});
  assert.deepEqual(defaults.graph[1].inputs, {width:768, height:1152});
  await assert.rejects(prepareWorkflow(s, {resolution:640}), /overrides are disabled/);
  await assert.rejects(prepareWorkflow(s, {aspect_ratio:'1:1'}), /overrides are disabled/);
  const native = await prepareWorkflow({...s, bindings:{}, resolutionBound:false}, {});
  assert.deepEqual(native.graph[1].inputs, {width:600, height:900});
});

test('OpenAI discovery, generation and multipart edits round-trip through HTTP', async t => {
  const png = await readFile(new URL('../assets/icon.png', import.meta.url));
  const requests = [];
  const server = createServer(async (req, res) => {
    let body = ''; for await (const chunk of req) body += chunk;
    requests.push({ path: req.url, auth: req.headers.authorization, body });
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ data: req.url === '/models' ? [{ id: 'example' }] : [{ b64_json: png.toString('base64') }] }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}`;
  assert.deepEqual(await listModels(url, 'local-test'), ['example']);
  const attachments = { readImage: async () => ({ data: png }), saveImages: async images => images };
  for (const images of [[], [{ mediaType: 'image/png', name: 'source.png' }]]) {
    const result = await generate({ kind: 'api', url, apiKey: 'local-test', modelId: 'example' }, { images, count: 1, prompt: 'Test', aspect_ratio: '3:2', resolution: 1024 }, {}, attachments);
    assert.deepEqual(result[0].data, png);
  }
  assert.deepEqual(requests.map(r => r.path), ['/models', '/images/generations', '/images/edits']);
  assert.ok(requests.every(r => r.auth === 'Bearer local-test'));
  assert.equal(JSON.parse(requests[1].body).size, '1536x1024');
  assert.match(requests[2].body, /filename="source.png"/);
});

test('bad responses distinguish missing, malformed, empty and unusable data without leaking credentials', async t => {
  const key = 'private-test-key';
  const replies = [
    [Response.json({error:{code:'bad_size',message:`Size not supported ${key} Bearer abc123 https://example.com/?token=xyz`}}), /bad_size: Size not supported.*Missing data/],
    [Response.json({data:{}}), /Expected data to be an array/],
    [Response.json({data:[]}), /Requested 1, received 0/],
    [Response.json({data:[null]}), /no usable images.*Output 1/],
    [Response.json({error:{message:`Try later. ${'word '.repeat(300)}`}}, {status:429}), /HTTP 429.*Try later/],
    [new Response('Overloaded. token=abc123',{status:503}), /HTTP 503.*Overloaded/],
    [new Response('<html>abc123'), /invalid JSON/],
  ];
  let response;
  t.mock.method(globalThis, 'fetch', async () => response);
  for (const [reply, expected] of replies) {
    response = reply;
    await assert.rejects(generate({url:'https://provider.example',apiKey:key}, {count:1}, {}, {}), error => {
      assert.match(error.message, expected);
      assert.doesNotMatch(error.message, /private-test-key|abc123|token=xyz/);
      assert.ok(error.message.length < 400);
      return true;
    });
  }
});

test('a size mismatch alone, an unwrapped image and a short batch all retain the usable image', async t => {
  const png = await readFile(new URL('../assets/icon.png', import.meta.url));
  const item = {b64_json:png.toString('base64')};
  const responses = [{data:[item]}, {data:item}, {data:[item]}, {data:[item,item]}];
  t.mock.method(globalThis,'fetch',async()=>Response.json(responses.shift()));
  const run = (count,resolution) => generate({url:'https://provider.example'}, {count,resolution}, {}, {
    imageLimits:{maxImagesPerMessage:1,maxMessageImageBytes:png.length},
    saveImages:async()=>[{width:768,height:768}],
  });
  assert.deepEqual((await run(1,1024)).warning,{size_mismatches:[{image:1,expected:'1024x1024',actual:'768x768'}]});
  assert.match((await run(1,768)).warning.issues[0],/array/);
  assert.deepEqual((await run(2,768)).warning,{expected_count:2,returned_count:1,saved_count:1});
  const limited = await run(2,768);
  assert.equal(limited.images.length,1);
  assert.match(limited.warning.issues[0],/attachment limit/);
});

test('edits keep extra images even with HTTP errors and compare original rather than normalized dimensions', async t => {
  const png = await readFile(new URL('../assets/icon.png', import.meta.url));
  const item = {b64_json:png.toString('base64')};
  const fetch = t.mock.method(globalThis,'fetch',async (url, init) => {
    assert.equal(init.body.get('size'), '3072x1024');
    return Response.json({data:[item,item],error:{message:'partial response'}},{status:403});
  });
  const saved = await generate({url:'https://provider.example'}, {count:1,images:[{mediaType:'image/png'}],aspect_ratio:'3:1'}, {}, {
    readImage:async()=>({data:png}),
    saveImages:async files=>files.map(({name})=>({name,width:768,height:256,originalDimensions:{width:3072,height:1024}})),
  });
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(saved.images.length, 2);
  assert.equal(saved.warning.returned_count, 2);
  assert.equal(saved.warning.expected_count, 1);
  assert.equal(saved.warning.saved_count, 2);
  assert.equal(saved.warning.size_mismatches, undefined);
  assert.match(saved.warning.issues[0], /HTTP 403.*partial response/);
});

test('bad items, failed downloads and rejected attachments do not hide later images or skew gallery numbering', async t => {
  const png = await readFile(new URL('../assets/icon.png', import.meta.url));
  const item = {b64_json:png.toString('base64')};
  t.mock.method(globalThis,'fetch',async url=>url.includes('/images/')
    ? Response.json({data:[{error:'blocked'}, {url:'https://example.com/file?signature=hidden'},item,item]})
    : new Response(null,{status:503}));
  const result = await generate({url:'https://provider.example'}, {count:4,resolution:1024}, {}, {
    saveImages:async ([input])=>{
      if (input.name === 'imagen-3.png') throw Error('Decode failed');
      return [{name:input.name,width:768,height:512}];
    },
  });
  assert.deepEqual(result.images.map(x=>x.name), ['imagen-4.png']);
  assert.deepEqual(result.warning.size_mismatches,[{image:1,expected:'1024x1024',actual:'768x512'}]);
  assert.equal(result.warning.saved_count,1);
  assert.match(result.warning.issues.join(' '), /blocked.*HTTP 503.*Decode failed/);
  assert.doesNotMatch(JSON.stringify(result), /hidden/);
});

test('ComfyUI keeps surplus output and preserves earlier images after a later job failure', async t => {
  const image = await readFile(new URL('../assets/icon.png', import.meta.url));
  const selection = {kind:'comfy',url:'https://comfy.example',graph:{},supportsPrompt:false};
  const attachments = {saveImages:async files=>files.map(({name})=>({name,width:512,height:512}))};
  let jobs;
  t.mock.method(globalThis, 'fetch', async url=>{
    if (url.endsWith('/prompt')) return ++jobs === 1 ? Response.json({prompt_id:'p'}) : new Response(null,{status:500});
    if (url.endsWith('/history/p')) return Response.json({p:{status:{completed:true}, outputs:{node:{images:['a','b'].map(filename=>({filename,type:'output'}))}}}});
    return new Response(image);
  });
  for (const count of [1,3]) {
    jobs = 0;
    const result = await generate(selection, {count}, {signal:AbortSignal.timeout(2000)}, attachments);
    assert.equal(result.images.length, 2);
    assert.equal(result.warning.expected_count,count);
    assert.equal(result.warning.saved_count,2);
    if (count === 3) assert.match(result.warning.issues[0],/HTTP 500/);
  }
});

test('bare API origins retry rejected routes once under /v1', async t => {
  const png = await readFile(new URL('../assets/icon.png', import.meta.url));
  const url = 'https://provider.example/';
  const paths = [];
  t.mock.method(globalThis, 'fetch', async (target, init) => {
    const path = new URL(target).pathname;
    paths.push(path);
    assert.equal(init.headers.Authorization, 'Bearer local-test');
    if (!path.startsWith('/v1/')) return new Response(null, {status:403});
    if (path === '/v1/models') return Response.json({data:[{id:'example'}]});
    if (path.endsWith('/edits')) assert.equal(init.body.get('image').name, 'in.png');
    else assert.equal(JSON.parse(init.body).prompt, 'Test');
    return Response.json({data:[{b64_json:png.toString('base64')}]});
  });
  assert.deepEqual(await listModels(url, 'local-test'), ['example']);
  for (const images of [[], [{name:'in.png',mediaType:'image/png'}]]) {
    await generate({kind:'api', url, apiKey:'local-test', modelId:'example'}, {images, count:1, prompt:'Test'}, {}, {
      readImage:async()=>({data:png}), saveImages:async data=>data,
    });
  }
  assert.deepEqual(paths, ['/models','/v1/models','/images/generations','/v1/images/generations','/images/edits','/v1/images/edits']);
});

test('explicit paths and ambiguous failures never trigger a second submission', async t => {
  const paths = [];
  let status;
  t.mock.method(globalThis, 'fetch', async target => {
    paths.push(new URL(target).pathname);
    if (!status) throw Error('timeout');
    return new Response(null, {status});
  });
  for (const [prefix, code] of [['/v1/',403],['/custom',404],['',429],['',500],['',0],['',405]]) {
    paths.length = 0;
    status = code;
    const s = {kind:'api',url:'https://provider.example'+prefix,modelId:'example'};
    await assert.rejects(generate(s,{prompt:'Test',count:1},{},{}), code === 405 ? /405 for \/images\/generations.*405 for \/v1\/images\/generations/ : /HTTP|timeout/);
    assert.deepEqual(paths, code === 405 ? ['/images/generations','/v1/images/generations'] : [prefix.replace(/\/$/,'')+'/images/generations']);
  }
});
