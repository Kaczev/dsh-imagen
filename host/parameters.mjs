import {validateVideo} from '../providers/video.mjs';
import {extensionValues} from '../providers/capabilities.mjs';

const descriptions = {
  quality:'Rendering quality.',complexity:'Planning effort before rendering.',background:'Background mode.',
  format:'Raster image format.',task:'Image processing operation.',
};
function integerRange(min,max,description) {
  const short = max-min<=30;
  return {type:'integer',...(short && {enum:Array.from({length:max-min+1},(_,i)=>min+i)}),description:short?description:`${description} ${min}–${max}.`};
}
function mediaDefaults(s) {
  const values = {...s.defaults};
  if (s.resolution!==undefined) values.resolution=s.resolution;
  if (s.outputTypes.length>1) values.type=s.outputTypes[0];
  if (s.capabilities.maxCount>1 && !s.legacy) values.count??=1;
  if (values.fps!==undefined) values.fps=Number(values.fps);
  return values;
}
export function mediaParameters(s) {
  const c=s.capabilities, video=c.outputTypes.includes('video'), gpt=s.protocol==='openai';
  const required=c.promptRequired??((!video && s.protocol!=='gemini')||s.protocol==='minimax');
  const p={prompt:{type:'string',...(required && {required:true}),description:'Desired content or changes.'}};
  if (c.negativePrompt) p.negative_prompt={type:'string',description:'Content to avoid.'};
  if (c.seed) p.seed={type:'integer',description:'Random seed.'};
  if (c.strength) p.strength={type:'number',description:'Degree of change from the source image.'};
  if (c.maxImages) p.images={type:'array',items:{type:'string'},...(c.requireImages&&{required:true}),description:`${video?'Reference images without fixed timing':'Ordered input images'} (up to ${c.maxImages}).`};
  if (c.outputTypes.length>1) p.type={type:'string',enum:c.outputTypes,description:'Output type.'};
  if (c.maxCount>1) p.count=integerRange(1,c.maxCount,'Number of outputs.');
  if (c.customSize || c.resolutions?.length) {
    const tiers=c.resolutions??[];
    if (gpt && c.customSize) p.resolution={oneOf:[{type:'integer'},{type:'string'}],description:'Output resolution: short edge in pixels, WIDTHxHEIGHT or auto.'};
    else if (c.customSize) p.resolution={type:'string',description:`Output resolution: ${[...tiers,'WIDTHxHEIGHT'].join(', ')}.`};
    else {
      const options=['number','string'].map(t=>({type:t==='number'?'integer':t,enum:tiers.filter(v=>typeof v===t)})).filter(item=>item.enum.length);
      p.resolution={...(options.length===1 ? options[0] : {oneOf:options}),description:'Output resolution.'};
    }
  }
  if (c.customRatio || c.ratios?.length) p.aspect_ratio={type:'string',...(!c.customRatio && {enum:c.ratios}),description:'Width-to-height ratio.'};
  for (const [key,description] of Object.entries(descriptions)) if (c[key]?.length) p[key]={type:'string',enum:c[key],description};
  if (c.mask) p.mask={type:'string',description:'Mask defining the editable region.'};
  if (c.markup) p.markup={type:'string',description:'Annotation overlay guiding the edit.'};
  if (c.compression) p.compression=integerRange(0,100,'Output compression level.');
  if (c.maxFrames) p.frame_count=integerRange(2,c.maxFrames,'Number of GIF frames.');
  if (c.maxFrameDuration) p.frame_duration=integerRange(c.minFrameDuration||1,c.maxFrameDuration,'GIF frame delay in milliseconds.');
  if (c.maxDuration) p.duration=integerRange(c.minDuration||1,c.maxDuration,'Video duration in seconds.');
  if (c.firstFrame) p.first_frame={type:'string',...(c.requireFirstFrame&&{required:true}),description:'Image that starts the video.'};
  if (c.lastFrame) p.last_frame={type:'string',...(c.requireLastFrame&&{required:true}),description:'Image that ends the video.'};
  if (c.maxKeyframes) p.keyframes={type:'array',items:{type:'object',additionalProperties:false,properties:{image:{type:'string',required:true},timestamp_s:{type:'number',required:true,description:s.protocol==='grok-video'?'Interior time in seconds, in thirds.':'Interior time in seconds.'}}},description:`Images pinned to specific times (up to ${c.maxKeyframes}).`};
  if (c.audio) p.audio={type:'boolean',description:'Generate an audio track.'};
  if (c.maxVideos) p.videos={type:'array',items:{type:'string'},description:`Reference videos (up to ${c.maxVideos}).`};
  if (c.maxReferenceAudio) p.reference_audio={type:'array',items:{type:'string'},description:`Reference audio clips (up to ${c.maxReferenceAudio}).`};
  if (c.sourceVideo) p.source_video={type:'string',description:'Video to modify or extend.'};
  if (c.fps?.length) p.fps={type:'integer',enum:c.fps.map(Number),description:'Output frames per second.'};
  if (c.maxShots) p.shots={type:'array',items:{type:'object',additionalProperties:false,properties:{
    prompt:{type:'string',required:true,description:'Shot content.'},duration:{type:'number',required:true,description:'Shot duration in seconds.'},
  }},description:`Ordered shots with individual prompts and durations (up to ${c.maxShots}).`};
  if (c.maxVoices) p.voices={type:'array',items:{type:'string'},description:s.protocol==='grok-video'||s.videoProtocolConfig?.request?.voices ? `Speaker voice IDs${c.customVoices?' or authorized HTTPS audio URLs':''} (up to ${c.maxVoices}).` : `Authorized reference audio URLs over HTTPS (up to ${c.maxVoices}).`};
  for (const {name,type,description,enum:options,default:value,min,max} of s.extensions??[]) {
    const limits=[min!==undefined&&`Min ${min}.`,max!==undefined&&`Max ${max}.`].filter(Boolean);
    p[name]={type,description:[description,...limits].join(' '),...(options&&{enum:options}),...(value!==undefined&&{default:value})};
  }
  for (const [key,v] of Object.entries(mediaDefaults(s))) {
    if (!p[key] || s.legacy && c.outputTypes.includes('gif') && ['resolution','count'].includes(key)) continue;
    p[key].default=v;
  }
  return p;
}

// Schema defaults are annotations in DSH. Resolve them again at dispatch,
// without assigning the result to the model or the session selection.
export function prepareMedia(s,args,fields) {
  const c=s.capabilities, type=args.type??c.outputTypes[0];
  if (!c.outputTypes.includes(type)) throw Error('Unsupported output type.');
  const defaults=mediaDefaults(s);
  if (type!=='image') delete defaults.format;
  if (s.legacy && args.images?.length) delete defaults.resolution;
  if (type==='gif' || type==='svg') delete defaults.count;
  if (args.first_frame || args.last_frame || args.task==='upscale' || args.images?.length || /^\d+x\d+$/.test(args.resolution??defaults.resolution)) delete defaults.aspect_ratio;
  if (s.protocol==='gemini' && (args.mask || args.task==='upscale' && defaults.resolution==='1K')) delete defaults.resolution;
  if (type==='gif') {
    // A default ratio would turn even an explicit auto size into fixed pixels.
    delete defaults.aspect_ratio;
    if (!args.aspect_ratio) delete defaults.resolution;
    delete defaults.background;
  }
  if (args.aspect_ratio && defaults.resolution==='auto') delete defaults.resolution;
  if (args.task==='upscale' || args.task==='layers' || type==='svg') {
    delete defaults.background;
    delete defaults.format;
    delete defaults.complexity;
  }
  const a={...defaults,...args,...extensionValues(s,args),type,images:args.images===undefined ? [] : structuredClone(args.images)};
  if (a.seed!==undefined&&!Number.isSafeInteger(a.seed)) throw Error('Invalid seed.');
  if (a.negative_prompt!==undefined&&typeof a.negative_prompt!=='string') throw Error('Invalid negative prompt.');
  if (a.strength!==undefined&&(!Number.isFinite(a.strength)||a.strength<0||a.strength>1||!a.images?.length)) throw Error('Strength requires an input image and a value from 0 to 1.');
  if (a.shots!==undefined) {
    if (!Array.isArray(a.shots)||!a.shots.length||a.shots.length>(c.maxShots||0)) throw Error('Invalid shot count.');
    let total=0;
    for (const shot of a.shots) {
      if (typeof shot?.prompt!=='string'||!shot.prompt.trim()||!Number.isFinite(shot.duration)||shot.duration<=0||Object.keys(shot).some(k=>k!=='prompt'&&k!=='duration')) throw Error('Each shot requires a prompt and positive duration.');
      total+=shot.duration;
    }
    if (args.duration!==undefined&&Math.abs(total-args.duration)>1e-8) throw Error('Shot durations must add up to the video duration.');
    a.duration=args.duration??(Math.abs(total-Math.round(total))<1e-8?Math.round(total):total);
  }
  for (const [key,limit] of [['videos',c.maxVideos],['reference_audio',c.maxReferenceAudio]]) {
    if (a[key]!==undefined&&(!Array.isArray(a[key])||a[key].length>(limit||0))) throw Error(`Invalid ${key} count.`);
  }
  if (!Array.isArray(a.images) || a.images.length>(c.maxImages||0)||c.requireImages&&!a.images.length) throw Error('Invalid input image count.');
  for (const [key,field] of Object.entries(fields)) {
    if (a[key]!==undefined && field.enum && !field.enum.includes(a[key])) throw Error(`Invalid ${key}.`);
  }
  if (s.protocol==='openai') {
    if (typeof a.resolution==='string' && /^\d+$/.test(a.resolution)) a.resolution=Number(a.resolution);
    if (a.resolution!==undefined && !(Number.isSafeInteger(a.resolution)&&a.resolution>0) && !/^(?:auto|[1-9]\d*x[1-9]\d*)$/.test(a.resolution)) throw Error('Invalid resolution.');
    if (a.aspect_ratio!==undefined && !/^[1-9]\d*:[1-9]\d*$/.test(a.aspect_ratio)) throw Error('Expected a positive W:H aspect ratio.');
  }
  if (!c.customSize && a.resolution!==undefined && !c.resolutions?.includes(a.resolution)) throw Error('Unsupported resolution.');
  if (type==='video') validateVideo(a,c,s.protocol,s);
  else {
    if (!a.prompt?.trim() && !(s.protocol==='gemini' && (a.task || type==='svg')) && !(c.promptRequired===false && a.images.length)) throw Error('A prompt is required.');
    a.count??=1;
    if (!Number.isSafeInteger(a.count)||a.count<1||a.count>(c.maxCount||1)) throw Error('Invalid output count.');
  }
  return a;
}

export async function resolveMediaInputs(spec,resolve) {
  const slots=spec.images.map((_,i)=>[spec.images,i]);
  for (const key of ['first_frame','last_frame','mask','markup']) if (spec[key]!==undefined) slots.push([spec,key]);
  if (spec.keyframes) {
    spec.keyframes=spec.keyframes.map(frame=>({...frame}));
    for (const frame of spec.keyframes) slots.push([frame,'image']);
  }
  if (!slots.length) return;
  const values=slots.map(([obj,key])=>obj[key]);
  if (values.some(v=>typeof v!=='string'||!v.trim())) throw Error('Expected image references.');
  const unique=[...new Set(values)];
  const refs=await resolve(unique);
  const byValue=new Map(unique.map((v,i)=>[v,refs[i]]));
  slots.forEach(([obj,key],i)=>{obj[key]=byValue.get(values[i]);});
}
