import {setTimeout as delay} from 'node:timers/promises';
import {readBoundedBytes} from '../host/animation.mjs';
import {saveVideo} from '../host/media.mjs';
import {providerIssue} from './outputs.mjs';

const unknown = 'Video submission status unknown. Check the provider before resubmitting.';
const requestId = id => typeof id==='string' && /^[A-Za-z0-9_-][A-Za-z0-9_.:-]{0,255}$/.test(id);
function voicesFor(voices,c) {
  return voices.map(voice=>{
    if (typeof voice==='string' && /^[\w.-]{1,128}$/.test(voice)) return {voice_id:voice};
    if (c.customVoices && typeof voice==='string' && /^https:\/\//i.test(voice)) {
      const url = new URL(voice);
      if (!url.username && !url.password) return {url:url.href};
    }
    throw Error('Expected a preset voice ID or an authorized audio URL.');
  });
}
export function validateVideo(a,c) {
  const {images=[],voices=[],keyframes=[],duration=8}=a;
  if (!Number.isSafeInteger(duration) || duration<(c.minDuration||1) || duration>(c.maxDuration||15)) throw Error('Invalid video duration.');
  if (a.first_frame && !c.firstFrame || a.last_frame && !c.lastFrame) throw Error('Pinned frame not supported.');
  for (const [items,limit,name] of [[images,c.maxImages,'reference images'],[voices,c.maxVoices,'voices'],[keyframes,c.maxKeyframes,'keyframes']]) {
    if (!Array.isArray(items) || items.length>(limit||0)) throw Error(`Expected at most ${limit||0} ${name}.`);
  }
  if (!a.prompt?.trim() && !a.first_frame && !a.last_frame && !images.length && !keyframes.length) throw Error('Provide a prompt or an image.');
  if (voices.length && a.audio===false) throw Error('Voice references require audio.');
  if (a.audio!==undefined && (!c.audio || typeof a.audio!=='boolean')) throw Error('Invalid audio setting.');
  const reference = Boolean(images.length || voices.length || keyframes.length || a.last_frame);
  if (a.resolution && (!c.resolutions?.includes(a.resolution) || reference && c.referenceResolutions?.length && !c.referenceResolutions.includes(a.resolution))) {
    throw Error('Unsupported resolution for this video mode.');
  }
  if (a.aspect_ratio && !c.ratios?.includes(a.aspect_ratio)) throw Error('Unsupported video aspect ratio.');
  if (a.first_frame && !reference && a.aspect_ratio) throw Error('A single first frame determines the aspect ratio. Omit aspect_ratio.');
  const times = new Set();
  for (const frame of keyframes) {
    const t = frame?.timestamp_s, tick=Math.round(t*3);
    if (!frame?.image || !Number.isFinite(t) || tick<=0 || tick>=duration*3 || Math.abs(t*3-tick)>0.0011 || times.has(tick)) {
      throw Error('Pin each keyframe at a distinct interior time on the 1/3-second grid.');
    }
    times.add(tick);
  }
  return voicesFor(voices,c);
}
async function payload(s,a,attachments,signal) {
  const voices = validateVideo(a,s.capabilities);
  const body = {model:s.modelId,prompt:a.prompt || undefined,duration:a.duration,resolution:a.resolution,aspect_ratio:a.aspect_ratio,generate_audio:a.audio};
  let remaining = 128*1024*1024;
  async function encode(ref) {
    if (!['image/jpeg','image/webp','image/png'].includes(ref.mediaType)) throw Error('Video inputs must be JPEG, WebP or PNG.');
    signal.throwIfAborted();
    const {data} = await attachments.readImage(ref,signal);
    remaining-=data.byteLength;
    if (remaining<0) throw Error('Video inputs exceed the request byte limit.');
    return {url:`data:${ref.mediaType};base64,${Buffer.from(data).toString('base64')}`};
  }
  if (a.first_frame) body.image=await encode(a.first_frame);
  if (a.last_frame) body.last_frame=await encode(a.last_frame);
  if (a.images?.length) {
    body.reference_images=[];
    for (const ref of a.images) body.reference_images.push(await encode(ref));
  }
  if (a.keyframes?.length) {
    body.keyframes=[];
    for (const {image,timestamp_s} of a.keyframes) body.keyframes.push({image:await encode(image),timestamp_s:Math.round(timestamp_s*3)/3});
    body.keyframes.sort((a,b)=>a.timestamp_s-b.timestamp_s);
  }
  if (voices.length) body.reference_audios=voices;
  return JSON.stringify(body);
}

// A retry may only poll a known ID. A lost POST response is not a rejection.
export async function generateVideo(s,a,options,attachments) {
  const {signal= new AbortController().signal,onSubmitted,onProgress,pollMs=3000,resume} = options;
  const base = s.url.replace(/\/+$/,'')+(new URL(s.url).pathname==='/'?'/v1':'')+'/videos';
  const headers = !s.apiKey ? {} : s.auth==='google' ? {'x-goog-api-key':s.apiKey} : {Authorization:`Bearer ${s.apiKey}`};
  async function request(path,body) {
    const bounded=AbortSignal.any([signal,AbortSignal.timeout(90000)]);
    let r,data;
    try {
      r=await fetch(base+path,{signal:bounded,redirect:'error',headers:{...headers,...(body && {'Content-Type':'application/json'})},...(body && {method:'POST',body})});
      data=JSON.parse((await readBoundedBytes(r.body??[],1024*1024,bounded,'Video response')).toString('utf8'));
    } catch {
      signal.throwIfAborted();
      if (!r || r.ok || r.status>=500) throw Error(body?unknown:'Could not read the video status.');
    }
    if (!r.ok) throw Error([`Video provider returned HTTP ${r.status}.`,providerIssue(data,s.apiKey,true),body && r.status>=500 && unknown].filter(Boolean).join(' '));
    return data;
  }
  let id=resume;
  if (id===undefined) {
    const reply=await request('/generations',await payload(s,a,attachments,signal));
    id=reply?.request_id;
    if (!requestId(id)) throw Error(providerIssue(reply,s.apiKey) || unknown);
    await onSubmitted?.(id);
  }
  if (!requestId(id)) throw Error('Invalid video request ID.');
  const deadline=Date.now()+30*60_000;
  let failures=0;
  while (Date.now()<deadline) {
    signal.throwIfAborted();
    let result;
    try {
      result=await request('/'+encodeURIComponent(id));
      failures=0;
    } catch (error) {
      signal.throwIfAborted();
      if (++failures>3 || /HTTP 4(?!29)/.test(error.message)) throw error;
      await delay(pollMs*failures,undefined,{signal});
      continue;
    }
    if (result?.status==='done') {
      const video=result.video;
      if (video?.respect_moderation===false || result.respect_moderation===false) throw Error('Video filtered by moderation.');
      if (typeof video?.url!=='string' || !/^https?:\/\//i.test(video.url)) throw Error('Video completed without a download URL.');
      return saveVideo(video.url,attachments,signal);
    }
    if (result?.status!=='pending') throw Error(providerIssue(result,s.apiKey,true) || 'Video failed or returned an unknown status.');
    const progress=result.progress;
    onProgress?.(Number.isFinite(progress) ? Math.max(0,Math.min(1,progress>1?progress/100:progress)) : 0);
    await delay(pollMs,undefined,{signal});
  }
  throw Error('Stopped waiting for the provider. The video may still be processing.');
}
