import { pixels } from '../providers/generate.mjs';
import { randomUUID } from 'node:crypto';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { renderSkillContent } from '@deepseek-ai/dsh-skill';
import { createUserMessage } from '@deepseek-ai/dsh-llm';
import { createTaskStore, projectTask } from './tasks.mjs';

const terminal = status => ['completed', 'failed', 'cancelled'].includes(status);
const blocks = refs => refs.map(attachment => ({ type: 'image', attachment }));
const text = value => ({ type: 'text', text: value });
const sessionId = agent => agent.session.id;
const summary = t => JSON.stringify({task_id:t.task_id, status:t.status, ...(t.error ? {error:t.error}:{}), ...(t.images.length ? {images:t.images.map(r=>r.attachmentId)}:{})});
const output = {
  schema: { type: 'json' },
  render: (_, t) => [text(summary(t)), ...blocks(t.vision ? t.images : [])],
  presentationMeta: (_, t) => ({task_id:t.task_id,status:t.status,images:t.images}),
};
const presentResult = (_, result) => result.isError ? undefined : ({card:'generic',title:'Image generation',content:[...result.content.filter(b=>b.type==='text'),...blocks(result.meta?.images ?? [])]});

async function vision(ctx, agent, signal) {
  const route = agent.model?.current() ?? agent.session.requestHeader()?.config ?? agent.options;
  try { return (await ctx.get('llm')?.resolveModelInfo(route.provider, route.model, signal))?.inputModalities?.includes('image') === true; }
  catch { return false; }
}

function parameters(s, activeTrigger) {
  return {
    prompt:{type:'string',required:true,description:'Image to create or changes to make.'},
    ...(activeTrigger ? {lora_trigger_word:{type:'string',description:'Trigger word or phrase for the active LoRA.'}}:{}),
    ...(s.supportsImages ? {images:{type:'array',items:{type:'string'},description:'Input attachment IDs in reference order. Omit for generation without reference images.'}}:{}),
    ...(s.resolutionEnabled !== false && s.resolutions?.length ? {resolution:{type:'integer',default:s.resolution,description:'Target short edge in pixels, as a positive integer.'}}:{}),
    aspect_ratio:{type:'string',description:'Width-to-height ratio (W:H).'},
    count:{type:'integer',enum:[1,2,3,4],default:2,description:'Number of images to return.'},
  };
}

function inputs(agent, ids, store) {
  if (!ids?.length) return [];
  const available = new Map(), history = agent.session.deriveMessages();
  for (const message of history) {
    const refs = (message.content ?? []).filter(b=>b.type==='image' && b.attachment).map(b=>b.attachment);
    for (const ref of refs) available.set(ref.attachmentId,ref);
  }
  for (const task of store.list(sessionId(agent))) for (const ref of task.images ?? []) available.set(ref.attachmentId,ref);
  return ids.map(id=>{
    const ref=available.get(id);
    if (!ref) throw Error(`Image attachment ${id} is not present in this conversation.`);
    return ref;
  });
}

/** Synchronous getSelection snapshots at human-input claim, before tool admission. */
export function installTools(ctx,{getSelection,workflowHasActiveTrigger,generate,skills,taskStore,getTaskStore,waitMs=180_000}) {
  const store=taskStore ?? getTaskStore?.() ?? createTaskStore();
  const owners=new Map(), skillOwners=new Map(), active=new Set(), snapshots=new WeakMap(), running=new Map();
  let disposed=false;
  const subscriptions=[];
  const skill=skills.imagen;
  const rendered=renderSkillContent({...skill,provider:'runtime'});
  function selectionFor(agent) {
    const selection = getSelection(sessionId(agent));
    if (selection?.then) throw Error('Imagen selection must be synchronous at message admission.');
    return selection;
  }
  function capture(agent, selection) {
    snapshots.set(agent, selection ? structuredClone(selection) : null);
  }
  const getTask=(sid,id)=>projectTask(store.get(sid,id));
  const cancelTask=(sid,id)=>{
    const job=running.get(id);
    if (job?.sid===sid && !job.controller.signal.aborted) {
      store.update(sid,id,{status:'cancelling'});
      job.controller.abort(new Error('Image task cancellation requested.'));
    }
    return getTask(sid,id);
  };
  async function value(agent,t,signal) {
    return {task_id:t.task_id,status:t.status,images:t.images??[],...(t.error ? {error:t.error}:{}),vision:t.images?.length ? await vision(ctx,agent,signal):false};
  }
  async function notify(agent,t) {
    if (ctx.agents.get(sessionId(agent))!==agent) return;
    const result=await value(agent,t);
    if (ctx.agents.get(sessionId(agent))!==agent) return;
    const msg=createUserMessage({source:{kind:'imagen-task',form:'notice',task_id:t.task_id},content:output.render({},result)});
    if (agent.status==='idle') agent.followup(msg); else agent.inject(msg);
  }
  const makeTaskTool=admitted=>defineTool({name:'imagen_task',description:'Check an image task, retrieve its images, or request cancellation.',parameters:{task_id:{type:'string',required:true,description:'Task ID returned by imagen_generate.'},action:{type:'string',enum:['get','cancel'],default:'get',description:'Task operation.'}},output,presentResult,
    async execute(args,exec) {
      if (!admitted(exec.agent)) throw Error('Imagen is disabled in this conversation.');
      const sid=sessionId(exec.agent);
      const t=args.action==='cancel'?cancelTask(sid,args.task_id):getTask(sid,args.task_id);
      if (!t) throw Error('Image task not found in this conversation.');
      return value(exec.agent,t,exec.signal);
    }});
  const makeTool=(agent,s,fields,admitted)=>defineTool({name:'imagen_generate',description:`Generate${s.supportsImages?' or edit':''} images with the selected model or workflow and return them to the conversation.`,parameters:fields,output,presentResult,
    presentCall:args=>({card:'generic',title:'Generate images',rawInput:args.prompt}),
    async execute(args,exec) {
      if (!admitted(exec.agent)) throw Error('Imagen is disabled in this conversation.');
      if (!args.prompt.trim() || Object.keys(args).some(k=>!Object.hasOwn(fields,k))) throw Error('Unsupported or empty image request.');
      if (Object.hasOwn(args, 'resolution') && (!Number.isSafeInteger(args.resolution) || args.resolution <= 0)) throw Error('Resolution must be a positive integer.');
      if (Object.hasOwn(args, 'aspect_ratio') && (typeof args.aspect_ratio !== 'string' || !/^[1-9]\d*:[1-9]\d*$/.test(args.aspect_ratio))) throw Error('Expected a positive W:H aspect ratio.');
      const hasTrigger = Object.hasOwn(args, 'lora_trigger_word');
      if (hasTrigger && typeof args.lora_trigger_word !== 'string') throw Error('LoRA trigger must be a string.');
      pixels(args.resolution ?? s.resolution, args.aspect_ratio);
      exec.signal.throwIfAborted();
      const sid=sessionId(agent), id=randomUUID(), controller=new AbortController();
      const images=s.supportsImages?inputs(agent,args.images,store):[];
      const spec={prompt:args.prompt,images,count:args.count??2,...(args.aspect_ratio?{aspect_ratio:args.aspect_ratio}:{}),resolution:args.resolution??s.resolution};
      if (hasTrigger) spec.lora_trigger_word = args.lora_trigger_word;
      store.create(sid,{task_id:id,status:'running',model:s.name,prompt:args.prompt,count:spec.count,images:[]});
      running.set(id,{sid,controller});
      let detached=Boolean(s.background),timer;
      const abort=()=>controller.abort(exec.signal.reason);
      if (!detached) exec.signal.addEventListener('abort',abort,{once:true});
      const done=Promise.resolve().then(()=>generate(s,spec,{signal:controller.signal,onProgress:progress=>store.update(sid,id,{progress})})).then(
        refs=>store.update(sid,id,{status:'completed',images:refs}),
        e=>store.update(sid,id,{status:controller.signal.aborted?'cancelled':'failed',error:String(e?.message??e)}),
      ).then(async t=>{
        running.delete(id);
        if (detached) await notify(agent,t).catch(e=>ctx.logger?.warn?.('Imagen completion delivery failed',e));
        return t;
      });
      try {
        if (detached) return value(agent,store.get(sid,id));
        const t=await Promise.race([done,new Promise(resolve=>{timer=setTimeout(()=>resolve(null),waitMs);})]);
        if (t) return value(agent,t,exec.signal);
        const latest=store.get(sid,id);
        if (terminal(latest.status)) return value(agent,latest,exec.signal);
        detached=true;
        return value(agent,latest);
      } finally {clearTimeout(timer);exec.signal.removeEventListener('abort',abort);}
    }});
  function clear(agent) {
    const registration = owners.get(agent);
    owners.delete(agent);
    for (const off of registration?.off ?? []) off();
  }
  function register(agent) {
    clear(agent);
    const selection = snapshots.get(agent);
    if (!selection || !active.has(agent)) return;
    const registration = { off: [] };
    owners.set(agent, registration);
    const admitted = caller => caller === agent && owners.get(agent) === registration;
    const when = ({agent: caller}) => admitted(caller);
    const scope = agent.ctx.tools;
    const activeTrigger = selection.kind === 'comfy' && workflowHasActiveTrigger(selection);
    registration.off.push(scope.register(makeTaskTool(admitted), {when}));
    registration.off.push(scope.register(makeTool(agent, selection, parameters(selection, activeTrigger), admitted), {when}));
  }
  function unlock(agent) {
    if (disposed || ctx.agents.get(sessionId(agent)) !== agent || !skillOwners.has(agent)) return;
    if (!snapshots.has(agent)) capture(agent, selectionFor(agent));
    if (!active.has(agent)) { active.add(agent); register(agent); }
  }
  function refresh(agent, claimed = false) {
    const selection = selectionFor(agent);
    const wasEnabled = skillOwners.has(agent);
    if (selection && !wasEnabled) {
      const fiber = agent.ctx.inject(['skills'], scoped => { scoped.skills.register(skill); });
      skillOwners.set(agent, () => fiber.dispose());
    } else if (!selection && wasEnabled) {
      clear(agent);
      skillOwners.get(agent)();
      skillOwners.delete(agent);
    }
    if (claimed || wasEnabled !== Boolean(selection)) {
      capture(agent, selection);
      register(agent);
    }
  }
  function removeAgent(agent) {
    clear(agent);
    skillOwners.get(agent)?.();
    skillOwners.delete(agent);
    active.delete(agent);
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
  subscriptions.push(ctx.on('agent/created',({agent})=>refresh(agent)),ctx.on('agent/inbox/claimed',({agent,message})=>{
    if (message.source?.kind==='user') refresh(agent, true);
  }),ctx.on('tools/result',(exec,r)=>{
    const v=r.value;
    if (exec.agent && exec.name==='skill' && exec.arguments?.name===skill.name && r.isError===false && v?.provider==='runtime' && v.name===skill.name && v.content===skill.content && v.resourceBase?.path===skill.resourceBase.path && v.resourceBase.kind==='directory') unlock(exec.agent);
  }),ctx.on('session/event',(session,event)=>{
    if (event.type!=='user/message') return;
    const {source,content}=event.data;
    if (source?.kind==='skill-invocation' && source.name===skill.name && source.form==='instructions' && content?.length===1 && content[0].text===rendered) {
      const agent=ctx.agents.get(session.id); if (agent?.session===session) unlock(agent);
    }
  }),ctx.on('agent/disposed',({agent})=>{
    removeAgent(agent);
    for (const job of running.values()) if (job.sid === sessionId(agent)) job.controller.abort();
  }));
  refreshSelections();
  return {
    getTask, cancelTask, refreshSelections, listTasks: sid => store.list(sid).map(projectTask),
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const off of subscriptions) off();
      for (const agent of new Set([...skillOwners.keys(), ...active])) removeAgent(agent);
      for (const job of running.values()) job.controller.abort();
    },
  };
}
