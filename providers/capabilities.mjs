// Shared verbatim with the settings client. Protocols own wire constraints;
// profiles are editable data, not a list of supported model identifiers.
const mediaRatios = ['1:1','4:3','3:4','3:2','2:3','16:9','9:16','21:9'];
const basicCaps = {outputTypes:['image'],resolutions:[1024],ratios:mediaRatios,customSize:true,customRatio:true,maxCount:4,maxImages:16};
const grokCaps = {outputTypes:['image'],resolutions:['1k','1.5k','2k'],ratios:[...mediaRatios,'9:19.5','19.5:9','9:20','20:9','1:2','2:1','5:2','auto'],quality:['low','medium'],maxCount:10,maxImages:5,async:true};
const backgroundModes = ['auto','opaque','transparent'];
const videoCaps = {outputTypes:['video'],resolutions:['480p','720p','1080p'],referenceResolutions:['480p','720p'],ratios:[...mediaRatios,'5:2'],
  maxImages:14,minDuration:1,maxDuration:15,firstFrame:true,lastFrame:true,maxKeyframes:4,audio:true,maxVoices:3,customVoices:false};
const videoMapping = {
  submit:{method:'POST',path:'/videos/generations'},poll:{method:'GET',path:'/videos/{task_id}'},
  request:{model:'model',prompt:'prompt',duration:'duration',resolution:'resolution',aspect_ratio:'aspect_ratio',audio:'generate_audio',first_frame:'image',last_frame:'last_frame',images:'reference_images'},
  response:{id:'request_id',status:'status',url:'video.url',progress:'progress',moderated:'respect_moderation',successValue:'done',failedValues:['failed'],pendingValues:['pending']},
};
const imageMapping={submit:{method:'POST',path:'/images/generations'},
  request:{model:'model',prompt:'prompt',images:'images',resolution:'resolution',aspect_ratio:'aspect_ratio',count:'n'},response:{url:'data.0.url'}};
const extraVideoFields=['content','keyframes','voices','videos','reference_audio','source_video','shots','fps','seed','negative_prompt'];
const extraImageFields=['negative_prompt','seed','strength','format','quality','mask','background'];
const mappedProtocols=['mode-video','custom','custom-image','prediction-video','prediction-image','unified-video','unified-image'];
const videoModes=['text_to_video','image_to_video','first_last_frame','omni'];
const unsafeField=/^(?:__proto__|constructor|prototype|toString|valueOf|hasOwnProperty|api_?key|authorization|headers|token|callback_?url|webhook|credentials|billing_hold_id)$/i;
function fieldPath(path) {
  if (typeof path!=='string'||path.length>128||!/^[\w-]+(?:\.[\w-]+){0,7}$/.test(path)||path.split('.').some(k=>unsafeField.test(k))) throw Error('Invalid custom video field path.');
  return path;
}
function overlapping(a,b){return a===b||a.startsWith(b+'.')||b.startsWith(a+'.');}
export function normalizeVideoMapping(mapping) {return normalizeMapping(mapping,false);}
export function normalizeImageMapping(mapping) {return normalizeMapping(mapping,true);}
function normalizeMapping(mapping,image) {
  const {submit,poll,request,response}=mapping??{};
  function route(spec,query) {
    const {method,path}=spec??{};
    const placeholder='{task_id}';
    if (!(query?['GET','POST']:['POST','PUT','PATCH']).includes(method) || typeof path!=='string' || path.length>256 ||
        !/^\/[\w-][\w./{}-]*$/.test(path) || path.includes('..') || /[{}]/.test(query?path.replace(placeholder,''):path) || query&&!path.includes(placeholder)) throw Error('Invalid custom video method or path.');
    return {method,path};
  }
  const inputs={},outputs={};
  const mode=!image && mapping?.mode===true;
  const allowed=image?imageMapping:videoMapping;
  for (const [key,path] of Object.entries(request??{})) {
    if (!Object.hasOwn(allowed.request,key)&&!(image?extraImageFields:extraVideoFields).includes(key)) throw Error('Invalid custom video input.');
    const target=fieldPath(path);
    if (Object.values(inputs).some(p=>overlapping(p,target))||mode&&overlapping(target,'mode')) throw Error('Overlapping custom video inputs.');
    inputs[key]=target;
  }
  if (!inputs.model||!(inputs.prompt||inputs.content)) throw Error('Map the model and prompt or content.');
  if (image&&!poll) return {submit:route(submit,false),request:inputs,response:{url:fieldPath(response?.url)}};
  for (const key of ['id','status','url','progress','moderated']) {
    if (['progress','moderated'].includes(key)&&response?.[key]==null) continue;
    outputs[key]=fieldPath(response?.[key]);
  }
  const states=new Set();
  function state(v) {
    if (typeof v!=='string'||!v.trim()||v.length>64||states.has(v.toLowerCase())) throw Error('Invalid custom video status.');
    states.add(v.toLowerCase());return v;
  }
  outputs.successValue=state(response.successValue);
  for (const key of ['pendingValues','failedValues']) {
    const list=response[key];
    if (!Array.isArray(list)||!list.length||list.length>16) throw Error('Invalid custom video status list.');
    outputs[key]=list.map(state);
  }
  return {submit:route(submit,false),poll:route(poll,true),request:inputs,response:outputs,...(mode&&{mode:true})};
}
const reservedInputs=new Set([...Object.keys(videoMapping.request),...Object.keys(imageMapping.request),...extraVideoFields,...extraImageFields,
  'type','mode','task','markup','compression','complexity','lora_trigger_word','graph','workflow','model_id','ratio','size','n','sound','generate_audio','output_format',
  'input_references','frame_images','last_image','end_image','image','video','video_url','multi_prompt','multi_shot','enable_sync_mode','async','response_format','parameters']);
function checkedValue(d,value) {
  const valid=d.type==='integer'?Number.isSafeInteger(value):d.type==='number'?Number.isFinite(value):typeof value===d.type;
  if (!valid||typeof value==='string'&&value.length>4096||value<d.min||value>d.max||d.enum&&!d.enum.includes(value)) throw Error(`Invalid value for ${d.name}.`);
  return value;
}
function normalizeExtensions(list=[],mapping) {
  if(!Array.isArray(list)||list.length>24)throw Error('Expected up to 24 additional fields.');
  const paths=Object.values(mapping?.request??{}),names=new Set();
  return list.map(row=>{
    const {name,type,description}=row??{};
    if(typeof name!=='string'||!/^[a-z][a-z\d_]{0,47}$/.test(name)||reservedInputs.has(name)||names.has(name)||unsafeField.test(name)||!['string','integer','boolean','number'].includes(type))throw Error('Invalid or duplicate additional field.');
    if(typeof description!=='string'||!description.trim()||description.length>180||/[\x00-\x1f]/.test(description))throw Error(`Invalid description for ${name}.`);
    const path=fieldPath(row.path??name);
    if(reservedInputs.has(path.split('.')[0])||paths.some(p=>overlapping(p,path))||path.split('.').some(p=>!/^\w/.test(p)||/^\d/.test(p)))throw Error(`Conflicting path for ${name}.`);
    const d={name,type,path,description:description.trim()};
    for(const key of ['min','max'])if(row[key]!==undefined){
      if(!['integer','number'].includes(type))throw Error(`Unexpected bound for ${name}.`);
      d[key]=checkedValue(d,row[key]);
    }
    if(row.enum!==undefined){
      if(!Array.isArray(row.enum)||!row.enum.length||row.enum.length>64||new Set(row.enum).size!==row.enum.length)throw Error(`Invalid options for ${name}.`);
      d.enum=row.enum.map(v=>checkedValue(d,v));
    }
    if(row.default!==undefined)d.default=checkedValue(d,row.default);
    names.add(name);paths.push(path);return d;
  });
}
export function extensionValues(s,args) {
  const out={};
  for(const d of normalizeExtensions(s.extensions,s.videoProtocolConfig??s.imageProtocolConfig)){
    const value=Object.hasOwn(args,d.name)?args[d.name]:d.default;
    if(value!==undefined)out[d.name]=checkedValue(d,value);
  }
  return out;
}
export function applyExtensions(body,s,args){
  const values=extensionValues(s,args);
  for(const d of s.extensions??[]){
    if(!Object.hasOwn(values,d.name))continue;
    const parts=(d.path??d.name).split('.'),key=parts.pop();let node=body;
    for(const part of parts){
      if(!Object.hasOwn(node,part))node[part]={};
      node=node[part];
      if(!node||typeof node!=='object'||Array.isArray(node))throw Error(`Conflicting path for ${d.name}.`);
    }
    if(Object.hasOwn(node,key))throw Error(`Conflicting path for ${d.name}.`);
    node[key]=values[d.name];
  }
  return body;
}
const roleCaps={outputTypes:['video'],firstFrame:true,lastFrame:true,maxImages:9,ratios:['16:9','9:16','1:1','4:3','3:4','21:9'],minDuration:4,maxDuration:15};
const referenceCaps={maxVideos:3,maxReferenceAudio:3};
const videoExtras={sourceVideo:false,maxShots:0,negativePrompt:false,seed:false,fps:[],promptRequired:false};
const imageExtras={outputTypes:['image'],maxCount:1,maxImages:0,resolutions:[],ratios:[],format:['png','jpeg','webp'],seed:false,negativePrompt:false,strength:false};
const modeCaps={...roleCaps,...referenceCaps,modes:videoModes,minDuration:1,resolutions:['768p','1080p'],audio:false,promptRequired:true,frameInput:false,maxReferences:12,maxPromptLength:7000};
export const PROFILES = {
  basic:{protocol:'openai',capabilities:basicCaps,defaults:{count:1}},
  gpt:{protocol:'openai',capabilities:{...basicCaps,outputTypes:['image','gif','svg'],resolutions:[1024,1536,2048],maxCount:10,
    quality:['low','medium','high','xhigh','max'],complexity:['low','medium','high'],background:backgroundModes,format:['png','jpeg','webp'],
    compression:true,mask:true,markup:true,maxFrames:16,minFrameDuration:20,maxFrameDuration:2000},defaults:{count:1}},
  gemini:{protocol:'gemini',capabilities:{outputTypes:['image','svg'],resolutions:['1K','2K','4K','8K'],customSize:true,
    ratios:['1:8','1:4','1:1','2:3','3:2','3:4','4:3','4:5','5:4','9:16','16:9','21:9','4:1','8:1'],maxCount:1,maxImages:14,
    task:['upscale','layers'],mask:true,background:backgroundModes,complexity:['minimal','medium','high'],format:['png','jpeg'],compression:true},defaults:{}},
  grok:{protocol:'grok-image',capabilities:grokCaps,defaults:{count:1}},
  quality:{protocol:'grok-image',capabilities:{...grokCaps,quality:['low']},defaults:{count:1,quality:'low'}},
  video:{protocol:'grok-video',capabilities:videoCaps,defaults:{}},
  seedance:{protocol:'seedance',capabilities:{...roleCaps,...referenceCaps,resolutions:['480p','720p','1080p'],audio:true,maxVoices:3,customVoices:true},defaults:{resolution:'720p'}},
  minimax:{protocol:'minimax',capabilities:{...roleCaps,...referenceCaps,resolutions:['768P','2K'],audio:true,maxVoices:3,customVoices:true},defaults:{duration:5}},
  happywan:{protocol:'happywan',capabilities:{...roleCaps,resolutions:['480P','720P','1080P'],maxImages:50,minDuration:2,maxDuration:45,audio:true,maxVoices:10,customVoices:true},defaults:{resolution:'720P'}},
  custom:{protocol:'custom',capabilities:{...roleCaps,...videoExtras,maxVideos:0,maxReferenceAudio:0,resolutions:['720p','1080p'],minDuration:1,audio:true,maxKeyframes:0,maxVoices:0,customVoices:false},defaults:{},videoProtocolConfig:videoMapping},
  mode:{protocol:'mode-video',capabilities:modeCaps,defaults:{duration:5,aspect_ratio:'16:9',resolution:'768p'}},
  predictionVideo:{protocol:'prediction-video',capabilities:{...roleCaps,...videoExtras,maxVideos:0,maxReferenceAudio:0,maxImages:0,resolutions:['720p','1080p'],audio:false,requireFirstFrame:false,requireLastFrame:false},defaults:{duration:5}},
  predictionImage:{protocol:'prediction-image',capabilities:{...imageExtras,async:true,seed:true,inlineImages:false,requireImages:false,resolutions:['1k','2k','4k'],ratios:mediaRatios},defaults:{count:1}},
  unifiedVideo:{protocol:'unified-video',capabilities:{...roleCaps,...referenceCaps,resolutions:['720p','1080p'],audio:true,promptRequired:true},defaults:{duration:5}},
  unifiedImage:{protocol:'unified-image',capabilities:{...imageExtras,maxImages:14,maxCount:4,ratios:mediaRatios},defaults:{count:1}},
  customImage:{protocol:'custom-image',capabilities:{...imageExtras,maxImages:4,maxCount:4,quality:[],format:[],async:false,mask:false,background:backgroundModes},defaults:{count:1},imageProtocolConfig:imageMapping},
};
const mediaKnown = new Map([
  ['gpt-image-2.6','basic'],['gpt-image-2.6-flare','gpt'],['gpt-image-2.6-sunburst','gpt'],['gemini-nano-banana-3','gemini'],
  ['grok-imagine-image-2.0','grok'],['grok-imagine-image-quality','quality'],['grok-imagine-video-1.5','video'],
]);
const mediaProtocols = new Map([['openai','gpt'],['gemini','gemini'],['grok-image','grok'],['grok-video','video'],
  ['seedance','seedance'],['minimax','minimax'],['happywan','happywan'],['custom','custom'],['mode-video','mode'],['custom-image','customImage'],
  ['prediction-video','predictionVideo'],['prediction-image','predictionImage'],['unified-video','unifiedVideo'],['unified-image','unifiedImage']]);
export const mediaProtocolNames=[...mediaProtocols.keys()];
export function profileFor(id,protocol='openai') {
  if(protocol==='openai'||protocol==='mode-video'){
    if(id==='minimax-h3-time')return structuredClone(PROFILES.mode);
    if(/^(?:h?seedance|kling|magi)-[\d.]+(?:-[a-z]+)*-(?:time|token)$/.test(id))return profileFromCatalog(id,'mode-video',{});
  }
  if(protocol==='openai'||protocol.startsWith('prediction-')){
    if(/^google\/nano-banana[^/]*\/edit(?:-developer)?$/.test(id))return structuredClone({...PROFILES.predictionImage,capabilities:{...PROFILES.predictionImage.capabilities,maxImages:14,requireImages:true}});
    if(/^xai\/grok-imagine-image[^/]*\/edit$/.test(id))return structuredClone({...PROFILES.predictionImage,capabilities:{...PROFILES.predictionImage.capabilities,maxImages:5,requireImages:true,inlineImages:true}});
    if(id==='kwaivgi/kling-v3.0-pro/image-to-video')return structuredClone({...PROFILES.predictionVideo,capabilities:{...PROFILES.predictionVideo.capabilities,minDuration:3,maxShots:6,audio:true,requireFirstFrame:true,resolutions:[],ratios:[]}});
    if(id==='google/veo3.1-lite/start-end-frame-to-video')return structuredClone({...PROFILES.predictionVideo,capabilities:{...PROFILES.predictionVideo.capabilities,maxDuration:8,requireFirstFrame:true,requireLastFrame:true,ratios:[]},defaults:{duration:8}});
  }
  if(protocol==='openai'&&/^doubao-seedance-/.test(id))return structuredClone(PROFILES.seedance);
  if(protocol==='openai'&&/^minimax[-_/]h3/i.test(id))return structuredClone(PROFILES.minimax);
  return structuredClone(PROFILES[mediaKnown.get(id) ?? (protocol==='openai' ? 'basic' : mediaProtocols.get(protocol) ?? 'basic')]);
}
// List metadata may supply limits, never tool text, routes or consent.
export function profileFromCatalog(id,protocol='openai',record){
  if(!record||typeof record!=='object'||record.id&&record.id!==id||protocol!=='mode-video'&&!(protocol==='openai'&&Array.isArray(record.modes)&&record.modes.some(mode=>videoModes.includes(mode))))return profileFor(id,protocol);
  const profile=structuredClone(PROFILES.mode),c=profile.capabilities;
  const kling=id.startsWith('kling-'),magi=id==='magi-2-time';
  const clamp=(value,fallback,max)=>Number.isSafeInteger(value)&&value>=0&&value<=max?value:fallback;
  const list=(v,re,base)=>Array.isArray(v)&&v.length>0&&v.length<=64&&v.every(k=>typeof k==='string'&&re.test(k))?[...new Set(v)]:base;
  c.modes=list(record.modes,/^(text_to_video|first_last_frame|image_to_video|omni)$/,kling?videoModes.slice(0,3):magi?['text_to_video','omni']:videoModes);
  c.ratios=list(record.ratios,/^[1-9]\d{0,3}:[1-9]\d{0,3}$/,kling?['16:9','9:16','1:1']:c.ratios);
  c.resolutions=list(record.resolutions,/^\d{1,5}[pk]$/,id==='minimax-h3-time'?c.resolutions:magi?['1080p']:['720p','1080p']);
  c.minDuration=clamp(record.min_duration,id==='minimax-h3-time'?1:kling?3:4,600)||1;
  c.maxDuration=Math.max(c.minDuration,clamp(record.max_duration,15,600));
  c.firstFrame=c.lastFrame=c.modes.includes('first_last_frame');
  c.frameInput=kling||/^seedance-2\.0(-fast)?-time$/.test(id);
  c.maxImages=kling||!c.modes.some(m=>['image_to_video','omni'].includes(m))?0:clamp(record.max_images,9,128);
  c.maxVideos=c.modes.includes('omni')?clamp(record.max_videos,3,32):0;
  c.maxReferenceAudio=c.modes.includes('omni')?clamp(record.max_audios,3,32):0;
  c.audio=/^hseedance-|^seedance-2\.6-time$/.test(id)||magi;
  profile.defaults={duration:Math.max(c.minDuration,Math.min(c.maxDuration,5)),resolution:c.resolutions.includes(record.default_resolution)?record.default_resolution:c.resolutions[0],aspect_ratio:c.ratios[0]};
  return profile;
}
export function defaultResolution(tiers=[]) {
  return tiers.find(v=>String(v)==='1024') ?? tiers.find(v=>/^1k$/i.test(v)) ?? tiers.find(v=>/^480p$/i.test(v)) ?? tiers[0];
}
export function defaultRatio(ratios=[]) {
  return ratios.includes('1:1') ? '1:1' : ratios[0];
}
const mediaRatioPattern = /^(?:[1-9]\d*(?:\.\d+)?|0\.\d*[1-9]\d*):(?:[1-9]\d*(?:\.\d+)?|0\.\d*[1-9]\d*)$/;
export function normalizeProfile({protocol,capabilities,defaults={},videoProtocolConfig,imageProtocolConfig,routeVariant,extensions}) {
  const allowed = PROFILES[mediaProtocols.get(protocol)]?.capabilities;
  if (!allowed || !capabilities || typeof capabilities !== 'object' || Array.isArray(capabilities)) throw Error('Invalid media protocol or capabilities.');
  const c = {};
  for (const [key,sample] of Object.entries(allowed)) {
    const v = capabilities[key];
    if (v === undefined) continue;
    if (Array.isArray(sample)) {
      if (!Array.isArray(v) || v.length>128 || new Set(v).size!==v.length) throw Error(`Expected distinct ${key} options.`);
      for (const item of v) {
        if (key==='resolutions' && protocol==='openai' && Number.isSafeInteger(item) && item>0) continue;
        if (typeof item!=='string' || !/^[\w.:-]{1,64}$/.test(item)) throw Error(`Invalid ${key} option.`);
        if (['outputTypes','task','format','background'].includes(key) && !sample.includes(item)) throw Error(`Unsupported ${key} option: ${item}.`);
        if (key==='ratios' && item!=='auto' && !mediaRatioPattern.test(item)) throw Error('Invalid aspect ratio.');
        if (key==='resolutions' && protocol==='openai' && !/^(?:auto|[1-9]\d*(?:x[1-9]\d*)?)$/.test(item)) throw Error('Expected a pixel count or WIDTHxHEIGHT.');
      }
      c[key] = key==='quality' ? v.filter(value=>value!=='auto') : [...v];
    } else if (typeof sample==='boolean' && typeof v==='boolean') c[key]=v;
    else if (typeof sample==='number' && Number.isSafeInteger(v) && v>=0 && v<=1000000) c[key]=v;
    else throw Error(`Invalid capability: ${key}.`);
  }
  if (!c.outputTypes?.length) throw Error('Select at least one output type.');
  if(c.fps?.some(v=>!/^\d{1,3}$/.test(v)||!Number(v))||c.modes?.some(v=>!videoModes.includes(v))||c.maxShots>64||c.maxVideos>32||c.maxReferenceAudio>32)throw Error('Invalid media limits.');
  if(protocol==='mode-video'){
    c.promptRequired=true;
    if(!c.modes?.length||c.maxReferences===0||c.maxPromptLength===0)throw Error('Select a video mode and positive input limits.');
  }
  if(!c.firstFrame&&c.requireFirstFrame)c.requireFirstFrame=false;
  if(!c.lastFrame&&c.requireLastFrame)c.requireLastFrame=false;
  const extra={};
  if(protocol==='prediction-image')c.async=true;
  if(protocol==='custom-image'){
    const mapping=extra.imageProtocolConfig=normalizeImageMapping(imageProtocolConfig);
    const r=mapping.request;c.async=!!mapping.poll;
    for(const [key,input] of Object.entries({mask:'mask',strength:'strength',seed:'seed',negativePrompt:'negative_prompt'}))if(!r[input])c[key]=false;
    if(!r.images)c.maxImages=0;
    if(!r.count)c.maxCount=1;
    for(const [key,input] of Object.entries({resolutions:'resolution',ratios:'aspect_ratio',quality:'quality',format:'format',background:'background'}))if(!r[input])c[key]=[];
  }
  if(routeVariant && (protocol==='seedance'&&routeVariant==='ark'||protocol==='minimax'&&routeVariant==='minimax'))extra.routeVariant=routeVariant;
  if(mappedProtocols.includes(protocol)&&extensions!=null){
    const fields=normalizeExtensions(extensions,videoProtocolConfig??imageProtocolConfig);
    if(fields.length)extra.extensions=fields;
  }
  // Older presets could store an automatic tier as well as an automatic default.
  if (c.resolutions?.includes('auto')) {
    c.resolutions=c.resolutions.filter(v=>v!=='auto');
    if (!c.resolutions.length && protocol==='openai') c.resolutions=[1024];
    if (c.referenceResolutions) c.referenceResolutions=c.referenceResolutions.filter(v=>v!=='auto');
  }
  if (c.maxCount===0 || c.maxCount>100 || c.maxImages>128 || (protocol==='gemini' && c.maxCount>1)) throw Error('Invalid image count limit.');
  if (c.minDuration>c.maxDuration || c.minFrameDuration>c.maxFrameDuration || c.maxFrames===1 ||
    ['minDuration','maxDuration','maxFrames','minFrameDuration','maxFrameDuration'].some(key=>c[key]===0)) throw Error('Invalid media duration or frame range.');
  if (c.outputTypes.includes('video') && !c.audio) { c.maxVoices=0; c.customVoices=false; }
  if (['seedance','minimax','happywan'].includes(protocol) && !c.customVoices) c.maxVoices=0;
  if (protocol==='custom') {
    const {request,mode}=extra.videoProtocolConfig=normalizeVideoMapping(videoProtocolConfig);
    for(const [field,key] of [['seed','seed'],['negativePrompt','negative_prompt'],['sourceVideo','source_video']])if(!request[key])c[field]=false;
    if(!request.fps)c.fps=[];
    if(!request.shots)c.maxShots=0;
    if(!request.videos&&!request.content)c.maxVideos=0;
    if(!request.reference_audio&&!request.content)c.maxReferenceAudio=0;
    if (!request.resolution) c.resolutions=[];
    if (!request.aspect_ratio) c.ratios=[];
    if (!request.duration) {delete c.minDuration;delete c.maxDuration;}
    if (!request.audio) c.audio=false;
    if (!request.content) {
      if (!request.first_frame && !(mode&&request.images)) c.firstFrame=false;
      if (!request.last_frame && !(mode&&request.images)) c.lastFrame=false;
      if (!request.images) c.maxImages=0;
      if (!request.keyframes) c.maxKeyframes=0;
      if (!request.voices) c.maxVoices=0;
    }
    defaults={...defaults};
    for (const key of ['duration','resolution','aspect_ratio','audio']) if (!request[key]) delete defaults[key];
  }
  if (c.referenceResolutions?.some(v=>!c.resolutions?.includes(v))) throw Error('Reference resolutions must be supported video resolutions.');
  if (!c.maxImages) {
    for (const key of ['mask','markup','requireImages','inlineImages','strength']) if (key in c) c[key]=false;
    if (c.task) c.task=[];
  }
  if (c.maxDuration && !c.minDuration) c.minDuration=1;
  if (c.maxFrameDuration && !c.minFrameDuration) c.minFrameDuration=1;
  if (!c.outputTypes.includes('gif')) for (const key of ['maxFrames','minFrameDuration','maxFrameDuration']) delete c[key];
  if (!c.format?.some(v=>v==='jpeg'||v==='webp') && c.compression) c.compression=false;
  const clean = {};
  for (const key of ['quality','complexity','resolution','count','duration','audio','background','format','aspect_ratio']) {
    const v = defaults?.[key];
    if (v===undefined || v==='' || (key==='resolution'||key==='quality') && v==='auto') continue;
    const list = c[key==='resolution'?'resolutions':key==='aspect_ratio'?'ratios':key];
    const valid = Array.isArray(list) ? list.includes(v) : key==='count' ? Number.isSafeInteger(v)&&v>0&&v<=c.maxCount
      : key==='duration' ? Number.isSafeInteger(v)&&v>=(c.minDuration||1)&&v<=c.maxDuration : key==='audio'&&c.audio&&typeof v==='boolean';
    if (!valid) throw Error(`Invalid default for ${key}.`);
    clean[key]=v;
  }
  if (c.resolutions?.length) clean.resolution??=defaultResolution(c.resolutions);
  if (c.ratios?.length && !/^\d+x\d+$/.test(clean.resolution)) clean.aspect_ratio??=defaultRatio(c.ratios);
  if (clean.background==='transparent' && clean.format==='jpeg') throw Error('Transparent backgrounds require PNG or WebP.');
  if (/^\d+x\d+$/.test(clean.resolution) && clean.aspect_ratio) {
    const [w,h]=clean.resolution.split('x').map(Number);
    const [x,y]=clean.aspect_ratio.split(':').map(Number);
    if (protocol==='gemini' || w*y!==h*x) throw Error('Default resolution and aspect ratio conflict.');
  }
  return {protocol,capabilities:c,defaults:clean,...extra};
}
export function resolveProfile(model,protocol='openai') {
  if (model.capabilities) return normalizeProfile({...model,protocol:model.protocol||protocol});
  if (model.protocol) return normalizeProfile({...profileFor('',model.protocol),...model});
  const resolutions = model.resolutions ?? [1024];
  return normalizeProfile({protocol:'openai',capabilities:{...basicCaps,resolutions,ratios:model.ratios??mediaRatios,
    outputTypes:model.outputTypes??['image'],maxImages:model.supportsImages?16:0,
    ...(model.outputTypes?.includes('gif') && {maxFrames:16,minFrameDuration:20,maxFrameDuration:2000})},defaults:{resolution:resolutions[0],count:2}});
}
