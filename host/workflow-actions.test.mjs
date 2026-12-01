import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const standins = {
  '@deepseek-ai/schemastery':'const schema=new Proxy({}, {get:()=>()=>schema}); export default schema;',
  '@deepseek-ai/dsh-credentials':'export const credentialKey=(scope,id)=>`${scope}/${id}`;',
};
registerHooks({resolve(spec,ctx,next){try{return next(spec,ctx);}catch(error){if(!Object.hasOwn(standins,spec))throw error;return {url:`data:text/javascript,${encodeURIComponent(standins[spec])}`,shortCircuit:true};}}});
const { createWorkflowActions } = await import('./workflow-actions.mjs');
const { CUSTOM_WORKFLOW } = await import('./config.mjs');
const { workflowId } = await import('./workflows.mjs');

const folder = 'C:/ComfyUI';
const graph = {1:{class_type:'Draw',inputs:{prompt:'saved',width:512,height:512}}};
const bindings = {prompt:'1.prompt',width:'1.width',height:'1.height'};
const controller = () => new AbortController().signal;

function stateFixture(initial = []) {
  let workflows = structuredClone(initial), fileChanges = 0, active = custom();
  function activate(id, updateDraft) {
    const row = workflows.find(workflow => `comfy:${workflow.id}` === id);
    active = id === CUSTOM_WORKFLOW
      ? {...custom(), customEpoch:(active.customEpoch ?? 0) + 1}
      : {...row, id, kind:'comfy', workflowFolder:folder, resolution:row.resolutions?.[0]};
    updateDraft(active);
    return active;
  }
  const state = {
    workflowLibrary: () => ({folder, workflows:structuredClone(workflows)}),
    async activateWorkflow(_session, id, assertCurrent, installDraft) {
      assertCurrent();
      return activate(id, installDraft);
    },
    async mutateWorkflowLibrary(operation) {
      return operation({
        folder, workflows:structuredClone(workflows),
        editWorkflows:async (target, change) => {
          assert.equal(target, folder);
          workflows = change(structuredClone(workflows));
        },
        activateSavedWorkflow: (_session, id, clearDraft) => activate(`comfy:${id}`, clearDraft),
        onFileChanged:() => { fileChanges++; },
      });
    },
  };
  return {state, selection:() => active, workflows:() => structuredClone(workflows), fileChanges:() => fileChanges};
}

const custom = () => ({id:CUSTOM_WORKFLOW,name:'Custom workflow',kind:'comfy',custom:true,customEpoch:1,workflowFolder:folder});

test('saving a draft under an explicit name registers it and selects the saved file', async () => {
  const fixture = stateFixture();
  const saved = {id:workflowId('Saved graph.json'),name:'Saved graph',path:'Saved graph.json',format:'api'};
  let written;
  const actions = createWorkflowActions(fixture.state, {
    saveWorkflowGraph:async (target,name,value) => {
      assert.equal(target,folder);
      assert.equal(name,'Saved graph.json');
      written = structuredClone(value);
      return saved;
    },
    discoverWorkflows:async () => { throw Error('list must not scan the library'); },
  }, async input => { assert.deepEqual(input,graph); return {bindings, warnings:[]}; });
  const execute = args => actions.execute('session',fixture.selection(),args,controller(),() => true);
  const drafted = await execute({action:'draft',name:'Working graph',graph,resolutions:[768,1024]});
  assert.equal(drafted.active.name,'Working graph');
  assert.equal(actions.resolveSelection('session',fixture.selection()).resolution,768);
  const result = await execute({action:'save',name:'Saved graph.json'});
  assert.deepEqual(written,graph);
  assert.deepEqual(fixture.workflows(),[{
    name:'Saved graph',url:'http://127.0.0.1:8188',supportsPrompt:true,supportsImages:false,
    resolutionEnabled:true,outputTypes:['image'],resolutions:[768,1024],bindings,
    ...saved,
  }]);
  assert.equal(fixture.fileChanges(),1);
  assert.equal(result.saved.id,saved.id);
  assert.deepEqual(result.active,{kind:'saved', workflow_id:saved.id, name:saved.name});
  assert.equal(result.draft,null);
  assert.equal(fixture.selection().id,`comfy:${saved.id}`);
  assert.deepEqual((await execute({action:'list'})).workflows,[{id:saved.id,name:saved.name}]);
  await assert.rejects(execute({action:'save'}),/no workflow draft/);
});

test('discard recycles a library file before unregistering it', async () => {
  const saved = {id:workflowId('Other tool.json'),name:'Other tool',path:'Other tool.json',format:'api'};
  const fixture = stateFixture([{...saved,resolutions:[1024]}]);
  let recycled;
  const actions = createWorkflowActions(fixture.state, {
    discoverWorkflows:async () => [saved],
    recycleWorkflowFile:async (target,relative) => { recycled = {target,relative}; },
  });
  const selection = {...custom(),id:`comfy:${saved.id}`,custom:false,name:saved.name};
  const result = await actions.execute('session',selection,{action:'discard'},controller(),() => true);
  assert.deepEqual(recycled,{target:folder,relative:saved.path});
  assert.deepEqual(fixture.workflows(),[]);
  assert.equal(fixture.fileChanges(),1);
  assert.equal(result.active,null);
});

test('a failed Recycle Bin move leaves the workflow registration untouched', async () => {
  const saved = {id:workflowId('Keep.json'),name:'Keep',path:'Keep.json',format:'api'};
  const configured = {...saved,resolutions:[1024]};
  const fixture = stateFixture([configured]);
  const actions = createWorkflowActions(fixture.state, {
    discoverWorkflows:async () => [saved],
    recycleWorkflowFile:async () => { throw Error('Recycle Bin unavailable'); },
  });
  const selection = {...custom(),id:`comfy:${saved.id}`,custom:false,name:saved.name};
  await assert.rejects(actions.execute('session',selection,{action:'discard',workflow_id:saved.id},controller(),() => true),/Recycle Bin unavailable/);
  assert.deepEqual(fixture.workflows(),[configured]);
  assert.equal(fixture.fileChanges(),0);
});

test('explicit discard targets a different library file and does not switch the active workflow', async () => {
  const saved = {id:workflowId('Current.json'),name:'Current',path:'Current.json',format:'api'};
  const other = {id:workflowId('Other.json'),name:'Other',path:'Other.json',format:'api'};
  const fixture = stateFixture([saved]);
  const paths = [];
  const actions = createWorkflowActions(fixture.state, {
    discoverWorkflows:async () => [saved,other],
    recycleWorkflowFile:async (_,relative) => { paths.push(relative); },
  });
  const selection = {...custom(),id:`comfy:${saved.id}`,custom:false,name:saved.name};
  const result = await actions.execute('session',selection,{action:'discard',workflow_id:other.id},controller(),() => true);
  assert.equal(result.active.workflow_id,saved.id);
  assert.deepEqual(fixture.workflows(),[saved]);
  assert.deepEqual(paths,[other.path]);
  for (const workflow_id of [null, '']) {
    await assert.rejects(actions.execute('session',selection,{action:'discard',workflow_id},controller(),() => true),/ID is required/);
  }
  await assert.rejects(actions.execute('session',custom(),{action:'discard'},controller(),() => true),/no workflow file/);
  assert.deepEqual(paths,[other.path]);
});

test('inspect defaults to the selected saved graph and can compile a canvas without inferring bindings', async () => {
  const canvas = {nodes:[], links:[]};
  const saved = {id:workflowId('Canvas.json'),name:'In settings',path:'Canvas.json',format:'canvas'};
  const fixture = stateFixture([saved]);
  const actions = createWorkflowActions(fixture.state, {
    loadWorkflowFile:async (target,relative) => {
      assert.equal(target,folder);
      assert.equal(relative,saved.path);
      return {canvas,format:'canvas'};
    },
  }, undefined, async (source,url,_signal,options) => {
    assert.equal(source,canvas);
    assert.equal(url,'http://127.0.0.1:8188');
    assert.deepEqual(options, {inspect:true});
    return {graph};
  });
  const selected = {...custom(),id:`comfy:${saved.id}`,custom:false,name:saved.name};
  const result = await actions.execute('session',selected,{action:'inspect'},controller(),() => true);
  assert.deepEqual(result.workflow,{id:saved.id,name:saved.name});
  assert.deepEqual(result.graph,graph);
  assert.equal(result.draft,null);
});

test('load accepts only workflow IDs returned by list, not unregistered library files', async () => {
  const saved = {id:workflowId('Configured.json'),name:'Configured',path:'Configured.json',format:'api'};
  const external = {id:workflowId('External.json'),name:'External',path:'External.json',format:'api'};
  const fixture = stateFixture([{...saved, bindings}]);
  const paths = [];
  const actions = createWorkflowActions(fixture.state, {
    discoverWorkflows:async () => [saved,external],
    loadWorkflowFile:async (_,relative) => { paths.push(relative); return {format:'api', graph}; },
  });
  const selection = custom();
  const execute = args => actions.execute('session',selection,args,controller(),() => true);
  assert.deepEqual((await execute({action:'list',workflow_id:'',name:''})).workflows,[{id:saved.id,name:saved.name}]);
  await assert.rejects(execute({action:'load',workflow_id:''}),/ID is required/);
  await assert.rejects(execute({action:'load',workflow_id:external.id}),/not configured in Imagen/);
  assert.deepEqual(paths,[]);
  assert.equal(actions.resolveSelection('session',selection).noWorkflow,true);
  assert.equal((await execute({action:'load',workflow_id:saved.id})).active.workflow_id,saved.id);
  assert.deepEqual(paths,[saved.path]);
});

test('load selects the saved workflow and save writes a separate copy', async () => {
  const source = {id:'inline',name:'Original',graph,bindings,resolutions:[640],resolutionEnabled:false};
  const fixture = stateFixture([source]);
  let written;
  const actions = createWorkflowActions(fixture.state, {
    saveWorkflowGraph:async (_,name) => {
      written = name;
      return {id:workflowId(name), name:'Original copy', path:name, format:'api'};
    },
  });
  const execute = args => actions.execute('session',fixture.selection(),args,controller(),() => true);
  const loaded = await execute({action:'load',workflow_id:source.id});
  assert.deepEqual(loaded.active,{kind:'saved',name:'Original',workflow_id:source.id});
  assert.equal(loaded.draft.name,'Original copy');
  assert.equal(actions.resolveSelection('session',fixture.selection()).resolution,640);
  assert.equal(actions.resolveSelection('session',fixture.selection()).resolutionEnabled,false);
  const result = await execute({action:'save'});
  assert.equal(written,'Original copy.json');
  assert.deepEqual(result.active,{kind:'saved',name:'Original copy',workflow_id:workflowId(written)});
  assert.equal(result.draft,null);
  assert.deepEqual(fixture.workflows()[0],source);
});
