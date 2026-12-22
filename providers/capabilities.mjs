// Shared verbatim with the settings client. Protocols own wire constraints;
// profiles are editable data, not a list of supported model identifiers.
const mediaRatios = ['1:1','4:3','3:4','3:2','2:3','16:9','9:16','21:9'];
const basicCaps = {outputTypes:['image'],resolutions:[1024],ratios:mediaRatios,customSize:true,customRatio:true,maxCount:4,maxImages:16};
const grokCaps = {outputTypes:['image'],resolutions:['1k','1.5k','2k'],ratios:[...mediaRatios,'9:19.5','19.5:9','9:20','20:9','1:2','2:1','5:2','auto'],quality:['low','medium'],maxCount:10,maxImages:5,async:true};
const backgroundModes = ['auto','opaque','transparent'];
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
  video:{protocol:'grok-video',capabilities:{outputTypes:['video'],resolutions:['480p','720p','1080p'],referenceResolutions:['480p','720p'],ratios:[...mediaRatios,'5:2'],
    maxImages:14,minDuration:1,maxDuration:15,firstFrame:true,lastFrame:true,maxKeyframes:4,audio:true,maxVoices:3,customVoices:false},defaults:{}},
};
const mediaKnown = new Map([
  ['gpt-image-2.6','basic'],['gpt-image-2.6-flare','gpt'],['gpt-image-2.6-sunburst','gpt'],['gemini-nano-banana-3','gemini'],
  ['grok-imagine-image-2.0','grok'],['grok-imagine-image-quality','quality'],['grok-imagine-video-1.5','video'],
]);
const mediaProtocols = new Map([['openai','gpt'],['gemini','gemini'],['grok-image','grok'],['grok-video','video']]);
export function profileFor(id,protocol='openai') {
  return structuredClone(PROFILES[mediaKnown.get(id) ?? (protocol==='openai' ? 'basic' : mediaProtocols.get(protocol) ?? 'basic')]);
}
export function defaultResolution(tiers=[]) {
  return tiers.find(v=>String(v)==='1024') ?? tiers.find(v=>/^1k$/i.test(v)) ?? tiers.find(v=>/^480p$/i.test(v)) ?? tiers[0];
}
export function defaultRatio(ratios=[]) {
  return ratios.includes('1:1') ? '1:1' : ratios[0];
}
const mediaRatioPattern = /^(?:[1-9]\d*(?:\.\d+)?|0\.\d*[1-9]\d*):(?:[1-9]\d*(?:\.\d+)?|0\.\d*[1-9]\d*)$/;
export function normalizeProfile({protocol,capabilities,defaults={}}) {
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
  // Older presets could store an automatic tier as well as an automatic default.
  if (c.resolutions?.includes('auto')) {
    c.resolutions=c.resolutions.filter(v=>v!=='auto');
    if (!c.resolutions.length && protocol==='openai') c.resolutions=[1024];
    if (c.referenceResolutions) c.referenceResolutions=c.referenceResolutions.filter(v=>v!=='auto');
  }
  if (c.maxCount===0 || c.maxCount>100 || c.maxImages>128 || (protocol==='gemini' && c.maxCount>1)) throw Error('Invalid image count limit.');
  if (c.minDuration>c.maxDuration || c.minFrameDuration>c.maxFrameDuration || c.maxFrames===1 ||
    ['minDuration','maxDuration','maxFrames','minFrameDuration','maxFrameDuration'].some(key=>c[key]===0)) throw Error('Invalid media duration or frame range.');
  if (protocol==='grok-video' && !c.audio) { c.maxVoices=0; c.customVoices=false; }
  if (c.referenceResolutions?.some(v=>!c.resolutions?.includes(v))) throw Error('Reference resolutions must be supported video resolutions.');
  if (!c.maxImages) {
    for (const key of ['mask','markup']) if (key in c) c[key]=false;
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
  return {protocol,capabilities:c,defaults:clean};
}
export function resolveProfile(model,protocol='openai') {
  if (model.capabilities) return normalizeProfile({...model,protocol:model.protocol||protocol});
  if (model.protocol) return normalizeProfile({...profileFor('',model.protocol),defaults:model.defaults});
  const resolutions = model.resolutions ?? [1024];
  return normalizeProfile({protocol:'openai',capabilities:{...basicCaps,resolutions,ratios:model.ratios??mediaRatios,
    outputTypes:model.outputTypes??['image'],maxImages:model.supportsImages?16:0,
    ...(model.outputTypes?.includes('gif') && {maxFrames:16,minFrameDuration:20,maxFrameDuration:2000})},defaults:{resolution:resolutions[0],count:2}});
}
