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
function fixture({background=false,vision=true,waitMs=1000}={}) {
  const definitions=new Map(),events=new Map(),calls=[],notices=[];
  let complete,fail;
  const s={id:'api',name:'image',supportsImages:true,resolutions:['1K'],ratios:['1:1'],resolution:'1K',background};
  const agent={id:'session',status:'idle',session:{id:'session',deriveMessages:()=>[{role:'user',source:{kind:'user'},content:[{type:'image',attachment:ref}]}]},model:{current:()=>({provider:'test',model:'chat'})},followup:m=>notices.push(m),inject:m=>notices.push(m),ctx:{tools:{register(d,o){definitions.set(d.name,{d,o});return ()=>definitions.delete(d.name);}}}};
  const ctx={on(e,f){events.set(e,f);return ()=>events.delete(e);},agents:{get:id=>id==='session'?agent:undefined},get:()=>({resolveModelInfo:async()=>({inputModalities:vision?['image']:['text']})})};
  const api=installTools(ctx,{skills:{imagen:skill},getSelection:()=>s.id==='off'?undefined:s,waitMs,generate:(selection,args,opts)=>new Promise((res,rej)=>{calls.push({selection,args,opts});complete=res;fail=rej;opts.signal.addEventListener('abort',()=>rej(Error('cancelled')));})});
  function claim(){events.get('agent/inbox/claimed')({agent,message:{source:{kind:'user'}}});}
  function load(value={...skill,provider:'runtime'}){events.get('tools/result')({name:'skill',arguments:{name:'imagen'},agent},{isError:false,value});}
  function run(){const c=new AbortController();return {c,p:definitions.get('imagen_generate').d.execute({prompt:'test'}, {agent,signal:c.signal})};}
  return {api,s,agent,events,calls,notices,claim,load,definitions,run,finish:()=>complete([ref,ref]),fail:()=>fail(Error('provider failed'))};
}
const flush=()=>new Promise(res=>setImmediate(res));
test('turning generation off removes its tool on the next message and preserves task lookup', () => {
  const f = fixture();
  f.claim();
  f.load();
  f.s.id = 'off';
  f.claim();
  assert.equal(f.definitions.has('imagen_generate'), false);
  assert.equal(f.definitions.has('imagen_task'), true);
  f.s.id = 'api';
  f.claim();
  assert.equal(f.definitions.has('imagen_generate'), true);
});
test('skill provenance and snapshot: changing selection cannot change the advertised enum or execution for this message',async()=>{
  const f=fixture();f.claim();f.load({...skill,provider:'other'});assert.equal(f.definitions.size,0);f.load();assert.equal(f.definitions.size,2);
  const d=f.definitions.get('imagen_generate').d;
  const props=d.parameters.properties??d.parameters;
  assert.deepEqual(props.resolution.enum,['1K']);assert.deepEqual(props.count.enum,[1,2,3,4]);
  f.s.resolutions=['4K'];f.s.resolution='4K';const {p}=f.run();await flush();assert.equal(f.calls[0].selection.resolution,'1K');assert.deepEqual(f.calls[0].args.images,[ref]);assert.equal(f.calls[0].args.count,2);
  f.finish();const value=await p;assert.equal(value.status,'completed');assert.equal(d.output.render({},value).filter(b=>b.type==='image').length,2);assert.equal(f.notices.length,0);
  f.claim();const next=f.definitions.get('imagen_generate').d.parameters;assert.deepEqual((next.properties??next).resolution.enum,['4K']);
});
test('menu selection is the advertised default and a single-call override stays local', async () => {
  const f = fixture();
  Object.assign(f.s, { resolutions:['1K','2K'], resolution:'1K' });
  f.claim(); f.load();
  const tool = f.definitions.get('imagen_generate').d;
  assert.equal((tool.parameters.properties ?? tool.parameters).resolution.default, '1K');
  const result = tool.execute({prompt:'portrait', resolution:'2K'}, {agent:f.agent,signal:new AbortController().signal});
  await flush();
  assert.equal(f.calls[0].args.resolution, '2K');
  f.finish(); await result;
  const {p} = f.run(); await flush();
  assert.equal(f.calls[1].args.resolution, '1K');
  f.finish(); await p;
});
test('disabled capabilities omit the tool fields, reject overrides and keep the configured baseline', async () => {
  const f = fixture();
  Object.assign(f.s, {resolutionEnabled:false, supportsImages:false, resolution:'2K', resolutions:['2K','4K']});
  f.claim(); f.load();
  const tool = f.definitions.get('imagen_generate').d;
  const fields = tool.parameters.properties ?? tool.parameters;
  assert.equal(fields.resolution, undefined);
  assert.equal(fields.images, undefined);
  for (const arg of [{resolution:'4K'},{images:['test']}]) {
    await assert.rejects(tool.execute({prompt:'test',...arg},{agent:f.agent,signal:new AbortController().signal}), /Unsupported/);
  }
  const {p} = f.run(); await flush();
  assert.deepEqual(f.calls[0].args.images, []);
  assert.equal(f.calls[0].args.resolution, '2K');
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
