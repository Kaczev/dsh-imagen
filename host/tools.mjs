import { pixels } from '../providers/generate.mjs';
import { createComfyNodeLookup } from '../providers/comfy-nodes.mjs';
import { COMFY_URL } from './config.mjs';
import { randomUUID } from 'node:crypto';
import { basename, isAbsolute } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { renderSkillContent } from '@deepseek-ai/dsh-skill';
import { createUserMessage } from '@deepseek-ai/dsh-llm';
import { readBoundedBytes, sampleAnimation } from './animation.mjs';
import { sampleVideo } from './media.mjs';
import { mediaParameters, prepareMedia, resolveMediaInputs } from './parameters.mjs';
import { resolveFileInputs } from './inputs.mjs';
import { readActivations } from './activation.mjs';
import { createTaskStore, findTask, projectTask } from './tasks.mjs';
import { imageReferences } from './references.mjs';

const terminal = status => ['completed', 'failed', 'cancelled'].includes(status);
const blocks = refs => refs.map(attachment => ({ type: 'image', attachment }));
const text = value => ({ type: 'text', text: value });
const sessionId = agent => agent.session.id;
const outputTypes = selection => selection.outputTypes ?? ['image'];
const NO_WORKFLOW = 'No ComfyUI workflow is selected. Select a workflow or activate a draft before generating.';
const files = animations => animations.map(({file: attachment}) => ({type:'file', attachment}));

function defineWithOptionalStrings(spec, fields) {
  const tool = defineTool(spec);
  const optional = fields.filter(field => spec.parameters[field]?.type === 'string' && !spec.parameters[field].required);
  // Normalize before SDK validation without advertising an extra enum option.
  const normalize = args => {
    const empty = optional.filter(field => args?.[field] === '');
    if (!empty.length) return args;
    const input = { ...args };
    for (const field of empty) delete input[field];
    return input;
  };
  return {
    ...tool,
    execute: (args, exec) => tool.execute(normalize(args), exec),
    ...(tool.presentCall && { presentCall: args => tool.presentCall(normalize(args)) }),
  };
}

function summary(t) {
  return JSON.stringify({
    task_id:t.task_id, status:t.status,
    ...(t.output_type && {output_type:t.output_type}),
    ...(t.warning && {warning:t.warning}),
    ...(t.error && {error:t.error}),
    ...(t.imageIds && {images:t.imageIds}),
    ...(t.frames ? {frames:t.frames.length} : t.animations?.length && {images_are:'first_frames'}),
  });
}
const output = {
  schema: { type: 'json' },
  render(_, t) {
    const content = [text(summary(t))];
    if (t.frames) {
      for (const {attachment,timeMs} of t.frames) content.push(text(`${t.output_type==='video'?'Video':'GIF'} frame at ${timeMs} ms.`), ...blocks([attachment]));
      return content;
    }
    if (t.media?.length) {
      content.push(...files(t.media));
      if (t.vision && t.media.some(item=>item.kind==='video' && item.preview)) content.push(text('The video preview shows only its first frame.'));
    }
    if (t.animations?.length) {
      content.push(...files(t.animations));
      if (t.vision && t.images.length) content.push(text('Each image below shows the first frame of its GIF. Use imagen_task with action frames to inspect motion.'));
    }
    if (t.vision) content.push(...blocks(t.images));
    return content;
  },
  presentationMeta: (_, t) => ({task_id:t.task_id,status:t.status,session_id:t.session_id,images:t.images,
    ...(t.media?.length && {media:t.media,output_type:t.output_type}),
    ...(t.warning && {warning:t.warning}),
    ...(t.animations?.length && {animations:t.animations}), ...(t.frames && {frames:t.frames})}),
};
function presentResult(_, result) {
  if (result.isError) return;
  if (result.meta?.media?.length) return {card:'generic',title:'Media generation',content:result.content};
  const animations = result.meta?.animations;
  const content = animations?.length
    ? [...result.content.filter(b=>b.type==='text'), ...files(animations)]
    : [...result.content.filter(b=>b.type==='text'), ...blocks(result.meta?.images ?? [])];
  return {card:'generic',title:animations?.length?'GIF animation':'Image generation',content};
}

async function vision(ctx, agent, signal) {
  const route = agent.model?.current() ?? agent.session.requestHeader?.()?.config ?? agent.options;
  try { return (await ctx.get('llm')?.resolveModelInfo(route.provider, route.model, signal))?.inputModalities?.includes('image') === true; }
  catch { return false; }
}

function parameters(s, activeTrigger) {
  if (s.capabilities) return mediaParameters(s);
  const outputs = outputTypes(s);
  const gif = outputs.includes('gif');
  const mixed = outputs.length > 1;
  const resolutionDescription = mixed
    ? `Target short edge in pixels. Defaults to ${s.resolution} for images and automatic sizing for GIFs.`
    : gif ? 'Target short edge in pixels. Omit for automatic GIF sizing.' : 'Target short edge in pixels, as a positive integer.';
  return {
    ...(s.supportsPrompt !== false && {prompt:{type:'string',required:true,description:'Desired content or changes.'}}),
    ...(mixed && {type:{type:'string',enum:outputs,default:'image',description:'Output type.'}}),
    ...(activeTrigger && {lora_trigger_word:{type:'string',description:'Trigger word or phrase for the active LoRA.'}}),
    ...(s.supportsImages && {images:{type:'array',items:{type:'string'},description:'Ordered reference images by local path, attachment ID or unique SHA-256 prefix (8+ hex digits).'}}),
    ...(s.resolutionEnabled !== false && s.resolutions?.length && {resolution:{type:'integer',...(!gif && {default:s.resolution}),description:resolutionDescription}}),
    ...(s.aspectRatioEnabled !== false && {aspect_ratio:{type:'string',description:'Width-to-height ratio (W:H).'}}),
    count:{type:'integer',enum:[1,2,3,4],...(!mixed && {default:gif?1:2}),description:mixed?'Number of outputs. Defaults to 2 images or 1 GIF.':gif?'Number of GIFs to return.':'Number of images to return.'},
  };
}

function combinedFields(image,video,types) {
  const fields={type:{type:'string',enum:[...types,'video'],required:true,description:'Output type.'}};
  for (const key of new Set([...Object.keys(image),...Object.keys(video)])) {
    if (key==='type') continue;
    const a=image[key],b=video[key];
    const {required,default:value,...field}=a??b;
    if (a?.required && b?.required) field.required=true;
    if (value!==undefined && a?.default===b?.default) field.default=value;
    if (a && b && (a.oneOf||b.oneOf||a.type!==b.type||a.enum||b.enum)) {
      const variants=new Map();
      for (const option of [...(a.oneOf??[a]),...(b.oneOf??[b])]) {
        const {type,enum:values}=option,prev=variants.get(type);
        variants.set(type,{type,...(values&&(!prev||prev.enum)&&{enum:[...new Set([...(prev?.enum??[]),...values])]})});
      }
      delete field.type;delete field.enum;delete field.oneOf;
      if (variants.has('number')&&variants.has('integer')) {
        const number=variants.get('number'),integer=variants.get('integer');
        variants.set('number',{type:'number',...(number.enum&&integer.enum&&{enum:[...new Set([...number.enum,...integer.enum])]})});
        variants.delete('integer');
      }
      Object.assign(field,variants.size===1?[...variants.values()][0]:{oneOf:[...variants.values()]});
      if (key==='resolution') field.description=`${a.description} Video: ${b.enum?.join(', ')??'resolution tier'}.`;
    }
    if (a && b && key!=='resolution' && a.description!==b.description) field.description=`Image: ${a.description} Video: ${b.description}`;
    fields[key]=field;
  }
  return fields;
}

function generationAction(selection) {
  const outputs = outputTypes(selection);
  if (outputs.includes('video') && selection.capabilities?.sourceVideo) return 'generate or edit videos';
  if (outputs.includes('video')) return selection.supportsImages || selection.capabilities?.firstFrame ? 'generate videos from text or images' : 'generate videos from text';
  if (outputs.includes('svg')) {
    const kinds = outputs.map(type=>({image:'images',gif:'animated GIFs',svg:'SVGs'})[type]);
    return `${selection.supportsImages && outputs.includes('image')?'generate or edit':'generate'} ${new Intl.ListFormat('en',{type:'disjunction'}).format(kinds)}`;
  }
  if (!outputs.includes('image')) return 'create animated GIFs';
  const imageAction = selection.supportsImages ? 'generate or edit images' : 'generate images';
  if (!outputs.includes('gif')) return imageAction;
  return selection.supportsImages ? `${imageAction} or create animated GIFs` : 'generate images or animated GIFs';
}

function skillFor(base, selection, canInspectMotion) {
  if (selection.videoSelection && selection.noWorkflow) return skillFor(base,selection.videoSelection,canInspectMotion);
  const action = selection.noWorkflow ? 'access previous image tasks' : generationAction(selection);
  const editVideo=selection.videoSelection?.capabilities?.sourceVideo;
  const description = editVideo && action==='generate or edit images' ? 'Load to generate or edit images and videos.'
    : `Load to ${action}${selection.videoSelection?(editVideo?' or generate or edit videos':' or generate videos'):''}.`;
  if (selection.noWorkflow) return {...base, description, content:NO_WORKFLOW};
  const c=selection.capabilities??{}, video=outputTypes(selection).includes('video');
  const prompt = selection.supportsPrompt !== false && !video, images = selection.supportsImages && !video;
  const vc=selection.videoSelection?.capabilities??(video?c:{});
  const enabled = {prompt,images,edit:prompt && images,local:c.mask||c.markup,alpha:c.mask&&selection.protocol==='openai',binary:c.mask&&selection.protocol==='gemini',markup:c.markup,
    video:vc.firstFrame||vc.maxImages||vc.maxShots||vc.maxKeyframes,first:vc.firstFrame&&!vc.maxImages,reference:vc.maxImages&&!vc.firstFrame,
    roles:vc.maxImages&&vc.firstFrame,loop:vc.firstFrame&&vc.lastFrame,transition:vc.maxKeyframes||vc.firstFrame&&vc.lastFrame,
    transfer:vc.maxVideos&&vc.maxImages,shots:vc.maxShots,
    motion:canInspectMotion && (video || selection.videoSelection || outputTypes(selection).includes('gif'))};
  const content = !prompt && !images && !video && !selection.videoSelection ? 'The selected workflow runs without a text prompt.' : base.content
    .replace(/^<!-- (\w+) -->(.*)$/gm, (_, key, line) => enabled[key] ? line : '')
    .replace(/\n{3,}/g, '\n\n').trimEnd();
  return {...base, description, content};
}

function imageMediaType(data) {
  const header = Buffer.from(data.buffer, data.byteOffset, Math.min(data.byteLength, 12));
  const hex = header.subarray(0, 8).toString('hex');
  if (hex === '89504e470d0a1a0a') return 'image/png';
  if (hex.startsWith('ffd8ff')) return 'image/jpeg';
  if (['GIF87a', 'GIF89a'].includes(header.toString('latin1', 0, 6))) return 'image/gif';
  if (header.toString('latin1', 0, 4) === 'RIFF' && header.toString('latin1', 8) === 'WEBP') return 'image/webp';
}

async function inputs(ctx, agent, values, store, signal) {
  const {resolve, isOriginal} = await imageReferences(agent.session, store.list(sessionId(agent)));
  signal.throwIfAborted();
  const pending = [];
  const images = values.map((value, index) => {
    const ref = resolve(value);
    if (ref) {
      if (!isOriginal(ref)) return ref;
      pending.push({value, index, file:ref});
      return;
    }
    if (!value.trim() || /^[a-z][a-z\d+.-]*:\/\//i.test(value) || (process.platform === 'win32' && /^[/\\]{2}/.test(value))) {
      throw Error('Expected a local image path, attachment ID or unique SHA-256 prefix.');
    }
    pending.push({value, index});
  });
  if (!pending.length) return images;

  const fs = ctx.get('fs');
  const attachments = ctx.attachments;
  const {maxImageBytes, maxMessageImageBytes, maxImagesPerMessage} = attachments.imageLimits;
  if (pending.length > maxImagesPerMessage) throw Error(`Too many local reference images (limit: ${maxImagesPerMessage}).`);
  const cwd = ctx.get('workingDirectory')?.get(agent.session) ?? agent.session.header?.cwd;
  const files = [];
  let remaining = maxMessageImageBytes;
  for (const {value, file} of pending) {
    signal.throwIfAborted();
    const limit = Math.min(maxImageBytes, remaining);
    let data, name;
    if (file) {
      if (file.bytes > limit) throw Error('Reference image exceeds the byte limit.');
      data = await readBoundedBytes(attachments.readFileStream(file,signal),file.bytes,signal,'Reference image');
      if (data.length !== file.bytes) throw Error('Incomplete reference image attachment.');
      name = file.name;
    } else {
      if (!fs?.readBytes) throw Error('Local image paths require a filesystem service.');
      if (!cwd && !isAbsolute(value)) throw Error('Relative image paths require a conversation working directory.');
      const target = await fs.resolve(value, {cwd, signal});
      const info = await fs.stat(target, signal);
      if (!info) throw Error(`Reference image not found: ${value}`);
      if (info.type !== 'file') throw Error(`Reference image is not a regular file: ${value}`);
      data = await fs.readBytes(target, signal, limit);
      name = basename(target.displayPath);
    }
    remaining -= data.byteLength;
    const mediaType = imageMediaType(data);
    if (!mediaType) throw Error(`Unsupported image format: ${value}. Expected PNG, JPEG, WebP or GIF.`);
    files.push({data, mediaType, name});
  }
  signal.throwIfAborted();
  const refs = await attachments.saveImages(files);
  for (const [i, {index}] of pending.entries()) images[index] = refs[i];
  return images;
}

/** Synchronous getSelection snapshots at human-input claim, before tool admission. */
export function installTools(ctx,{getSelection,workflowHasActiveTrigger=()=>false,workflowActions,nodeLookup=createComfyNodeLookup(),generate,skills,taskStore,getTaskStore,checkpoints,waitMs=180_000}) {
  const store=taskStore ?? getTaskStore?.() ?? createTaskStore();
  const owners=new Map(), skillOwners=new Map(), snapshots=new WeakMap(), running=new Map();
  const workflowOwners=new Map(), workflowTools=new Map();
  const activations = new WeakMap(), restorations = new WeakMap();
  const visionRoutes = new WeakMap();
  const routeId = agent => {
    const route=agent.model?.current() ?? agent.session.requestHeader?.()?.config ?? agent.options;
    return JSON.stringify([route?.provider,route?.model]);
  };
  async function checkVision(agent,signal) {
    const key=routeId(agent);
    if (visionRoutes.get(agent)?.key===key) return;
    const visible=await vision(ctx,agent,signal);
    if (disposed || signal?.aborted || ctx.agents.get(sessionId(agent))!==agent || routeId(agent)!==key) return;
    visionRoutes.set(agent,{key,visible});
    if (agent.status!=='running') {
      const current=skillOwners.get(agent);
      updateGenerationSkill(agent,snapshots.get(agent));
      if (current!==skillOwners.get(agent)) register(agent);
    }
  }
  let disposed=false;
  const subscriptions=[];
  const skill=skills.imagen;
  function selectionFor(agent) {
    const selection = getSelection(sessionId(agent));
    if (selection?.then) throw Error('Imagen selection must be synchronous at message admission.');
    return selection;
  }
  function capture(agent, selection) {
    snapshots.set(agent, selection ? structuredClone(selection) : null);
  }
  function effectiveSelection(agent, selection) {
    return workflowActions?.resolveSelection(sessionId(agent), selection) ?? selection;
  }
  const removeContext = ctx.systemPrompt?.context({
    name:'imagen:workflow', order:8000, interpolate:false, required:true,
    text({agent}) {
      const selection = agent && effectiveSelection(agent, snapshots.get(agent));
      if (selection?.kind !== 'comfy') return '';
      if (selection.noWorkflow) return NO_WORKFLOW;
      if (selection.draft) return 'The active ComfyUI workflow is an unsaved draft.';
      return `The active ComfyUI workflow is ${selection.name.replace(/[<>\r\n]/g, ' ')}.`;
    },
  });
  const getTask=(sid,id)=>projectTask(store.get(sid,id));
  const cancelTask=(sid,id)=>{
    const job=running.get(id);
    if (job?.sid===sid && !job.controller.signal.aborted) {
      store.update(sid,id,{status:'cancelling'});
      job.cancelled=true;
      job.controller.abort(new Error('Local wait cancelled. The provider may still process and bill this request.'));
    }
    return getTask(sid,id);
  };
  async function value(agent,t,signal) {
    const images=t.images??[], visible=images.length ? await vision(ctx,agent,signal) : false;
    let imageIds;
    if (images.length && !visible) {
      try {
        const {shorten}=await imageReferences(agent.session, [...store.list(sessionId(agent)), t]);
        imageIds=images.map(ref=>shorten(ref.attachmentId));
      } catch (error) {
        // A read failure must not swallow a completed background notification.
        signal?.throwIfAborted();
        ctx.logger?.warn?.('Imagen could not shorten image references',error);
        imageIds=images.map(ref=>ref.attachmentId);
      }
    }
    return {
      task_id:t.task_id,status:t.status,session_id:sessionId(agent),images,
      ...(t.media?.length && {media:t.media}),
      ...(t.animations?.length && {animations:t.animations}),
      ...(t.output_type && {output_type:t.output_type}),
      ...(t.warning && {warning:t.warning}),
      ...(t.error && {error:t.error}),
      vision:visible,...(imageIds && {imageIds}),
    };
  }
  async function notify(agent,t) {
    const sid = sessionId(agent);
    if (ctx.agents.get(sid)!==agent) return;
    const result=await value(agent,t);
    if (ctx.agents.get(sid)!==agent) return;
    const msg=createUserMessage({source:{kind:'imagen-task',form:'notice',task_id:t.task_id,session_id:sid,
      ...(result.media && {media:result.media}),
      ...(result.images.length && {images:result.images}), ...(result.animations && {animations:result.animations})},content:output.render({},result)});
    if (agent.status==='idle') agent.followup(msg); else agent.inject(msg);
  }
  const makeTaskTool=admitted=>defineWithOptionalStrings({
    name:'imagen_task',
    description:'Retrieve or cancel a task, or inspect sampled frames.',
    parameters:{
      task_id:{type:'string',required:true,description:'Task ID returned by imagen_generate.'},
      action:{type:'string',enum:['get','cancel','frames'],default:'get',description:'Task operation.'},
      image_index:{type:'integer',default:1,description:'One-based output index for frame sampling.'},
    },output,presentResult,
    async execute(args,exec) {
      if (!admitted(exec.agent)) throw Error('Imagen is disabled in this conversation.');
      const {agent,signal} = exec;
      const sid=sessionId(agent);
      const index=args.image_index ?? 1;
      if (Object.hasOwn(args,'image_index') && (args.action!=='frames' || !Number.isSafeInteger(args.image_index) || index<1)) throw Error('Expected a positive index for the frames operation.');
      const t=(args.action==='cancel' ? cancelTask(sid,args.task_id) : undefined) ?? await findTask(ctx,store,sid,args.task_id,signal);
      if (!t) throw Error('Image task not found in this conversation.');
      if (args.action!=='frames') return value(agent,t,signal);
      const item=[...(t.animations??[]),...(t.media??[]).filter(m=>['video','gif'].includes(m.kind))][index-1];
      if (t.status!=='completed' || !item) throw Error('No completed GIF or video at that index in this task.');
      if (!await vision(ctx,agent,signal)) throw Error('Frame inspection requires a chat model with image input.');
      const frames=await (item.kind==='video'?sampleVideo:sampleAnimation)(ctx.attachments,item,signal);
      return {...await value(agent,t,signal),frames,vision:true};
    }}, ['action']);
  function assertSelection(s, agent, admitted) {
    if (!admitted(agent)) throw Error('Imagen is disabled in this conversation.');
    if (!s.custom) return;
    const current = selectionFor(agent);
    if (current?.id !== s.id || current.customEpoch !== s.customEpoch || current.workflowFolder !== s.workflowFolder) {
      throw Error('The ComfyUI selection changed. Try again.');
    }
  }
  function start(agent,id,s,spec,detached,resume) {
    const sid=sessionId(agent),controller=new AbortController();
    const durable=checkpoints && (spec.type==='video' || ['grok-image','custom-image','prediction-image','unified-image'].includes(s.protocol) && s.capabilities?.async);
    const job={sid,controller,detached};
    store.create(sid,{task_id:id,status:'running',output_type:spec.type??'image',model:s.name,prompt:spec.prompt,count:spec.count??1,images:[]});
    running.set(id,job);
    job.done=Promise.resolve().then(async()=>{
      if (durable && resume===undefined) await checkpoints.begin(sid,id,s,spec);
      controller.signal.throwIfAborted();
      return generate(s,spec,{signal:controller.signal,resume,
        onSubmitted:durable ? upstream=>checkpoints.submitted(id,upstream) : undefined,
        onProgress:progress=>store.update(sid,id,{progress})});
    }).then(result=>{
      controller.signal.throwIfAborted();
      return store.update(sid,id,{status:'completed',...(Array.isArray(result)?{images:result}:result)});
    }).catch(e=>store.update(sid,id,{status:controller.signal.aborted?'cancelled':'failed',
      error:job.cancelled?controller.signal.reason.message:String(e?.message??e)})).then(async t=>{
      running.delete(id);
      if (disposed) return t;
      if (job.interrupted && !job.cancelled) {
        if (durable) {
          checkpoints.release(id);
          const next=ctx.agents.get(sid);
          if (next && next!==agent) await restoreJobs(next).catch(e=>ctx.logger?.warn?.('Imagen task recovery failed',e));
        }
        return t;
      }
      if (job.detached) await notify(agent,t).catch(e=>ctx.logger?.warn?.('Imagen completion delivery failed',e));
      if (durable) await checkpoints.finish(id).catch(e=>ctx.logger?.warn?.('Imagen checkpoint cleanup failed',e));
      return t;
    });
    return job;
  }
  async function restoreJobs(agent) {
    if (!checkpoints) return;
    const sid=sessionId(agent);
    await checkpoints.resume(sid,async(id,s,spec,upstream)=>{
      if (disposed || ctx.agents.get(sid)!==agent) return false;
      if (running.has(id)) return;
      if (upstream) {
        start(agent,id,s,spec,true,upstream);
        return;
      }
      const task=store.create(sid,{task_id:id,status:'failed',output_type:spec.type,images:[],error:'Submission status unknown. Check the provider before resubmitting.'});
      await notify(agent,task);
      await checkpoints.finish(id);
    });
  }
  const makeTool=(primary,schema,admitted,targets)=>defineWithOptionalStrings({
    name:'imagen_generate',description:'Generate or edit media with the selected model. If the task runs in the background, wait for its completion notice.'+
      ((primary.capabilities||targets) && (schema.images||schema.first_frame||schema.last_frame||schema.keyframes||schema.videos||schema.source_video||schema.reference_audio)?' Use local paths, attachment IDs or unique SHA-256 prefixes (8+ hex digits).':'')+
      (schema.videos||schema.source_video||schema.reference_audio?' Video and audio files also accept HTTPS URLs.':''),parameters:schema,output,presentResult,
    presentCall:args=>({card:'generic',title:({gif:'Generate GIF',video:'Generate video',svg:'Generate SVG'})[args.type??outputTypes(primary)[0]]??'Generate images',rawInput:args.prompt}),
    async execute(args,exec) {
      const {agent, signal} = exec;
      const {s,fields}=targets?.[args.type==='video'?'video':'image']??{s:primary,fields:schema};
      if (targets && !outputTypes(s).includes(args.type)) throw Error('Choose an enabled output type.');
      if (targets && !fields.type) {const {type,...rest}=args;args=rest;}
      assertSelection(s, agent, admitted);
      if ((fields.prompt?.required && (typeof args.prompt !== 'string' || !args.prompt.trim())) || Object.keys(args).some(k=>!Object.hasOwn(fields,k))) throw Error('Unsupported or empty image request.');
      signal.throwIfAborted();
      let spec;
      if (s.capabilities) {
        spec=prepareMedia(s,args,fields);
        if (spec.videos?.length||spec.reference_audio?.length||spec.source_video!==undefined) {
          await resolveFileInputs(ctx,agent.session,store.list(sessionId(agent)),spec,signal);
        }
        await resolveMediaInputs(spec,values=>inputs(ctx,agent,values,store,signal));
      } else {
        if (Object.hasOwn(args, 'resolution') && (!Number.isSafeInteger(args.resolution) || args.resolution <= 0)) throw Error('Resolution must be a positive integer.');
        if (Object.hasOwn(args, 'aspect_ratio') && (typeof args.aspect_ratio !== 'string' || !/^[1-9]\d*:[1-9]\d*$/.test(args.aspect_ratio))) throw Error('Expected a positive W:H aspect ratio.');
        const hasTrigger = Object.hasOwn(args, 'lora_trigger_word');
        if (hasTrigger && typeof args.lora_trigger_word !== 'string') throw Error('LoRA trigger must be a string.');
        const outputs = outputTypes(s);
        const type = Object.hasOwn(args,'type') ? args.type : outputs[0];
        if (!outputs.includes(type)) throw Error('Unsupported output type.');
        if (Object.hasOwn(args,'count') && ![1,2,3,4].includes(args.count)) throw Error('Expected an output count from 1 to 4.');
        const gif = type==='gif';
        const resolution = args.resolution ?? (gif || s.kind === 'comfy' && s.aspectRatioEnabled === false ? undefined : s.resolution);
        if (resolution!==undefined || args.aspect_ratio!==undefined) pixels(resolution ?? s.resolution, args.aspect_ratio);
        const images = args.images?.length ? await inputs(ctx,agent,args.images,store,signal) : [];
        spec={prompt:args.prompt,images,count:args.count??(gif?1:2),...(gif && {type}),
          ...(args.aspect_ratio && {aspect_ratio:args.aspect_ratio}), ...(resolution!==undefined && {resolution})};
        if (hasTrigger) spec.lora_trigger_word = args.lora_trigger_word;
      }
      signal.throwIfAborted();
      assertSelection(s,agent,admitted);
      const sid=sessionId(agent), id=randomUUID(),job=start(agent,id,s,spec,Boolean(s.background));
      let timer;
      const abort=()=>job.controller.abort(exec.signal.reason);
      if (!job.detached) exec.signal.addEventListener('abort',abort,{once:true});
      try {
        if (job.detached) return value(agent,store.get(sid,id));
        const t=await Promise.race([job.done,new Promise(resolve=>{timer=setTimeout(()=>resolve(null),waitMs);})]);
        if (t) return value(agent,t,exec.signal);
        const latest=store.get(sid,id);
        if (terminal(latest.status)) return value(agent,latest,exec.signal);
        job.detached=true;
        return value(agent,latest);
      } finally {clearTimeout(timer);exec.signal.removeEventListener('abort',abort);}
    }}, ['type','aspect_ratio','resolution','prompt','format','quality','complexity','task','background']);
  function clear(agent) {
    const registration = owners.get(agent);
    owners.delete(agent);
    for (const off of registration?.off ?? []) off();
  }
  function register(agent) {
    clear(agent);
    const selection = effectiveSelection(agent, snapshots.get(agent));
    if (!selection || !loaded(agent, skillOwners)) return;
    const registration = { off: [] };
    owners.set(agent, registration);
    const admitted = caller => caller === agent && owners.get(agent) === registration;
    const when = ({agent: caller}) => admitted(caller);
    const scope = agent.ctx.tools;
    const activeTrigger = selection.kind === 'comfy' && workflowHasActiveTrigger(selection);
    registration.off.push(scope.register(makeTaskTool(admitted), {when}));
    if (selection.noWorkflow && !selection.videoSelection) return;
    const {videoSelection,...image}=selection;
    const primary=selection.noWorkflow?videoSelection:image;
    const fields=parameters(primary,activeTrigger);
    let schema=fields,targets;
    if (videoSelection&&!selection.noWorkflow) {
      const videoFields=parameters(videoSelection,false);
      targets={image:{s:image,fields},video:{s:videoSelection,fields:videoFields}};
      schema=combinedFields(fields,videoFields,outputTypes(image));
    }
    registration.off.push(scope.register(makeTool(primary,schema,admitted,targets), {when}));
  }
  function loaded(agent, registry) {
    const current = registry.get(agent);
    const record = activations.get(agent)?.get(current?.definition.name);
    return !!current && !!record && (record.rendered === current.rendered ||
      (registry === skillOwners && current.definition.content === NO_WORKFLOW && record.validated === true));
  }
  function unlock(agent, registry = skillOwners) {
    if (disposed || ctx.agents.get(sessionId(agent)) !== agent || !registry.has(agent)) return;
    const {definition, rendered} = registry.get(agent);
    const records = activations.get(agent) ?? new Map();
    records.set(definition.name, {rendered, validated:true});
    activations.set(agent, records);
    if (registry === workflowOwners) registerWorkflow(agent, snapshots.get(agent));
    else {
      updateGenerationSkill(agent, snapshots.get(agent));
      register(agent);
    }
  }
  function registerWorkflow(agent, selection) {
    const available = workflowActions && skills.workflow && selection?.kind === 'comfy';
    if (!available) {
      workflowTools.get(agent)?.();
      workflowTools.delete(agent);
      workflowOwners.get(agent)?.dispose();
      workflowOwners.delete(agent);
      return;
    }
    const enabled = activations.get(agent)?.get(skills.workflow.name)?.rendered === renderSkillContent({...skills.workflow,provider:'runtime'});
    const description = enabled ? 'Use to inspect, create or manage ComfyUI workflows.' : skills.workflow.description;
    if (!workflowOwners.has(agent) || workflowOwners.get(agent).definition.description !== description) {
      workflowOwners.get(agent)?.dispose();
      workflowOwners.set(agent, registerSkill(agent, {...skills.workflow, description}));
    }
    if (!enabled || workflowTools.has(agent)) return;
    const admitted = caller => caller === agent && workflowTools.get(agent) === dispose && snapshots.get(agent)?.kind === 'comfy';
    const selectionIsCurrent = (caller, selected) => {
      const current = selectionFor(agent);
      return admitted(caller) && current?.id === selected.id && current.customEpoch === selected.customEpoch &&
        current.selectionRevision === selected.selectionRevision && current.workflowFolder === selected.workflowFolder && current.url === selected.url;
    };
    const jsonOutput = {schema:{type:'json'}, render:(_args, value)=>[text(JSON.stringify(value))]};
    const parameters = {
      action:{type:'string', required:true, enum:['list','inspect','draft','load','save','discard'], description:'Workflow operation.'},
      workflow_id:{type:'string', description:'Saved workflow ID. Omit for inspect or discard to use the current selection.'},
      name:{type:'string', description:'Draft name for draft, optional filename for save. Defaults to the draft name when saving.'},
      graph:{type:'object', additionalProperties:true, description:'The complete ComfyUI API-format node graph.'},
      resolutions:{type:'array', items:{type:'integer'}, description:'Draft short-edge pixel presets. Defaults to [1024]. The first is the default; a single preset hides size controls.'},
    };
    const when = ({agent:caller}) => admitted(caller);
    const disposers = [];
    const dispose = () => {
      for (const off of disposers) off();
    };
    disposers.push(agent.ctx.tools.register(defineTool({
      name:'imagen_workflow',
      description:'List or inspect workflows, activate a saved workflow with load, activate an API graph under Custom workflow with draft, save and activate a draft as a new workflow, or move a saved file to the Recycle Bin.',
      parameters,
      output:jsonOutput,
      async execute(args, exec) {
        if (!admitted(exec.agent)) throw Error('ComfyUI workflow tools are disabled in this conversation.');
        const selected = snapshots.get(agent);
        const sid = sessionId(agent);
        const result = await workflowActions.execute(sid, selected, args, exec.signal, () => selectionIsCurrent(exec.agent, selected));
        if (result.discarded) refreshSelectionsAfterDiscard(result.discarded.id);
        if ((args.action === 'draft' || args.action === 'load' || args.action === 'save') && admitted(exec.agent)) refresh(agent, true);
        return result;
      },
    }), {when}));
    disposers.push(agent.ctx.tools.register(defineTool({
      name:'imagen_nodes',
      description:'Search the selected ComfyUI server for installed nodes. Use an exact class name to see its inputs, ordered outputs, and dropdown options. Append part of a dropdown value to narrow a long list.',
      parameters:{query:{type:'string', required:true, description:'Node class name, display name, category, or search keywords.'}},
      output:jsonOutput,
      async execute({query}, exec) {
        if (!admitted(exec.agent)) throw Error('ComfyUI workflow tools are disabled in this conversation.');
        const selected = snapshots.get(agent);
        const assertCurrent = () => {
          exec.signal.throwIfAborted();
          if (!selectionIsCurrent(exec.agent, selected)) throw Error('The ComfyUI selection changed. Try again.');
        };
        assertCurrent();
        const result = await nodeLookup(effectiveSelection(agent, selected).url ?? COMFY_URL, query, exec.signal);
        assertCurrent();
        return result;
      },
    }), {when}));
    workflowTools.set(agent, dispose);
  }
  function registerSkill(agent, definition) {
    const fiber = agent.ctx.inject(['skills'], scoped => { scoped.skills.register(definition); });
    return {definition, rendered:renderSkillContent({...definition,provider:'runtime'}), dispose:()=>fiber.dispose()};
  }
  function updateGenerationSkill(agent, selection) {
    const registered = skillOwners.get(agent);
    const effective = effectiveSelection(agent, selection);
    const route=visionRoutes.get(agent);
    const canInspect=route?.visible && route.key===routeId(agent) && (ctx.attachments?.imageLimits?.maxImagesPerMessage??6)>=4;
    const next = effective ? skillFor(skill,effective,canInspect) : undefined;
    if (next) {
      const record = activations.get(agent)?.get(skill.name);
      const matches = record && record.rendered === renderSkillContent({...next,provider:'runtime'});
      if (matches) record.validated = true;
      if (matches || (effective.noWorkflow && record?.validated)) {
        next.description = effective.noWorkflow ? 'Use to access previous image tasks.' : `Use to ${generationAction(effective)}.`;
      }
    }
    if (registered && (!next || registered.definition.content!==next.content || registered.definition.description!==next.description)) {
      registered.dispose();
      skillOwners.delete(agent);
    }
    if (next && !skillOwners.has(agent)) skillOwners.set(agent, registerSkill(agent, next));
  }
  function refresh(agent, claimed = false) {
    const selection = selectionFor(agent);
    if (!claimed && agent.status==='running' && selection && skillOwners.has(agent)) return;
    updateGenerationSkill(agent, selection);
    if (claimed || !isDeepStrictEqual(selection ?? null, snapshots.get(agent))) {
      capture(agent, selection);
      register(agent);
    }
    registerWorkflow(agent, selection);
  }
  function refreshSelectionsAfterDiscard(id) {
    for (const agent of ctx.agents.list()) {
      if (snapshots.get(agent)?.id === `comfy:${id}`) refresh(agent, true);
    }
  }
  function unlockWorkflow(agent) {
    unlock(agent, workflowOwners);
  }
  async function restoreHistory(agent, signal) {
    const {session} = agent;
    try {
      const events = await session.readEvents();
      if (disposed || ctx.agents.get(session.id) !== agent || !skillOwners.has(agent) || signal?.aborted) {
        restorations.delete(agent);
        return;
      }
      const records = readActivations(events, seq => session.isOwnSeq(seq));
      if (!records.size) return;
      for (const [name, record] of activations.get(agent) ?? []) records.set(name, record);
      activations.set(agent, records);
      const selection = snapshots.get(agent);
      updateGenerationSkill(agent, selection);
      register(agent);
      registerWorkflow(agent, selection);
    } catch (error) { ctx.logger?.warn?.('Imagen could not restore session tools', error); }
  }
  function restoreOnce(agent, signal) {
    if (!skillOwners.has(agent) || signal?.aborted || !agent.session.readEvents || !agent.session.isOwnSeq) return;
    if (!restorations.has(agent)) restorations.set(agent, restoreHistory(agent, signal));
    return restorations.get(agent);
  }
  // AgentLoop awaits agent/created, but captures the tool list before agent/pre-step.
  function initialize({agent, signal}) {
    refresh(agent);
    return Promise.all([checkVision(agent,signal),restoreOnce(agent,signal),restoreJobs(agent).catch(error=>ctx.logger?.warn?.('Imagen task recovery failed',error))]);
  }
  async function recover({agent, signal}, next) {
    const decision = await next();
    if (decision?.kind !== 'enter' || signal?.aborted || !skillOwners.has(agent)) return decision;
    // A selection may have been enabled since initialization.
    await restoreOnce(agent, signal);
    if (disposed || signal?.aborted || !skillOwners.has(agent)) return decision;
    const notices = [];
    for (const registry of [skillOwners, workflowOwners]) {
      const name = registry.get(agent)?.definition.name;
      const record = activations.get(agent)?.get(name);
      if (!record || record.notified || loaded(agent, registry)) continue;
      if (registry === skillOwners && effectiveSelection(agent, snapshots.get(agent))?.noWorkflow) continue;
      const label = registry === skillOwners ? 'Image' : 'Workflow';
      notices.push(createUserMessage({source:{kind:'imagen-recovery', form:'notice', name},
        content:[text(`${label} tools are not loaded. Load the ${name} skill to restore them when needed.`)]}));
      record.notified = true;
    }
    return notices.length ? {...decision, messages:[...(decision.messages ?? []), ...notices]} : decision;
  }
  function removeAgent(agent) {
    registerWorkflow(agent, undefined);
    clear(agent);
    skillOwners.get(agent)?.dispose();
    skillOwners.delete(agent);
    activations.delete(agent);
    restorations.delete(agent);
    snapshots.delete(agent);
  }
  function refreshSelections(sid) {
    if (disposed) return;
    if (sid !== undefined) {
      const agent = ctx.agents.get(sid);
      if (agent) refresh(agent);
      return;
    }
    for (const agent of ctx.agents.list()) refresh(agent);
  }
  subscriptions.push(ctx.on('agent/pre-step',recover),ctx.on('agent/created',initialize),ctx.on('agent/inbox/claimed',({agent,message})=>{
    if (message.source?.kind==='user') refresh(agent, true);
  }),ctx.on('agent/status',({agent,status})=>{
    if (status==='idle') { refresh(agent); void checkVision(agent); }
  }),ctx.on('tools/result',(exec,r)=>{
    const workflow = exec.arguments?.name === skills.workflow?.name;
    const current = (workflow ? workflowOwners : skillOwners).get(exec.agent)?.definition;
    const v=r.value;
    if (current && exec.name==='skill' && exec.arguments?.name===current.name && r.isError===false && v?.provider==='runtime' && v.name===current.name && v.content===current.content && v.resourceBase?.path===current.resourceBase.path && v.resourceBase.kind==='directory') (workflow ? unlockWorkflow : unlock)(exec.agent);
  }),ctx.on('session/event',(session,event)=>{
    if (event.type!=='user/message') return;
    const {source,content}=event.data;
    const agent=ctx.agents.get(session.id);
    if (agent?.session!==session || source?.kind!=='skill-invocation' || source.form!=='instructions' || content?.length!==1) return;
    if (source.name===skill.name && content[0].text===skillOwners.get(agent)?.rendered) unlock(agent);
    if (source.name===skills.workflow?.name && content[0].text===workflowOwners.get(agent)?.rendered) unlockWorkflow(agent);
  }),ctx.on('agent/disposed',({agent})=>{
    removeAgent(agent);
    for (const job of running.values()) if (job.sid === sessionId(agent)) {
      job.interrupted=true;
      job.controller.abort();
    }
  }));
  const ready = Promise.all(Array.from(ctx.agents.list(), agent => initialize({agent})));
  return {
    ready, getTask, cancelTask, refreshSelections, listTasks: sid => store.list(sid).map(projectTask),
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const off of subscriptions) off();
      removeContext?.();
      for (const agent of new Set([...skillOwners.keys(), ...workflowOwners.keys()])) removeAgent(agent);
      for (const job of running.values()) job.controller.abort();
    },
  };
}
