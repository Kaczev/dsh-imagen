import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {readFileSync} from 'node:fs';
import {mkdtemp, readFile, readdir, rm, stat, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {generate,prepareWorkflow} from '../providers/generate.mjs';
import {recoverTask} from './tasks.mjs';
import {profileFor} from '../providers/capabilities.mjs';

// Use the actual SDK when installed. Isolate host callbacks in a source-only checkout.
const standins = {
  '@deepseek-ai/dsh-tools':'export const defineTool=x=>x;',
  '@deepseek-ai/dsh-llm':'export const createUserMessage=x=>x;',
  '@deepseek-ai/dsh-skill':'export const renderSkillContent=x=>x.content;',
  '@deepseek-ai/schemastery':'const schema=new Proxy({}, {get:()=>()=>schema}); export default schema;',
  '@deepseek-ai/dsh-credentials':'export const credentialKey=(scope,id)=>`${scope}/${id}`;',
};
registerHooks({resolve(spec,ctx,next){try{return next(spec,ctx);}catch(e){if(!(spec in standins))throw e;return {url:`data:text/javascript,${encodeURIComponent(standins[spec])}`,shortCircuit:true};}}});
const {installTools}=await import('./tools.mjs');
const {renderSkillContent}=await import('@deepseek-ai/dsh-skill');
const {createWorkflowActions}=await import('./workflow-actions.mjs');
const {createConfiguration, validateConfig, CUSTOM_WORKFLOW}=await import('./config.mjs');
const workflowSkill={name:'imagen-workflow',content:'workflow instructions',resourceBase:{kind:'directory',path:'/skills/imagen-workflow'}};
const ref={attachmentId:'test',mediaType:'image/png',bytes:8,width:1,height:1};
const skill={name:'imagen',content:'instructions',resourceBase:{kind:'directory',path:'/skills/imagen'}};
function fixture({background=false,vision=true,waitMs=1000,workflowHasActiveTrigger,workflowActions,nodeLookup,definition=skill,attachments,provider,services={},session={},checkpoints}={}) {
  const definitions=new Map(),registeredSkills=new Map(),events=new Map(),calls=[],notices=[];
  const started=Promise.withResolvers();
  let complete,fail;
  const s={id:'api',name:'image',supportsImages:true,resolutions:[1024],ratios:['1:1'],resolution:1024,background};
  function scope(registry) {
    return { register(d) { registry.set(d.name,{d}); return () => registry.delete(d.name); } };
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
  Object.assign(agent.session,session);
  const agents = new Map([[agent.id, agent]]);
  const selections = new Map([[agent.id, s]]);
  let reminder;
  const llm={resolveModelInfo:async()=>({inputModalities:vision?['image']:['text']})};
  const ctx={attachments,bail:services.bail,systemPrompt:{context(value){reminder=value;return ()=>{reminder=undefined;};}},on(e,f){events.set(e,f);return ()=>events.delete(e);},agents:{get:id=>agents.get(id),list:()=>[...agents.values()]},get:key=>key==='llm'?llm:services[key]};
  const api=installTools(ctx,{checkpoints,skills:{imagen:definition,workflow:workflowSkill},workflowActions,nodeLookup,workflowHasActiveTrigger,getSelection:id=>selections.get(id)?.id==='off'?undefined:selections.get(id),waitMs,generate:provider ?? ((selection,args,opts)=>new Promise((res,rej)=>{calls.push({selection,args,opts});complete=res;fail=rej;opts.signal.addEventListener('abort',()=>rej(Error('cancelled')));started.resolve();}))});
  function claim(){events.get('agent/inbox/claimed')({agent,message:{source:{kind:'user'}}});}
  function load(value, name='imagen'){events.get('tools/result')({name:'skill',arguments:{name},agent},{isError:false,value:value??{...registeredSkills.get(name)?.d,provider:'runtime'}});}
  function run(args={}){const c=new AbortController();return {c,p:definitions.get('imagen_generate').d.execute({prompt:'test',...args}, {agent,signal:c.signal})};}
  return {api,s,agent,agents,selections,agentContext,registeredSkills,events,calls,notices,claim,load,definitions,run,started:started.promise,reminder:()=>reminder?.text({agent}),finish:(result=[ref,ref])=>complete(result),fail:()=>fail(Error('provider failed'))};
}
const flush=()=>new Promise(res=>setImmediate(res));

function configured(model) {
  return createConfiguration({},validateConfig({connections:[{id:'one',name:'One',url:'https://one.invalid/v1',models:[model]}]})).getSelection('session');
}
const generationSkill={...skill,content:readFileSync(new URL('../skills/imagen/SKILL.md',import.meta.url),'utf8').split('---\n')[2]};

test('one loaded skill routes by output type and validates the selected branch before submission',async t=>{
  const calls=[];
  const f=fixture({definition:generationSkill,provider:async(s,a)=>{calls.push([s.modelId,a.type,a.resolution]);return [ref];}});
  t.after(()=>f.api.dispose());await f.api.ready;
  const image=configured({id:'photo',...profileFor('gpt-image-2.6-flare')});
  const video=configured({id:'clip',...profileFor('','seedance')});
  f.selections.set('session',{...image,videoSelection:video});f.claim();f.load();
  const schema=f.definitions.get('imagen_generate').d.parameters,fields=schema.properties??schema;
  assert.deepEqual(fields.type.enum,['image','gif','svg','video']);
  assert.equal(fields.resolution.default,undefined);
  assert.ok(fields.first_frame && fields.last_frame && fields.mask);
  await assert.rejects(f.run().p,/output type|missing required property "type"/);
  await assert.rejects(f.run({type:'image',duration:5}).p,/Unsupported/);
  await assert.rejects(f.run({type:'video',count:2}).p,/Unsupported/);
  await assert.rejects(f.run({type:'video',resolution:1024}).p,/resolution/);
  await f.run({type:'video'}).p;await f.run({type:'image'}).p;
  assert.deepEqual(calls,[['clip','video','720p'],['photo','image',1024]]);
});

test('same-named model parameters keep branch-specific types, options and defaults',async t=>{
  const calls=[],check=[];
  const checkpoints={resume:async()=>{},begin:async(sid,id,s)=>check.push(s.protocol),submitted:async(id,up)=>check.push(up),finish:async()=>check.push('finished')};
  const f=fixture({definition:generationSkill,checkpoints,provider:async(s,a,o)=>{
    calls.push([a.type,a.style,a.depth,a.smooth,a.seed]);await o.onSubmitted('job');return [ref];
  }});
  t.after(()=>f.api.dispose());await f.api.ready;
  const image=configured({id:'still',...profileFor('','prediction-image'),extensions:[
    {name:'style',type:'string',description:'Finish.',enum:['flat','matte'],default:'flat'},
    {name:'depth',type:'integer',description:'Depth.',min:1,max:3,default:2},
  ]});
  const video=configured({id:'movie',...profileFor('','prediction-video'),extensions:[
    {name:'style',type:'integer',description:'Preset.',enum:[1,2],default:1},
    {name:'depth',type:'number',description:'Motion depth.',min:0,max:1},
    {name:'smooth',type:'boolean',description:'Smooth motion.',default:false},
  ]});
  f.selections.set('session',{...image,videoSelection:video});f.claim();f.load();
  const schema=f.definitions.get('imagen_generate').d.parameters,fields=schema.properties??schema;
  assert.deepEqual(fields.style.oneOf.map(x=>x.type),['string','integer']);
  assert.equal(fields.style.default,undefined);assert.equal(fields.depth.type,'number');
  for(const args of [{type:'image',style:1},{type:'video',style:'flat'},{type:'image',smooth:false},
    {type:'image',depth:1.5},{type:'video',depth:2},{type:'image',undeclared:true}]) await assert.rejects(f.run(args).p);
  await f.run({type:'image',seed:0}).p;
  await f.run({type:'video',depth:0.5}).p;
  assert.deepEqual(calls,[['image','flat',2,undefined,0],['video',1,0.5,false,undefined]]);
  assert.deepEqual(check,['prediction-image','job','finished','prediction-video','job','finished']);
});

test('the tool derives shot duration instead of using the model default and checks explicit totals',async t=>{
  const calls=[],f=fixture({definition:generationSkill,provider:async(s,a)=>{calls.push(a);return [ref];}});
  t.after(()=>f.api.dispose());await f.api.ready;
  const profile=profileFor('','prediction-video');
  Object.assign(profile.capabilities,{maxShots:2,fps:['24','30']});
  const s=configured({id:'shots',...profile});
  f.selections.set('session',s);f.claim();f.load();
  const schema=f.definitions.get('imagen_generate').d.parameters,fields=schema.properties??schema;
  assert.deepEqual(fields.fps.enum,[24,30]);assert.ok(fields.shots);assert.equal(fields.source_video,undefined);
  const shots=[{prompt:'A',duration:2},{prompt:'B',duration:4}];
  for(const args of [{duration:5},{fps:23},{shots:[...shots,shots[0]]},{shots:[{prompt:' ',duration:5}]}]) await assert.rejects(f.run({shots,...args}).p);
  await f.run({shots,fps:24}).p;
  assert.equal(calls.length,1);assert.equal(calls[0].duration,6);assert.deepEqual(calls[0].shots,shots);
});

test('media references use conversation files, bounded DSH filesystem reads and HTTPS without fetching URLs',async t=>{
  const {resolveFileInputs}=await import('./inputs.mjs');
  const {MAX_VIDEO_BYTES}=await import('./media.mjs');
  const video={attachmentId:'sha256:'+'1'.repeat(64),name:'v.mp4',bytes:42,mediaType:'video/mp4'};
  const session={id:'chat',header:{cwd:tmpdir()},readEvents:async()=>[{type:'user/message',data:{content:[{type:'file',attachment:video}]}}]};
  const other={...video,attachmentId:'sha256:'+'2'.repeat(64)};
  const tasks=[{session_id:'other',status:'completed',media:[{file:other}]}];
  const signal=new AbortController().signal,reads=[];
  const fs={resolve:async(name,opts)=>{assert.equal(opts.cwd,tmpdir());return {displayPath:name};},stat:async()=>({type:'file'}),
    readBytes:async(target,abort,limit)=>{assert.equal(abort,signal);reads.push([target.displayPath,limit]);return Buffer.from('sound');}};
  const resolve=spec=>resolveFileInputs({get:key=>key==='fs'?fs:undefined},session,tasks,spec,signal);
  t.mock.method(globalThis,'fetch',()=>assert.fail('unexpected remote read'));
  await assert.rejects(resolve({source_video:other.attachmentId}),/conversation/);
  await assert.rejects(resolve({reference_audio:['11111111']}),/audio/);
  await assert.rejects(resolve({videos:['http://example.invalid/v.mp4']}),/HTTPS/);
  await assert.rejects(resolve({source_video:'https://user@example.invalid/v.mp4'}),/credentials/);
  const url='https://example.invalid/movie.mp4',spec={source_video:'11111111',videos:['11111111',url],reference_audio:['voice.wav']};
  await resolve(spec);
  assert.deepEqual(spec.source_video,video);assert.deepEqual(spec.videos,[video,url]);
  assert.deepEqual(spec.reference_audio,[{name:'voice.wav',mediaType:'audio/wav',data:Buffer.from('sound')}]);
  assert.deepEqual(reads,[['voice.wav',MAX_VIDEO_BYTES-video.bytes]]);
});

test('video frame inputs admit an original PNG file digest independently of its preview',async t=>{
  const file={attachmentId:'sha256:0974f959'+'a'.repeat(56),name:'imagen-1.png',bytes:8};
  const preview={...ref,attachmentId:'sha256:'+'b'.repeat(64)};
  const bytes=Buffer.from('89504e470d0a1a0a','hex');
  const original={...ref,attachmentId:file.attachmentId};
  let reads=0;
  const attachments={imageLimits:{maxImageBytes:64,maxMessageImageBytes:128,maxImagesPerMessage:2},
    readFileStream(value){assert.deepEqual(value,file);reads++;return [bytes];},
    async saveImages(inputs){assert.deepEqual(inputs,[{data:bytes,name:file.name,mediaType:'image/png'}]);return [original];}};
  const events=[{type:'tool/result',data:{message:{content:[{type:'file',attachment:file},{type:'image',attachment:preview}]}}}];
  const f=fixture({attachments,session:{readEvents:async()=>events},provider:async(_,args)=>{
    assert.deepEqual(args.first_frame,original);assert.deepEqual(args.last_frame,original);return [ref];
  }});
  t.after(()=>f.api.dispose());await f.api.ready;
  f.selections.set('session',configured({id:'clip',...profileFor('','seedance')}));f.claim();f.load();
  const args={first_frame:'0974f959',last_frame:'0974f959'};
  assert.equal((await f.run(args).p).status,'completed');assert.equal(reads,1);
  file.bytes=65;
  await assert.rejects(f.run(args).p,/byte limit/);assert.equal(reads,1);
});

test('custom video profile controls schema, reference resolution and the real wire request',async t=>{
  const profile=profileFor('unknown','grok-video');
  Object.assign(profile.capabilities,{maxDuration:30,audio:false});
  profile.capabilities.resolutions.push('1440p');profile.capabilities.referenceResolutions.push('1440p');
  const s=configured({id:'custom:video',...profile,showResolution:false,defaults:{resolution:'1440p',duration:30}});
  const source={...ref,attachmentId:'sha256:'+'1'.repeat(64)};
  const requests=[],saved=[];
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    requests.push([url,init.body&&JSON.parse(init.body)]);
    return Response.json(init.body?{request_id:'v1'}:{status:'failed'});
  });
  const checkpoints={resume:async()=>{},begin:async(sid,id)=>saved.push([sid,id]),submitted:async(id,v)=>saved.push([id,v]),finish:async id=>saved.push([id])};
  const attachments={readImage:async image=>{assert.deepEqual(image,source);return {data:Buffer.from('test')};}};
  const f=fixture({checkpoints,attachments,definition:generationSkill,vision:false,provider:(s,a,o)=>generate(s,a,o,attachments),
    session:{deriveMessages:()=>[{role:'user',content:[{type:'image',attachment:source}]}]}});
  t.after(()=>f.api.dispose());await f.api.ready;
  f.selections.set('session',s);f.claim();
  assert.equal(f.definitions.size,0);
  const current=f.registeredSkills.get('imagen').d;
  assert.match(current.content,/match the boundary frames/);assert.doesNotMatch(current.content,/Motion review|Local edits/);
  f.load();const p=f.definitions.get('imagen_generate').d.parameters, fields=p.properties??p;
  for (const key of ['count','type','audio','voices','quality']) assert.equal(fields[key],undefined);
  assert.equal(fields.resolution.default,'1440p');assert.equal(fields.duration.default,30);
  const result=await f.run({first_frame:'11111111',last_frame:'11111111',keyframes:[{image:'11111111',timestamp_s:10}]}).p;
  assert.equal(result.status,'failed');
  const image={url:'data:image/png;base64,dGVzdA=='};
  assert.deepEqual(requests,[['https://one.invalid/v1/videos/generations',{model:'custom:video',prompt:'test',duration:30,resolution:'1440p',image,last_frame:image,keyframes:[{image,timestamp_s:10}]}],['https://one.invalid/v1/videos/v1',undefined]]);
  assert.deepEqual(saved,[['session',result.task_id],[result.task_id,'v1'],[result.task_id]]);
});

test('Grok image submission diagnostics reach both the tool reply and task lookup',async t=>{
  const id='grok-imagine-image-2.0';
  const f=fixture({provider:(s,a,o)=>generate(s,a,o,{})});
  t.after(()=>f.api.dispose());await f.api.ready;
  f.selections.set('session',configured({id,...profileFor(id)}));
  const fetch=t.mock.method(globalThis,'fetch',async()=>Response.json({error:{type:'upstream_error',message:'Service temporarily unavailable'}},{status:502}));
  f.claim();f.load();
  const result=await f.run().p;
  assert.equal(result.status,'failed');
  assert.match(result.error,/HTTP 502.*upstream_error: Service temporarily unavailable.*submission status unknown/);
  assert.equal(f.api.getTask('session',result.task_id).error,result.error);
  assert.equal(fetch.mock.callCount(),1);
});

test('GIF requests use automatic size unless explicitly sized',async t=>{
  const model='gpt-image-2.6-flare', bodies=[];
  const s=configured({id:model,...profileFor(model),defaults:{resolution:1024,aspect_ratio:'1:1'}});
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    bodies.push(JSON.parse(init.body));
    return Response.json({error:{message:'mock'}} ,{status:400});
  });
  const f=fixture({definition:generationSkill,provider:(s,a,o)=>generate(s,a,o,{})});
  t.after(()=>f.api.dispose());await f.api.ready;
  f.selections.set('session',s);f.claim();f.load();
  await f.run({type:'gif',count:1}).p;
  await f.run({type:'gif',resolution:832}).p;
  await f.run({type:'gif',resolution:'auto'}).p;
  assert.deepEqual(bodies,['auto','832x832','auto'].map(size=>({model,prompt:'test',n:1,size,output_format:'gif'})));
});

test('image profile defaults, hidden picker overrides and recovered original all agree',async t=>{
  const profile=profileFor('gpt-image-2.6-flare');
  const s=configured({id:'custom:art',...profile,showResolution:false,defaults:{resolution:1024,quality:'low',complexity:'medium'}});
  const png=readFileSync(new URL('../assets/icon.png',import.meta.url));
  const attachments={saveImages:async()=>[ref],saveFile:async({data,name})=>({attachmentId:'file',bytes:data.length,name})};
  const bodies=[];
  t.mock.method(globalThis,'fetch',async(url,init)=>{bodies.push(JSON.parse(init.body));return Response.json({data:[{b64_json:png.toString('base64')}]});});
  const f=fixture({attachments,definition:generationSkill,vision:false,provider:(s,a,o)=>generate(s,a,o,attachments)});
  t.after(()=>f.api.dispose());await f.api.ready;f.selections.set('session',s);f.claim();f.load();
  const {output,parameters:p}=f.definitions.get('imagen_generate').d;
  assert.equal((p.properties??p).resolution.default,1024);
  const first=await f.run({resolution:'1536x1024',quality:'high',complexity:'low',format:'webp',compression:0}).p;
  assert.equal(first.status,'completed',first.error);
  const content=output.render({},first), meta=output.presentationMeta({},first);
  assert.deepEqual(content.map(b=>b.type),['text','file']);
  const events=[{type:'tool/call',data:{name:'imagen_generate',callId:'c'}},{type:'tool/result',data:{meta,message:{role:'tool',source:{kind:'tool',callId:'c'},toolCallId:'c',content}}}];
  assert.deepEqual(recoverTask(events,first.task_id,'session').media,first.media);
  assert.equal(recoverTask(events,first.task_id,'other'),undefined);
  await f.run().p;
  await f.run({aspect_ratio:'3:2'}).p;
  assert.deepEqual(bodies,[{model:s.modelId,prompt:'test',n:1,size:'1536x1024',quality:'high',complexity:'low',output_format:'webp',output_compression:0},
    {model:s.modelId,prompt:'test',n:1,size:'1024x1024',quality:'low',complexity:'medium'},
    {model:s.modelId,prompt:'test',n:1,size:'1536x1024',quality:'low',complexity:'medium'}]);
});

test('resume only looks up acknowledged jobs, publishes a file-only video and warns on uncertain submission',async t=>{
  const selection=configured({id:'other',...profileFor('','grok-video')});
  const file={attachmentId:'movie',name:'movie.mp4',bytes:78};
  const calls=[],finished=[];
  const checkpoints={resume:async(sid,accept)=>{
    await accept('accepted',selection,{type:'video',count:1},'upstream');
    await accept('unknown',selection,{type:'video',count:1});
  },finish:async id=>finished.push(id)};
  const f=fixture({checkpoints,vision:false,provider:async(s,a,o)=>{calls.push(o.resume);return {images:[],media:[{kind:'video',file}]};}});
  t.after(()=>f.api.dispose());await f.api.ready;await flush();
  assert.deepEqual(calls,['upstream']);assert.deepEqual(finished.sort(),['accepted','unknown']);
  assert.match(f.api.getTask('session','unknown').error,/status unknown/);
  const events=f.notices.map(data=>({type:'user/message',data:{...data,role:'user'}}));
  assert.deepEqual(recoverTask(events,'accepted','session').media,[{kind:'video',file}]);
  assert.equal(recoverTask(events,'accepted','another'),undefined);
  events.find(e=>e.data.source.task_id==='accepted').data.content=events.find(e=>e.data.source.task_id==='accepted').data.content.slice(0,1);
  assert.equal(recoverTask(events,'accepted','session'),undefined);
});

function receipt(definition=skill, tool='imagen_task') {
  const text=renderSkillContent({...definition,provider:'runtime'});
  return [
    {seq:1,type:'tool/call',data:{name:'skill',arguments:JSON.stringify({name:definition.name}),callId:'load'}},
    {seq:2,type:'tool/result',data:{message:{source:{kind:'tool',callId:'load'},toolCallId:'load',isError:false,content:[{type:'text',text}]}}},
    {seq:3,type:'request/header',data:{header:{tools:[{name:tool}]}}},
  ];
}
function replay(f, history, own=()=>true) {
  Object.assign(f.agent.session,{readEvents:async()=>history,isOwnSeq:own});
  return (kind='enter')=>f.events.get('agent/pre-step')({agent:f.agent},()=>({kind,startsRequestSeries:true,messages:[]}));
}
test('resume restores image tools before the first tool snapshot for wake and user input', async () => {
  for (const kind of ['dsh-lpipe-wake', 'user']) {
    const f=fixture(), history=Promise.withResolvers(), step=replay(f,history.promise);
    const created=f.events.get('agent/created')({agent:f.agent,source:'resume'});
    await flush();
    assert.equal(f.definitions.size,0);
    history.resolve(receipt());
    await created;
    f.events.get('agent/inbox/claimed')({agent:f.agent,message:{source:{kind}}});
    // AgentLoop pins the exact definitions before it dispatches pre-step.
    const first=new Map(f.definitions);
    assert.deepEqual([...first.keys()],['imagen_task','imagen_generate'],kind);
    assert.deepEqual((await step()).messages,[]);
    for (const [name,entry] of first) {
      assert.equal(f.definitions.get(name),entry);
    }
    f.api.dispose();
  }
});
test('plugin reload waits for live session history without admitting inherited receipts', async () => {
  for (const own of [true,false]) {
    const history=Promise.withResolvers();
    const f=fixture({session:{readEvents:()=>history.promise,isOwnSeq:()=>own}});
    let ready=false;
    const done=f.api.ready.then(()=>{ready=true;});
    await flush();
    assert.equal(ready,false);
    history.resolve(receipt());
    await done;
    assert.equal(f.definitions.size,own ? 2 : 0);
    f.api.dispose();
  }
});
test('restore own skill receipt once, preserve next and reject stale agent registrations', async () => {
  const f=fixture(), step=replay(f,receipt());
  await step('reject');
  assert.equal(f.definitions.size,0);
  const result=await step();
  assert.deepEqual(result,{kind:'enter',startsRequestSeries:true,messages:[]});
  assert.deepEqual([...f.definitions.keys()],['imagen_task','imagen_generate']);
  assert.match(f.registeredSkills.get('imagen').d.description,/^Use to/);
  f.agent.session.readEvents=async()=>assert.fail('duplicate read');
  await step();
  assert.equal(f.calls.length,0);
  const late=fixture(), pending=Promise.withResolvers(), recover=replay(late,pending.promise);
  const entering=recover(); await flush();
  late.events.get('agent/disposed')({agent:late.agent});
  pending.resolve(receipt()); await entering;
  assert.equal(late.definitions.size,0);
});
test('fork, failed or mismatched receipts, unconfirmed calls, plain text and off never grant access',async()=>{
  for(const reason of ['fork','failed','id','missing header','text','off']) {
    const f=fixture(), events=receipt();
    if(reason==='failed') events[1].data.message.isError=true;
    if(reason==='id') events[1].data.message.toolCallId='other';
    if(reason==='missing header') events.pop();
    if(reason==='text') events.splice(0,3,{seq:1,type:'user/message',data:{source:{kind:'user'},content:events[1].data.message.content}});
    if(reason==='off'){ f.s.id='off'; f.claim(); }
    const step=replay(f,events,()=>reason!=='fork');
    const result=await step();
    assert.equal(f.definitions.size,0,reason);
    if(!['failed','id'].includes(reason)) assert.equal(result.messages.length,0,reason);
  }
});
test('old skills get one recovery notice across turns and resumes, then load normally',async()=>{
  const old=receipt({...skill,content:'old'}), f=fixture(), step=replay(f,old);
  const {messages:[notice]}=await step();
  assert.equal(f.definitions.size,0);
  assert.match(notice.content[0].text,/Load the imagen skill/);
  assert.deepEqual((await step()).messages,[]);
  const next=fixture();
  assert.deepEqual((await replay(next,[...old,{type:'user/message',seq:4,data:notice}])()).messages,[]);
  next.load(); assert.equal(next.definitions.size,2);
});
test('direct workflow invocation restores only workflow tools in ComfyUI',async()=>{
  const f=fixture({workflowActions:createWorkflowActions({})});
  f.s.kind='comfy'; f.claim();
  const [,result,header]=receipt(workflowSkill,'imagen_workflow');
  const event={seq:1,type:'user/message',data:{source:{kind:'skill-invocation',form:'instructions',name:'imagen-workflow'},content:result.data.message.content}};
  const step=replay(f,[event,header]);
  await f.events.get('agent/created')({agent:f.agent,source:'resume'});
  assert.deepEqual([...f.definitions.keys()],['imagen_workflow','imagen_nodes']);
  assert.deepEqual((await step()).messages,[]);
});
test('folded images and old Focus labels resolve in order with no plugin bridge or file access',async()=>{
  const another={...ref,attachmentId:`sha256:${'a'.repeat(64)}`};
  const f=fixture({services:{bail:()=>assert.fail('unexpected plugin dependency')}});
  f.agent.session.readEvents=async()=>[
    {type:'user/message',data:{content:[{type:'image',attachment:ref}]}},
    {type:'tool/result',data:{message:{id:'pic',content:[{type:'image',attachment:another}]}}},
    {type:'user/message',data:{source:{kind:'dsh-lpipe-focus',layer:'image-ids',form:'notice',messageIds:['pic']},
      content:[{type:'text',text:'<system-reminder>Image IDs in message order: I2</system-reminder>'}]}},
  ];
  f.load();
  const fields=f.definitions.get('imagen_generate').d.parameters;
  assert.doesNotMatch((fields.properties??fields).images.description,/Focus/);
  const {p}=f.run({images:['I2','test','SHA256:AAAAAAAA']});await Promise.race([p,f.started]);
  assert.deepEqual(f.calls[0].args.images,[another,ref,another]);
  f.finish();await p;
  await assert.rejects(f.run({images:['I9']}).p,/Unknown Focus image I9/);
  const independent=fixture();independent.load();
  await assert.rejects(independent.run({images:['I1']}).p,/Unknown Focus image I1/);
  assert.equal(independent.calls.length,0);
});

for (const action of ['load', 'draft']) test(`${action} switches a running session from saved A and updates generation in the same turn`, async () => {
  const graph = label => ({1:{class_type:'Draw', inputs:{prompt:label}}});
  const a = {id:'a', name:'Saved A', graph:graph('a'), bindings:{prompt:'1.prompt'}, url:'http://a.test:8188'};
  const b = {id:'b', name:'Saved B', graph:graph('b'), bindings:{prompt:'1.prompt'}, url:'http://b.test:8188'};
  const state = createConfiguration({}, {connections:[], workflows:[a,b], workflowFolder:'', lastSelection:{id:'comfy:a'}});
  const actions = createWorkflowActions(state, {}, async () => ({bindings:a.bindings}));
  const lookupUrls = [];
  const f = fixture({workflowActions:actions, nodeLookup:async url => { lookupUrls.push(url); return {}; }});
  f.selections.get = state.getSelection;
  f.claim(); f.load(); f.load(undefined,'imagen-workflow');
  f.agent.status = 'running';
  const exec = {agent:f.agent,signal:new AbortController().signal};
  const execute = (name,args) => f.definitions.get(name).d.execute(args,exec);
  const args = action === 'load' ? {action,workflow_id:b.id} : {action,name:'New graph',graph:graph('draft')};
  const output = await execute('imagen_workflow',args);
  const expectedId = action === 'load' ? 'comfy:b' : CUSTOM_WORKFLOW;
  assert.equal(state.selection('session').id,expectedId);
  assert.equal(state.selection('other').id,'comfy:a');
  assert.equal(output.active.kind,action === 'load' ? 'saved' : 'draft');
  assert.equal(output.active.name,action === 'load' ? b.name : args.name);
  if (action === 'draft') await execute('imagen_workflow',args);
  await execute('imagen_nodes',{query:'Draw'});
  assert.deepEqual(lookupUrls,[action === 'load' ? b.url : a.url]);
  const result = f.run();
  await flush();
  assert.equal(f.calls.at(-1).selection.id,expectedId);
  assert.deepEqual(f.calls.at(-1).selection.graph,action === 'load' ? b.graph : args.graph);
  f.finish([ref]);
  assert.equal((await result.p).status,'completed');
  f.api.dispose();
});

test('save refreshes a running session so generation reads the new saved workflow', {timeout:3000}, async t => {
  const folder = await mkdtemp(path.join(tmpdir(), 'imagen-tool-save-'));
  t.after(() => rm(folder, {recursive:true, force:true}));
  const graph = {1:{class_type:'Draw', inputs:{prompt:'draft'}}};
  const source = {id:'a', name:'Original', graph, bindings:{prompt:'1.prompt'}, url:'http://a.test:8188'};
  let stored = {connections:[], workflows:[source], workflowFolder:folder, lastSelection:{id:'comfy:a'}};
  const ctx = {fiber:{entry:'imagen'},get:() => ({edit:async (_, apply) => { stored = apply(stored); }})};
  const state = createConfiguration(ctx, stored);
  const actions = createWorkflowActions(state, undefined, async () => ({bindings:source.bindings}));
  const f = fixture({workflowActions:actions});
  t.after(() => f.api.dispose());
  f.selections.get = state.getSelection;
  f.claim(); f.load(); f.load(undefined,'imagen-workflow');
  f.agent.status = 'running';
  const exec = {agent:f.agent,signal:new AbortController().signal};
  const execute = args => f.definitions.get('imagen_workflow').d.execute(args,exec);
  await execute({action:'draft',name:'Working graph',graph});
  const [resultOfSave] = await Promise.all([
    execute({action:'save',name:'Final graph'}),
    assert.rejects(execute({action:'save',name:'Stale copy'}), /selection changed/),
  ]);
  const {saved, active, draft} = resultOfSave;
  assert.equal(stored.workflows.length,2);
  assert.deepEqual(await readdir(folder),['Final graph.json']);
  assert.deepEqual(active, {kind:'saved',name:'Final graph',workflow_id:saved.id});
  assert.equal(draft,null);
  assert.equal(saved.path,'Final graph.json');
  assert.equal(f.reminder(),'The active ComfyUI workflow is Final graph.');
  assert.deepEqual((await execute({action:'inspect'})).graph,graph);

  const result = f.run();
  await flush();
  const call = f.calls.at(-1);
  assert.equal(call.selection.id,`comfy:${saved.id}`);
  assert.equal(call.selection.path,saved.path);
  assert.equal(call.selection.url,source.url);
  assert.equal(call.selection.draft,undefined);
  assert.deepEqual((await prepareWorkflow(call.selection,call.args,call.opts.signal)).graph,{
    1:{class_type:'Draw', inputs:{prompt:'test'}},
  });
  f.finish([ref]);
  assert.equal((await result.p).status,'completed');
});

test('a stale or aborted workflow activation leaves the current selection and draft intact', async t => {
  for (const reason of ['manual switch and return', 'abort while queued']) await t.test(reason, async () => {
    const graph = {1:{class_type:'Draw',inputs:{prompt:'test'}}};
    const rows = ['a','b'].map(id => ({id,name:id,graph,bindings:{prompt:'1.prompt'}}));
    let resumeEdit, resumeAnalysis;
    const editing = new Promise(resolve => { resumeEdit = resolve; });
    const analyzing = new Promise(resolve => { resumeAnalysis = resolve; });
    const activated = [];
    const config = {connections:[],workflows:rows,workflowFolder:'',lastSelection:{id:'comfy:a'}};
    const ctx = {fiber:{entry:'imagen'},get:() => ({edit:async () => editing})};
    const state = createConfiguration(ctx, config, undefined, sid => activated.push(sid));
    const actions = createWorkflowActions(state, {}, async () => analyzing);
    const f = fixture({workflowActions:actions});
    t.after(() => f.api.dispose());
    f.selections.get = state.getSelection;
    f.claim(); f.load(undefined,'imagen-workflow');
    f.agent.status = 'running';
    const c = new AbortController();
    const execute = args => f.definitions.get('imagen_workflow').d.execute(args,{agent:f.agent,signal:c.signal});
    const attempt = execute({action:'draft',name:'Stale',graph});
    const rejected = assert.rejects(attempt, reason === 'manual switch and return' ? /selection changed/ : /stop test/);
    const edits = reason === 'manual switch and return'
      ? [state.setSelection('session','comfy:b',1024), state.setSelection('session','comfy:a',1024)]
      : [state.setSelection('elsewhere','comfy:b',1024)];
    resumeAnalysis({bindings:{prompt:'1.prompt'}});
    await flush();
    assert.equal(state.selection('session').id,'comfy:a');
    if (reason === 'abort while queued') c.abort(Error('stop test'));
    resumeEdit();
    await Promise.all(edits);
    await rejected;
    assert.equal(state.selection('session').id,'comfy:a');
    assert.deepEqual(activated,[]);
    f.claim();
    const next = await f.definitions.get('imagen_workflow').d.execute({action:'list'},{agent:f.agent,signal:new AbortController().signal});
    assert.equal(next.draft,null);
  });
});

test('custom mode starts empty and the two skills unlock independently', async () => {
  const state = createConfiguration({fiber:{entry:'imagen'},get:()=>({edit:async()=>{}})}, {connections:[], workflows:[], workflowFolder:'C:/ComfyUI'});
  const f=fixture({workflowActions:createWorkflowActions(state)});
  f.claim(); f.load();
  const prior=f.run(); await flush(); f.finish();
  const task=await prior.p;
  await state.setSelection('session', CUSTOM_WORKFLOW);
  f.selections.get = state.getSelection;
  f.claim();
  assert.deepEqual([...f.registeredSkills.keys()].sort(),['imagen','imagen-workflow']);
  assert.equal(f.definitions.has('imagen_workflow'),false);
  const execute=(name,args)=>f.definitions.get(name).d.execute(args,{agent:f.agent,signal:new AbortController().signal});
  assert.equal(f.definitions.has('imagen_generate'),false);
  assert.match(f.reminder(),/No ComfyUI workflow is selected/);
  assert.equal(f.api.listTasks(f.agent.id).length,1);
  assert.equal((await execute('imagen_task',{task_id:task.task_id})).status,'completed');
  const graph={1:{class_type:'Draw',inputs:{width:512,height:512}},2:{class_type:'SaveImage',inputs:{images:['1',0]}}};
  f.load(undefined,'imagen-workflow');
  assert.deepEqual((await execute('imagen_workflow',{action:'inspect'})).active,null);
  const workflow=f.definitions.get('imagen_workflow').d;
  assert.deepEqual(Object.keys(workflow.parameters.properties??workflow.parameters), ['action','workflow_id','name','graph','resolutions']);
  await execute('imagen_workflow',{action:'draft',name:'Draw',graph,resolutions:[768,1024]});
  assert.match(f.reminder(),/unsaved draft/);
  assert.equal(f.registeredSkills.get('imagen').d.content,'The selected workflow runs without a text prompt.');
  f.load();
  const generate=f.definitions.get('imagen_generate').d;
  const params=generate.parameters.properties??generate.parameters;
  assert.equal(params.prompt,undefined);
  assert.equal(params.resolution.default,768);
  const result=execute('imagen_generate',{count:1}); await flush();
  assert.deepEqual(f.calls.at(-1).selection.graph,graph);
  f.finish([ref]); assert.equal((await result).status,'completed');
  await execute('imagen_workflow',{action:'draft',name:'Fixed size',graph});
  const fixedTool = f.definitions.get('imagen_generate').d;
  const fixed = fixedTool.parameters.properties ?? fixedTool.parameters;
  assert.equal(fixed.resolution,undefined);
  assert.equal(fixed.aspect_ratio,undefined);
  await assert.rejects(execute('imagen_generate',{count:1,resolution:2048}),/Unsupported or empty image request/);
  const fixedResult=execute('imagen_generate',{count:1}); await flush();
  assert.equal(f.calls.at(-1).selection.resolution,1024);
  assert.deepEqual(f.calls.at(-1).selection.bindings,{width:'1.width',height:'1.height'});
  f.finish([ref]); assert.equal((await fixedResult).status,'completed');
  await state.setSelection('session', 'off');
  await state.setSelection('session', CUSTOM_WORKFLOW);
  await assert.rejects(execute('imagen_generate',{}),/selection changed/);
  await assert.rejects(execute('imagen_workflow',{action:'inspect'}),/selection changed/);
  f.claim();
  assert.match(f.reminder(),/No ComfyUI workflow is selected/);
  assert.equal(f.definitions.has('imagen_generate'),false);
  f.api.dispose();
});

test('loading the workflow skill first does not grant generation or task tools', async () => {
  const state = createConfiguration({}, {connections:[], workflows:[{id:'example',name:'Example'}], workflowFolder:''});
  const f=fixture({workflowActions:createWorkflowActions(state)});
  f.selections.get = state.getSelection;
  f.claim(); f.load(undefined,'imagen-workflow');
  assert.deepEqual([...f.definitions.keys()],['imagen_workflow','imagen_nodes']);
  assert.equal(f.reminder(),'The active ComfyUI workflow is Example.');
  const {d:workflow}=f.definitions.get('imagen_workflow');
  const execute=args=>workflow.execute(args,{agent:f.agent,signal:new AbortController().signal});
  const graph={1:{class_type:'Draw',inputs:{}}};
  const result=await execute({action:'draft',name:'Independent draft',graph});
  assert.equal(result.active.kind,'draft');
  assert.equal(state.selection('session').id,CUSTOM_WORKFLOW);
  assert.equal(result.draft.name,'Independent draft');
  await assert.rejects(execute({action:'run'}),/Unsupported arguments|"action" must be one of/);
  assert.deepEqual([...f.definitions.keys()],['imagen_workflow','imagen_nodes']);
  f.load();
  assert.deepEqual([...f.definitions.keys()].sort(),['imagen_generate','imagen_nodes','imagen_task','imagen_workflow']);
  f.api.dispose();
});
test('node lookup unlocks in blank Custom, uses its server, and follows the workflow skill lifecycle', async () => {
  const calls = [];
  const result = {node:{class_type:'SaveImage', outputs:[{index:0, type:'IMAGE'}]}};
  const f = fixture({workflowActions:createWorkflowActions({}), nodeLookup:async (...args) => {
    calls.push(args);
    return result;
  }});
  Object.assign(f.s,{id:CUSTOM_WORKFLOW,kind:'comfy',custom:true,customEpoch:1,url:'http://example.test:8188'});
  f.claim();
  assert.equal(f.definitions.has('imagen_nodes'),false);
  f.load();
  assert.equal(f.definitions.has('imagen_nodes'),false);
  f.load(undefined,'imagen-workflow');
  const {d:lookup} = f.definitions.get('imagen_nodes');
  const args = {query:'SaveImage'};
  const exec = {agent:f.agent,signal:new AbortController().signal};
  assert.deepEqual(Object.keys(lookup.parameters.properties ?? lookup.parameters),['query']);
  await assert.rejects(lookup.execute(args,{...exec,agent:{}}),/disabled/);
  assert.deepEqual(await lookup.execute(args,exec),result);
  assert.deepEqual(calls,[[f.s.url,args.query,exec.signal]]);
  assert.deepEqual(JSON.parse(lookup.output.render(args,result)[0].text),result);
  f.s.url = 'http://example.test:8190';
  await assert.rejects(lookup.execute(args,exec),/selection changed/);
  assert.equal(calls.length,1);
  f.s.id = 'off';
  f.claim();
  assert.equal(f.definitions.has('imagen_nodes'),false);
  assert.equal(f.definitions.has('imagen_workflow'),false);
  f.s.id = CUSTOM_WORKFLOW;
  f.claim();
  f.load(undefined,'imagen-workflow');
  await assert.rejects(lookup.execute(args,exec),/disabled/);
  await f.definitions.get('imagen_nodes').d.execute(args,exec);
  assert.equal(calls.at(-1)[0],f.s.url);
  f.api.dispose();
  assert.equal(f.definitions.has('imagen_nodes'),false);
});

test('workflow tool renders list and inspect results as lossless JSON text', async () => {
  const graph = {1:{class_type:'Draw',inputs:{caption:'测试'}}};
  const row = {id:'example', name:'Example', url:'http://localhost:8188', graph, bindings:{prompt:'1.caption'}};
  const f = fixture({workflowActions:createWorkflowActions({workflowLibrary:() => ({folder:'', workflows:[row]})})});
  Object.assign(f.s,{id:'comfy:example',kind:'comfy',name:'Example'});
  f.claim(); f.load(undefined,'imagen-workflow');
  const {d:workflow} = f.definitions.get('imagen_workflow');
  const exec = {agent:f.agent,signal:new AbortController().signal};
  const call = async args => {
    const result = await workflow.execute(args, exec);
    const blocks = workflow.output.render(args, result);
    assert.deepEqual(blocks.map(block => block.type), ['text']);
    assert.deepEqual(JSON.parse(blocks[0].text), result);
    return result;
  };
  assert.equal((await call({action:'list'})).workflows[0].id, 'example');
  assert.deepEqual((await call({action:'inspect',workflow_id:'example'})).graph, graph);
  const current = await call({action:'inspect'});
  assert.deepEqual(current.graph, graph);
  assert.equal(current.draft, null);
  f.api.dispose();
});

test('all four scoped tools use register(tool) and reject foreign agents and retired definitions', async t => {
  const f = fixture({workflowActions:createWorkflowActions({}), nodeLookup:assert.fail, provider:assert.fail});
  t.after(() => f.api.dispose());
  await f.api.ready;
  const register = t.mock.method(f.agent.ctx.tools, 'register');
  Object.assign(f.s,{id:'comfy:example',kind:'comfy',name:'Example'});
  f.claim(); f.load(); f.load(undefined,'imagen-workflow');
  const inputs = {
    imagen_task:{task_id:'t'}, imagen_generate:{prompt:'test'},
    imagen_workflow:{action:'list'}, imagen_nodes:{query:'SaveImage'},
  };
  const tools = [...f.definitions.values()].map(({d}) => d);
  assert.deepEqual(tools.map(d => d.name).sort(), Object.keys(inputs).sort());
  const reject = async agent => {
    for (const tool of tools) {
      await assert.rejects(tool.execute(inputs[tool.name], {agent,signal:new AbortController().signal}), /disabled/);
    }
  };
  await reject({...f.agent});
  f.s.id = 'off'; f.claim();
  assert.equal(f.definitions.size, 0);
  await reject(f.agent);
  for (const call of register.mock.calls) assert.equal(call.arguments.length, 1, call.arguments[0].name);
});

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
  for (const {d} of stale) {
    const args = d.name==='imagen_task' ? {task_id:'stale'} : {prompt:'stale'};
    await assert.rejects(d.execute(args, {agent:f.agent}), /disabled/);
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

test('reference images accept paths, conversation IDs and bare hashes in order without chat vision', async t => {
  const folder = await mkdtemp(path.join(tmpdir(), 'imagen-references-'));
  t.after(() => rm(folder, {recursive:true, force:true}));
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jP1sAAAAASUVORK5CYII=', 'base64');
  const relative = '参考 image.png';
  const absolute = path.join(folder, 'extensionless');
  await Promise.all([writeFile(path.join(folder, relative), png), writeFile(absolute, png), writeFile(path.join(folder, 'bad.png'), 'not an image')]);
  const reads = [], saved = [];
  const f = fixture({vision:false, services:{
    workingDirectory:{get:() => folder},
    fs:{
      async resolve(name, {cwd,signal}) {
        signal.throwIfAborted();
        const displayPath = path.resolve(cwd ?? folder, name);
        if (!path.isAbsolute(name)) assert.equal(cwd, folder);
        return {displayPath};
      },
      async stat({displayPath}) {
        const info = await stat(displayPath).catch(error => {
          if (error.code !== 'ENOENT') throw error;
        });
        return info && {type:info.isFile() ? 'file' : 'directory'};
      },
      async readBytes({displayPath}, signal, maxBytes) {
        reads.push(displayPath);
        const data = await readFile(displayPath, {signal});
        assert.ok(maxBytes <= 4096);
        assert.ok(data.length <= maxBytes);
        return new Uint8Array(data);
      },
    },
  }, attachments:{
    imageLimits:{maxImageBytes:4096,maxMessageImageBytes:8192,maxImagesPerMessage:4},
    async saveImages(inputs) {
      saved.push(...inputs);
      return inputs.map(({name,mediaType,data}) => ({...ref,attachmentId:`local:${name}`,name,mediaType,bytes:data.length}));
    },
  }});
  t.after(() => f.api.dispose());
  const digest = 'b'.repeat(64);
  const attached = {...ref, attachmentId:`sha256:${digest}`};
  f.agent.session.deriveMessages = () => [{role:'user',content:[{type:'image',attachment:attached}]}];
  f.claim(); f.load();
  const tool = f.definitions.get('imagen_generate').d;
  const {p} = f.run({images:[relative,attached.attachmentId,absolute,digest,digest.toUpperCase()]});
  await Promise.race([p, f.started]);
  assert.deepEqual(f.calls[0].args.images.map(image => image.attachmentId), [
    `local:${relative}`, attached.attachmentId, 'local:extensionless', attached.attachmentId, attached.attachmentId,
  ]);
  assert.deepEqual(reads, [path.join(folder, relative), absolute]);
  assert.deepEqual(saved.map(({name,mediaType,data}) => [name,mediaType,Buffer.from(data)]), [
    [relative,'image/png',png], ['extensionless','image/png',png],
  ]);
  f.finish();
  assert.equal((await p).status,'completed');
  assert.equal((tool.parameters.properties ?? tool.parameters).images.description, 'Ordered reference images by local path, attachment ID or unique SHA-256 prefix (8+ hex digits).');

  const detachedId = 'a'.repeat(64);
  for (const id of [`sha256:${detachedId}`, detachedId, detachedId.slice(0,8)]) {
    await assert.rejects(f.run({images:[id]}).p, /not present in this conversation/);
  }
  assert.equal(reads.length, 2);
  await assert.rejects(f.run({images:['missing.png']}).p, /not found/i);
  await assert.rejects(f.run({images:[folder]}).p, /not a regular file/i);
  await assert.rejects(f.run({images:[relative,'bad.png']}).p, /unsupported image format/i);
  assert.equal(saved.length, 2);
  assert.equal(f.calls.length, 1);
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

test('output and reference capabilities update the skill and the tool together', async () => {
  const source = readFileSync(new URL('../skills/imagen/SKILL.md',import.meta.url),'utf8');
  const f = fixture({definition:{...skill,content:source.split('---\n')[2]}});
  const current = () => f.registeredSkills.get('imagen').d;
  const generate = () => f.definitions.get('imagen_generate').d;
  const fields = () => generate().parameters.properties ?? generate().parameters;
  const references = 'When combining references, identify them in input order.';
  const motion = 'Matching endpoints can still hide a pause or a sudden reversal.';
  await f.api.ready;
  assert.equal(current().description,'Load to generate or edit images.');
  assert.match(current().content,/geometry and viewpoint, reuse it/);
  assert.match(current().content,/sketch or composite the layout first/);
  assert.match(current().content,/work from back to front/);
  assert.match(current().content,/draw the foreground directly over it/);
  assert.ok(current().content.includes(references));
  assert.ok(!current().content.includes(motion));
  f.load();
  assert.equal(current().description,'Use to generate or edit images.');
  assert.equal(fields().type,undefined);

  f.agent.status = 'running';
  Object.assign(f.s,{kind:'api',outputTypes:['image','gif']});
  f.api.refreshSelections(f.agent.id);
  assert.equal(fields().type,undefined);
  f.claim();
  assert.equal(current().description,'Load to generate or edit images or create animated GIFs.');
  assert.equal(f.definitions.has('imagen_generate'),false);
  f.load();
  assert.ok(current().content.includes(motion));
  assert.ok(!current().content.includes('<!--'));
  assert.deepEqual(fields().type.enum,['image','gif']);
  assert.equal(fields().type.default,'image');
  assert.equal(fields().type.description,'Output type.');
  const image = f.run({type:'', aspect_ratio:''}); await flush();
  assert.equal(f.calls.at(-1).args.count,2);
  assert.equal(f.calls.at(-1).args.resolution,1024);
  f.finish(); await image.p;
  const gif = f.run({type:'gif',aspect_ratio:'4:3',resolution:480}); await flush();
  assert.deepEqual(f.calls.at(-1).args,{prompt:'test',images:[],count:1,type:'gif',aspect_ratio:'4:3',resolution:480});
  f.finish(); await gif.p;

  Object.assign(f.s,{outputTypes:['gif'],supportsImages:false});
  f.agent.status = 'idle';
  f.events.get('agent/status')({agent:f.agent,status:'idle'});
  assert.equal(current().description,'Load to create animated GIFs.');
  assert.doesNotMatch(current().content,/preview|overlay|input images/);
  f.load();
  assert.ok(current().content.includes(motion));
  assert.ok(!current().content.includes(references));
  assert.equal(fields().type,undefined);
  assert.equal(fields().images,undefined);
  assert.equal(fields().count.default,1);
  assert.equal(fields().resolution.default,undefined);
  await assert.rejects(f.run({type:'image'}).p,/unsupported/i);
  const implicit = f.run(); await flush();
  assert.deepEqual(f.calls.at(-1).args,{prompt:'test',images:[],count:1,type:'gif'});
  f.finish(); await implicit.p;
});

const gifBytes = Buffer.from('R0lGODlhAQABAIAAAExpcf8AACH/C05FVFNDQVBFMi4wAwEAAAAh+QQFCgAAACwAAAAAAQABAAACAkwBACH5BAUeAAAALAAAAAABAAEAgExpcQAA/wICTAEAOw==','base64');
const animation = {file:{attachmentId:'sha256:gif',name:'imagen-1.gif',bytes:gifBytes.length},frameCount:2,durationMs:400};

test('imagen_generate attaches a usable result with warnings and reserves failed for no output', async t => {
  const png = await readFile(new URL('../assets/icon.png',import.meta.url));
  const replies = [{data:[{b64_json:png.toString('base64')}], error:{message:'Only one output'}}, {error:{message:'Unsupported ratio'}}];
  t.mock.method(globalThis,'fetch',async()=>Response.json(replies.shift()));
  const attachments = {saveImages:async()=>[ref]};
  const f=fixture({attachments,provider:(s,args,opts)=>generate(s,args,opts,attachments)});
  f.s.url='https://provider.example';
  f.claim(); f.load();
  const {output}=f.definitions.get('imagen_generate').d;
  const result=await f.run({count:2,aspect_ratio:'3:1'}).p;
  assert.equal(result.status,'completed');
  assert.equal(result.error,undefined);
  const [summary,image]=output.render({},result);
  assert.deepEqual(image.attachment,ref);
  const {warning}=JSON.parse(summary.text);
  assert.equal(warning.saved_count,1);
  assert.equal(warning.size_mismatches[0].expected,'3072x1024');
  assert.match(warning.issues[0],/Only one output/);
  const failed=await f.run({count:1}).p;
  assert.equal(failed.status,'failed');
  assert.match(failed.error,/Unsupported ratio/);
  assert.equal(output.render({},failed).length,1);
  f.api.dispose();
});

test('compact receipts recover the exact image and original GIF on resume and resolve with a fresh tool', async () => {
  const cover={...ref,attachmentId:`sha256:${'123456789b'.padEnd(64,'0')}`};
  const similar={...ref,attachmentId:`sha256:${'123456789a'.padEnd(64,'0')}`};
  for (const vision of [true,false]) for (const background of [true,false]) for (const gif of [true,false]) {
    const f=fixture({vision,background});
    const events=[{seq:1,type:'user/message',data:{role:'user',content:[{type:'image',attachment:similar}]}}];
    f.agent.session.readEvents=async()=>events;
    if(gif) f.s.outputTypes=['gif'];
    f.claim(); f.load();
    const {p}=f.run(); await f.started;
    const warning = {expected_count:2,returned_count:1,saved_count:1};
    f.finish({images:[cover],warning,...(gif && {animations:[animation]})});
    const result=await p;
    await flush();
    const {output}=f.definitions.get('imagen_generate').d;
    let content;
    if(background) {
      const [notice]=f.notices;
      content=notice.content;
      events.push({seq:2,type:'user/message',data:{role:'user',...notice}});
    } else {
      content=output.render({},result);
      events.push({seq:2,type:'tool/call',data:{name:'imagen_generate',turn:1,step:1,callId:'call'}},
        {seq:3,type:'tool/result',sourceEventSeqs:[2],data:{turn:1,step:1,meta:output.presentationMeta({},result),
          message:{role:'tool',source:{kind:'tool',callId:'call'},toolCallId:'call',content}}});
    }
    assert.equal(content.filter(b=>b.type==='image').length,vision?1:0);
    assert.doesNotMatch(content[0].text,/sha256:/);
    assert.deepEqual(JSON.parse(content[0].text).images,vision?undefined:['123456789b']);
    assert.deepEqual(JSON.parse(content[0].text).warning,warning);
    assert.deepEqual(f.api.getTask('session',result.task_id).warning,warning);
    const query=await f.definitions.get('imagen_task').d.execute({task_id:result.task_id},{agent:f.agent,signal:AbortSignal.timeout(1000)});
    assert.deepEqual(query.warning,warning);
    const restored=recoverTask(events,result.task_id,'session');
    assert.deepEqual(restored.warning,warning);
    assert.deepEqual(restored.images,[cover]);
    assert.deepEqual(restored.animations,gif?[animation]:undefined);
    const resumed=fixture();
    resumed.agent.session.readEvents=async()=>events;
    resumed.load();
    await assert.rejects(resumed.run({images:['12345678']}).p,/Ambiguous/);
    const next=resumed.run({images:['123456789b']});
    await Promise.race([next.p,resumed.started]);
    assert.deepEqual(resumed.calls[0].args.images,[cover]);
    resumed.finish(); await next.p;
    resumed.api.dispose(); f.api.dispose();
  }
});

test('a history read failure still delivers text-only background output with a full ID', async () => {
  const f=fixture({vision:false,background:true});
  f.claim(); f.load();
  const saved={...ref,attachmentId:`sha256:${'b'.repeat(64)}`};
  f.agent.session.readEvents=async()=>{throw Error('history unavailable');};
  const {p}=f.run(); await p;
  f.finish([saved]); await flush();
  assert.equal(f.notices.length,1);
  assert.deepEqual(JSON.parse(f.notices[0].content[0].text).images,[saved.attachmentId]);
  assert.deepEqual(f.notices[0].source.images,[saved]);
  f.api.dispose();
});

test('GIF result attaches the original and labels the vision preview and on-demand samples', async () => {
  const f = fixture({attachments:{
    async *readFileStream(file) { assert.deepEqual(file,animation.file); yield gifBytes; },
    async saveImages(images) { return images.map((image,index)=>({...ref,attachmentId:`sample-${index}`,name:image.name})); },
  }});
  Object.assign(f.s,{kind:'api',outputTypes:['gif']});
  f.claim(); f.load();
  const {p} = f.run(); await flush();
  f.finish({images:[ref],animations:[animation]});
  const result = await p;
  const output = f.definitions.get('imagen_generate').d.output;
  const content = output.render({},result);
  assert.equal(JSON.parse(content[0].text).output_type,'gif');
  assert.doesNotMatch(content[0].text,/attachmentId|sha256:|"images"/);
  assert.deepEqual(content.map(block=>block.type),['text','file','text','image']);
  assert.deepEqual(content[1].attachment,animation.file);
  assert.match(content[2].text,/first frame/);
  assert.deepEqual(f.api.getTask(f.agent.id,result.task_id).animations,[animation]);
  const task = f.definitions.get('imagen_task').d;
  const inspect = args => task.execute({task_id:result.task_id,action:'frames',...args},{agent:f.agent,signal:new AbortController().signal});
  const fetched = await inspect({action:''});
  assert.equal(fetched.task_id, result.task_id);
  assert.equal(fetched.frames, undefined);
  await assert.rejects(inspect({action:'', image_index:1}), /frames operation/);
  await assert.rejects(inspect({image_index:2}),/no completed gif/i);
  const sampled = task.output.render({},await inspect({}));
  assert.doesNotMatch(sampled[0].text,/sample-|attachment_id|sha256:|"images"/);
  assert.deepEqual(sampled.map(block=>block.type),['text','text','image','text','image']);
  assert.match(sampled[1].text,/0 ms/);
  assert.match(sampled[3].text,/100 ms/);
});

test('a text-only background generation still delivers the original GIF attachment', async () => {
  const f = fixture({vision:false,background:true});
  Object.assign(f.s,{kind:'api',outputTypes:['gif']});
  f.claim(); f.load();
  const {p} = f.run();
  const pending = await p;
  const {task_id} = pending;
  assert.equal(pending.output_type,'gif');
  f.finish({images:[ref],animations:[animation]}); await flush();
  assert.equal(f.notices.length,1);
  const {source,content} = f.notices[0];
  assert.deepEqual(content.map(block=>block.type),['text','file']);
  assert.equal(source.session_id,f.agent.id);
  assert.equal(source.task_id,task_id);
  assert.deepEqual(source.images,[ref]);
  assert.deepEqual(JSON.parse(content[0].text).images,[ref.attachmentId]);
  assert.deepEqual(content[1].attachment,animation.file);
  const task = f.definitions.get('imagen_task').d;
  await assert.rejects(task.execute({task_id,action:'frames'},{agent:f.agent,signal:new AbortController().signal}),/requires a chat model/i);
});

test('malformed size overrides fail before dispatch and an empty image list is opt-in', async () => {
  const f = fixture(); f.claim(); f.load();
  const execute = args => f.definitions.get('imagen_generate').d.execute({prompt:'test', ...args}, {agent:f.agent, signal:new AbortController().signal});
  for (const args of [{resolution:0},{resolution:1.5},{resolution:'1024'},{aspect_ratio:' '},{aspect_ratio:null},{aspect_ratio:'0:1'},{aspect_ratio:'1:2:3'}]) {
    await assert.rejects(execute(args));
  }
  assert.equal(f.calls.length, 0);
  const result = execute({aspect_ratio:'', images:[]}); await flush();
  assert.equal(f.calls[0].args.aspect_ratio, undefined);
  assert.deepEqual(f.calls[0].args.images, []);
  f.finish(); await result;
});
