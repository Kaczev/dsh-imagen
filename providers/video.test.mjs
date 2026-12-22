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
    async saveFileStream({data,name}) {
      const chunks=[];
      for await (const chunk of data) chunks.push(chunk);
      assert.deepEqual(Buffer.concat(chunks),clip);
      return {attachmentId:'saved',name,bytes:clip.length};
    },
  };
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    requests.push({url,method:init.method??'GET',body:init.body&&JSON.parse(init.body),headers:init.headers});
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
