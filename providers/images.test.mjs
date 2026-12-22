import assert from 'node:assert/strict';
import test from 'node:test';
import sharp from 'sharp';
import { generate, listModels } from './generate.mjs';
import { profileFor } from './capabilities.mjs';

const url = 'https://gateway.example/v1', apiKey = 'test-private-key';
const flare = 'gpt-image-2.6-flare', sunburst = 'gpt-image-2.6-sunburst';
const gemini = 'gemini-nano-banana-3', grok = 'grok-imagine-image-2.0';
const select = (modelId, overrides = {}) => ({kind:'api', url, apiKey, modelId, ...profileFor(modelId), ...overrides});
const raster = (background, width = 512, height = 512) => sharp({create:{width, height, channels:4, background}}).png().toBuffer();
const source = await raster('white'), overlay = await raster('transparent');
const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="10" height="10"/></svg>');
const gif = await sharp(Buffer.from([255,0,0,0,255,0]), {raw:{width:1,height:2,channels:3,pageHeight:1}}).gif({delay:[20,20]}).toBuffer();
const ref = (data = source) => ({name:'source.png', mediaType:'image/png', data, width:512, height:512});
const encoded = (data = source) => ({b64_json:data.toString('base64')});
const inline = (data = source, mimeType = 'image/png') => ({inlineData:{data:data.toString('base64'), mimeType}});
const response = (...parts) => Response.json({candidates:[{finishReason:'STOP', content:{parts}}]});
const mockAttachments = () => ({
  readImage:async ref => ref,
  saveImages:async inputs => inputs.map(input => ({...input, bytes:input.data.length})),
  saveFile:async input => ({...input, bytes:input.data.length}),
});

test('model discovery uses Bearer by default and respects connection auth, pagination and explicit gateway prefix', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (uri, init) => {
    calls.push([uri, init.headers]);
    if (uri.includes('pageToken=')) return Response.json({models:[{name:'models/b'},{name:'models/a'}]});
    if (uri.startsWith(url)) return Response.json({models:[{name:'models/a'}],nextPageToken:'x/y+'});
    return Response.json({data:[{id:grok}]});
  });
  assert.deepEqual(await listModels(url,apiKey,'gemini'), ['a','b']);
  assert.deepEqual(await listModels(url,apiKey,'gemini','google'), ['a','b']);
  assert.deepEqual(await listModels('https://grok.example',apiKey,'grok-image','bearer'), [grok]);
  assert.deepEqual(calls, [
    [`${url}/models`, {Authorization:`Bearer ${apiKey}`}],
    [`${url}/models?pageToken=x%2Fy%2B`, {Authorization:`Bearer ${apiKey}`}],
    [`${url}/models`, {'x-goog-api-key':apiKey}],
    [`${url}/models?pageToken=x%2Fy%2B`, {'x-goog-api-key':apiKey}],
    ['https://grok.example/v1/models', {Authorization:`Bearer ${apiKey}`}],
  ]);
});

test('OpenAI profile keeps the exact ID and serializes only relevant images fields, including zero', async t => {
  const bodies = [];
  t.mock.method(globalThis, 'fetch', async (uri, {body}) => {
    assert.equal(uri, `${url}/images/generations`);
    bodies.push(JSON.parse(body));
    return Response.json({data:[encoded()]});
  });
  for (const id of ['gpt-image-2.6', flare, sunburst]) {
    const fields = id === 'gpt-image-2.6' ? {} : {quality:'xhigh', complexity:'high', background:'transparent', format:'webp', compression:0, resolution:'1536x1024'};
    const saved = await generate(select(id), {prompt:'p', ...fields}, {}, mockAttachments());
    assert.deepEqual(saved.media[0].file.data, source);
    assert.equal(saved.media[0].preview, saved.images[0]);
  }
  assert.deepEqual(bodies[0], {model:'gpt-image-2.6',prompt:'p',n:1});
  for (const [i,id] of [flare,sunburst].entries()) assert.deepEqual(bodies[i+1], {
    model:id, prompt:'p', n:1, size:'1536x1024', quality:'xhigh', complexity:'high',
    background:'transparent', output_format:'webp', output_compression:0,
  });
});

test('basic models send references to edits without enabling extra output types',async t=>{
  t.mock.method(globalThis,'fetch',async(uri,{body})=>{
    assert.equal(uri,`${url}/images/edits`);
    assert.equal(body.get('image').name,'source.png');
    return Response.json({data:[encoded()]});
  });
  for(const id of ['gpt-image-2.6','unlisted']){
    const model=select(id);
    assert.deepEqual(model.capabilities.outputTypes,['image']);
    await generate(model,{prompt:'edit',images:[ref()]},{},mockAttachments());
  }
});

test('OpenAI edits send masks and markup separately; implicit geometry and explicit width behave differently', async t => {
  const bodies = [];
  t.mock.method(globalThis, 'fetch', async (uri, init) => {
    assert.equal(uri, `${url}/images/edits`);
    bodies.push(init.body);
    return Response.json({data:[encoded()]});
  });
  await generate(select(flare), {images:[ref(),ref()], mask:ref(overlay), prompt:'replace'}, {}, mockAttachments());
  await generate(select(sunburst), {images:[ref()], markup:ref(overlay), prompt:'example'}, {}, mockAttachments());
  await generate(select(flare), {images:[{...ref(),width:768}], prompt:'edit', resolution:1024}, {}, mockAttachments());
  assert.equal(bodies[0].getAll('image[]').length, 2);
  assert.deepEqual(Buffer.from(await bodies[0].get('mask').arrayBuffer()), overlay);
  assert.equal(bodies[0].has('size'), false);
  assert.equal(bodies[1].get('markup').type, 'image/png');
  assert.equal(bodies[1].get('image').name, 'source.png');
  assert.equal(bodies[2].get('size'), '1536x1024');
});

test('GIF timing, preview failure recovery and SVG originals use their own output paths', async t => {
  const bodies = [];
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    const body = JSON.parse(init.body);
    bodies.push(body);
    return Response.json({data:[encoded(body.output_format === 'gif' ? gif : svg)]});
  });
  const attachments = mockAttachments();
  const vector = await generate(select(flare), {type:'svg', prompt:'icon'}, {}, attachments);
  assert.equal(vector.media[0].kind, 'svg');
  assert.deepEqual(vector.media[0].file.data, svg);
  assert.equal(vector.images[0].mediaType,'image/png');
  attachments.saveImages = async () => { throw Error('preview unavailable'); };
  const animation = await generate(select(sunburst), {type:'gif', prompt:'loop',frame_count:2,frame_duration:76,aspect_ratio:'3:2'}, {}, attachments);
  assert.deepEqual(bodies[1], {model:sunburst, prompt:'loop', n:1, size:'1536x1024',output_format:'gif',frame_count:2,frame_duration_ms:80});
  assert.deepEqual(animation.media[0].file.data, gif);
  assert.equal(animation.media[0].kind, 'gif');
  assert.equal(animation.images.length, 0);
  assert.match(animation.warning.issues[0], /without a preview/);
});

test('invalid OpenAI combinations, masks and GIF budgets fail before submission', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw Error('unexpected request'); });
  for (const a of [
    {resolution:'1000x1016'}, {resolution:'512x512'}, {resolution:'3840x3840'}, {resolution:'3072x768'},
    {resolution:'1536x1024',aspect_ratio:'1:1'}, {background:'transparent',format:'jpeg'}, {compression:0,format:'png'},
    {type:'svg', images:[ref()]}, {type:'svg',count:2}, {type:'gif', frame_count:17}, {type:'gif', frame_duration:19},
    {type:'gif',frame_count:16,resolution:'3072x2048'}, {type:'gif',mask:ref(overlay),images:[ref()]},
    {type:'gif',compression:5}, {frame_duration:500}, {mask:ref()}, {images:[ref()],mask:ref()},
    {images:[ref()],mask:ref(overlay),markup:ref(overlay)}, {images:[ref()],markup:ref(await raster('transparent',1024))},
  ]) await assert.rejects(generate(select(flare), {prompt:'p',...a}, {}, mockAttachments()));
  assert.equal(fetch.mock.callCount(), 0);
});

test('disabled options and fixed-size presets cannot be bypassed at the provider boundary', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw Error('unexpected request'); });
  const s = select(flare);
  Object.assign(s.capabilities, {customSize:false, mask:false, markup:false, compression:false, quality:[], maxFrames:0});
  for (const args of [{resolution:'1536x1024'}, {mask:ref(overlay)}, {markup:ref(overlay)}, {compression:0,format:'jpeg'}, {quality:'high'}, {type:'gif',frame_count:3}]) {
    await assert.rejects(generate(s,{images:[ref()],prompt:'p',...args},{},mockAttachments()),/Unsupported/);
  }
  assert.equal(fetch.mock.callCount(),0);
});

test('Gemini native requests preserve multi-reference order and support custom pixels, tiered sizes and both auth modes', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (uri, init) => {
    calls.push({uri, headers:init.headers, body:JSON.parse(init.body)});
    return response({...inline(overlay), thought:true}, {text:'metadata'}, inline());
  });
  const native = await generate(select(gemini,{auth:'google'}), {prompt:'p',images:[ref(),ref(overlay)],resolution:'1536x768',format:'jpeg',compression:90,complexity:'high'}, {}, mockAttachments());
  assert.equal(native.media.length,1);
  assert.deepEqual(native.media[0].file.data,source);
  assert.equal(calls[0].uri, `${url}/models/${gemini}:generateContent`);
  assert.equal(calls[0].headers['x-goog-api-key'],apiKey);
  assert.deepEqual(calls[0].body.contents[0].parts, [inline(), inline(overlay), {text:'p'}]);
  assert.deepEqual(calls[0].body.generationConfig, {responseModalities:['TEXT','IMAGE'],thinkingConfig:{thinkingLevel:'HIGH'},imageConfig:{imageSize:'1536x768',imageOutputOptions:{mimeType:'image/jpeg',compressionQuality:90}}});
  await generate(select(gemini), {prompt:'p',resolution:'8K',aspect_ratio:'1:4',background:'transparent'}, {}, mockAttachments());
  assert.equal(calls[1].headers.Authorization, `Bearer ${apiKey}`);
  assert.deepEqual(calls[1].body.generationConfig.imageConfig, {imageSize:'8K',aspectRatio:'1:4',background:'TRANSPARENT',imageOutputOptions:{mimeType:'image/png'}});
});

test('Gemini binary masks, direct upscaling, layers and SVG companions remain distinct', async t => {
  const bodies = [];
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    const body = JSON.parse(init.body);
    bodies.push(body);
    if (body.generationConfig.imageConfig.task === 'SVG_LAYERING') return response(inline(svg,'image/svg+xml'), inline());
    if (body.generationConfig.imageConfig.background === 'AUTO') return response(inline(), inline(overlay));
    return response(inline());
  });
  const run = args => generate(select(gemini), {images:[ref()], ...args}, {}, mockAttachments());
  await run({prompt:'p',mask:ref()});
  assert.deepEqual(bodies[0].contents[0].parts.map(p => p.imageMetadata?.referenceType), ['BASE_IMAGE','MASK',undefined]);
  await run({task:'upscale',resolution:'4K'});
  assert.deepEqual(bodies[1].generationConfig.imageConfig, {task:'UPSCALE',imageSize:'4K'});
  assert.deepEqual(bodies[1].contents[0].parts,[inline()]);
  const layers = await run({task:'layers'});
  assert.deepEqual(bodies[2].generationConfig.imageConfig, {background:'AUTO',imageOutputOptions:{mimeType:'image/png'}});
  assert.equal(layers.images.length, 1);
  assert.equal(layers.media[0].preview, layers.images[0]);
  assert.deepEqual(layers.media.map(layer => layer.file.data), [source,overlay]);
  const vector = await run({type:'svg'});
  assert.equal(vector.media.length,1);
  assert.deepEqual(vector.media[0].file.data, svg);
  assert.deepEqual(vector.images[0].data, source);
});

test('Gemini validates target tiers, mask contents, opacity and task combinations before sending', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw Error('unexpected request'); });
  for (const a of [
    {resolution:'1536x768',aspect_ratio:'2:1'}, {resolution:'16x16'}, {task:'upscale',prompt:'no'},
    {task:'upscale',resolution:'8K'}, {task:'upscale',resolution:'1K'}, {task:'upscale',images:[]}, {task:'layers',background:'transparent'},
    {task:'upscale',mask:ref()}, {type:'svg',mask:ref()}, {format:'jpeg',background:'transparent'},
    {mask:ref(await raster('black'))}, {mask:ref(await raster('gray'))}, {mask:ref(),images:[ref(overlay)]},
    {mask:ref(),resolution:'4K'}, {mask:ref(await raster('white',768))}, {images:Array(15).fill(ref())},
  ]) await assert.rejects(generate(select(gemini), {images:[ref()],...a}, {}, mockAttachments()));
  assert.equal(fetch.mock.callCount(), 0);
});

test('Gemini does not return safety-blocked images, internal thoughts or raster-only SVG results', async t => {
  const replies = [Response.json({candidates:[{finishReason:'SAFETY',content:{parts:[inline()]}}]}), response({...inline(),thought:true}), response(inline())];
  t.mock.method(globalThis,'fetch', async () => replies.shift());
  for (const [type,error] of [['image',/SAFETY/], ['image',/no image/], ['svg',/no SVG/]]) {
    await assert.rejects(generate(select(gemini),{type,prompt:'draw'}, {}, mockAttachments()),error);
  }
});

test('Grok edits and generation accept multi-image data URLs, decimal ratios, old IDs and custom tiers', async t => {
  const calls = [];
  t.mock.method(globalThis,'fetch',async (uri, init) => {
    calls.push({uri,body:JSON.parse(init.body)});
    return Response.json({data:[encoded()]});
  });
  const legacy = 'grok-imagine-image-quality';
  const model = select(legacy);
  model.capabilities.async = false;
  await generate(model, {prompt:'p',quality:'low',aspect_ratio:'9:19.5',resolution:'1.5k'}, {}, mockAttachments());
  assert.deepEqual(calls[0], {uri:`${url}/images/generations`,body:{model:legacy, prompt:'p',quality:'low',n:1,aspect_ratio:'9:19.5',resolution:'1.5k'}});
  const custom = select('other-model',profileFor(grok));
  custom.capabilities.resolutions.push('3k');
  await generate(custom,{prompt:'p',images:[ref()],resolution:'3k'}, {}, mockAttachments());
  assert.equal(calls[1].body.image.url,`data:image/png;base64,${encoded().b64_json}`);
  assert.equal(calls[1].body.resolution,'3k');
  await generate(select(grok),{prompt:'p',images:[ref(),ref(overlay)],quality:'medium'}, {}, mockAttachments());
  assert.equal(calls[2].uri,`${url}/images/edits`);
  assert.equal(calls[2].body.images.length,2);
  assert.equal(calls[2].body.image,undefined);
  assert.equal(calls[2].body.size,undefined);
  await assert.rejects(generate(select(grok), {images:Array(6).fill(ref())}, {}, mockAttachments()), /Too many/);
  assert.equal(calls.length,3);
});

test('deferred Grok jobs checkpoint before polling, download without provider credentials and resume without POST', async t => {
  const events = [], asset = 'https://cdn.example/output';
  const replies = [Response.json({request_id:'r-1'}),Response.json({status:'pending',progress:23},{status:202}),Response.json({status:'done',data:[{url:asset}]}),new Response(source),Response.json({status:'done',data:[encoded()]})];
  t.mock.method(globalThis,'fetch',async (uri, init) => {
    if (uri === asset) assert.equal(init.headers,undefined);
    else assert.equal(init.headers.Authorization,`Bearer ${apiKey}`);
    if (init.method === 'POST') assert.deepEqual(JSON.parse(init.body), {model:grok,prompt:'p',n:1,deferred:true,response_format:'url'});
    events.push(uri);
    return replies.shift();
  });
  const options = {pollMs:0,onSubmitted:async id => events.push(id),onProgress:p => events.push(p)};
  const saved = await generate(select(grok),{prompt:'p'},options,mockAttachments());
  assert.deepEqual(saved.media[0].file.data,source);
  await generate(select(grok),{count:1,type:'image'}, {resume:'r-1'},mockAttachments());
  const poll = `${url}/images/r-1`;
  assert.deepEqual(events,[`${url}/images/generations`,'r-1',poll,'23%',poll,asset,poll]);
});

test('only transient GET failures retry; ambiguous POST, failed and moderated replies stop', async t => {
  const calls = [], replies = [Response.json({request_id:'r'}), new Response(null,{status:503}), new Response(null,{status:429}),
    Response.json({status:'done',data:[encoded()]}),new Response(null,{status:503}),
    Response.json({status:'failed',data:[encoded()]}),Response.json({respect_moderation:false,data:[encoded()]})];
  t.mock.method(globalThis,'fetch',async (_,init) => { calls.push(init.method); return replies.shift(); });
  const run = resume => generate(select(grok),{prompt:'p'},{resume,pollMs:0},mockAttachments());
  assert.deepEqual((await run()).media[0].file.data,source);
  await assert.rejects(run(),/status unknown/);
  await assert.rejects(run('r'),/failed/);
  await assert.rejects(run('r'),/blocked/);
  await assert.rejects(run(' .. '),/Invalid Grok/);
  assert.deepEqual(calls,['POST','GET','GET','GET','POST','GET','GET']);
});

test('Grok submission errors retain safe diagnostics and never retry an uncertain POST', async t => {
  const sensitive = `${apiKey} https://cdn.example/file?signature=hidden`;
  const cases = [
    [Response.json({error:{code:'upstream_error',message:`Service temporarily unavailable ${sensitive}`}}, {status:502}), /HTTP 502.*upstream_error: Service temporarily unavailable/],
    [new Response(`<html>${sensitive}</html>`, {status:503}), /HTTP 503/],
    [new Response(`not JSON ${sensitive}`), /HTTP 200.*invalid JSON/],
    [new DOMException(sensitive,'TimeoutError'), /timed out/],
    [new TypeError(sensitive), /Network error/],
    [new Response(null,{status:202}), /no request ID/i],
  ];
  let reply;
  const fetch = t.mock.method(globalThis,'fetch',async () => {
    if (reply instanceof Error) throw reply;
    return reply;
  });
  for (const [result, expected] of cases) {
    reply = result;
    await assert.rejects(generate(select(grok),{prompt:'p'}, {}, mockAttachments()), ({message}) => {
      assert.match(message, expected);
      assert.match(message, /submission status unknown.*Check the provider before resubmitting/);
      assert.doesNotMatch(message, /test-private-key|cdn\.example|hidden|<html>/);
      return true;
    });
  }
  reply = Response.json({error:{code:'invalid_argument',message:'Invalid size'}},{status:400});
  await assert.rejects(generate(select(grok),{prompt:'p'}, {}, mockAttachments()), ({message}) =>
    /HTTP 400.*invalid_argument: Invalid size/.test(message) && !message.includes('status unknown'));
  assert.equal(fetch.mock.callCount(),cases.length+1);
});

test('failed, moderated, cancelled and uncertain image jobs never resubmit or expose secrets', async t => {
  const controller = new AbortController();
  const replies = [Response.json({status:'failed',error:{message:`failed ${apiKey}`}}),Response.json({data:[{...encoded(),respect_moderation:false}]}),new Response(null,{status:202})];
  const fetch = t.mock.method(globalThis,'fetch',async () => {
    if (!replies.length) throw TypeError('network error');
    return replies.shift();
  });
  const run = options => generate(select(grok), {prompt:'p'}, options, mockAttachments());
  await assert.rejects(run({resume:'r'}), /failed \[redacted\]/);
  await assert.rejects(run({resume:'r'}), /blocked/);
  await assert.rejects(run({resume:'r',signal:controller.signal,onProgress:()=>controller.abort()}), /aborted/i);
  await assert.rejects(run({}), /status unknown/);
  await assert.rejects(run({resume:'..'}), /Invalid Grok/);
  assert.equal(fetch.mock.callCount(),4);
});
