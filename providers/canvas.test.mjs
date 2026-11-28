import assert from 'node:assert/strict';
import test from 'node:test';
import { compileCanvas } from './canvas.mjs';

const spec = (required, fields = {}) => ({input:{required}, ...fields});
const info = {
  StringSource: spec({value:['STRING']}),
  ResolutionSelector: spec({aspect_ratio:['COMBO',{options:['1:1 (Square)','9:16 (Portrait)']}],megapixels:['FLOAT'],multiple:['INT']}, {output_name:['width','height']}),
  KreaGenerate: spec({positive_prompt:['STRING'],negative_prompt:['STRING'],seed:['INT',{control_after_generate:true}],width:['INT'],height:['INT'],lora_strength:['FLOAT']}),
  KSampler: spec({positive:['CONDITIONING'],negative:['CONDITIONING'],seed:['INT',{control_after_generate:true}],steps:['INT']}),
  CLIPTextEncode: spec({text:['STRING']}),
  SaveImage: spec({images:['IMAGE'],filename_prefix:['STRING']},{output_node:true}),
  TextGenerate: spec({prompt:['STRING'],sampling_mode:['COMFY_DYNAMICCOMBO_V3',{options:[{key:'on',inputs:{required:{seed:['INT'],temperature:['FLOAT']}}}]}],thinking:['BOOLEAN']})
};
const port = (name,link=null,widget=true) => ({name,link,...widget && {widget:{name}}});
const node = (id,type,inputs,widgets_values, extra={}) => ({id,type,inputs,widgets_values,...extra});
const wire = (id,origin_id,origin_slot,target_id,target_slot) => ({id,origin_id,origin_slot,target_id,target_slot});
const save = (source=44) => node(29,'SaveImage',[port('images',source,false)],['out']);
function subgraphCanvas() {
  return {
    nodes:[save(),node(49,'ResolutionSelector',[],['1:1 (Square)',1,8]),
      node(30,'sub-krea',[port('prompt'),port('width',85),port('height',86)],['user text',512,512]),
      node(70,'MarkdownNote',[],['notes'])],
    links:[[44,30,0,29,0],[85,49,0,30,1],[86,49,1,30,2]],
    definitions:{subgraphs:[{id:'sub-krea',inputNode:{id:-10},outputNode:{id:-20},
      inputs:[{name:'prompt'},{name:'width'},{name:'height'}],outputs:[{linkIds:[4]}],
      nodes:[node(1,'StringSource',[port('value',1)],['default'],{title:'Text String (User Prompt)'}),
        node(2,'KreaGenerate',[port('positive_prompt',2),port('width',3),port('height',5)],['old positive','original negative',99,'randomize',1024,1024,0.8])],
      links:[wire(1,-10,0,1,0),wire(2,1,0,2,0),wire(3,-10,1,2,1),wire(5,-10,2,2,2),wire(4,2,0,-20,0)]}]}
  };
}

test('saved UUID subgraph forwards native widgets and upstream selector to positive prompt and dimensions', () => {
  const canvas = subgraphCanvas();
  const snapshot = structuredClone(canvas);
  const {graph,bindings} = compileCanvas(canvas,info);
  assert.deepEqual(canvas,snapshot);
  assert.deepEqual(bindings,{prompt:'30_1.value',images:[],ratio:'49.aspect_ratio',megapixels:'49.megapixels',ratioValues:{'1:1':'1:1 (Square)','9:16':'9:16 (Portrait)'}});
  assert.equal(graph['30_1'].inputs.value,'user text');
  assert.equal(graph['30_2'].inputs.negative_prompt,'original negative');
  assert.deepEqual(graph['30_2'].inputs.width,['49',0]);
  assert.deepEqual(graph['30_2'].inputs.height,['49',1]);
  assert.equal(graph['30_2'].inputs.lora_strength,0.8);
  assert.deepEqual(graph['29'].inputs.images,['30_2',0]);
});

test('V3 dynamic combo consumes its active option widgets before subsequent flags', () => {
  const canvas = {nodes:[save(),node(1,'TextGenerate',[],['p','on',42,0.7,false])],links:[[44,1,0,29,0]]};
  const {graph,bindings} = compileCanvas(canvas,info);
  assert.equal(bindings.prompt,'1.prompt');
  assert.deepEqual({...graph['1'].inputs},{prompt:'p',sampling_mode:'on','sampling_mode.seed':42,'sampling_mode.temperature':0.7,thinking:false});
});

test('ordinary sampler binds only its positive encoder and skips frontend seed controls', () => {
  const canvas = {nodes:[save(),node(3,'KSampler',[port('positive',1,false),port('negative',2,false)],[4,'increment',20]),node(4,'CLIPTextEncode',[],['positive']),node(5,'CLIPTextEncode',[],['negative'])],links:[[44,3,0,29,0],[1,4,0,3,0],[2,5,0,3,1]]};
  const {graph,bindings} = compileCanvas(canvas,info);
  assert.equal(bindings.prompt,'4.text');
  assert.equal(bindings.seed,'3.seed');
  assert.equal(graph['3'].inputs.steps,20);
  assert.equal(graph['5'].inputs.text,'negative');
});

test('rejects competing prompt targets, broken ports, unexpected widget layouts and swapped selector outputs', () => {
  const canvas = subgraphCanvas();
  canvas.nodes.push(node(90,'TextGenerate',[],['extra','on',1,1,false],{title:'User Prompt'}),node(91,'SaveImage',[port('images',300,false)],['second']));
  canvas.links.push([300,90,0,91,0]);
  assert.throws(()=>compileCanvas(canvas,info),/positive prompt; found 2/);
  const broken = subgraphCanvas();
  broken.links[0][4]=3;
  assert.throws(()=>compileCanvas(broken,info),/broken link/);
  const unknown = subgraphCanvas();
  unknown.nodes[1].widgets_values.push('unexpected');
  assert.throws(()=>compileCanvas(unknown,info),/unmapped widgets/);
  const swapped = subgraphCanvas();
  swapped.links[1][2]=1;
  assert.throws(()=>compileCanvas(swapped,info),/unexpected resolution selector outputs/);
});
