import {validateVideo} from '../providers/video.mjs';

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
  return values;
}
export function mediaParameters(s) {
  const c=s.capabilities, video=s.protocol==='grok-video', gpt=s.protocol==='openai';
  const p={prompt:{type:'string',...(!video && s.protocol!=='gemini' && {required:true}),description:'Desired content or changes.'}};
  if (c.maxImages) p.images={type:'array',items:{type:'string'},description:`Ordered input images (up to ${c.maxImages}).`};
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
  if (c.firstFrame) p.first_frame={type:'string',description:'Image that starts the video.'};
  if (c.lastFrame) p.last_frame={type:'string',description:'Image that ends the video.'};
  if (c.maxKeyframes) p.keyframes={type:'array',items:{type:'object',additionalProperties:false,properties:{image:{type:'string',required:true},timestamp_s:{type:'number',required:true,description:'Interior time in seconds, in thirds.'}}},description:`Images pinned to specific times (up to ${c.maxKeyframes}).`};
  if (c.audio) p.audio={type:'boolean',description:'Generate an audio track.'};
  if (c.maxVoices) p.voices={type:'array',items:{type:'string'},description:`Speaker voice IDs${c.customVoices?' or authorized HTTPS audio URLs':''} (up to ${c.maxVoices}).`};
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
  if (s.legacy && (type==='gif'||args.images?.length)) delete defaults.resolution;
  if (type==='gif' || type==='svg') delete defaults.count;
  if (args.first_frame || args.task==='upscale' || args.images?.length || /^\d+x\d+$/.test(args.resolution??defaults.resolution)) delete defaults.aspect_ratio;
  if (s.protocol==='gemini' && (args.mask || args.task==='upscale' && defaults.resolution==='1K')) delete defaults.resolution;
  if (type==='gif') delete defaults.background;
  if (args.aspect_ratio && defaults.resolution==='auto') delete defaults.resolution;
  if (args.task==='upscale' || args.task==='layers' || type==='svg') {
    delete defaults.background;
    delete defaults.format;
    delete defaults.complexity;
  }
  const a={...defaults,...args,type,images:args.images===undefined ? [] : structuredClone(args.images)};
  if (!Array.isArray(a.images) || a.images.length>(c.maxImages||0)) throw Error('Invalid input image count.');
  for (const [key,field] of Object.entries(fields)) {
    if (a[key]!==undefined && field.enum && !field.enum.includes(a[key])) throw Error(`Invalid ${key}.`);
  }
  if (s.protocol==='openai') {
    if (typeof a.resolution==='string' && /^\d+$/.test(a.resolution)) a.resolution=Number(a.resolution);
    if (a.resolution!==undefined && !(Number.isSafeInteger(a.resolution)&&a.resolution>0) && !/^(?:auto|[1-9]\d*x[1-9]\d*)$/.test(a.resolution)) throw Error('Invalid resolution.');
    if (a.aspect_ratio!==undefined && !/^[1-9]\d*:[1-9]\d*$/.test(a.aspect_ratio)) throw Error('Expected a positive W:H aspect ratio.');
  }
  if (!c.customSize && a.resolution!==undefined && !c.resolutions?.includes(a.resolution)) throw Error('Unsupported resolution.');
  if (type==='video') validateVideo(a,c);
  else {
    if (!a.prompt?.trim() && !(s.protocol==='gemini' && (a.task || type==='svg'))) throw Error('A prompt is required.');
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
