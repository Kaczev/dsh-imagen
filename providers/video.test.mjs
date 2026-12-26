import assert from 'node:assert/strict';
import test from 'node:test';
import {generate} from './generate.mjs';
import {profileFor} from './capabilities.mjs';
import {validateVideo} from './video.mjs';

const modelId='grok-imagine-video-1.5';
const s={modelId,url:'https://gateway.invalid',apiKey:'private-token',...profileFor(modelId)};
const image={mediaType:'image/png',attachmentId:'still'};
const cdn='https://cdn.invalid/video?temporary=private';
const done={status:'done',video:{url:cdn,respect_moderation:true}};
function box(type,...parts) {
  const data=Buffer.concat([Buffer.alloc(4),Buffer.from(type),...parts]);
  data.writeUInt32BE(data.length);return data;
}
const clip=Buffer.concat([box('ftyp',Buffer.from('isom0000')),box('mdat',Buffer.from('bytes')),
  box('moov',box('trak',box('mdia',box('hdlr',Buffer.from('00000000vide')))))]);
function setup(t,queue) {
  const requests=[],progress=[],ids=[];
  const attachments={
    readImage:async ref=>({data:Buffer.from(ref.attachmentId)}),
    async *readFileStream(ref){yield Buffer.from(ref.attachmentId);},
    async saveFileStream({data,name}) {
      const chunks=[];
      for await (const chunk of data) chunks.push(chunk);
      assert.deepEqual(Buffer.concat(chunks),clip);
      return {attachmentId:'saved',name,bytes:clip.length};
    },
  };
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    requests.push({url,method:init.method??'GET',body:init.body instanceof FormData?init.body:init.body&&JSON.parse(init.body),headers:init.headers,redirect:init.redirect});
    const reply=queue.shift();
    if (reply instanceof Error) throw reply;
    if (reply instanceof Response) return reply;
    return Response.json(reply??{status:'failed'});
  });
  const run=(args,options={},model=s)=>generate(model,args,{pollMs:1,onProgress:v=>progress.push(v),onSubmitted:v=>ids.push(v),...options},attachments);
  return {requests,progress,ids,run};
}

test('text to video: one POST, retry transient GET, poll progress and save an uncredentialed original',async t=>{
  const f=setup(t,[{request_id:'abc-123'},new Error('disconnected'),{status:'pending',progress:43},done,new Response(clip)]);
  const result=await f.run({prompt:'wind',resolution:'1080p',duration:15,audio:false});
  assert.deepEqual(f.requests[0].body,{model:modelId,prompt:'wind',resolution:'1080p',duration:15,generate_audio:false});
  assert.equal(f.requests[0].url,s.url+'/v1/videos/generations');
  assert.equal(f.requests[0].headers.Authorization,'Bearer private-token');
  assert.deepEqual(f.requests.map(r=>r.method),['POST','GET','GET','GET','GET']);
  for (const r of f.requests.slice(1,4)) assert.equal(r.url,s.url+'/v1/videos/abc-123');
  assert.equal(f.requests.at(-1).url,cdn);
  assert.equal(f.requests.at(-1).headers,undefined);
  assert.deepEqual(f.ids,['abc-123']);assert.deepEqual(f.progress,[0.43]);
  assert.equal(result.media[0].file.attachmentId,'saved');assert.deepEqual(result.images,[]);
  assert.doesNotMatch(JSON.stringify(result),/private/);
});

test('single first frame and combined reference modes send different image roles and voice types',async t=>{
  const f=setup(t,[{request_id:'one'},done,new Response(clip),{request_id:'two'},done,new Response(clip)]);
  await f.run({first_frame:image,resolution:'1080p'});
  const still={url:'data:image/png;base64,c3RpbGw='};
  assert.deepEqual(f.requests[0].body,{model:modelId,image:still,resolution:'1080p'});
  const custom={...s,url:s.url+'/proxy/v1',capabilities:{...s.capabilities,customVoices:true}};
  await f.run({first_frame:image,last_frame:image,images:[image],duration:6,resolution:'720p',voices:['speaker','https://audio.invalid/ref.wav'],
    keyframes:[{image,timestamp_s:2},{image,timestamp_s:0.333}]},{},custom);
  assert.equal(f.requests[3].url,custom.url+'/videos/generations');
  assert.deepEqual(f.requests[3].body,{model:modelId,image:still,last_frame:still,reference_images:[still],duration:6,resolution:'720p',
    reference_audios:[{voice_id:'speaker'},{url:'https://audio.invalid/ref.wav'}],keyframes:[{image:still,timestamp_s:1/3},{image:still,timestamp_s:2}]});
});

test('video combinations fail before submission, never downgrade an explicit resolution',()=>{
  const keyframes=times=>times.map(timestamp_s=>({image,timestamp_s}));
  for (const args of [{duration:16},{duration:1.2},{prompt:''},{first_frame:image,aspect_ratio:'1:1'},
    {keyframes:keyframes([1.5])},{keyframes:keyframes([1,1])},{keyframes:keyframes([0])},{keyframes:keyframes([8])},
    {keyframes:keyframes([1,2,3,4,5])},{voices:['a'],audio:false},{voices:['https://audio.invalid/v']},
    {images:Array(15).fill(image)},{images:[image],resolution:'1080p'},{last_frame:image,resolution:'1080p'}]) {
    assert.throws(()=>validateVideo({prompt:'x',...args},s.capabilities));
  }
});

test('unacknowledged submission is not retried; resumed tasks only read status and download',async t=>{
  const f=setup(t,[new Error('connection lost'),{},done,new Response(clip)]);
  await assert.rejects(f.run({prompt:'x'}),/status unknown/);
  assert.equal(f.requests.length,1);
  await assert.rejects(f.run({prompt:'x'}),/status unknown/);
  await f.run({}, {resume:'existing'});
  assert.deepEqual(f.requests.map(x=>x.method),['POST','POST','GET','GET']);
  assert.equal(f.requests[2].url,s.url+'/v1/videos/existing');
  assert.deepEqual(f.ids,[]);
});

test('failed, moderated, incomplete and expired results never publish a URL or issue another generation',async t=>{
  const f=setup(t,[{status:'failed'},{status:'done',video:{respect_moderation:false,url:cdn}},{status:'done'},done,new Response(null,{status:403})]);
  for (const reason of [/failed/i,/moderation/,/without a download URL/,/HTTP 403/]) {
    await assert.rejects(f.run({}, {resume:'existing'}),error=>reason.test(error.message)&&!error.message.includes('private'));
  }
  assert.equal(f.requests.filter(r=>r.url===cdn).length,1);
  assert.ok(f.requests.every(r=>r.method==='GET'));
});

const still={url:'data:image/png;base64,c3RpbGw='};
const audioUrl='https://audio.invalid/ref.wav';
const selected=protocol=>({...s,modelId:'chosen-model',...profileFor('',protocol)});

test('Seedance uses Ark task IDs, typed media and a content.video_url result',async t=>{
  const f=setup(t,[{id:'ark-1'},{status:'queued'},{status:'running',progress:0.6},{status:'succeeded',content:{video_url:cdn}},new Response(clip)]);
  await f.run({prompt:'wind',images:[image],voices:[audioUrl],duration:6,resolution:'720p',aspect_ratio:'16:9',audio:true},{},selected('seedance'));
  const base=s.url+'/api/v3/contents/generations/tasks';
  assert.deepEqual(f.requests.map(r=>r.url),[base,base+'/ark-1',base+'/ark-1',base+'/ark-1',cdn]);
  assert.deepEqual(f.requests[0].body,{model:'chosen-model',content:[{type:'text',text:'wind'},
    {type:'image_url',image_url:still,role:'reference_image'},{type:'audio_url',audio_url:{url:audioUrl},role:'reference_audio'}],
    duration:6,resolution:'720p',ratio:'16:9',generate_audio:true});
  assert.deepEqual(f.ids,['ark-1']);assert.deepEqual(f.progress,[0,0.6]);
});

test('MiniMax V2 supplies required text defaults, and keeps pinned roles and explicit API roots',async t=>{
  const success={task:{status:'succeeded',content:{url:cdn}}};
  const f=setup(t,[{task_id:'123'},{task:{status:'running'}},success,new Response(clip),{task_id:'456'},success,new Response(clip)]);
  const model=selected('minimax');
  await f.run({prompt:'run'},{},model);
  assert.equal(f.requests[0].url,s.url+'/v2/video_generation');
  assert.equal(f.requests[1].url,s.url+'/v2/query/video_generation/123');
  assert.deepEqual(f.requests[0].body,{model:'chosen-model',content:[{type:'text',text:'run'}],resolution:'768P',duration:5,ratio:'16:9'});
  await f.run({prompt:'stop',first_frame:image,last_frame:image,duration:7,resolution:'2K',audio:false},{},{...model,url:s.url+'/proxy/v2/'});
  assert.equal(f.requests[4].url,s.url+'/proxy/v2/video_generation');
  assert.deepEqual(f.requests[4].body,{model:'chosen-model',content:[{type:'text',text:'stop'},
    {type:'image_url',image_url:still,role:'first_frame'},{type:'image_url',image_url:still,role:'last_frame'}],duration:7,resolution:'2K',generate_audio:false});
  assert.deepEqual(f.ids,['123','456']);
});

test('HappyWan submits DashScope async media, polls output.task_id, and supports a lone last frame',async t=>{
  const submitted={request_id:'trace',output:{task_id:'dash-1'}},success={output:{task_status:'SUCCEEDED',video_url:cdn}};
  const f=setup(t,[submitted,{output:{task_status:'PENDING'}},success,new Response(clip),submitted,success,new Response(clip)]);
  const model=selected('happywan');
  await f.run({prompt:'wind',images:[image],voices:[audioUrl],resolution:'720P',audio:true,duration:45},{},model);
  assert.equal(f.requests[0].url,s.url+'/api/v1/services/aigc/video-generation/video-synthesis');
  assert.equal(f.requests[0].headers['X-DashScope-Async'],'enable');
  assert.equal(f.requests[1].url,s.url+'/api/v1/tasks/dash-1');
  assert.equal(f.requests[1].headers['X-DashScope-Async'],undefined);
  assert.deepEqual(f.requests[0].body,{model:'chosen-model',input:{prompt:'wind',media:[{type:'reference_image',...still},{type:'reference_audio',url:audioUrl}]},
    parameters:{reference_task_type:'reference',resolution:'720P',audio:true,duration:45}});
  await f.run({last_frame:image,duration:2},{},model);
  assert.deepEqual(f.requests[4].body,{model:'chosen-model',input:{media:[{type:'last_frame',...still}]},parameters:{reference_task_type:'auto',duration:2}});
  assert.deepEqual(f.ids,['dash-1','dash-1']);
});

test('native adapters reject unsupported combinations, preset voice IDs and unsafe URLs before fetch',async t=>{
  const f=setup(t,[]);
  for (const protocol of ['seedance','minimax','happywan']) {
    const model=selected(protocol);
    for (const args of [{first_frame:image,images:[image]},{last_frame:image,voices:[audioUrl]},
      {keyframes:[{image,timestamp_s:1}]},{voices:['x']},{voices:['https://user:password@audio.invalid/x']},{voices:['http://audio.invalid/x']}]) {
      await assert.rejects(f.run({prompt:'wind',...args},{},model));
    }
  }
  await assert.rejects(f.run({last_frame:image},{},selected('seedance')),/first frame/);
  await assert.rejects(f.run({prompt:'x',voices:[audioUrl]},{},selected('seedance')),/reference image/);
  await assert.rejects(f.run({first_frame:image},{},selected('minimax')),/prompt/);
  await assert.rejects(f.run({prompt:'x',last_frame:image,aspect_ratio:'1:1'},{},selected('minimax')),/aspect ratio/);
  assert.deepEqual(f.requests,[]);
});

const customMapping={
  submit:{method:'PUT',path:'/create'},poll:{method:'POST',path:'/jobs/{task_id}/read'},
  request:{model:'id',prompt:'input.text',content:'input.parts',duration:'options.seconds',audio:'options.sound'},
  response:{id:'data.job',status:'data.stage',url:'data.mp4',progress:'data.percent',moderated:'data.safe',
    successValue:'READY',failedValues:['REJECTED'],pendingValues:['WAIT']},
};
test('custom JSON mapping separates explicit fields from role content and retries POST status only',async t=>{
  const f=setup(t,[{data:{job:'abc:1'}},new Response(null,{status:429}),{data:{stage:'WAIT',percent:52}},
    {data:{stage:'READY',safe:true,mp4:cdn}},new Response(clip)]);
  const model={...selected('custom'),auth:'google',videoProtocolConfig:customMapping};
  await f.run({prompt:'go',duration:6,audio:false,first_frame:image,last_frame:image},{},model);
  assert.deepEqual(f.requests.map(r=>r.method),['PUT','POST','POST','POST','GET']);
  assert.equal(f.requests[0].url,s.url+'/create');
  assert.deepEqual(f.requests[0].body,{id:'chosen-model',input:{text:'go',parts:[
    {type:'image_url',image_url:still,role:'first_frame'},{type:'image_url',image_url:still,role:'last_frame'}]},options:{seconds:6,sound:false}});
  for (const req of f.requests.slice(1,4)) {
    assert.equal(req.url,s.url+'/jobs/abc%3A1/read');assert.equal(req.body,undefined);
    assert.equal(req.headers['x-goog-api-key'],s.apiKey);
  }
  assert.deepEqual(f.ids,['abc:1']);assert.deepEqual(f.progress,[0.52]);assert.equal(f.requests.at(-1).headers,undefined);
});

test('custom mappings fail closed on unsafe paths, ambiguous fields, missing values or invalid task IDs',async t=>{
  const f=setup(t,[]), model={...selected('custom'),videoProtocolConfig:customMapping};
  for (const change of [{poll:{method:'GET',path:'//unsafe.invalid/{task_id}'}},{poll:{method:'GET',path:'/missing'}},
    {submit:{method:'PUT',path:'/x/../other'}},{request:{model:'constructor.name',prompt:'text'}},
    {request:{model:'input',prompt:'input.prompt'}},{response:{...customMapping.response,url:'__proto__.url'}}]) {
    await assert.rejects(f.run({}, {resume:'valid'},{...model,videoProtocolConfig:{...customMapping,...change}}));
  }
  await assert.rejects(f.run({prompt:'x',resolution:'720p'},{},model),/mapping for resolution/);
  await assert.rejects(f.run({}, {resume:'../escape'},model),/Invalid video request ID/);
  assert.deepEqual(f.requests,[]);
});

test('lost PUT submissions are not replayed, resumed tasks never publish failed or moderated downloads',async t=>{
  const f=setup(t,[new Error(cdn),{data:{stage:'READY',safe:false,mp4:cdn}},
    {output:{task_status:'FAILED',code:'InputError',message:`${cdn} private-token`}},new Response(null,{status:403})]);
  const model={...selected('custom'),videoProtocolConfig:customMapping};
  await assert.rejects(f.run({prompt:'x'},{},model),/status unknown/);
  await assert.rejects(f.run({}, {resume:'known'},model),/moderation/);
  await assert.rejects(f.run({}, {resume:'known'},selected('happywan')),e=>/InputError/.test(e.message)&&!e.message.includes('private'));
  await assert.rejects(f.run({}, {resume:'known'},selected('seedance')),/HTTP 403/);
  assert.deepEqual(f.requests.map(r=>r.method),['PUT','POST','GET','GET']);assert.deepEqual(f.ids,[]);
});

const modes={...s,protocol:'mode-video',url:s.url+'/v1',modelId:'chosen-model',capabilities:{outputTypes:['video'],firstFrame:true,lastFrame:true,maxImages:9,maxVideos:3,maxReferenceAudio:3,maxReferences:12,
  ratios:['16:9','1:1'],resolutions:['768p','1080p'],minDuration:1,maxDuration:15,modes:['text_to_video','image_to_video','first_last_frame','omni']}};
const modeDone=()=>[{task_id:'job',status:'processing'},{status:'completed',video_url:cdn},new Response(clip)];
test('mode video maps text, references and pinned media separately, without sending credentials to downloads',async t=>{
  const uploaded={url:'https://cdn.invalid/still.png'};
  const f=setup(t,[...modeDone(),uploaded,...modeDone(),uploaded,uploaded,...modeDone(),...modeDone()]);
  await f.run({prompt:'wind',duration:2},{},modes);
  const base={model:modes.modelId,prompt:'wind',duration:2,ratio:'16:9',resolution:'768p'};
  assert.deepEqual(f.requests[0].body,{...base,mode:'text_to_video'});
  assert.equal(f.requests[0].url,s.url+'/v1/videos/generations');
  const model={...modes};
  await f.run({prompt:'wind',duration:2,images:[image]},{},model);
  assert.equal(f.requests[3].url,s.url+'/api/v1/uploads');
  assert.equal(f.requests[3].redirect,'error');assert.equal(f.requests[3].headers.Authorization,'Bearer private-token');
  assert.equal(await f.requests[3].body.get('file').text(),'still');
  assert.deepEqual(f.requests[4].body,{...base,mode:'image_to_video',images:[uploaded.url]});
  await f.run({prompt:'wind',duration:2,first_frame:image,last_frame:image},{},model);
  assert.deepEqual(f.requests[9].body,{...base,mode:'first_last_frame',images:[uploaded.url,uploaded.url]});
  await f.run({prompt:'wind',duration:2,videos:[cdn],reference_audio:[audioUrl]},{},modes);
  assert.deepEqual(f.requests[12].body,{...base,mode:'omni',videos:[cdn],audio:[audioUrl]});
  assert.equal(f.requests[14].headers,undefined);
});

test('mode upload identifies a wrong gateway without leaking the response or submitting video',async t=>{
  const f=setup(t,[new Response('404 page not found: private-token',{status:404})]);
  await assert.rejects(f.run({prompt:'x',first_frame:image},{},modes),e=>/HTTP 404/.test(e.message)&&!e.message.includes('private-token'));
  assert.deepEqual(f.requests.map(r=>r.url),[s.url+'/api/v1/uploads']);
});

test('mode upload is automatic and rejects unsafe URLs, conflicting modes and HTTP 202 failures without replay',async t=>{
  const f=setup(t,[{url:'http://unsafe.invalid/'},new Response(null,{status:307}),Response.json({task_id:'bad',status:'failed'},{status:202})]);
  const model={...modes};
  for(const args of [{first_frame:image,images:[image]},{last_frame:image},{videos:['http://unsafe.invalid']},{videos:[cdn],images:Array(9).fill(image),reference_audio:Array(3).fill(audioUrl)}]) {
    await assert.rejects(f.run({prompt:'x',...args},{},model));
  }
  await assert.rejects(f.run({prompt:'x',images:[image]},{},{...model,url:'http://unsafe.invalid'}),/HTTPS/);
  assert.deepEqual(f.requests,[]);
  for(let i=0;i<2;i++)await assert.rejects(f.run({prompt:'x',images:[image]},{},model),/upload failed/i);
  await assert.rejects(f.run({prompt:'x'},{},model),/failed/i);
  assert.deepEqual(f.requests.map(r=>r.method),['POST','POST','POST']);assert.deepEqual(f.ids,[]);
});

test('prediction video computes shot duration and maps frame fields by capabilities, preserving explicit roots',async t=>{
  const results=()=>[{data:{id:'prediction'}},{data:{status:'processing'}},{data:{status:'completed',outputs:[cdn]}},new Response(clip)];
  const f=setup(t,[...results(),...results()]);
  const model={...modes,url:s.url,protocol:'prediction-video',capabilities:{...modes.capabilities,maxShots:6,audio:true}};
  const shots=[{prompt:'start',duration:2},{prompt:'end',duration:3}];
  await assert.rejects(f.run({first_frame:image,shots,duration:4},{},model),/sum/);
  await f.run({first_frame:image,last_frame:image,shots,audio:false},{},model);
  assert.deepEqual(f.requests[0].body,{model:model.modelId,image:still.url,end_image:still.url,duration:5,multi_shot:true,multi_prompt:shots,sound:false});
  assert.equal(f.requests[0].url,s.url+'/api/v1/model/generateVideo');
  assert.equal(f.requests[1].url,s.url+'/api/v1/model/prediction/prediction');
  const paired={...model,url:s.url+'/proxy/v1/',capabilities:{...modes.capabilities,requireFirstFrame:true,requireLastFrame:true}};
  await assert.rejects(f.run({first_frame:image},{},paired),/last frame/);
  await assert.rejects(f.run({last_frame:image},{},paired),/first frame/);
  await f.run({prompt:'x',first_frame:image,last_frame:image,duration:8},{},paired);
  assert.equal(f.requests[4].url,s.url+'/proxy/v1/model/generateVideo');
  assert.deepEqual(f.requests[4].body,{model:paired.modelId,prompt:'x',image:still.url,last_image:still.url,duration:8});
});

test('unified video sends typed attachments, distinguishes frames, and resumes without resubmission',async t=>{
  const success={status:'completed',outputs:[{url:cdn}]};
  const f=setup(t,[{id:'gw_example'},success,new Response(clip),success,new Response(clip)]);
  const model={...modes,protocol:'unified-video',capabilities:{...modes.capabilities,seed:true,negativePrompt:true}};
  await f.run({prompt:'x',seed:0,negative_prompt:'rain',first_frame:image,images:[image],videos:[{attachmentId:'vid',mediaType:'video/mp4'}],reference_audio:[{data:Buffer.from('a'),mediaType:'audio/mpeg'}]},{},model);
  assert.equal(f.requests[0].url,s.url+'/v1/videos');
  assert.deepEqual(f.requests[0].body,{model:model.modelId,prompt:'x',seed:0,negative_prompt:'rain',frame_images:[{type:'image_url',image_url:still,frame_type:'first_frame'}],input_references:[
    {type:'image_url',image_url:still},{type:'video_url',video_url:{url:'data:video/mp4;base64,dmlk'}},{type:'audio_url',audio_url:{url:'data:audio/mpeg;base64,YQ=='}}]});
  await f.run({},{resume:'gw_example'},model);
  assert.equal(f.requests[3].url,s.url+'/v1/videos/gw_example');assert.equal(f.requests[3].method,'GET');
});

test('custom mode validates extensions and all media before uploading; optional fields can stay unmapped',async t=>{
  const url='https://cdn.invalid/still.png';
  const f=setup(t,[{url},{data:{job:'job'}},{data:{stage:'READY',mp4:cdn}},new Response(clip)]);
  const model={...modes,protocol:'custom',videoProtocolConfig:{...customMapping,mode:true,request:{model:'name',prompt:'text',images:'refs',videos:'clips'}},
    extensions:[{name:'camera_lock',type:'boolean',default:false,path:'extra.lock',description:'Lock the camera.'}]};
  await assert.rejects(f.run({prompt:'x',images:[image],camera_lock:1},{},model),/camera_lock/);
  await assert.rejects(f.run({prompt:'x',images:[image],videos:[{data:Buffer.from('x'),mediaType:'image/png'}]},{},model),/video input/);
  assert.deepEqual(f.requests,[]);
  await f.run({prompt:'wind',images:[image]},{},model);
  assert.deepEqual(f.requests[1].body,{name:model.modelId,text:'wind',refs:[url],mode:'image_to_video',extra:{lock:false}});
});

test('prediction video uploads typed local clips and audio references automatically, and omits download credentials',async t=>{
  const f=setup(t,[{data:{url:cdn}},{url:audioUrl},{data:{id:'job'}},{data:{status:'completed',outputs:[cdn]}},new Response(clip)]);
  const model={...modes,protocol:'prediction-video',url:s.url+'/proxy/v1',capabilities:{...modes.capabilities,seed:true}};
  const args={prompt:'wind',images:[image],videos:[{attachmentId:'vid',mediaType:'video/mp4'}],reference_audio:[{mediaType:'audio/mpeg',data:Buffer.from('ref')}],aspect_ratio:'1:1',seed:0};
  await f.run(args,{},model);
  assert.deepEqual(f.requests.slice(0,2).map(r=>r.url),Array(2).fill(model.url+'/model/uploadMedia'));
  assert.equal(await f.requests[0].body.get('file').text(),'vid');
  assert.equal(await f.requests[1].body.get('file').text(),'ref');
  assert.deepEqual(f.requests[2].body,{model:model.modelId,prompt:'wind',reference_images:[still.url],reference_videos:[cdn],reference_audios:[audioUrl],ratio:'1:1',seed:0});
  assert.equal(f.requests.at(-1).headers,undefined);
});

test('gateway route variants keep native roles and their own poll paths',async t=>{
  const f=setup(t,[{id:'a'},{status:'succeeded',content:{video_url:cdn}},new Response(clip),{task_id:'b'},{task:{status:'succeeded',content:{url:cdn}}},new Response(clip)]);
  for(const [protocol,routeVariant] of [['seedance','ark'],['minimax','minimax']]) {
    const model={...selected(protocol),routeVariant,capabilities:{...selected(protocol).capabilities,maxVideos:1,maxReferenceAudio:1}};
    await f.run({prompt:'wind',videos:[cdn],reference_audio:[audioUrl]},{},model);
  }
  assert.deepEqual(f.requests.map(r=>r.url),[s.url+'/v1/content_generation/tasks',s.url+'/v1/content_generation/tasks/a',cdn,s.url+'/minimax/v2/video_generation',s.url+'/minimax/v2/video_generation/b',cdn]);
  assert.deepEqual(f.requests[0].body.content.slice(1),[{type:'video_url',video_url:{url:cdn},role:'reference_video'},{type:'audio_url',audio_url:{url:audioUrl},role:'reference_audio'}]);
});
