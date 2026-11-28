import test from 'node:test';
import assert from 'node:assert/strict';
import {activeTrigger} from './lora.mjs';

function fixture() {
  const fields = [{name:'b',label:'lora_trigger_word'}, {name:'flag',label:'enable_lora'}];
  const definition = {id:'test-def',inputs:fields,outputs:[{linkIds:[4]}],inputNode:{id:-10},outputNode:{id:-20},
    nodes:[{id:1,type:'ComfySwitchNode',inputs:[{name:'switch',link:1},{name:'on_true',link:2},{name:'on_false',link:3}],outputs:[{}]},
      {id:2,type:'PrimitiveNode',widgets_values:['ordinary'],outputs:[{}]}],
    links:[[1,-10,1,1,0],[2,-10,0,1,1],[3,2,0,1,2],[4,1,0,-20,0]]};
  const instance = {id:3,type:'test-def',inputs:fields.map(f=>({...f,widget:{name:f.name}})),outputs:[{}],widgets_values:['original',true]};
  const save = {id:4,type:'SaveImage',inputs:[{name:'images',link:5}]};
  return {nodes:[instance,save], links:[[5,3,0,4,0]],definitions:{subgraphs:[definition]}};
}

test('recognition is read-only and apply edits only the effective saved widget',()=>{
  const canvas=fixture(), before=structuredClone(canvas);
  const binding=activeTrigger(canvas);
  assert.deepEqual(canvas,before);
  assert.throws(()=>binding.apply(null),/string/);
  binding.apply('');before.nodes[0].widgets_values[0]='';assert.deepEqual(canvas,before);
  canvas.nodes[0].widgets_values[1]=false;
  assert.equal(activeTrigger(canvas),null);
});

test('nested subgraph forwarding writes the outer public widget',()=>{
  const canvas=fixture(), inner=canvas.definitions.subgraphs[0];
  const instance=structuredClone(canvas.nodes[0]);
  instance.inputs.forEach((p,i)=>{p.link=i+1;});
  const wrapper={...inner,id:'wrapper',nodes:[instance],outputs:[{linkIds:[3]}],
    links:[[1,-10,0,3,0],[2,-10,1,3,1],[3,3,0,-20,0]]};
  canvas.nodes[0].type='wrapper';canvas.definitions.subgraphs.push(wrapper);
  activeTrigger(canvas).apply('outer');
  assert.deepEqual(canvas.nodes[0].widgets_values,['outer',true]);
  assert.deepEqual(instance.widgets_values,['original',true]);
});

test('unreachable, ambiguous, externally linked and unresolvable controls fail closed',()=>{
  for (const change of [
    c=>{ c.nodes[1].mode=2; },
    c=>{ c.nodes[0].inputs[0].link=999; },
    c=>{ c.nodes[0].widgets_values[1]='true'; },
    c=>{ c.definitions.subgraphs[0].inputs[1].label='other'; },
    c=>{ c.definitions.subgraphs[0].nodes[0].type='CustomSwitch'; },
    c=>{ c.definitions.subgraphs[0].links[1][2]=1; },
    c=>{ const [instance,save]=structuredClone(c.nodes);instance.id=8;save.id=9;save.inputs[0].link=10;c.nodes.push(instance,save);c.links.push([10,8,0,9,0]); },
  ]) { const canvas=fixture();change(canvas);assert.equal(activeTrigger(canvas),null); }
});
