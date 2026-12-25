import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { workflowId } from './workflows.mjs';
import { PROFILES,profileFor,normalizeProfile } from '../providers/capabilities.mjs';
import { mediaParameters,prepareMedia } from './parameters.mjs';

// Source-only tests exercise config behavior independent of the host's SDK.
const standins = {
  '@deepseek-ai/schemastery': 'const schema=new Proxy({}, {get:()=>()=>schema}); export default schema;',
  '@deepseek-ai/dsh-credentials': 'export const credentialKey=(scope,id)=>`${scope}/${id}`;',
};
registerHooks({resolve(spec,ctx,next){try{return next(spec,ctx);}catch(error){if(!Object.hasOwn(standins,spec))throw error;return {url:`data:text/javascript,${encodeURIComponent(standins[spec])}`,shortCircuit:true};}}});
const { Config, validateConfig, createConfiguration, CUSTOM_WORKFLOW } = await import('./config.mjs');

test('all profiles survive schema validation and a round trip, including legacy defaults', async () => {
  const rows={legacy:{},...PROFILES};
  const config={connections:[{id:'one',name:'One',url:'https://one.invalid/v1',models:Object.entries(rows).map(([id,p])=>({id,...p}))}],
    mediaPresets:[{name:'My video',...PROFILES.video}]};
  const start=raw=>validateConfig(typeof Config==='function'?Config(structuredClone(raw)).get():raw);
  const first=start(config);
  assert.deepEqual(start(first),first);
  for (const id of Object.keys(rows)) {
    const state=createConfiguration({}, {...first,lastSelection:{id:`api:one:${id}`}});
    const model=state.getSelection('session');
    const fields=mediaParameters(model);
    assert.equal(model.protocol,rows[id].protocol??'openai');
    assert.equal(model.legacy,id==='legacy');
    if (model.outputTypes.includes('video')) {
      assert.ok(!fields.count && !fields.type);
      assert.equal(!!fields.keyframes,id==='video');
      assert.equal(prepareMedia(model,{prompt:'test'},fields).type,'video');
    }
    else assert.equal(prepareMedia(model,{prompt:'test'},fields).count,id==='legacy'?2:1);
    if (typeof Config==='function') {
      const {defineTool}=await import('@deepseek-ai/dsh-tools');
      defineTool({name:'imagen_probe',description:'Probe',parameters:fields,output:{schema:{type:'json'},render(){return [];}},execute:async()=>({})});
    }
  }
});

test('legacy upload fields are ignored while model intent and typed fields remain intact',async()=>{
  const preset={...profileFor('minimax-h3-time'),extensions:[{name:'motion_scale',description:'Motion intensity.',type:'number',path:'controls.motion',min:0,max:1,default:0}]};
  const start=raw=>validateConfig(typeof Config==='function'?Config(structuredClone(raw)).get():raw);
  const input={mediaPresets:[{...preset,name:'Clip',allowPublicUploads:true}],connections:['one','two'].map(id=>({id,name:id,url:`https://${id}.invalid/v1`,allowPublicUploads:id==='one',models:[{id:'alias',...preset}]}))};
  const saved=start(input);assert.deepEqual(start(saved),saved);
  assert.equal(saved.mediaPresets[0].allowPublicUploads,undefined);
  assert.ok(saved.connections.every(connection=>connection.allowPublicUploads===undefined));
  for(const id of ['one','two']){
    const s=createConfiguration({}, {...saved,lastSelection:{id:`api:${id}:alias`}}).getSelection('s');
    assert.equal('allowPublicUploads' in s,false);assert.equal(s.protocol,'mode-video');
    const fields=mediaParameters(s);assert.ok(fields.images&&fields.first_frame&&fields.last_frame&&!fields.mode);
    assert.equal(prepareMedia(s,{prompt:'hello'},fields).motion_scale,0);
    assert.throws(()=>prepareMedia(s,{prompt:'hello',motion_scale:2},fields));
  }
});

test('a copied prediction edit preset keeps inline encoding with an unrelated ID',async()=>{
  const {jsonImageRequest,imageProtocol}=await import('../providers/image-protocols.mjs');
  const s={...normalizeProfile(profileFor('xai/grok-imagine-image/edit')),modelId:'other'};
  const spec={type:'image',prompt:'edit',images:['one'],count:1};
  const {body}=await jsonImageRequest(s,spec,imageProtocol(s),async()=>({data:Buffer.from('i'),mediaType:'image/png'}),assert.fail);
  assert.deepEqual(body.image_urls,['data:image/png;base64,aQ==']);
  await assert.rejects(jsonImageRequest(s,{...spec,images:[]},imageProtocol(s),assert.fail,assert.fail),/requires/);
});

test('image and video choices persist independently and migrate video-only sessions',async()=>{
  const models=[{id:'photo',...PROFILES.gpt,showResolution:true},{id:'clip',...PROFILES.seedance,showResolution:true}];
  let stored=validateConfig({connections:[{id:'one',name:'One',url:'https://one.invalid/v1',models}],lastSelection:{id:'api:one:clip',resolution:'1080p'}});
  const ctx={fiber:{entry:'imagen'},get:()=>({edit:async(_,update)=>{stored=update(stored);}})};
  const start=()=>createConfiguration(ctx,validateConfig(stored));
  const state=start();
  assert.equal(state.selection('sid').image.id,'off');
  assert.equal(state.getSelection('sid').resolution,'1080p');
  await state.setSelection('sid','api:one:photo',1536,'image');
  await state.setSelection('sid','api:one:clip','720p','video');
  const both=start().getSelection('new');
  assert.equal(both.resolution,1536);assert.equal(both.videoSelection.resolution,'720p');
  await assert.rejects(state.setSelection('sid','api:one:clip','720p','image'),/slot/);
  await state.setSelection('sid','off',undefined,'image');
  assert.equal(start().getSelection('new').modelId,'clip');
  await state.setSelection('sid','off',undefined,'video');
  assert.equal(start().getSelection('new'),undefined);
});

test('custom video configuration validates paths and overlapping or unsafe mappings',()=>{
  for (const mutate of [m=>m.submit.path='//other.invalid/jobs',m=>m.poll.path='/tasks',m=>m.request.prompt='model.text',m=>m.response.url='__proto__.url',m=>m.response.failedValues=['DONE']]) {
    const row=structuredClone(PROFILES.custom);mutate(row.videoProtocolConfig);
    assert.throws(()=>normalizeProfile(row));
  }
});

test('provider authentication overrides obsolete model fields across protocols and recovery',async()=>{
  const models=[{id:'one',...PROFILES.gemini,auth:'google'},{id:'two',...PROFILES.basic,auth:'bearer'}];
  const url='https://gateway.invalid/v1';
  const config=auth=>validateConfig({connections:[{id:'gateway',name:'Gateway',url,models,auth}]});
  const first=config();
  assert.ok(first.connections[0].models.every(row=>!('auth' in row)));
  for(const model of models){
    const state=createConfiguration({}, {...first,lastSelection:{id:`api:gateway:${model.id}`}});
    assert.equal(state.getSelection('s').auth,'bearer');
    await state.reload(()=>config('google'));
    assert.equal(state.getSelection('s').auth,'google');
    assert.equal(state.connectionAuth('gateway',url),'google');
    assert.throws(()=>state.connectionAuth('gateway',url+'/other'),/no longer available/);
  }
});

test('opening a legacy picker does not pin an implicit tier over a new model default',async()=>{
  const legacy={id:'old',resolutions:[1024,2048]}, modern={id:'old',...profileFor('gpt-image-2.6-flare'),defaults:{resolution:2048}};
  const config=row=>({connections:[{id:'one',name:'One',url:'https://one.invalid',models:[row]}]});
  for (const explicit of [true,false]) {
    const initial=validateConfig({...config(legacy),...(explicit&&{lastSelection:{id:'api:one:old',resolution:1024}})});
    const state=createConfiguration({},initial);
    assert.equal(state.getSelection('s').resolution,1024);
    await state.reload(()=>config(modern));
    const model=state.getSelection('s');
    assert.equal(prepareMedia(model,{prompt:'x'},mediaParameters(model)).resolution,explicit?1024:2048);
  }
});

test('resolution defaults reach requests and old automatic tiers never appear in the picker',()=>{
  for(const [preset,tiers,expected,visible] of [
    ['basic',[1024],1024,false],['gpt',['auto',2048,1024],1024,true],['gpt',['auto'],1024,false],
    ['gemini',['4K','2K','1K'],'1K',true],['grok',['2k','1k'],'1k',true],['video',['1080p','720p','480p'],'480p',true]
  ]){
    const row={id:'img',...structuredClone(PROFILES[preset])};
    row.capabilities.resolutions=tiers;
    if(tiers.includes('auto'))row.defaults.resolution='auto';
    const config=validateConfig({connections:[{id:'one',name:'One',url:'https://one.invalid',models:[row]}]});
    const state=createConfiguration({},config),s=state.getSelection('s');
    assert.ok(!s.resolutions.includes('auto'));assert.equal(s.showResolution,visible);
    assert.equal(state.selection('s').resolution,expected);
    assert.equal(prepareMedia(s,{prompt:'x'},mediaParameters(s)).resolution,expected);
  }
});

test('square defaults and legacy automatic quality are resolved before exposing tool fields',()=>{
  const p=profileFor('gpt-image-2.6-flare');
  p.capabilities.quality.unshift('auto');p.defaults.quality='auto';
  const s={...normalizeProfile(p),outputTypes:p.capabilities.outputTypes},fields=mediaParameters(s);
  assert.equal(fields.aspect_ratio.default,'1:1');assert.ok(!fields.quality.enum.includes('auto'));
  assert.equal(fields.quality.default,undefined);
  assert.equal(prepareMedia(s,{prompt:'x'},fields).aspect_ratio,'1:1');
  assert.equal(prepareMedia(s,{prompt:'x',images:['photo']},fields).aspect_ratio,undefined);
  assert.equal(prepareMedia(s,{prompt:'x',aspect_ratio:'3:2'},fields).aspect_ratio,'3:2');
  assert.equal(prepareMedia({...s,resolution:'1536x1024'},{prompt:'x'},fields).aspect_ratio,undefined);
  assert.equal(normalizeProfile(PROFILES.gemini).defaults.aspect_ratio,'1:1');
});

test('reject conflicting preset defaults; operation-specific defaults do not override inputs',()=>{
  const p=profileFor('gpt-image-2.6-flare');
  p.capabilities.resolutions.push('1024x1024');
  assert.throws(()=>normalizeProfile({...p,defaults:{resolution:'1024x1024',aspect_ratio:'16:9'}}),/conflict/);
  assert.throws(()=>normalizeProfile({...p,defaults:{background:'transparent',format:'jpeg'}}),/Transparent/);
  const s={...PROFILES.gemini,outputTypes:['image','svg'],defaults:{resolution:'1K',aspect_ratio:'1:1'}};
  const fields=mediaParameters(s);
  assert.equal(prepareMedia(s,{task:'upscale',images:['photo']},fields).resolution,undefined);
  assert.equal(prepareMedia(s,{prompt:'x',images:['photo'],mask:'mask'},fields).resolution,undefined);
  assert.equal(prepareMedia(s,{prompt:'x',resolution:'1080x1920'},fields).aspect_ratio,undefined);
});

test('legacy workflows keep their presets and default missing capabilities at startup', () => {
  const legacy = {name:'Legacy', path:'legacy.json', id:workflowId('legacy.json')};
  // Run through the actual Host schema when present, before Imagen validates its output.
  const start = workflows => {
    const stored = {workflowFolder:'C:/ComfyUI', workflows};
    return validateConfig(typeof Config === 'function' ? Config(stored).get() : stored).workflows[0];
  };
  const row = start([legacy]);
  assert.deepEqual(row.outputTypes, ['image']);
  assert.deepEqual(row.resolutions, [1024]);
  assert.equal(row.supportsPrompt, true);
  assert.deepEqual(start([{...legacy, resolutions:[768, 1280]}]).resolutions, [768, 1280]);
  assert.throws(() => start([{...legacy, resolutions:[]}]), /preset/i);
  assert.throws(() => start([{...legacy, outputTypes:[]}]), /image output/i);
  assert.throws(() => start([{...legacy, outputTypes:['gif']}]), /gif|image output/i);
});

test('selection route refreshes only the changed session after a successful save', async () => {
  const { installApi } = await import('./api.mjs');
  const routes = new Map();
  const ctx = {
    connection: {fetch: {register(route) { routes.set(route.path, route.fetch); return () => routes.delete(route.path); }}},
    logger: {warn() {}}, fiber: {entry:'imagen'}, get: () => ({edit: async (_, change) => change({})}),
  };
  const api = installApi(ctx, validateConfig(fixture()));
  const refreshed = [];
  api.attachTools({ refreshSelections(id) { refreshed.push([id, api.state.selection(id).id]); } });
  const post = id => routes.get('/api/imagen/selection')(new Request('http://localhost/api/imagen/selection?session=A', {
    method: 'POST', body: JSON.stringify({id, resolution: 2048}),
  }));
  assert.equal(api.state.selection('B').id, 'api:provider:a');
  assert.equal((await post('off')).status, 200);
  assert.equal(api.state.selection('C').id, 'off');
  assert.equal((await post('missing')).status, 400);
  assert.deepEqual(refreshed, [['A', 'off']]);
  assert.equal(api.state.selection('B').id, 'api:provider:a');
  api.dispose();
});

test('workflow activation streams an invalidation only to the selected session', {timeout:2000}, async t => {
  const { installApi } = await import('./api.mjs');
  const { createWorkflowActions } = await import('./workflow-actions.mjs');
  const routes = new Map();
  const graph = {1:{class_type:'Draw',inputs:{prompt:'test'}}};
  const rows = ['a','b'].map(id => ({id,name:id,graph,bindings:{prompt:'1.prompt'},url:'http://localhost:8188'}));
  const config = validateConfig({workflows:rows,lastSelection:{id:'comfy:a'}});
  const api = installApi({connection:{fetch:{register(route) {
    routes.set(route.path, route.fetch);
    return () => routes.delete(route.path);
  }}},logger:{warn(){}}}, config);
  t.after(() => api.dispose());
  const route = (resource, session, signal) => routes.get(`/api/imagen/${resource}`)(
    new Request(`http://localhost/api/imagen/${resource}?session=${session}`, {signal}),
  );
  assert.equal((await route('selection-events','')).status,400);
  async function listen(session, signal) {
    const response = await route('selection-events',session,signal);
    assert.equal(response.status,200);
    assert.match(response.headers.get('content-type'),/^text\/event-stream/);
    const reader = response.body.getReader();
    assert.match(new TextDecoder().decode((await reader.read()).value),/^:/);
    return reader;
  }
  const abort = new AbortController();
  const [author, other, cancelled] = await Promise.all([listen('author'),listen('other',abort.signal),listen('author')]);
  await cancelled.cancel();
  const actions = createWorkflowActions(api.state, {}, async () => ({bindings:rows[0].bindings}));
  async function execute(args) {
    const selected = api.state.getSelection('author');
    return actions.execute('author',selected,args,new AbortController().signal,() => true);
  }
  const otherUpdate = other.read();
  await assert.rejects(execute({action:'load',workflow_id:'missing'}),/not configured/);
  await assert.rejects(execute({action:'draft',name:'Invalid',graph:{1:{class_type:'Draw',inputs:{link:['99',0]}}}}),/Invalid ComfyUI API workflow link/);
  assert.equal(api.state.selection('author').id,'comfy:a');
  const readEvent = async () => assert.equal(new TextDecoder().decode((await author.read()).value),'data: selection\n\n');
  await execute({action:'load',workflow_id:'b'});
  await readEvent();
  assert.equal((await (await route('selection','author')).json()).id,'comfy:b');
  await execute({action:'draft',name:'Custom draft',graph});
  await readEvent();
  assert.equal((await (await route('selection','author')).json()).id,CUSTOM_WORKFLOW);
  assert.deepEqual(actions.resolveSelection('author',api.state.getSelection('author')).graph,graph);
  assert.equal((await (await route('selection','other')).json()).id,'comfy:a');
  assert.equal((await (await route('selection','new')).json()).id,'comfy:a');
  abort.abort();
  assert.equal((await otherUpdate).done,true);
  api.dispose();
  assert.equal((await author.read()).done,true);
});

test('saving a draft registers and selects the named workflow only in the author session', {timeout:3000}, async t => {
  const { installApi } = await import('./api.mjs');
  const { createWorkflowActions } = await import('./workflow-actions.mjs');
  const folder = await mkdtemp(path.join(tmpdir(), 'imagen-config-'));
  // Only remove the exact, owned temporary directory returned by mkdtemp.
  t.after(() => rm(folder, {recursive:true, force:true}));
  let stored = validateConfig({...fixture(), workflowFolder:folder, workflows:[]});
  const routes = new Map();
  const ctx = {
    connection: {fetch: {register(route) { routes.set(route.path, route.fetch); return () => routes.delete(route.path); }}},
    logger: {warn() {}}, fiber: {entry:'imagen'}, get: () => ({edit: async (_, change) => { stored = change(stored); }}),
  };
  const api = installApi(ctx, stored);
  t.after(() => api.dispose());
  const request = (resource, body) => routes.get(`/api/imagen/${resource.split('?')[0]}`)(
    new Request(`http://localhost/api/imagen/${resource}`, body === undefined ? {} : {method:'POST', body:JSON.stringify(body)}),
  );
  const read = async resource => {
    const response = await request(resource);
    assert.equal(response.status, 200);
    return response.json();
  };
  const picker = 'selection?session=author';
  const manual = {id:'api:provider:a', resolution:4096};
  assert.equal((await request(picker, manual)).status, 200);
  const stale = await read('config');
  assert.deepEqual(stale.workflows, []);
  assert.equal((await request(picker, {id:CUSTOM_WORKFLOW})).status, 200);
  assert.equal((await read(picker)).id, CUSTOM_WORKFLOW);

  const actions = createWorkflowActions(api.state, undefined, async () => ({
    bindings:{prompt:'1.prompt', width:'1.width', height:'1.height'},
  }));
  const signal = new AbortController().signal;
  const execute = args => {
    const selected = api.state.getSelection('author');
    return actions.execute('author', selected, args, signal, () => api.state.getSelection('author')?.selectionRevision === selected.selectionRevision);
  };
  const graph = {
    1:{class_type:'Draw', inputs:{prompt:'Draft caption', width:512, height:768}},
    2:{class_type:'SaveImage', inputs:{images:['1',0]}},
  };
  await execute({action:'draft', name:'Saved graph', graph});
  const response = await request('selection-events?session=author');
  const reader = response.body.getReader();
  await reader.read(); // Initial keep-alive comment.
  const {saved, active, draft} = await execute({action:'save'});
  const savedId = `comfy:${saved.id}`;
  assert.deepEqual(active, {kind:'saved', workflow_id:saved.id, name:'Saved graph'});
  assert.equal(draft, null);
  assert.equal(new TextDecoder().decode((await reader.read()).value), 'data: selection\n\n');
  await reader.cancel();
  assert.deepEqual(JSON.parse(await readFile(path.join(folder, saved.path), 'utf8')), graph);
  assert.equal(stored.workflows[0].id, saved.id);
  assert.ok(!Object.hasOwn(stored.workflows[0], 'graph'));
  assert.deepEqual(stored.workflows[0].bindings, {prompt:'1.prompt', width:'1.width', height:'1.height'});
  assert.equal(stored.workflows[0].resolutionEnabled, false);
  assert.ok(!Object.hasOwn(stored, 'configRevision'));

  const settings = await read('config');
  assert.notEqual(settings.configRevision, stale.configRevision);
  assert.deepEqual(settings.workflows, stored.workflows);
  const selection = await read(picker);
  assert.equal(selection.id, savedId);
  assert.deepEqual(selection.options.find(option => option.id === savedId)?.resolutions, [1024]);
  const other = await read('selection?session=other');
  assert.equal(other.options.some(option => option.id === savedId), true);
  assert.deepEqual({id:other.id, resolution:other.resolution}, manual);
  assert.deepEqual(stored.lastSelection, manual);
  assert.equal((await request('config', stale)).status, 409);
  assert.equal((await request('config', settings)).status, 200);
  assert.deepEqual((await read('config')).workflows, settings.workflows);
  assert.equal(actions.resolveSelection('author', api.state.getSelection('author')).path, saved.path);
});

test('failed saves leave the draft selected and do not overwrite existing files', {timeout:3000}, async t => {
  const { createWorkflowActions } = await import('./workflow-actions.mjs');
  const folder = await mkdtemp(path.join(tmpdir(), 'imagen-save-failure-'));
  t.after(() => rm(folder, {recursive:true, force:true}));
  const original = path.join(folder, 'Existing.json');
  await writeFile(original, 'original contents');
  const stored = validateConfig({workflowFolder:folder});
  let edits = 0;
  const ctx = {fiber:{entry:'imagen'},get:() => ({edit:async () => { edits++; throw Error('profile is read-only'); }})};
  const activated = [];
  const state = createConfiguration(ctx, stored, undefined, sid => activated.push(sid));
  await state.setSelection('author', CUSTOM_WORKFLOW);
  const graph = {1:{class_type:'Draw',inputs:{prompt:'test'}}};
  const actions = createWorkflowActions(state, undefined, async () => ({bindings:{prompt:'1.prompt'}}));
  const execute = args => actions.execute('author',state.getSelection('author'),args,new AbortController().signal,() => true);
  await execute({action:'draft', name:'Unsaved', graph});
  const selection = state.getSelection('author');

  await assert.rejects(execute({action:'save', name:'../Outside'}), /safe workflow filename/);
  await assert.rejects(execute({action:'save', name:'Existing'}), /filename already exists/);
  assert.deepEqual(await readdir(folder), ['Existing.json']);
  assert.equal(await readFile(original,'utf8'), 'original contents');
  assert.equal(edits, 0);
  await assert.rejects(execute({action:'save', name:'Unregistered'}), /Saved Unregistered\.json, but Imagen could not register it: profile is read-only/);
  assert.deepEqual(JSON.parse(await readFile(path.join(folder,'Unregistered.json'),'utf8')), graph);
  assert.equal(edits, 1);
  assert.deepEqual(state.workflowLibrary().workflows, []);
  assert.deepEqual(state.getSelection('author'), selection);
  const outcome = await execute({action:'inspect'});
  assert.equal(outcome.active.kind, 'draft');
  assert.equal(outcome.draft.name, 'Unsaved');
  assert.deepEqual(outcome.graph, graph);
  assert.deepEqual(activated, ['author']);
});

test('discard without an ID turns off only sessions selecting the recycled workflow', async () => {
  const { createWorkflowActions } = await import('./workflow-actions.mjs');
  let stored = validateConfig(fixture());
  const [row, other] = stored.workflows;
  const selectedId = `comfy:${row.id}`;
  const otherId = `comfy:${other.id}`;
  const ctx = {fiber:{entry:'imagen'},get:()=>({edit:async(_,apply)=>{stored=apply(stored);}})};
  const state = createConfiguration(ctx, stored);
  await state.setSelection('other', otherId, 896);
  await state.setSelection('first', selectedId, 1024);
  assert.equal(state.selection('also-selected').id, selectedId);
  let recycleFails = true;
  const actions = createWorkflowActions(state, {
    discoverWorkflows:async () => [row],
    recycleWorkflowFile:async (folder, relative) => {
      assert.equal(folder, stored.workflowFolder);
      assert.equal(relative, row.path);
      assert.equal(state.selection('first').id, selectedId);
      if (recycleFails) throw Error('Cannot recycle');
    },
  });
  const execute = () => actions.execute('first', state.getSelection('first'), {action:'discard'},
    new AbortController().signal, () => state.selection('first').id === selectedId);
  await assert.rejects(execute(), /Cannot recycle/);
  assert.equal(state.selection('first').id, selectedId);
  assert.equal(stored.lastSelection.id, selectedId);
  recycleFails = false;
  assert.equal((await execute()).active, null);
  for (const session of ['first', 'also-selected', 'new']) assert.equal(state.selection(session).id, 'off');
  assert.equal(state.selection('other').id, otherId);
  assert.equal(stored.lastSelection.id, 'off');
  assert.deepEqual(stored.workflows.map(workflow => workflow.id), [other.id]);
});

function fixture() {
  const url = 'http://127.0.0.1:8188';
  const path = 'test.json';
  return { workflowFolder:'C:/ComfyUI', connections:[{id:'provider',name:'Images',url,models:[{id:'a',resolutions:[2048,4096]}]}], workflows:[
    {id:workflowId(path),name:'Canvas',path,resolutions:[1024,1280]},
    {id:'krea-2',name:'Krea 2 Turbo',url,graph:{},bindings:{},resolutions:[896]},
  ] };
}

test('profile reload updates open settings, picker and tools, but rejects stale writes and invalid snapshots', {timeout:3000}, async t => {
  const {installApi} = await import('./api.mjs');
  const routes = new Map(), changes = [], refreshes = [];
  const api = installApi({connection:{fetch:{register(route) {
    routes.set(route.path, route.fetch);
    return () => routes.delete(route.path);
  }}}, logger:{warn(){}}}, validateConfig(fixture()), next => changes.push(next.kreaEnabled));
  t.after(() => api.dispose());
  api.attachTools({refreshSelections:() => refreshes.push(api.state.getSelection('s'))});
  const fetch = (resource, init) => routes.get('/api/imagen/'+resource.split('?')[0])(new Request('http://localhost/api/imagen/'+resource,init));
  const listen = async path => {
    const reader = (await fetch(path)).body.getReader();
    await reader.read();
    return reader;
  };
  const settings = await listen('config-events'), picker = await listen('selection-events?session=s');
  const stale = await (await fetch('config')).json();
  assert.equal(api.state.getSelection('s').name,'a');
  const file = {...fixture(),background:true,kreaEnabled:true,lastSelection:{id:'off'}};
  Object.assign(file.connections[0].models[0],{name:'Portrait',resolutions:[512],supportsImages:true});
  await api.state.reload(() => file);
  assert.equal(new TextDecoder().decode((await settings.read()).value),'data: config\n\n');
  assert.equal(new TextDecoder().decode((await picker.read()).value),'data: selection\n\n');
  assert.deepEqual(changes,[true]);
  assert.equal(refreshes[0].modelId,'a');
  assert.equal(refreshes[0].background,true);
  assert.equal(refreshes[0].supportsImages,true);
  assert.equal(refreshes[0].resolution,512);
  assert.equal((await (await fetch('selection?session=s')).json()).options[0].name,'Portrait');
  assert.equal(api.state.selection('new').id,'off');
  assert.equal((await fetch('config',{method:'POST',body:JSON.stringify(stale)})).status,409);
  const fresh = await api.state.publicConfig();
  assert.equal(fresh.connections[0].models[0].name,'Portrait');
  await api.state.reload(() => structuredClone(file));
  await api.state.reload(() => ({...file,lastSelection:{id:'api:provider:a',resolution:512}}));
  await assert.rejects(api.state.reload(() => ({connections:[...file.connections,...file.connections]})), /Duplicate/);
  assert.deepEqual(await api.state.publicConfig(),fresh);
  assert.equal(changes.length,1);
  await api.state.reload(() => ({}));
  assert.equal(api.state.getSelection('s'),undefined);
  assert.deepEqual(changes,[true,false]);
  await settings.cancel();
  await picker.cancel();
});

test('new sessions inherit the last explicit choice after settings saves and host restarts', async () => {
  let stored = fixture();
  const ctx = {fiber:{entry:'imagen'},get:()=>({edit:async(_,apply)=>{stored=apply(stored);}})};
  const start = () => createConfiguration(ctx, validateConfig(structuredClone(stored)));
  const state = start();
  const staleForm = await state.publicConfig();
  for (const [id, resolution] of [['api:provider:a',4096],[`comfy:${workflowId('test.json')}`,1280],['off','']]) {
    await state.setSelection('active', id, resolution);
    await state.save(staleForm);
    const restored = start().selection('new');
    assert.deepEqual([restored.id, restored.resolution], [id,resolution]);
  }
});

test('numeric settings round-trip through selection and save without modifying source data', async () => {
  const original = fixture();
  let persisted;
  const ctx = {fiber:{entry:'imagen'},get:()=>({edit:async(_,apply)=>{persisted=apply(persisted);}})};
  const state = createConfiguration(ctx,validateConfig(original));
  assert.equal(state.getSelection('s').resolution,2048);
  const visible = await state.publicConfig();
  assert.deepEqual(visible.workflows.map(w=>w.resolutions),[[1024,1280],[896]]);
  visible.connections[0].models[0].resolutions.push(1234);
  await state.save(visible);
  await state.setSelection('s','api:provider:a',1234);
  assert.equal(state.getSelection('s').resolution,1234);
  assert.deepEqual(persisted.connections[0].models[0].resolutions,[2048,4096,1234]);
  assert.deepEqual(original.connections[0].models[0].resolutions,[2048,4096]);
});

test('saved credential previews mask short keys and stay out of persisted configuration', async () => {
  let key;
  let persisted;
  const ctx = {
    credentials: {readRecord: async () => key && ({kind:'api-key', key})},
    fiber: {entry:'imagen'}, get: () => ({edit: async (_, apply) => { persisted = apply(); }}),
  };
  const state = createConfiguration(ctx, validateConfig(fixture()));
  for (const [value, expected] of [[undefined, ''], ['short', '•••••'], ['123456789012', '•'.repeat(12)], ['sk-12345hidden12wxyz', 'sk-12345••••••••wxyz'], ['12345678901234567','12345••••••••4567']]) {
    key = value;
    const visible = await state.publicConfig();
    assert.equal(visible.connections[0].hasKey, Boolean(key));
    assert.equal(visible.connections[0].keyPreview, expected);
    if (key) assert.ok(!JSON.stringify(visible).includes(key));
    await state.save(visible);
    assert.ok(!Object.hasOwn(persisted.connections[0], 'keyPreview'));
  }
});

function credentialFixture() {
  const records = new Map();
  let stored=validateConfig(fixture());
  const ctx = {
    credentials: {
      readRecord: async id => records.get(id),
      modifyRecord: async (id, update) => records.set(id, await update(records.get(id))),
      deleteRecord: async id => records.delete(id),
    },
    fiber: {entry:'imagen'}, get: () => ({edit: async (_, apply) => {stored=apply(stored);}}),
  };
  const start=()=>createConfiguration(ctx,stored);
  return {ctx,records,start,state:start(),stored:()=>stored};
}

test('address edits preserve the provider key through restart; replacement and clearing are explicit', async () => {
  const {state,start,records,stored}=credentialFixture();
  const config = await state.publicConfig();
  config.connections[0].apiKey = '  sk-12345hidden12wxyz  ';
  const saved = await state.save(config);
  const row = saved.connections[0];
  assert.equal(row.keyPreview, 'sk-12345••••••••wxyz');
  assert.equal(await state.getApiKey(row.id, row.url), config.connections[0].apiKey.trim());
  assert.ok(!Object.hasOwn(row, 'apiKey'));
  const old=row.url;
  row.url = 'https://other.example.invalid';
  const moved = await state.save(saved);
  assert.equal(moved.connections[0].keyPreview, row.keyPreview);
  assert.equal(await state.getApiKey(row.id,old),undefined);
  assert.equal(await start().getApiKey(row.id,row.url),config.connections[0].apiKey.trim());
  assert.equal(records.size,1);
  assert.equal(JSON.stringify(stored()).includes('hidden12'),false);
  moved.connections[0].apiKey='replacement';
  const replaced=await state.save(moved);
  assert.notEqual(replaced.configRevision,moved.configRevision);
  assert.equal(await state.getApiKey(row.id,row.url),'replacement');
  replaced.connections[0].clearKey=true;
  const cleared=await state.save(replaced);
  assert.notEqual(cleared.configRevision,replaced.configRevision);
  assert.equal(cleared.connections[0].hasKey,false);
  assert.equal(records.size, 0);
});

test('legacy endpoint records survive reload and wait for review before using a different origin',async t=>{
  const {state,records}=credentialFixture();
  const file=fixture(),row=file.connections[0];
  const old='dsh-imagen/endpoint-'+createHash('sha256').update(JSON.stringify([row.id,row.url])).digest('hex');
  records.set(old,{kind:'api-key',key:'legacy-test'});
  row.url+='/v1';await state.reload(()=>file);
  assert.equal(await state.getApiKey(row.id,row.url),'legacy-test');
  assert.equal(records.has(old),false);
  row.url='https://new.invalid';await state.reload(()=>file);
  const cfg=await state.publicConfig();
  assert.equal(cfg.connections[0].hasKey,true);assert.equal(cfg.connections[0].keyNeedsApproval,true);
  await assert.rejects(state.getApiKey(row.id,row.url),/Review/);
  const probe=t.mock.method(globalThis,'fetch',async()=>Response.json({data:[{id:'sample'}]}));
  await assert.rejects(state.discover(row.url,undefined,row.id,true,'outdated'),/Review/);
  assert.equal(probe.mock.callCount(),0);
  assert.deepEqual(await state.discover(row.url,undefined,row.id,true,cfg.configRevision),['sample']);
  assert.equal(probe.mock.calls[0].arguments[1].headers.Authorization,'Bearer legacy-test');
  await state.save(cfg);await assert.rejects(state.getApiKey(row.id,row.url),/Review/);
  cfg.connections[0].useSavedKey=true;
  const saved=await state.save(cfg);
  assert.equal(saved.connections[0].keyNeedsApproval,false);
  assert.equal(await state.getApiKey(row.id,row.url),'legacy-test');
  saved.connections=[];await state.save(saved);assert.equal(records.size,0);
});

test('failed config writes roll back staged changes and never migrate keys to another provider',async()=>{
  const {state,ctx,records}=credentialFixture();
  const cfg=await state.publicConfig();cfg.connections[0].apiKey='original';
  const saved=await state.save(cfg),row=saved.connections[0];
  ctx.get=()=>({edit:async()=>{throw Error('read-only');}});
  for(const patch of [{apiKey:'new-key'},{clearKey:true},{url:'https://other.invalid'}]){
    await assert.rejects(state.save({...saved,connections:[{...row,...patch}]}),/read-only/);
    assert.equal(await state.getApiKey(row.id,row.url),'original');
    assert.equal(await state.getApiKey('other',row.url),undefined);
    assert.deepEqual(await state.publicConfig(),saved);assert.equal(records.size,1);
  }
  await assert.rejects(state.save({...saved,connections:[{...row,apiKey:'not a key'}]}),/format/);
});

test('model IDs are trimmed and unique within each connection', () => {
  const config = fixture();
  config.connections[0].models[0].id = ' a ';
  assert.equal(validateConfig(config).connections[0].models[0].id, 'a');
  config.connections[0].models.push({id:'a'});
  assert.throws(() => validateConfig(config), /duplicate/i);
});

test('session picker uses saved aliases and otherwise preserves raw model IDs',()=>{
  const models=[{id:'gpt-image-2.6',name:'GPT-Image-2.6',...PROFILES.basic},{id:'GROK-imagine-video-1.5',...PROFILES.video}];
  const state=createConfiguration({},validateConfig({connections:[{id:'p',name:'P',url:'https://test.invalid',models}]}));
  assert.deepEqual(state.selection('s').options.map(o=>[o.id,o.name]),[['api:p:gpt-image-2.6','GPT-Image-2.6'],['api:p:GROK-imagine-video-1.5','GROK-imagine-video-1.5']]);
  assert.equal(state.getSelection('s').modelId,'gpt-image-2.6');
});

test('display names never change the request model and old ID copies follow a renamed ID', async () => {
  const input = fixture();
  input.connections[0].models[0].name = 'a';
  const state = createConfiguration({fiber:{entry:'imagen'},get:()=>({edit:async(_,apply)=>apply(input)})},validateConfig(input));
  const form = await state.publicConfig();
  assert.equal(form.connections[0].models[0].name,undefined);
  form.connections[0].models[0].id = 'new:id';
  const renamed = await state.save(form);
  assert.equal(state.getSelection('s').name,'new:id');
  renamed.connections[0].models[0].name = ' My image model ';
  const aliased = await state.save(renamed);
  assert.equal(state.getSelection('s').modelId,'new:id');
  assert.equal(state.getSelection('s').name,'My image model');
  aliased.connections[0].models[0].name = '  ';
  await state.save(aliased);
  assert.equal(state.getSelection('s').name,'new:id');
});

test('API output capabilities default to images and persist the chosen options', async () => {
  const original = fixture();
  const previous = validateConfig(original);
  let saved;
  const ctx = {fiber:{entry:'imagen'},get:()=>({edit:async(_,apply)=>{saved=apply(saved);}})};
  const state = createConfiguration(ctx,previous);
  assert.deepEqual(state.getSelection('session').outputTypes,['image']);
  let config = await state.publicConfig();
  config.connections[0].models[0].outputTypes = ['gif','image'];
  config = await state.save(config);
  assert.deepEqual(saved.connections[0].models[0].outputTypes,['image','gif']);
  assert.deepEqual(state.getSelection('session').outputTypes,['image','gif']);
  config.connections[0].models[0].outputTypes = ['gif'];
  config = await state.save(config);
  assert.deepEqual(state.getSelection('session').outputTypes,['gif']);
  for (const value of [null,[],['gif','gif'],['png']]) {
    config.connections[0].models[0].outputTypes = value;
    await assert.rejects(state.save(config), /output type/i);
  }
});

test('model and workflow presets accept only distinct positive integers', () => {
  for (const values of [[],[1024,1024],['1K'],['2K'],['4K'],[''],['1280'],[0],[1.5],[null]]) {
    for (const target of ['api','canvas','graph']) {
      const config = fixture();
      const row = target === 'api' ? config.connections[0].models[0] : config.workflows[target === 'canvas' ? 0 : 1];
      row.resolutions=values;
      assert.throws(()=>validateConfig(config), /preset/i);
    }
  }
});

test('a serialized prompt graph is rejected and unused size tables do not supply presets', () => {
  const config = fixture();
  const row = config.workflows[1];
  delete row.resolutions;
  row.sizes = {'4K':{'1:1':[4096,4096]}};
  const clean = validateConfig(config);
  assert.deepEqual(clean.workflows[1].resolutions,[1024]);
  assert.ok(!Object.hasOwn(clean.workflows[1],'sizes'));
  row.graph = '{}';
  assert.throws(()=>validateConfig(config),/prompt graph object/);
});
