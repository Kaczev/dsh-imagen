import assert from 'node:assert/strict';
import test from 'node:test';
import sharp from 'sharp';
import { generate, listModels } from './generate.mjs';
import { profileFor } from './capabilities.mjs';
import { readOutputs } from './outputs.mjs';

const url = 'https://gateway.invalid/v1', apiKey = 'test-private-key';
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

test('image response diagnostics distinguish oversized bodies from stream interruptions and provider errors', async () => {
  const interrupted = new ReadableStream({start(controller){controller.error(new TypeError('terminated'));}});
  await assert.rejects(readOutputs(new Response(interrupted),'/images/generations',{maxBytes:8,protocol:'openai',count:1}),/Provider response stream could not be read/);
  await assert.rejects(readOutputs(new Response(new Uint8Array([1,2])), '/images/generations',{maxBytes:1,protocol:'openai',count:1}),/Provider response exceeds the 1 byte limit/);
  await assert.rejects(readOutputs(Response.json({error:{code:'image_size_mismatch',message:'Service temporarily unavailable'}}),'/images/generations',{maxBytes:128,protocol:'openai',count:1}), error => {
    assert.match(error.message,/Provider: image_size_mismatch: Service temporarily unavailable/);
    assert.doesNotMatch(error.message,/Missing data field/);
    return true;
  });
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
  assert.deepEqual(await listModels('https://grok.invalid',apiKey,'grok-image','bearer'), [grok]);
  assert.deepEqual(calls, [
    [`${url}/models`, {Authorization:`Bearer ${apiKey}`}],
    [`${url}/models?pageToken=x%2Fy%2B`, {Authorization:`Bearer ${apiKey}`}],
    [`${url}/models`, {'x-goog-api-key':apiKey}],
    [`${url}/models?pageToken=x%2Fy%2B`, {'x-goog-api-key':apiKey}],
    ['https://grok.invalid/v1/models', {Authorization:`Bearer ${apiKey}`}],
  ]);
});

test('model discovery optionally returns bounded metadata from either envelope without extra requests', async t => {
  const row = {id:'v',modes:['image_to_video','text_to_video'],ratios:['16:9'],resolutions:['720p','1080p'],
    default_resolution:'720p',min_duration:2,max_duration:12,max_images:3,max_videos:1,max_audios:0};
  const replies = [{models:[{...row,token:apiKey,price:5}, {id:'no-meta'}]},
    {data:[{id:'v',modes:['omni',false,'omni','a'.repeat(65)],max_duration:'5',min_duration:0,max_videos:-1,
      max_images:129,max_audios:1.5,ratios:Array(129).fill('1:1'),resolutions:['1k',null],default_resolution:{},secret:apiKey}]},
    {data:[{id:'plain',label:'no capabilities'}]}, {data:[row]}];
  const fetch = t.mock.method(globalThis,'fetch',async uri => {
    assert.equal(uri,`${url}/models`);
    return Response.json(replies.shift());
  });
  const discover = () => listModels(url,apiKey,'openai','bearer',true);
  assert.deepEqual(await discover(),{models:['v','no-meta'],catalog:{v:row}});
  assert.deepEqual(await discover(),{models:['v'],catalog:{v:{id:'v',modes:['omni'],resolutions:['1k']}}});
  assert.deepEqual(await discover(),{models:['plain']});
  assert.deepEqual(await listModels(url,apiKey,'openai','bearer'),['v']);
  assert.equal(fetch.mock.callCount(),4);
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

const mappedSelection = (protocol,overrides = {}) => ({kind:'api',url,apiKey,modelId:'example',protocol,
  capabilities:{outputTypes:['image'],maxImages:2,maxCount:4,resolutions:['1k','1536x1024'],ratios:['16:9'],
    seed:true,negativePrompt:true,strength:true,quality:['high'],format:['png']},...overrides});

test('prediction edits upload required local media, checkpoint before polling and resume without uploading', async t => {
  const modelId = 'google/nano-banana-2/edit', base = 'https://prediction.invalid/api/v1';
  const s = mappedSelection('prediction-image',{url:'https://prediction.invalid/',modelId,
    capabilities:{...profileFor(modelId).capabilities,maxImages:14,requireImages:true,inlineImages:false},
    extensions:[{name:'enable_web_search',type:'boolean',description:'Search',default:true}]});
  const a = {images:[ref()],prompt:'edit',resolution:'1k',seed:0,enable_web_search:false};
  const events = [], asset = 'https://cdn.invalid/result', temp = 'https://upload.invalid/tmp';
  const replies = [Response.json({url:temp}),Response.json({data:{id:'job',status:'processing'}}),
    Response.json({data:{status:'queued'}}), Response.json({data:{status:'completed',outputs:[asset]}}), new Response(source),
    Response.json({status:'completed',outputs:[encoded().b64_json]})];
  const fetch = t.mock.method(globalThis,'fetch',async (uri,init) => {
    events.push(uri);
    if (uri === asset) assert.equal(init.headers,undefined);
    else assert.equal(init.headers.Authorization,`Bearer ${apiKey}`);
    if (uri.endsWith('/uploadMedia')) {
      assert.equal(init.redirect,'error');
      assert.deepEqual(Buffer.from(await init.body.get('file').arrayBuffer()),source);
    }
    if (uri.endsWith('/generateImage')) assert.deepEqual(JSON.parse(init.body),{model:modelId,prompt:'edit',images:[temp],resolution:'1k',seed:0,enable_web_search:false});
    return replies.shift();
  });
  await assert.rejects(generate({...s,url:'http://local.invalid'},a,{},mockAttachments()),/HTTPS/);
  await assert.rejects(generate(s,{prompt:'no input'},{},mockAttachments()),/reference image/);
  assert.equal(fetch.mock.callCount(),0);
  const saved = await generate(s,a,{pollMs:0,onSubmitted:id => events.push(id)},mockAttachments());
  assert.deepEqual(saved.media[0].file.data,source);
  await generate(s,{},{resume:'job'},mockAttachments());
  const poll = `${base}/model/prediction/job`;
  assert.deepEqual(events,[`${base}/model/uploadMedia`,`${base}/model/generateImage`,'job',poll,poll,asset,poll]);
});

test('prediction generation accepts bare immediate results, preserves gateway prefixes and never retries ambiguous submissions', async t => {
  const s = mappedSelection('prediction-image');
  const replies = [Response.json({status:'completed',outputs:[`data:image/png;base64,${encoded().b64_json}`]}),
    Response.json({data:{status:'failed',error:'rejected'}}),new Response(null,{status:503})];
  const fetch = t.mock.method(globalThis,'fetch',async (uri,init) => {
    assert.equal(uri,`${url}/model/generateImage`);
    assert.deepEqual(JSON.parse(init.body),{model:'example',prompt:'draw',negative_prompt:'rain',strength:0});
    return replies.shift();
  });
  const run = () => generate(s,{prompt:'draw',negative_prompt:'rain',strength:0},{},mockAttachments());
  assert.deepEqual((await run()).media[0].file.data,source);
  await assert.rejects(run(),/rejected/);
  await assert.rejects(run(),/status unknown/);
  assert.equal(fetch.mock.callCount(),3);
});

test('unified images map pixel sizes and inline references, enforce 10 MiB including JSON and return all images', async t => {
  const s = mappedSelection('unified-image',{url:'https://gateway.invalid/v1/bridge'});
  const fetch = t.mock.method(globalThis,'fetch',async (uri,init) => {
    assert.equal(uri,`${url}/bridge/images`);
    assert.deepEqual(JSON.parse(init.body),{model:'example',prompt:'draw',n:2,size:'1536x1024',quality:'high',output_format:'png',
      input_references:[{type:'image_url',image_url:{url:`data:image/png;base64,${encoded().b64_json}`}}]});
    return Response.json({data:[encoded(),encoded(overlay)]});
  });
  const result = await generate(s,{prompt:'draw',count:2,resolution:'1536x1024',quality:'high',format:'png',images:[ref()]},{},mockAttachments());
  assert.deepEqual(result.media.map(m=>m.file.data),[source,overlay]);
  await assert.rejects(generate(s,{prompt:'big',images:[ref(Buffer.concat([source,Buffer.alloc(8*1024*1024)]))]},{},mockAttachments()),/10 MiB/);
  await assert.rejects(generate(s,{},{resume:'x'},mockAttachments()),/resuming/);
  assert.equal(fetch.mock.callCount(),1);
});

test('custom sync images map nested fields, validate typed extensions and preserve zero values', async t => {
  const s = mappedSelection('custom-image',{url:'https://gateway.invalid',imageProtocolConfig:{submit:{method:'PATCH',path:'/paint'},
    request:{model:'model',prompt:'inputs.text',images:'inputs.refs',seed:'params.seed',strength:'params.strength'},response:{url:'results'}},
    extensions:[{name:'guidance',path:'params.cfg',type:'number',min:0,max:10,description:'Guidance'}]});
  const fetch = t.mock.method(globalThis,'fetch',async (uri,init) => {
    assert.equal(uri,'https://gateway.invalid/paint');
    assert.equal(init.method,'PATCH');
    assert.deepEqual(JSON.parse(init.body),{model:'example',inputs:{text:'draw',refs:[`data:image/png;base64,${encoded().b64_json}`]},params:{seed:0,strength:0,cfg:0}});
    return Response.json({results:[encoded()]});
  });
  const a = {prompt:'draw',images:[ref()],seed:0,strength:0,guidance:0};
  assert.deepEqual((await generate(s,a,{},mockAttachments())).media[0].file.data,source);
  await assert.rejects(generate(s,{...a,guidance:11},{},mockAttachments()),/guidance/);
  await assert.rejects(generate(s,{...a,count:2},{},mockAttachments()),/mapping for count/);
  assert.equal(fetch.mock.callCount(),1);
});

test('custom async images support POST polling, retry status only and reject blocked outputs', async t => {
  const s = mappedSelection('custom-image',{imageProtocolConfig:{submit:{method:'PUT',path:'/jobs'},poll:{method:'POST',path:'/status/{task_id}'},
    request:{model:'model',prompt:'text'},response:{id:'job.id',status:'job.state',url:'items.0.b64_json',moderated:'approved',
      pendingValues:['working'],failedValues:['error'],successValue:'ready'}}});
  const events = [], replies = [Response.json({job:{id:'t-1'}}),new Response(null,{status:429}),Response.json({job:{state:'working'}}),
    Response.json({job:{state:'ready'},items:[encoded()]}),Response.json({job:{state:'ready'},approved:false,items:[encoded()]})];
  t.mock.method(globalThis,'fetch',async (uri,init) => {events.push(`${init.method} ${uri}`); return replies.shift();});
  const result = await generate(s,{prompt:'p'},{pollMs:0,onSubmitted:id=>events.push(id)},mockAttachments());
  assert.deepEqual(result.media[0].file.data,source);
  await assert.rejects(generate(s,{},{resume:'t-1'},mockAttachments()),/blocked/);
  const poll = `POST ${url}/status/t-1`;
  assert.deepEqual(events,[`PUT ${url}/jobs`,'t-1',poll,poll,poll,poll]);
});
