import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';

// Use the actual SDK when installed. Isolate host callbacks in a source-only checkout.
const standins = {
  '@deepseek-ai/dsh-tools':'export const defineTool=x=>x;',
  '@deepseek-ai/dsh-llm':'export const createUserMessage=x=>x;',
  '@deepseek-ai/dsh-skill':'export const renderSkillContent=x=>x.content;',
};
registerHooks({resolve(spec,ctx,next){try{return next(spec,ctx);}catch(e){if(!(spec in standins))throw e;return {url:`data:text/javascript,${encodeURIComponent(standins[spec])}`,shortCircuit:true};}}});
const {installTools}=await import('./tools.mjs');
const ref={attachmentId:'test',mediaType:'image/png',bytes:8,width:1,height:1};
const skill={name:'imagen',content:'instructions',resourceBase:{kind:'directory',path:'/skills/imagen'}};
function fixture({background=false,vision=true,waitMs=1000,workflowHasActiveTrigger}={}) {
  const definitions=new Map(),registeredSkills=new Map(),events=new Map(),calls=[],notices=[];
  let complete,fail;
  const s={id:'api',name:'image',supportsImages:true,resolutions:[1024],ratios:['1:1'],resolution:1024,background};
  function scope(registry) {
    return { register(d,o) { registry.set(d.name,{d,o}); return () => registry.delete(d.name); } };
  }
  function agentContext(tools, skills) {
    return {tools:scope(tools), inject(deps, apply) {
      assert.deepEqual(deps, ['skills']);
      const registry = scope(skills);
      let dispose;
      apply({skills:{register(definition) { dispose = registry.register(definition); }}});
      return {dispose};
    }};
  }
  const agent={id:'session',status:'idle',session:{id:'session',deriveMessages:()=>[{role:'user',source:{kind:'user'},content:[{type:'image',attachment:ref}]}]},model:{current:()=>({provider:'test',model:'chat'})},followup:m=>notices.push(m),inject:m=>notices.push(m),ctx:agentContext(definitions,registeredSkills)};
  const agents = new Map([[agent.id, agent]]);
  const selections = new Map([[agent.id, s]]);
  const ctx={on(e,f){events.set(e,f);return ()=>events.delete(e);},agents:{get:id=>agents.get(id),list:()=>[...agents.values()]},get:()=>({resolveModelInfo:async()=>({inputModalities:vision?['image']:['text']})})};
  const api=installTools(ctx,{skills:{imagen:skill},workflowHasActiveTrigger,getSelection:id=>selections.get(id)?.id==='off'?undefined:selections.get(id),waitMs,generate:(selection,args,opts)=>new Promise((res,rej)=>{calls.push({selection,args,opts});complete=res;fail=rej;opts.signal.addEventListener('abort',()=>rej(Error('cancelled')));})});
  function claim(){events.get('agent/inbox/claimed')({agent,message:{source:{kind:'user'}}});}
  function load(value={...skill,provider:'runtime'}){events.get('tools/result')({name:'skill',arguments:{name:'imagen'},agent},{isError:false,value});}
  function run(){const c=new AbortController();return {c,p:definitions.get('imagen_generate').d.execute({prompt:'test'}, {agent,signal:c.signal})};}
  return {api,s,agent,agents,selections,agentContext,registeredSkills,events,calls,notices,claim,load,definitions,run,finish:()=>complete([ref,ref]),fail:()=>fail(Error('provider failed'))};
}
const flush=()=>new Promise(res=>setImmediate(res));
test('session selection gates the skill and both tools through startup, re-enable and disposal', async () => {
  const f = fixture();
  assert.ok(f.registeredSkills.has('imagen'));
  f.load();
  const stale = [...f.definitions.values()];
  assert.equal(stale.length, 2);
  const otherSkills = new Map(), otherTools = new Map();
  const other = {id:'other', session:{id:'other'}, ctx:f.agentContext(otherTools,otherSkills)};
  f.agents.set(other.id, other);
  f.events.get('agent/created')({agent:other});
  assert.equal(otherSkills.size, 0);
  f.selections.set(other.id, {...f.s});
  f.api.refreshSelections(other.id);
  assert.ok(otherSkills.has('imagen'));
  f.events.get('tools/result')({agent:other,name:'skill',arguments:{name:'imagen'}},{isError:false,value:{...skill,provider:'runtime'}});
  assert.equal(otherTools.size, 2);
  f.s.id = 'off';
  f.api.refreshSelections(f.agent.id);
  assert.equal(f.registeredSkills.size, 0);
  f.load();
  assert.equal(f.definitions.size, 0);
  assert.equal(otherTools.size, 2);
  assert.equal(otherSkills.size, 1);
  f.s.id = 'api';
  f.api.refreshSelections(f.agent.id);
  assert.equal(f.registeredSkills.size, 1);
  assert.equal(f.definitions.size, 2);
  for (const {d,o} of stale) {
    assert.equal(o.when({agent:f.agent}), false);
    await assert.rejects(d.execute({}, {agent:f.agent}), /disabled/);
  }
  f.events.get('agent/disposed')({agent:f.agent});
  assert.equal(f.definitions.size, 0);
  assert.equal(f.registeredSkills.size, 0);
  assert.equal(otherTools.size, 2);
  f.api.dispose();
  assert.equal(otherTools.size, 0);
  assert.equal(otherSkills.size, 0);
});
test('skill provenance and snapshot: changing selection cannot change the advertised default or execution for this message',async()=>{
  const f=fixture();f.claim();f.load({...skill,provider:'other'});assert.equal(f.definitions.size,0);f.load();assert.equal(f.definitions.size,2);
  const d=f.definitions.get('imagen_generate').d;
  const props=d.parameters.properties??d.parameters;
  assert.equal(props.resolution.type,'integer');assert.equal(props.resolution.enum,undefined);assert.equal(props.resolution.default,1024);assert.equal(props.aspect_ratio.enum,undefined);assert.deepEqual(props.count.enum,[1,2,3,4]);
  f.s.resolutions=[4096];f.s.resolution=4096;const {p}=f.run();await flush();assert.equal(f.calls[0].selection.resolution,1024);assert.deepEqual(f.calls[0].args.images,[]);assert.equal(f.calls[0].args.count,2);
  f.finish();const value=await p;assert.equal(value.status,'completed');assert.equal(d.output.render({},value).filter(b=>b.type==='image').length,2);assert.equal(f.notices.length,0);
  f.claim();const next=f.definitions.get('imagen_generate').d.parameters;assert.equal((next.properties??next).resolution.default,4096);
});
test('menu selection is the advertised default and a single-call override stays local', async () => {
  const f = fixture();
  Object.assign(f.s, { resolutions:[1024,2048], resolution:1024 });
  f.claim(); f.load();
  const tool = f.definitions.get('imagen_generate').d;
  assert.equal((tool.parameters.properties ?? tool.parameters).resolution.default, 1024);
  const result = tool.execute({prompt:'portrait', resolution:1232, aspect_ratio:'7:5', images:[ref.attachmentId]},  {agent:f.agent,signal:new AbortController().signal});
  await flush();
  assert.equal(f.calls[0].args.resolution, 1232);
  assert.equal(f.calls[0].args.aspect_ratio, '7:5');
  assert.deepEqual(f.calls[0].args.images, [ref]);
  f.finish(); await result;
  const {p} = f.run(); await flush();
  assert.equal(f.calls[1].args.resolution, 1024);
  f.finish(); await p;
});
test('LoRA capability follows the claimed workflow on skill load and refreshes on later claims', async () => {
  let enabled = false;
  const checked = [];
  const f = fixture({workflowHasActiveTrigger(selection) { checked.push(selection.id); return enabled; }});
  Object.assign(f.s, {id:'comfy:a', kind:'comfy'});
  f.claim();
  Object.assign(f.s, {id:'api:b', kind:'api'});
  enabled = true;
  f.load();
  const tool = () => f.definitions.get('imagen_generate').d;
  const field = () => (tool().parameters.properties ?? tool().parameters).lora_trigger_word;
  assert.equal(field().type, 'string');
  assert.equal(field().description, 'Trigger word or phrase for the active LoRA.');
  assert.deepEqual(checked, ['comfy:a']);
  const request = args => tool().execute({prompt:'test', ...args}, {agent:f.agent,signal:new AbortController().signal});
  for (const invalid of [null, 12, ['word']]) await assert.rejects(request({lora_trigger_word:invalid}), /string/i);
  for (const args of [{}, {lora_trigger_word:'ink on paper'}, {lora_trigger_word:''}]) {
    const result = request(args);
    await flush();
    const {selection,args:sent} = f.calls.at(-1);
    assert.equal(selection.id,'comfy:a');
    assert.equal(Object.hasOwn(sent,'lora_trigger_word'),Object.hasOwn(args,'lora_trigger_word'));
    assert.equal(sent.lora_trigger_word,args.lora_trigger_word);
    f.finish(); await result;
  }
  f.claim();
  assert.equal(field(),undefined);
  assert.deepEqual(checked,['comfy:a']);
  await assert.rejects(request({lora_trigger_word:'api override'}), /Unsupported/);
  Object.assign(f.s,{id:'comfy:a', kind:'comfy'});
  enabled = false; f.claim();
  assert.equal(field(),undefined);
  await assert.rejects(request({lora_trigger_word:'disabled override'}), /Unsupported/);
  enabled = true; f.claim();
  assert.equal(field().type,'string');
  assert.deepEqual(checked,['comfy:a','comfy:a','comfy:a']);
});

test('disabled capabilities omit the tool fields, reject overrides and keep the configured baseline', async () => {
  const f = fixture();
  Object.assign(f.s, {resolutionEnabled:false, supportsImages:false, resolution:2048, resolutions:[2048,4096]});
  f.claim(); f.load();
  const tool = f.definitions.get('imagen_generate').d;
  const fields = tool.parameters.properties ?? tool.parameters;
  assert.equal(fields.resolution, undefined);
  assert.equal(fields.images, undefined);
  for (const arg of [{resolution:4096},{images:['test']}]) {
    await assert.rejects(tool.execute({prompt:'test',...arg},{agent:f.agent,signal:new AbortController().signal}), /Unsupported/);
  }
  const {p} = f.run(); await flush();
  assert.deepEqual(f.calls[0].args.images, []);
  assert.equal(f.calls[0].args.resolution, 2048);
  f.finish(); await p;
});
test('deadline detaches without cancellation; one multi-image wake, no duplicate submission',async()=>{
  const f=fixture({waitMs:5});f.claim();f.load();const {c,p}=f.run();const initial=await p;assert.equal(initial.status,'running');assert.ok(initial.task_id);c.abort();assert.equal(f.calls[0].opts.signal.aborted,false);f.finish();await flush();assert.equal(f.calls.length,1);assert.equal(f.notices.length,1);assert.equal(f.notices[0].content.filter(b=>b.type==='image').length,2);assert.equal(f.api.getTask('session',initial.task_id).status,'completed');assert.equal(f.api.getTask('other',initial.task_id),undefined);
});
test('immediate background cancellation is session-scoped and wakes without invented output',async()=>{
  const f=fixture({background:true});f.claim();f.load();const {p}=f.run();const {task_id}=await p;assert.equal(f.api.cancelTask('not-mine',task_id),undefined);assert.equal(f.calls[0].opts.signal.aborted,false);assert.equal(f.api.cancelTask('session',task_id).status,'cancelling');await flush();assert.equal(f.api.getTask('session',task_id).status,'cancelled');assert.equal(f.notices.length,1);
});
test('text-only chat gets IDs; card still carries images',async()=>{
  const f=fixture({vision:false});f.claim();f.load();const {p}=f.run();await flush();f.finish();const v=await p;const d=f.definitions.get('imagen_generate').d;const content=d.output.render({},v);assert.deepEqual(content.map(x=>x.type),['text']);assert.ok(content[0].text.includes(v.task_id));const card=d.presentResult({prompt:'test'},{content,meta:d.output.presentationMeta({},v)});assert.equal(card.content.filter(x=>x.type==='image').length,2);
});

test('malformed size overrides fail before dispatch and an empty image list is opt-in', async () => {
  const f = fixture(); f.claim(); f.load();
  const execute = args => f.definitions.get('imagen_generate').d.execute({prompt:'test', ...args}, {agent:f.agent, signal:new AbortController().signal});
  for (const args of [{resolution:0},{resolution:1.5},{resolution:'1024'},{aspect_ratio:''},{aspect_ratio:null},{aspect_ratio:'0:1'},{aspect_ratio:'1:2:3'}]) {
    await assert.rejects(execute(args));
  }
  assert.equal(f.calls.length, 0);
  const result = execute({images:[]}); await flush();
  assert.deepEqual(f.calls[0].args.images, []);
  f.finish(); await result;
});
