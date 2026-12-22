import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {registerHooks} from 'node:module';
import sharp from 'sharp';
import {saveImage,saveLayers,saveVideo,sampleVideo,MAX_VIDEO_BYTES} from './media.mjs';

const png = async (background, width=8, height=4) => ({mediaType:'image/png',name:'test.png',
  data:await sharp({create:{width,height,channels:4,background}}).png().toBuffer()});

function storage() {
  const saved = new Map(), order = [];
  return {
    saved,order,
    async saveFile({data,name}) {
      const attachmentId = `file-${saved.size}`;
      order.push('file');
      saved.set(attachmentId,data);
      return {attachmentId,bytes:data.length,name};
    },
    async saveFileStream({data,name}) {
      const chunks = [];
      for await (const chunk of data) chunks.push(Buffer.from(chunk));
      return this.saveFile({data:Buffer.concat(chunks),name});
    },
    async *readFileStream(file) {
      const data = saved.get(file.attachmentId);
      yield data.subarray(0,6);
      yield data.subarray(6);
    },
    async saveImages(images) {
      const refs = [];
      for (const {data,name,mediaType} of images) {
        order.push('preview');
        const {width,height} = await sharp(data).metadata();
        const attachmentId = `preview-${saved.size}`;
        saved.set(attachmentId,data);
        refs.push({attachmentId,name,mediaType,width,height,bytes:data.length});
      }
      return refs;
    },
  };
}

test('the original precedes normalization and stays associated when other previews fail',async()=>{
  const attachments = storage();
  const input = await png('green',8192,128);
  const delivered = await saveImage(input,attachments);
  const [item] = delivered.media;
  assert.deepEqual(attachments.order,['file','preview']);
  assert.deepEqual(attachments.saved.get(item.file.attachmentId),input.data);
  assert.equal(item.width,8192);
  assert.equal(item.preview.width,2048);
  assert.deepEqual(item.preview,delivered.images[0]);
  const failed = await saveImage(input,attachments,undefined,{remaining:0});
  assert.equal(failed.images.length,0);
  assert.equal(failed.media[0].preview,undefined);
  assert.ok(failed.media[0].file);
  assert.match(failed.warning.issues[0],/original file/);
  assert.deepEqual(attachments.order,['file','preview','file']);
});

test('SVG originals are retained but only raster bytes enter image storage',async()=>{
  const attachments = storage();
  const svg = source=>({name:'logo.svg',mediaType:'image/svg+xml',data:Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="10" height="20">${source}</svg>`)});
  const safe = svg('<rect width="10" height="20" fill="blue"/>');
  const {images,media} = await saveImage(safe,attachments);
  assert.equal(media[0].kind,'svg');
  assert.equal(images[0].width,10);
  assert.equal(images[0].mediaType,'image/png');
  assert.deepEqual(attachments.saved.get(media[0].file.attachmentId),safe.data);
  for (const content of ['<script/>','<image href="https://files.invalid/image.png"/>','<rect onclick="active()"/>']) {
    const result = await saveImage(svg(content),attachments);
    assert.ok(result.media[0].file);
    assert.deepEqual(result.images,[]);
    assert.match(result.warning.issues[0],/unavailable/);
  }
  const embedded = svg('<image href="data:image/png;base64,base64"/>');
  const fallback = await saveImage(embedded,attachments,undefined,{preview:await png('gold')});
  assert.equal(fallback.images[0].width,8);
  assert.equal(fallback.media[0].kind,'svg');
});

test('back-to-front layers keep individual downloads and a single transparent composite',async()=>{
  const store = storage();
  const inputs = [await png('red'),await png('rgba(0,0,255,0.5)')];
  const {images,media} = await saveLayers(inputs,store);
  assert.deepEqual(store.order,['file','file','preview']);
  assert.deepEqual(media.map(item=>store.saved.get(item.file.attachmentId)),inputs.map(item=>item.data));
  assert.deepEqual(images,[media[0].preview]);
  assert.equal(media[1].preview,undefined);
  const pixels = await sharp(store.saved.get(images[0].attachmentId)).raw().toBuffer();
  assert.ok(pixels[0]>=126 && pixels[2]>=126 && pixels[3]===255);
  const bad = await saveLayers([inputs[0],await png('blue',5)],store);
  assert.deepEqual(bad.images,[]);
  assert.equal(bad.media.length,2);
  assert.match(bad.warning.issues[0],/Composite/);
});

function box(type,...parts) {
  const bytes = Buffer.concat([Buffer.alloc(4),Buffer.from(type),...parts]);
  bytes.writeUInt32BE(bytes.length);
  return bytes;
}
const sample = Buffer.concat([box('ftyp',Buffer.from('isom0000')),box('mdat',Buffer.from('bytes')),
  box('moov',box('trak',box('mdia',box('hdlr',Buffer.from('00000000vide')))))]);
const videoURL = 'https://cdn.invalid/video?signature=hidden';

test('streamed MP4 respects the byte bound, rejects truncated payloads and never sends authorization', async t=>{
  const attachments = storage();
  const responses = [new Response('no',{status:403}),new Response('no',{headers:{'content-length':String(MAX_VIDEO_BYTES+1)}}),
    new Response('not a video'),new Response(sample.subarray(0,-1)),new Response(sample,{headers:{'content-length':String(sample.length+1)}}),
    new Response(new ReadableStream({start(controller){for (const byte of sample) controller.enqueue(Uint8Array.of(byte));controller.close();}}))];
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    assert.equal(url,videoURL);
    assert.equal(init.credentials,'omit');
    assert.equal(init.redirect,'error');
    assert.equal(init.headers,undefined);
    return responses.shift();
  });
  await assert.rejects(saveVideo('file:///test.mp4',attachments),/Invalid video URL/);
  await assert.rejects(saveVideo(videoURL,attachments,AbortSignal.abort()),{name:'AbortError'});
  for (const reason of [/HTTP 403/,/byte length/,/Invalid/,/truncated/,/truncated/]) await assert.rejects(saveVideo(videoURL,attachments),reason);
  assert.equal(attachments.saved.size,0);
  attachments.readFileStream = async function*(){throw Error('preview unavailable');};
  const result = await saveVideo(videoURL,attachments);
  assert.deepEqual(attachments.saved.get(result.media[0].file.attachmentId),sample);
  assert.deepEqual(result.images,[]);
  assert.match(result.warning.issues[0],/cover unavailable/);
  assert.doesNotMatch(JSON.stringify(result),/hidden/);
  await assert.rejects(sampleVideo(attachments,result.media[0]),/FFmpeg/);
});

test('FFmpeg extracts a cover and timeline samples from a local MP4 with sound', async t=>{
  const executable = await import('@ffmpeg-installer/ffmpeg').then(mod=>mod.default.path,()=>null);
  if (!executable) return t.skip('optional platform binary unavailable');
  const dir = await mkdtemp(join(tmpdir(),'imagen-test-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  execFileSync(executable,['-nostdin','-v','error','-f','lavfi','-i','color=blue:s=64x32:r=8:d=1',
    '-f','lavfi','-i','sine=frequency=240:duration=1','-c:v','mpeg4','-c:a','aac','sample.mp4'],{cwd:dir,windowsHide:true});
  const bytes = await readFile(join(dir,'sample.mp4'));
  t.mock.method(globalThis,'fetch',async()=>new Response(bytes));
  const store = storage();
  const {images,media,warning} = await saveVideo(videoURL,store);
  assert.deepEqual(store.saved.get(media[0].file.attachmentId),bytes);
  assert.equal(warning,undefined);
  assert.equal(images[0].width,64);
  assert.equal(media[0].frameCount,8);
  assert.equal(media[0].durationMs,1000);
  const frames = await sampleVideo(store,media[0]);
  assert.deepEqual(frames.map(x=>x.frameIndex),[0,1,3,4,6,7]);
  assert.deepEqual(frames.map(x=>x.timeMs),[0,125,375,500,750,875]);
});

async function loadApi() {
  const hooks = registerHooks({resolve(spec,ctx,next){
    if (spec !== './config.mjs') return next(spec,ctx);
    return {url:'data:text/javascript,export class ConfigRevisionConflict extends Error{};export const createConfiguration=()=>({});',shortCircuit:true};
  }});
  try {return await import('./api.mjs');} finally {hooks.deregister();}
}

test('only completed session-owned originals support GET, HEAD, ranges and download',async t=>{
  const routes = new Map();
  const {installApi} = await loadApi();
  const attachments = storage();
  const api = installApi({attachments,connection:{fetch:{register(route){routes.set(route.path,route.fetch);return ()=>routes.delete(route.path);}}}},{});
  t.after(()=>api.dispose());
  const bytes = Buffer.from('0123456789');
  const video = await attachments.saveFile({data:bytes,name:'movie.mp4'});
  const svg = await attachments.saveFile({data:bytes,name:'art.svg'});
  const media = [{kind:'video',file:video},{kind:'svg',file:svg}];
  api.taskStore.create('s',{task_id:'movie',media,status:'completed'});
  api.taskStore.create('s',{task_id:'running',media,status:'running'});
  const send = (range,query='session=s&id=movie&attachment=file-0',method='GET')=>routes.get('/api/imagen/media')(
    new Request('http://localhost/api/imagen/media?'+query,{method,headers:range?{range}:{}}));
  for (const q of ['session=other&id=movie&attachment=file-0','session=s&id=running&attachment=file-0','session=s&id=movie&attachment=other']) {
    assert.equal((await send(null,q)).status,404);
  }
  const head = await send(null,undefined,'HEAD');
  assert.equal(head.body,null);
  assert.equal(head.headers.get('content-length'),'10');
  assert.equal(head.headers.get('content-type'),'video/mp4');
  assert.equal(head.headers.get('accept-ranges'),'bytes');
  assert.equal(await (await send()).text(),'0123456789');
  for (const [range,want,part] of [['4-7','4567','4-7'],['7-','789','7-9'],['-2','89','8-9'],['8-25','89','8-9']]) {
    const response = await send('bytes='+range);
    assert.equal(response.status,206);
    assert.equal(response.headers.get('content-length'),String(want.length));
    assert.equal(response.headers.get('content-range'),`bytes ${part}/10`);
    assert.equal(await response.text(),want);
  }
  for (const range of ['10-','-0','4-1','1-2,4-6','-']) assert.equal((await send('bytes='+range)).status,416);
  const original = await send(null,'session=s&id=movie&attachment=file-1');
  assert.equal(original.headers.get('content-type'),'application/octet-stream');
  assert.equal(original.headers.get('x-content-type-options'),'nosniff');
  assert.equal(original.headers.get('content-disposition'),'attachment; filename="art.svg"');
  assert.match(original.headers.get('content-security-policy'),/sandbox/);
});
