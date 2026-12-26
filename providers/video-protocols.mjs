import {applyExtensions,normalizeVideoMapping} from './capabilities.mjs';
import {auth} from './images.mjs';
import {uploadPredictionMedia} from './image-protocols.mjs';
import {providerIssue} from './outputs.mjs';
import {readBoundedBytes} from '../host/animation.mjs';

const roleRequest={model:'model',content:'content',duration:'duration',resolution:'resolution',aspect_ratio:'ratio',audio:'generate_audio',seed:'seed'};
const roleStates={successValue:'succeeded',pendingValues:['queued','running'],failedValues:['failed','cancelled','canceled','expired']};
const taskStates={successValue:'completed',pendingValues:['created','queued','processing','in_progress','running'],failedValues:['failed','cancelled','canceled','timeout','expired']};
const basic={model:'model',prompt:'prompt',duration:'duration',resolution:'resolution',aspect_ratio:'aspect_ratio',audio:'generate_audio'};
const protocols={
  'grok-video':{
    prefix:'/v1',submit:{method:'POST',path:'/videos/generations'},poll:{method:'GET',path:'/videos/{task_id}'},
    request:{...basic,first_frame:'image',last_frame:'last_frame',images:'reference_images',keyframes:'keyframes',voices:'reference_audios'},
    response:{id:'request_id',status:'status',url:'video.url',progress:'progress',moderated:'video.respect_moderation',
      successValue:'done',pendingValues:['pending'],failedValues:['failed']},
  },
  seedance:{
    prefix:'/api/v3',submit:{method:'POST',path:'/contents/generations/tasks'},poll:{method:'GET',path:'/contents/generations/tasks/{task_id}'},
    request:roleRequest,response:{...roleStates,id:'id',status:'status',url:'content.video_url',progress:'progress'},
  },
  minimax:{
    prefix:'/v2',submit:{method:'POST',path:'/video_generation'},poll:{method:'GET',path:'/query/video_generation/{task_id}'},
    request:roleRequest,response:{...roleStates,id:'task_id',status:'task.status',url:'task.content.url',progress:'task.progress'},
  },
  happywan:{
    prefix:'/api/v1',submit:{method:'POST',path:'/services/aigc/video-generation/video-synthesis',headers:{'X-DashScope-Async':'enable'}},
    poll:{method:'GET',path:'/tasks/{task_id}'},
    request:{model:'model',prompt:'input.prompt',content:'input.media',duration:'parameters.duration',resolution:'parameters.resolution',
      aspect_ratio:'parameters.ratio',audio:'parameters.audio',seed:'parameters.seed',negative_prompt:'input.negative_prompt'},
    response:{id:'output.task_id',status:'output.task_status',url:'output.video_url',progress:'output.progress',
      successValue:'SUCCEEDED',pendingValues:['PENDING','RUNNING'],failedValues:['FAILED','CANCELED','UNKNOWN']},
  },
  'mode-video':{
    prefix:'/v1',submit:{method:'POST',path:'/videos/generations'},poll:{method:'GET',path:'/videos/{task_id}'},
    request:{...basic,aspect_ratio:'ratio',images:'images',videos:'videos',reference_audio:'audio',source_video:'video_url'},
    response:{...taskStates,id:'task_id',status:'status',url:'video_url',progress:'progress'},
  },
  'prediction-video':{
    prefix:'/api/v1',submit:{method:'POST',path:'/model/generateVideo'},poll:{method:'GET',path:'/model/prediction/{task_id}'},
    request:{...basic,seed:'seed',negative_prompt:'negative_prompt',fps:'fps',first_frame:'image',last_frame:'last_image',images:'images',videos:'videos',reference_audio:'audios',source_video:'video'},
    response:{...taskStates,id:'data.id',status:'data.status',url:'data.outputs.0',progress:'data.progress'},
  },
  'unified-video':{
    prefix:'/v1',submit:{method:'POST',path:'/videos'},poll:{method:'GET',path:'/videos/{task_id}'},
    request:{...basic,seed:'seed',negative_prompt:'negative_prompt',content:'input_references'},
    response:{...taskStates,id:'id',status:'status',url:'outputs.0.url',progress:'progress'},
  },
};

export function videoProtocol(s) {
  if (s.protocol==='custom') return normalizeVideoMapping(s.videoProtocolConfig);
  if (!Object.hasOwn(protocols,s.protocol)) throw Error('Unsupported video protocol.');
  const base=protocols[s.protocol];
  if (s.protocol==='seedance'&&s.routeVariant==='ark') return {...base,prefix:'/v1',
    submit:{method:'POST',path:'/content_generation/tasks'},poll:{method:'GET',path:'/content_generation/tasks/{task_id}'}};
  if (s.protocol==='minimax'&&s.routeVariant==='minimax') return {...base,prefix:'/minimax/v2',poll:{method:'GET',path:'/video_generation/{task_id}'}};
  if (s.protocol==='prediction-video') {
    const request={...base.request};
    if (s.capabilities.maxShots) Object.assign(request,{last_frame:'end_image',audio:'sound',shots:'multi_prompt'});
    if (s.capabilities.maxVideos||s.capabilities.maxReferenceAudio) Object.assign(request,{images:'reference_images',videos:'reference_videos',reference_audio:'reference_audios',aspect_ratio:'ratio'});
    return {...base,request};
  }
  return base;
}

// Field paths come only from the built-ins or the validated, declarative model profile.
function put(body,path,value) {
  const keys=path.split('.');
  for (const key of keys.slice(0,-1)) body=body[key]??=Object.create(null);
  body[keys.at(-1)]=value;
}
export function field(data,path) {
  return path?.split('.').reduce((v,key)=>v!=null && Object.hasOwn(v,key) ? v[key] : undefined,data);
}

export function usesMode(s) {
  return s.protocol==='mode-video'||s.protocol==='custom'&&s.videoProtocolConfig?.mode===true;
}
export function videoMode(a,c) {
  const modes=c.modes?.length?c.modes:['text_to_video','image_to_video','first_last_frame','omni'];
  const pinned=a.first_frame||a.last_frame;
  const mixed=a.videos?.length||a.reference_audio?.length||a.voices?.length||a.source_video;
  let mode='text_to_video';
  if (pinned) {
    if (!a.first_frame) throw Error('This mode requires a first frame with the last frame.');
    if (mixed||a.images?.length) throw Error('Do not combine pinned frames with reference media.');
    mode=c.frameInput&&!a.last_frame&&modes.includes('image_to_video')?'image_to_video':'first_last_frame';
  } else if (mixed) mode='omni';
  else if (a.images?.length) mode=c.frameInput||!modes.includes('image_to_video')?'omni':'image_to_video';
  if (!modes.includes(mode)) throw Error(`Unsupported video mode: ${mode}.`);
  return mode;
}

function mapBody(protocol,mapping,values) {
  const body=Object.create(null),content=[],frames=[];
  function media(role,ref,time) {
    if (!ref.url) throw Error('Map voices separately to send preset voice IDs.');
    if (protocol==='happywan') {content.push({type:role,url:ref.url});return;}
    const type=role==='reference_audio'?'audio_url':role==='reference_video'?'video_url':'image_url';
    const item={type,[type]:ref};
    if (protocol==='unified-video') {
      if (role==='first_frame'||role==='last_frame') frames.push({...item,frame_type:role});
      else content.push(item);
    } else content.push({...item,role,...(time!==undefined&&{timestamp_s:time})});
  }
  // Explicit custom fields take precedence. The content array carries only unmapped roles.
  for (const [key,value] of Object.entries(values)) {
    if (value===undefined) continue;
    if (mapping[key]) put(body,mapping[key],value);
    else if (!mapping.content) throw Error(`Missing video request mapping for ${key}.`);
    else if (key==='prompt') content.push({type:'text',text:value});
    else if (key==='first_frame'||key==='last_frame') media(key,value);
    else if (key==='images') for (const ref of value) media('reference_image',ref);
    else if (key==='videos') for (const ref of value) media('reference_video',ref);
    else if (key==='keyframes') for (const frame of value) media('keyframe',frame.image,frame.timestamp_s);
    else if (key==='voices'||key==='reference_audio') for (const ref of value) media('reference_audio',ref);
    else throw Error(`Missing video request mapping for ${key}.`);
  }
  if (content.length) put(body,mapping.content,content);
  if (frames.length) body.frame_images=frames;
  if (protocol==='happywan') (body.parameters??={}).reference_task_type=values.images||values.voices||values.reference_audio||values.videos?'reference':'auto';
  if (protocol==='prediction-video'&&values.shots) body.multi_shot=true;
  return body;
}

export function mediaUrl(value) {
  if (typeof value!=='string'||!/^https:\/\//i.test(value)||!URL.canParse(value)) throw Error('Expected an authorized HTTPS media URL.');
  const url=new URL(value);
  if (url.username||url.password||url.hash) throw Error('Expected an authorized HTTPS media URL.');
  return url.href;
}

async function publicUpload(s,data,type,signal) {
  const base=new URL(s.url);
  if (base.protocol!=='https:'||base.username||base.password||base.search||base.hash) throw Error('Public uploads require a clean HTTPS provider connection.');
  const target=new URL('/api/v1/uploads',base.origin);
  const form=new FormData(), ext=type.split('/')[1].replace('mpeg','mp3').replace('quicktime','mov');
  form.append('file',new Blob([data],{type}),'media.'+ext);
  const bounded=AbortSignal.any([signal,AbortSignal.timeout(90000)]);
  let reply,payload;
  try {
    reply=await fetch(target.href,{method:'POST',headers:auth(s.apiKey,s.auth),body:form,redirect:'error',credentials:'omit',signal:bounded});
    const bytes=await readBoundedBytes(reply.body??[],64*1024,bounded,'Media upload response');
    payload=JSON.parse(bytes.toString('utf8'));
  } catch (error) {
    signal.throwIfAborted();
    const code=error.cause?.code;
    const reason=bounded.aborted?'timeout':reply?`HTTP ${reply.status}, unreadable JSON`:/^[A-Z_]{2,40}$/.test(code)?code:'network error or redirect';
    throw Error(`Public media upload failed: ${reason}.`);
  }
  const url=payload?.url??payload?.data?.url;
  if (!reply.ok||!url) throw Error(`Public media upload failed: HTTP ${reply.status}${reply.ok?', missing URL':''}. ${providerIssue(payload,s.apiKey,true)}`.trim());
  try { return mediaUrl(url); } catch {
    throw Error(`Public media upload failed: ${/^http:\/\//i.test(url)?'HTTP instead of HTTPS':'invalid media URL'}.`);
  }
}

export async function videoBody(s,a,mapping,voices,attachments,signal) {
  const publicMode=usesMode(s),raw=s.protocol==='prediction-video'||publicMode;
  const values={model:s.modelId,prompt:a.prompt||undefined,duration:a.duration,resolution:a.resolution,aspect_ratio:a.aspect_ratio,audio:a.audio,
    seed:a.seed,negative_prompt:a.negative_prompt,fps:a.fps,shots:a.shots};
  if (a.shots?.length) values.duration??=a.shots.reduce((sum,shot)=>sum+shot.duration,0);
  const mode=publicMode?videoMode(a,s.capabilities):null;
  if (s.protocol==='minimax') {
    values.duration??=5;
    values.resolution??='768P';
    if (!a.first_frame && !a.last_frame && !a.images?.length && !a.videos?.length) values.aspect_ratio??='16:9';
  }
  if (publicMode) {
    if (mapping.aspect_ratio) values.aspect_ratio??=s.defaults?.aspect_ratio||s.capabilities.ratios?.[0]||'16:9';
    if (mapping.duration) values.duration??=s.defaults?.duration??Math.max(s.capabilities.minDuration||1,Math.min(s.capabilities.maxDuration||15,5));
    if (mapping.resolution) values.resolution??=s.defaults?.resolution??s.capabilities.resolutions?.[0];
  }
  const queued=[];
  let remaining=128*1024*1024;
  async function encode(ref,kind='image') {
    signal.throwIfAborted();
    let url;
    if (typeof ref==='string') url=mediaUrl(ref);
    else {
      const type=ref?.mediaType;
      if (kind==='image'&&!['image/jpeg','image/webp','image/png'].includes(type)) throw Error('Video inputs must be JPEG, WebP or PNG.');
      if (!type?.startsWith(kind+'/')||!/^\w+\/[\w.+-]+$/.test(type)) throw Error(`Expected a ${kind} input.`);
      const needsUpload=publicMode||s.protocol==='prediction-video'&&kind!=='image';
      const data=ref.data??(kind==='image'?(await attachments.readImage(ref,signal)).data:await readBoundedBytes(attachments.readFileStream(ref,signal),remaining,signal,'Video input'));
      remaining-=data.byteLength;
      if (!data.byteLength||remaining<0 || (s.protocol==='minimax'||s.protocol==='happywan') && data.byteLength>30*1024*1024) throw Error('Video inputs exceed the request byte limit.');
      if (needsUpload) {
        // Defer uploads until every local input, mapping and extension has passed validation.
        const placeholder='upload:'+queued.length;
        queued.push({data,type,placeholder});
        url=placeholder;
      } else url=`data:${type};base64,${Buffer.from(data).toString('base64')}`;
    }
    return raw?url:{url};
  }
  if (publicMode && a.first_frame) {
    values.images=[await encode(a.first_frame)];
    if (a.last_frame) values.images.push(await encode(a.last_frame));
  } else {
    if (a.first_frame) values.first_frame=await encode(a.first_frame);
    if (a.last_frame) values.last_frame=await encode(a.last_frame);
  }
  for (const [key,kind] of [['images','image'],['videos','video'],['reference_audio','audio']]) {
    if (!a[key]?.length) continue;
    values[key]=[];
    for (const ref of a[key]) values[key].push(await encode(ref,kind));
  }
  if (a.source_video) values.source_video=await encode(a.source_video,'video');
  if (a.keyframes?.length) {
    values.keyframes=[];
    for (const {image,timestamp_s} of a.keyframes) {
      const time=s.protocol==='grok-video'?Math.round(timestamp_s*3)/3:timestamp_s;
      values.keyframes.push({image:await encode(image),timestamp_s:time});
    }
    values.keyframes.sort((a,b)=>a.timestamp_s-b.timestamp_s);
  }
  if (voices.length) values.voices=voices;
  const build=()=>{
    const body=mapBody(s.protocol,mapping,values);
    if (publicMode) body.mode=mode;
    if (s.extensions?.length) applyExtensions(body,s,a);
    return body;
  };
  let body=build();
  if (queued.length) {
    const uploaded=new Map();
    for (const {data,type,placeholder} of queued) uploaded.set(placeholder,publicMode?await publicUpload(s,data,type,signal):
      mediaUrl(await uploadPredictionMedia(s,{data,mediaType:type},signal,auth(s.apiKey,s.auth))));
    for (const key of ['images','videos','reference_audio']) if (values[key]) values[key]=values[key].map(v=>uploaded.get(v)??v);
    if (values.source_video) values.source_video=uploaded.get(values.source_video)??values.source_video;
    body=build();
  }
  const serialized=JSON.stringify(body);
  if (s.protocol==='minimax' && Buffer.byteLength(serialized)>64*1024*1024) throw Error('MiniMax video request exceeds 64 MiB.');
  return serialized;
}
