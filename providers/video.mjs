import {setTimeout as delay} from 'node:timers/promises';
import {readBoundedBytes} from '../host/animation.mjs';
import {saveVideo} from '../host/media.mjs';
import {endpoint} from './generate.mjs';
import {auth} from './images.mjs';
import {providerIssue} from './outputs.mjs';
import {field,mediaUrl,usesMode,videoBody,videoMode,videoProtocol} from './video-protocols.mjs';

const unknown = 'Video submission status unknown. Check the provider before resubmitting.';
const requestId = id => typeof id==='string' && /^[A-Za-z0-9_-][A-Za-z0-9_.:-]{0,255}$/.test(id);
function voicesFor(voices,c,urlsOnly) {
  return voices.map(voice=>{
    if (!urlsOnly && typeof voice==='string' && /^[\w.-]{1,128}$/.test(voice)) return {voice_id:voice};
    if (c.customVoices && typeof voice==='string' && /^https:\/\//i.test(voice) && URL.canParse(voice)) {
      const url = new URL(voice);
      if (!url.username && !url.password) return {url:url.href};
    }
    throw Error(urlsOnly?'Expected an authorized HTTPS audio URL.':'Expected a preset voice ID or an authorized audio URL.');
  });
}
export function validateVideo(a,c,protocol='grok-video',s={protocol}) {
  const {images=[],voices=[],keyframes=[],videos=[],reference_audio:audioRefs=[],shots=[]}=a;
  const mode=usesMode(s);
  const roles=['seedance','minimax','happywan'].includes(protocol);
  for (const [items,limit,name] of [[images,c.maxImages,'reference images'],[voices,c.maxVoices,'voices'],[keyframes,roles||mode?0:c.maxKeyframes,'keyframes'],
    [videos,c.maxVideos,'reference videos'],[audioRefs,c.maxReferenceAudio,'reference audio clips'],[shots,c.maxShots,'shots']]) {
    if (!Array.isArray(items) || items.length>(limit||0)) throw Error(`Expected at most ${limit||0} ${name}.`);
  }
  if (a.source_video!==undefined&&(!a.source_video||!c.sourceVideo)) throw Error('Source video not supported.');
  for (const item of [...videos,...audioRefs,...(a.source_video?[a.source_video]:[])]) {
    if (typeof item==='string'&&/^[a-z][\w+.-]*:\/\//i.test(item)) mediaUrl(item);
  }
  if (a.seed!==undefined&&(!c.seed||!Number.isSafeInteger(a.seed))) throw Error('Invalid video seed.');
  if (a.negative_prompt!==undefined&&(!c.negativePrompt||typeof a.negative_prompt!=='string')) throw Error('Invalid negative prompt.');
  if (a.fps!==undefined&&(!Number.isFinite(a.fps)||a.fps<=0||!c.fps?.includes(String(a.fps)))) throw Error('Unsupported video frame rate.');
  let duration=a.duration;
  if (shots.length) {
    if (shots.some(shot=>typeof shot?.prompt!=='string'||!shot.prompt.trim()||protocol==='prediction-video'&&shot.prompt.length>512||!Number.isSafeInteger(shot.duration)||shot.duration<1)) throw Error('Invalid video shot prompt or duration.');
    const total=shots.reduce((sum,shot)=>sum+shot.duration,0);
    if (duration!==undefined&&duration!==total) throw Error('Shot durations must sum to the video duration.');
    duration=total;
  }
  if (duration!==undefined && (!Number.isSafeInteger(duration) || duration<(c.minDuration||1) || duration>(c.maxDuration||15))) throw Error('Invalid video duration.');
  if (a.first_frame && !c.firstFrame || a.last_frame && !c.lastFrame) throw Error('Pinned frame not supported.');
  if (!a.prompt?.trim() && (mode||c.promptRequired||!a.first_frame&&!a.last_frame&&!images.length&&!keyframes.length&&!videos.length&&!shots.length&&!a.source_video&&!audioRefs.length)) throw Error('Provide a prompt or an image.');
  if (mode) videoMode(a,c);
  if (c.maxPromptLength && a.prompt?.length>c.maxPromptLength) throw Error(`Expected at most ${c.maxPromptLength} prompt characters.`);
  if (c.maxReferences && images.length+videos.length+audioRefs.length+voices.length>c.maxReferences) throw Error(`Expected at most ${c.maxReferences} reference assets.`);
  if (c.requireFirstFrame && !a.first_frame) throw Error('This model requires a first frame.');
  if (c.requireLastFrame && !a.last_frame) throw Error('This model requires a last frame.');
  if (voices.length && a.audio===false) throw Error('Voice references require audio.');
  if (a.audio!==undefined && (!c.audio || typeof a.audio!=='boolean')) throw Error('Invalid audio setting.');
  const pinned=a.first_frame||a.last_frame;
  if (roles && pinned && (images.length||voices.length||videos.length||audioRefs.length)) throw Error('Do not combine pinned frames with reference media.');
  if (protocol==='seedance') {
    if (a.last_frame && !a.first_frame) throw Error('Seedance requires a first frame with the last frame.');
    if ((voices.length||audioRefs.length) && !images.length&&!videos.length) throw Error('Seedance reference audio requires a reference image or video.');
  }
  if (protocol==='minimax') {
    if (!a.prompt?.trim() || a.prompt.length>7000) throw Error('MiniMax requires a prompt of up to 7000 characters.');
    if (pinned && a.aspect_ratio) throw Error('MiniMax derives the aspect ratio from pinned frames. Omit aspect_ratio.');
    if (images.length+videos.length+audioRefs.length+voices.length>12||voices.length+audioRefs.length>3) throw Error('MiniMax accepts at most 12 references including up to 3 audio clips.');
  }
  if (protocol==='happywan' && a.prompt?.length>25000) throw Error('HappyWan accepts up to 25000 prompt characters.');
  const reference = Boolean(images.length || voices.length || keyframes.length || a.last_frame || videos.length || audioRefs.length);
  if (a.resolution!==undefined && (!c.resolutions?.includes(a.resolution) || reference && c.referenceResolutions?.length && !c.referenceResolutions.includes(a.resolution))) {
    throw Error('Unsupported resolution for this video mode.');
  }
  if (a.aspect_ratio!==undefined && !c.ratios?.includes(a.aspect_ratio)) throw Error('Unsupported video aspect ratio.');
  if (protocol==='grok-video' && a.first_frame && !reference && a.aspect_ratio) throw Error('A single first frame determines the aspect ratio. Omit aspect_ratio.');
  const times = new Set();
  for (const frame of keyframes) {
    const t=frame?.timestamp_s, time=protocol==='grok-video'?Math.round(t*3)/3:t;
    if (!frame?.image || !Number.isFinite(t) || time<=0 || time>=(duration??8) || times.has(time)) throw Error('Pin each keyframe at a distinct interior time.');
    if (Math.abs(t-time)*3>0.0011) throw Error('Pin each keyframe on the 1/3-second grid.');
    times.add(time);
  }
  return voicesFor(voices,c,roles);
}

// Retry only a known task's status request. A lost submission is not a rejection,
// even if the configured submit method is PUT or PATCH, or the poll uses POST.
export async function generateVideo(s,a,options,attachments) {
  const {signal=new AbortController().signal,onSubmitted,onProgress,pollMs=3000,resume}=options;
  const {prefix,submit,poll,request:mapping,response}=videoProtocol(s);
  let base=endpoint(s.url);
  if (new URL(s.url).pathname==='/' && prefix) base+=prefix;
  const headers=auth(s.apiKey,s.auth);
  async function request(route,id,body) {
    signal.throwIfAborted();
    const submitting=route===submit;
    const path=submitting?route.path:route.path.replace('{task_id}',encodeURIComponent(id));
    const bounded=AbortSignal.any([signal,AbortSignal.timeout(90000)]);
    let r,data;
    try {
      r=await fetch(base+path,{signal:bounded,redirect:'error',method:route.method,body,
        headers:{...headers,...route.headers,...(body && {'Content-Type':'application/json'})}});
      data=JSON.parse((await readBoundedBytes(r.body??[],1024*1024,bounded,'Video response')).toString('utf8'));
    } catch (error) {
      signal.throwIfAborted();
      if (!r || r.ok) throw Object.assign(Error(submitting?unknown:'Could not read the video status.'),{retryable:!r || bounded.aborted || error instanceof TypeError});
    }
    if (!r.ok) {
      const retryable=r.status===429 || r.status===408 || r.status>=500;
      const message=[`Video provider returned HTTP ${r.status}.`,providerIssue(data,s.apiKey,true),submitting && r.status>=500 && unknown].filter(Boolean).join(' ');
      throw Object.assign(Error(message),{retryable});
    }
    return data;
  }
  let id=resume;
  if (id===undefined) {
    const voices=validateVideo(a,s.capabilities,s.protocol,s);
    const body=await videoBody(s,a,mapping,voices,attachments,signal);
    const reply=await request(submit,undefined,body);
    if (response.failedValues.includes(field(reply,response.status))) throw Error(providerIssue(reply,s.apiKey,true)||'Video submission failed.');
    id=field(reply,response.id)??(usesMode(s)?reply?.id:undefined);
    if (!requestId(id)) throw Error(providerIssue(reply,s.apiKey) || unknown);
    await onSubmitted?.(id);
  }
  if (!requestId(id)) throw Error('Invalid video request ID.');
  const deadline=Date.now()+(usesMode(s)?65:30)*60_000;
  let failures=0;
  while (Date.now()<deadline) {
    let result;
    try {
      result=await request(poll,id);
      failures=0;
    } catch (error) {
      signal.throwIfAborted();
      if (!error.retryable || ++failures>3) throw error;
      await delay(pollMs*failures,undefined,{signal});
      continue;
    }
    const status=field(result,response.status);
    if (status===response.successValue) {
      if (field(result,response.moderated)===false || result.respect_moderation===false) throw Error('Video filtered by moderation.');
      const url=field(result,response.url)??(usesMode(s)?result.download_url??result.result_url:undefined);
      if (typeof url!=='string' || !/^https?:\/\//i.test(url)) throw Error('Video completed without a download URL.');
      return saveVideo(url,attachments,signal);
    }
    if (!response.pendingValues.includes(status)) {
      const issue=providerIssue(result?.output??result?.task,s.apiKey,true) || providerIssue(result,s.apiKey,true);
      throw Error(issue || (response.failedValues.includes(status)?'Video task failed.':'Video failed or returned an unknown status.'));
    }
    const progress=field(result,response.progress);
    onProgress?.(Number.isFinite(progress)?Math.max(0,Math.min(1,progress>1?progress/100:progress)):0);
    await delay(pollMs,undefined,{signal});
  }
  throw Error('Stopped waiting for the provider. The video may still be processing.');
}
