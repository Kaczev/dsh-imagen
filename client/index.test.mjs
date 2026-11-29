import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';
const read=name=>readFileSync(new URL(name,import.meta.url),'utf8');
const source=read('plugin.js').replace(/^[ \t]*\/\/ @include (model-[\w.-]+)$/gm,(_,name)=>read(name));
const tick=()=>new Promise(r=>setImmediate(r));
function harness(handler, language = 'en'){
  let bucket,index,descriptor;
  const slots=new Map(),registrations=new Map(),calls=[];
  const react={
    createElement:(type,props,...children)=>({type,props:props??{},children}),
    Fragment: Symbol.for('react.fragment'),
    useMemo(factory,deps){const i=index++,key=JSON.stringify(deps);if(bucket[i]?.key!==key)bucket[i]={key,value:factory()};return bucket[i].value;},
    useLayoutEffect(fn,deps){react.useEffect(fn,deps);},
    useSyncExternalStore(subscribe,getSnapshot){index++;return getSnapshot();},
    useRef(initial){return bucket[index++]??={current:initial};},
    useId(){return 'r'+index++;},
    useState(init){const i=index++,list=bucket;if(!(i in list))list[i]=init;return [list[i],v=>{list[i]=typeof v==='function'?v(list[i]):v;}];},
    useEffect(fn,deps){const i=index++,key=JSON.stringify(deps);if(bucket[i]?.key!==key){bucket[i]?.cleanup?.();bucket[i]={key,cleanup:fn()};}}
  };
  vm.runInNewContext(source,{
    window:{__ModuleLoader__:{load:x=>{descriptor=x;}}},
    fetch:async(path,init)=>{
      const body=init.body?JSON.parse(init.body):null;
      calls.push({path,body,credentials:init.credentials});
      const result=await handler(path,body,init);
      return result instanceof Response?result:{ok:true,json:()=>result};
    },document:{body:{},addEventListener(){},removeEventListener(){}}, Node:class {},Element:class {},HTMLButtonElement:class {},HTMLInputElement:class {},queueMicrotask,URLSearchParams,AbortController,setTimeout,clearTimeout,crypto
  });
  assert.equal(descriptor.id,'@kaczev/dsh-imagen');
  const primitives={useRowDragPreview:()=>({start(){},clear(){return true;}}),Checkbox:'checkbox',Tooltip:'tooltip',IconPlusOutlineRegular:'svg',MenuSurface:'div',MenuGroup:'menu-group',Input:'input',IconCheckOutlineRegular:'svg',IconChevronRightOutlineRegular:'svg',IconChevronDownOutlineRegular:'svg',IconCloseFillRegular:'svg',Modal:'dialog',Button:'button',Switch:'switch',IconDragHandleOutlineRegular:'svg',IconTrashOutlineRegular:'svg',isMobileDevice:()=>false,rankByName:(rows,q)=>rows.filter(row=>row.name.toLowerCase().includes(q.toLowerCase()))};
  const plugin=descriptor.factory(id=>{if(id==='@deepseek-ai/dsh-client-ui-primitives')return primitives;if(id==='react-dom')return {createPortal:view=>view};assert.equal(id,'react');return react;});
  plugin.apply({locale:{getLocale:()=>({active:language}),resolveText:labels=>labels[language]},slots:{
    inject:(name,callback)=>callback(),
    register:(metadata,view)=>{const key=metadata.key||metadata.id;registrations.set(key,metadata);slots.set(key,view);}
  }});
  return {calls,slots,registrations,mount(view,props={}){
    const state=[];let hooks;
    return (next=props)=>{bucket=state;index=0;const tree=view(next);if(hooks!==undefined)assert.equal(index,hooks,'hook order');hooks=index;return tree;};
  }};
}
function nodes(n,type){return !n||typeof n!=='object'?[]:[...(n.type===type?[n]:[]),...(n.children||[]).flatMap(c=>nodes(c,type))];}
function btn(n,label){return nodes(n,'button').find(b=>b.children[0]===label);}
const cfg={connections:[{id:'c',url:'https://test.invalid',models:[],name:'C'}],workflows:[{id:'w',name:'Flow',graph:{},bindings:{},resolutions:[1024]}]};
test('Chinese plugin detail opens the connection and workflow settings', async () => {
  const app = harness(() => cfg, 'zh');
  const key = '@kaczev/dsh-imagen';
  assert.equal(app.registrations.get(key).name, 'plugins.bundle.config');
  const render = app.mount(app.slots.get(key));
  assert.deepEqual(render().children, ['正在读取配置…']);
  await tick();
  const page = render();
  assert.equal(nodes(page, 'h3')[0].children[0], '模型');
  assert.equal(nodes(page,'button').find(b=>b.props['aria-label']==='编辑 ComfyUI').props['aria-expanded'],false);
  assert.ok(btn(page,'添加提供商'));
  assert.ok(btn(page, '保存配置'));
});
const catalog={id:'comfy:a',resolution:4096,options:[{id:'comfy:a',kind:'comfy',name:'Flow',resolutions:[1536,4096]},{id:'api:c:b',kind:'api',name:'API model',resolutions:[1024]}]};
const trigger=tree=>nodes(tree,'button').find(b=>b.props['aria-haspopup']==='menu');
const click=(render,label)=>{const tree=render();return (btn(tree,label)||nodes(tree,'button').find(b=>b.props.title===label)).props.onClick();};
const show=(render,pane)=>{trigger(render()).props.onClick();if(pane)click(render,pane);};
const settingsView=app=>app.mount(app.slots.get('@kaczev/dsh-imagen'));
const connectionOf=page=>nodes(page,'ul')[0].children.find(c=>typeof c?.type==='function');
const fieldControl=(page,name)=>nodes(page,'label').find(n=>n.children[0]===name||n.children[1]===name).children.find(n=>n.type==='input');
const enter=(control,value)=>control.props.onChange({target:{value}});
const toggle=(control,checked)=>control.props.onChange({target:{checked}});
const modelOptions=[
  {id:'comfy:portrait',kind:'comfy',providerName:'ComfyUI',name:'Portrait Flow',resolutions:[1536,4096]},
  {id:'api:studio:fast',kind:'api',providerName:'Studio',name:'Fast Image',resolutions:[1024]},
  {id:'api:studio:detail',kind:'api',providerName:'Studio',name:'Detailed Render',resolutions:[1536]},
  {id:'api:other:wide',kind:'api',providerName:'Other',name:'Wide Canvas',resolutions:[4096]},
  {id:'api:other:sketch',kind:'api',providerName:'Other',name:'Sketch Draft',resolutionEnabled:false,resolutions:[1024]}
];
function modelSelectHarness(){
  const source=readFileSync(new URL('model-select.js',import.meta.url),'utf8');let bucket,index;
  const React={createElement:(type,props,...children)=>({type,props:props??{},children:children.flat(Infinity)}),Fragment:Symbol.for('react.fragment'),
    useMemo(fn,deps){const i=index++,key=JSON.stringify(deps);if(bucket[i]?.key!==key)bucket[i]={key,value:fn()};return bucket[i].value;},
    useRef(initial){return bucket[index++]??={current:initial};},useState(initial){const i=index++;if(!(i in bucket))bucket[i]=initial;return [bucket[i],value=>{bucket[i]=typeof value==='function'?value(bucket[i]):value;}];},useId(){return 'test-'+index++;},
    useEffect(fn,deps){const i=index++,key=JSON.stringify(deps);if(bucket[i]?.key!==key){bucket[i]?.cleanup?.();bucket[i]={key,cleanup:fn()};}},useLayoutEffect(fn,deps){React.useEffect(fn,deps);}};
  class TestInput{focus(){} scrollIntoView(){} contains(){return false;} querySelectorAll(){return []}}
  const documentMock={body:{},activeElement:null,addEventListener(){},removeEventListener(){}};
  const ui={MenuGroup:'menu-group',MenuSurface:'menu-surface',Input:'input',StateDot:'state-dot',IconCheckOutlineRegular:'check',IconChevronDownOutlineRegular:'chevron-down',IconChevronRightOutlineRegular:'chevron-right',IconCloseFillRegular:'close',observeStickyMenuGroups:()=>()=>{},isMobileDevice:()=>false};
  const context={HTMLInputElement:TestInput,Node:class {},document:documentMock,queueMicrotask,console};vm.createContext(context);vm.runInContext(source,context);
  const Select=context.createImagenModelSelect({R:React,ui,createPortal:view=>view,t:(_zh,en)=>en,glyph:(name)=>({type:'glyph',props:{name},children:[]})});
  const state=[];let hooks;const assignRefs=node=>{if(!node||typeof node!=='object')return;if(node.props?.ref){const refNode=new TestInput();if(typeof node.props.ref==='function'){node.props.ref(refNode);node.props.testNode=refNode;}else node.props.ref.current=refNode;}for(const child of node.children||[])assignRefs(child);};
  const render=(props={})=>{bucket=state;index=0;const tree=Select(props);if(hooks!==undefined)assert.equal(index,hooks,'selector hook order');hooks=index;assignRefs(tree);return tree;};
  return {render,React,document:documentMock};
}
const textNodes=(tree,type)=>nodes(tree,type).flatMap(node=>node.children.filter(child=>typeof child==='string'));
const selectTrigger=tree=>nodes(tree,'button').find(node=>node.props['aria-haspopup']==='menu');
const buttonText=node=>node.children.flatMap(child=>(typeof child==='string'||typeof child==='number')?[String(child)]:child&&typeof child==='object'?buttonText(child):[]).join(' ');
const findButton=(tree,name)=>nodes(tree,'button').find(node=>buttonText(node).includes(name)||node.props['aria-label']===name);
test('controlled selector preserves Imagen model, resolution, Off and provider choices',()=>{
  const app=modelSelectHarness(),calls=[];let selected={id:'comfy:portrait',resolution:4096};
  const render=()=>app.render({models:modelOptions,selected,onSelect:value=>{calls.push(value);selected=value;}});
  const initial=render();assert.match(selectTrigger(initial).props['aria-label'],/Portrait Flow/);assert.match(selectTrigger(initial).props['aria-label'],/4096/);
  selectTrigger(initial).props.onClick();let tree=render();findButton(tree,'Resolution').props.onClick();tree=render();findButton(tree,'1536').props.onClick();
  assert.equal(JSON.stringify(calls.at(-1)),JSON.stringify({id:'comfy:portrait',resolution:1536}));
  tree=render();selectTrigger(tree).props.onClick();tree=render();findButton(tree,'Image model').props.onClick();tree=render();
  assert.deepEqual(nodes(tree,'menu-group').map(group=>group.props.label),['ComfyUI','Studio','Other']);
  const off = findButton(tree,'Images off');
  off.props.onMouseMove();
  tree = render();
  assert.equal(findButton(tree,'Images off').props['data-highlighted'],'');
  nodes(tree,'button').find(n=>n.props.title==='Portrait Flow').props.onMouseMove();
  tree = render();
  assert.equal(findButton(tree,'Images off').props['data-highlighted'],undefined);
  assert.equal(nodes(tree,'button').find(n=>n.props.title==='Portrait Flow').props['data-highlighted'],'');
  assert.equal(calls.length,1);
  findButton(tree,'Images off').props.onClick();assert.equal(JSON.stringify(calls.at(-1)),JSON.stringify({id:'off',resolution:''}));
  assert.match(selectTrigger(render()).props['aria-label'],/Images off/);
});
test('search appears only above four Imagen models and ranks model names',()=>{
  const app=modelSelectHarness(),short=app.render({models:modelOptions.slice(0,4),selected:{id:'off',resolution:''}});
  selectTrigger(short).props.onClick();let tree=app.render({models:modelOptions.slice(0,4),selected:{id:'off',resolution:''}});
  assert.equal(nodes(tree,'input').filter(n=>n.props.role==='searchbox').length,0);
  const long=modelSelectHarness(),props={models:modelOptions,selected:{id:'off',resolution:''}};let view=long.render(props);selectTrigger(view).props.onClick();view=long.render(props);
  const search=nodes(view,'input').find(n=>n.props.role==='searchbox');assert.ok(search);search.props.onChange({target:{value:'pf'}});view=long.render(props);
  assert.deepEqual(nodes(view,'button').filter(n=>n.props.role==='menuitemradio').map(n=>n.props.title),['Portrait Flow']);
  const none=nodes(view,'button').find(n=>n.props['aria-label']==='Clear search');none.props.onClick();view=long.render(props);assert.equal(nodes(view,'button').filter(n=>n.props.role==='menuitemradio').length,6);
});
test('keyboard search can select a match and Escape returns from a drilled pane',()=>{
  const app=modelSelectHarness(),calls=[],props={models:modelOptions,selected:{id:'off',resolution:''},onSelect:value=>calls.push(value)};let tree=app.render(props);selectTrigger(tree).props.onClick();tree=app.render(props);
  const input=nodes(tree,'input').find(n=>n.props.role==='searchbox'),control=input.props.ref.current;
  input.props.onChange({target:{value:'wide'}});tree=app.render(props);assert.ok(nodes(tree,'button').some(n=>n.props.title==='Wide Canvas'));
  const key=(key,target=control)=>tree.props.onKeyDown({key,target,nativeEvent:{isComposing:false},preventDefault(){}});
  key('Enter');assert.equal(JSON.stringify(calls.at(-1)),JSON.stringify({id:'api:other:wide',resolution:4096}));
  tree=app.render({...props,selected:{id:'api:other:wide',resolution:4096}});selectTrigger(tree).props.onClick();tree=app.render({...props,selected:{id:'api:other:wide',resolution:4096}});findButton(tree,'Image model').props.onClick();tree=app.render({...props,selected:{id:'api:other:wide',resolution:4096}});
  const escape=tree.props.onKeyDown;escape({key:'Escape',target:{},nativeEvent:{isComposing:false},preventDefault(){}});tree=app.render({...props,selected:{id:'api:other:wide',resolution:4096}});assert.ok(findButton(tree,'Resolution'));
});
test('controlled loading, errors, retry and session changes remain explicit',()=>{
  const app=modelSelectHarness(),retry=[];let tree=app.render({models:[],selected:null,loading:true,sessionId:'old'});
  assert.equal(selectTrigger(tree).props['aria-busy'],true);assert.ok(nodes(tree,'state-dot').length);
  tree=app.render({models:modelOptions,selected:{id:'off',resolution:''},error:'catalog failed',onRetry:()=>retry.push(true),sessionId:'old'});selectTrigger(tree).props.onClick();tree=app.render({models:modelOptions,selected:{id:'off',resolution:''},error:'catalog failed',onRetry:()=>retry.push(true),sessionId:'old'});
  assert.ok(nodes(tree,'div').some(node=>node.props.role==='alert'));findButton(tree,'Retry').props.onClick();assert.deepEqual(retry,[true]);
  tree.props.onKeyDown({key:'Escape',target:{},nativeEvent:{isComposing:false},preventDefault(){}});tree=app.render({models:modelOptions,selected:{id:'off',resolution:''},sessionId:'new'});assert.equal(selectTrigger(tree).props['aria-expanded'],false);
});
test('successful settings save reloads the mounted composer catalog',async()=>{
  let saved=false;const app=harness((path,body)=>{if(path.endsWith('config')){if(body)saved=true;return cfg;}return saved?catalog:{options:[],id:''};});
  const settings=settingsView(app),pane=app.mount(app.slots.get('imagen'),{sessionId:'s'});
  settings();pane();await tick();await click(settings,'Save settings');await tick();const picker=pane().children[1];assert.match(trigger(app.mount(picker.type,picker.props)()).props.title,/Flow/);
  await picker.props.onSelect({id:'off',resolution:''});assert.deepEqual(app.calls.at(-1),{path:'./api/imagen/selection?session=s',body:{id:'off',resolution:''},credentials:'same-origin'});
});
test('saving preserves embedded graph and internal settings and clears the write-only key',async()=>{
  const data={...cfg,background:true,kreaEnabled:true};const app=harness(()=>data),render=settingsView(app);render();await tick();
  assert.equal(nodes(render(),'textarea').length,0);connectionOf(render()).props.update({apiKey:'draft'});
  await click(render,'Save settings');const body=app.calls.at(-1).body;assert.deepEqual(body.workflows,cfg.workflows);
  assert.equal(body.background,true);assert.equal(body.kreaEnabled,true);assert.equal(body.connections[0].apiKey,'draft');assert.equal(connectionOf(render()).props.c.apiKey,undefined);
});
test('model catalog and inline drafts stay in custom settings and validate before saving',async()=>{
  const app=harness((p,body)=>p.endsWith('models')?{models:['m1','m2']}:body||cfg);
  const settings=settingsView(app);settings();await tick();
  const first=connectionOf(settings());first.props.toggle();
  const mount=app.mount(first.type),render=()=>mount(connectionOf(settings()).props);
  const details=()=>nodes(render(),'details')[0];
  details().props.onToggle({currentTarget:{open:true}});
  enter(fieldControl(render(),'API URL'),'https://changed.invalid');
  assert.equal(details().props.open,true);
  assert.ok(btn(details(),'Fetch models'));
  await click(render,'Fetch models');assert.equal(app.calls.at(-1).body.id,'c');
  assert.equal(connectionOf(settings()).props.c.models.length,0);
  btn(nodes(render(),'dialog')[0].props.footer,'Cancel').props.onClick();
  assert.ok(btn(details(),'Add model'));
  const ids=()=>nodes(render(),'input').filter(n=>n.props['aria-label']?.startsWith('Model ID '));
  const rows=()=>nodes(render(),'div').filter(n=>n.props['data-row-key']);
  click(render,'Add model');
  assert.equal(ids()[0].props.value,'');assert.equal(ids()[0].props.autoFocus,true);
  assert.equal(ids()[0].props['aria-invalid'],true);
  assert.equal(btn(settings(),'Save settings').props.disabled,true);
  const key=rows()[0].props.key;
  enter(ids()[0],' custom ');
  assert.equal(rows()[0].props.key,key);
  click(render,'Add model');click(render,'Add model');
  assert.equal(new Set(rows().map(row=>row.props.key)).size,3);
  enter(ids()[1],'custom');
  assert.equal(ids()[0].props['aria-invalid'],true);
  assert.equal(ids()[1].props['aria-invalid'],true);
  findButton(render(),'Delete model 2').props.onClick();
  assert.deepEqual(ids().map(id=>id.props.value),[' custom ','']);
  findButton(render(),'Delete model 2').props.onClick();
  assert.equal(btn(settings(),'Save settings').props.disabled,false);
  await click(settings,'Save settings');
  assert.equal(app.calls.at(-1).body.connections[0].models[0].id,'custom');
});
test('workflow discovery and selection store relative path, tiers and workflow folder',async()=>{
  const candidate={id:'flow-a',name:'Portrait',path:'portraits/Portrait.json'};
  const app=harness((p,b)=>p.endsWith('workflows')?{workflows:[candidate]}:b||{connections:[],workflows:[]});
  const render=settingsView(app);render();await tick();nodes(render(),'button').find(b=>b.props['aria-label']==='Edit ComfyUI').props.onClick();enter(fieldControl(render(),'ComfyUI installation or workflow folder'),'C:/ComfyUI');
  await click(render,'Fetch workflows');assert.deepEqual(app.calls.at(-1).body,{folder:'C:/ComfyUI'});assert.equal(nodes(render(),'details').length,0);
  const confirm=()=>btn(nodes(render(),'dialog')[0].props.footer,'Update list').props.onClick();
  confirm();nodes(render(),'button').find(b=>b.props['aria-label']==='Model options 1').props.onClick({currentTarget:{focus(){}}});
  const add=()=>findButton(render(),'Add preset').props.onClick();
  const remove=i=>findButton(render(),`Remove preset ${i}`).props.onClick();
  const inputs=()=>nodes(render(),'input').filter(n=>n.props.type==='number');
  const values=()=>inputs().map(n=>n.props.value);
  add();assert.deepEqual(values(),[1024,2048]);
  enter(inputs()[1],'2048');add();assert.deepEqual(values(),[1024,'2048',4096]);
  add();assert.deepEqual(values(),[1024,'2048',4096,'']);
  remove(4);remove(2);add();assert.deepEqual(values(),[1024,4096,2048]);
  remove(2);
  for(const value of ['', '0', '-1', '1.5', '1024', '9007199254740992']){
    enter(inputs()[1],value);assert.equal(inputs()[1].props['aria-invalid'],true);
    assert.ok(nodes(render(),'small').some(n=>n.props.id===inputs()[1].props['aria-describedby']));
    assert.equal(btn(render(),'Save settings').props.disabled,true);
    const before=app.calls.length;await click(render,'Save settings');assert.equal(app.calls.length,before);
  }
  enter(inputs()[1],'1536');nodes(render(),'switch')[0].props.onChange(false);
  assert.equal(inputs().length,0);await click(render,'Save settings');
  assert.deepEqual(app.calls.at(-1).body.workflows,[{...candidate,resolutionEnabled:false,resolutions:[1024,1536]}]);assert.equal(app.calls.at(-1).body.workflowFolder,'C:/ComfyUI');
  enter(fieldControl(render(),'ComfyUI installation or workflow folder'),'D:/ComfyUI');assert.equal(btn(render(),'Save settings').props.disabled,true);
  await click(render,'Fetch workflows');const checkbox=nodes(nodes(render(),'dialog')[0],'input').find(n=>n.props.type==='checkbox');assert.equal(checkbox.props.checked,true);
  checkbox.props.onChange({target:{checked:false}});confirm();assert.deepEqual(nodes(render(),'li').filter(n=>n.props.className==='imn-ms-modelEntry'),[]);
});
test('picker stages search changes, preserves unlisted models and tuned rows',async()=>{
  const kept={id:'m1',name:'First',resolutions:[4096],supportsImages:true},manual={id:'local',resolutions:[1536]};
  const data={...cfg,connections:[{...cfg.connections[0],models:[kept,manual]}]};
  const app=harness(p=>p.endsWith('models')?{models:['m1','m2','m3']}:data),settings=settingsView(app);settings();await tick();
  const c=connectionOf(settings());let result;const render=app.mount(c.type,{...c.props,editing:true,update:p=>{result=p;}});
  await click(render,'Fetch models');const modal=()=>nodes(render(),'dialog')[0];
  enter(nodes(modal(),'input').find(n=>n.props.type==='search'),'m2');click(render,'Select all');
  assert.equal(result,undefined);btn(modal().props.footer,'Cancel').props.onClick();assert.equal(result,undefined);
  await click(render,'Fetch models');const m2=()=>nodes(modal(),'li').find(li=>nodes(li,'span').some(span=>span.children[0]==='m2'));
  assert.equal(nodes(m2(),'input')[0].props.checked,false);
  enter(nodes(modal(),'input').find(n=>n.props.type==='search'),'m2');click(render,'Select all');btn(modal().props.footer,'Update list').props.onClick();
  assert.deepEqual([...result.models].map(m=>m.id),['m1','local','m2']);assert.equal(result.models[0],kept);
});
test('row supports drag, keyboard order and independent image and resolution capabilities',async()=>{
  const rows=['a','b'].map(id=>({id,name:id,resolutions:[1024,1536]}));const data={...cfg,connections:[{...cfg.connections[0],models:rows}]};
  const app=harness(()=>data),settings=settingsView(app);settings();await tick();
  const c=connectionOf(settings());let result;const render=app.mount(c.type,{...c.props,editing:true,update:p=>{result=p;}});
  const handles=nodes(render(),'button').filter(n=>n.props.draggable);handles[1].props.onKeyDown({key:'ArrowUp',preventDefault(){},stopPropagation(){}});assert.deepEqual([...result.models].map(m=>m.id),['b','a']);
  handles[0].props.onDragStart({dataTransfer:{setData(){}},currentTarget:{closest:()=>({})}});
  const target=nodes(render(),'div').find(n=>n.props.onDrop&&nodes(n,'input').some(input=>input.props.value==='b'));
  target.props.onDrop({preventDefault(){},currentTarget:{getBoundingClientRect:()=>({top:0,height:10})},clientY:9});assert.deepEqual([...result.models].map(m=>m.id),['b','a']);
  nodes(render(),'button').find(b=>b.props['aria-label']==='Model options 1').props.onClick({currentTarget:{focus(){}}});
  const rowA=()=>result.models.find(m=>m.id==='a');
  nodes(render(),'checkbox').find(n=>n.props.label==='Image').props.onChange(true);assert.equal(rowA().supportsImages,true);
  nodes(render(),'button').find(n=>n.props['aria-label']==='Remove preset 2').props.onClick();assert.deepEqual([...rowA().resolutions],[1024]);
  const updated=app.mount(c.type,{...c.props,c:{...c.props.c,models:result.models},editing:true,update:p=>{result=p;}});updated();
  nodes(updated(),'button').find(b=>b.props['aria-label']==='Model options 1').props.onClick({currentTarget:{focus(){}}});
  const resolutionSwitch=nodes(updated(),'switch')[0];resolutionSwitch.props.onChange(false);assert.equal(rowA().resolutionEnabled,false);
  resolutionSwitch.props.onChange(true);enter(nodes(updated(),'input').find(n=>n.props.type==='number'),'4096');assert.deepEqual([...rowA().resolutions],['4096']);
});
test('background card unwraps completed task and uses session-scoped image URL',async()=>{const app=harness(()=>({task:{task_id:'t1',status:'completed',images:[{attachmentId:'a1'}]}})),card=app.mount(app.slots.get('imagen_generate'),{sessionId:'s',block:{content:[],meta:{task_id:'t1',status:'running'}}});card();await tick();assert.equal(app.calls[0].path,'./api/imagen/task?session=s&id=t1');assert.equal(nodes(card(),'img')[0].props.src,'./api/imagen/image?session=s&id=t1&attachment=a1');});

const gifFile={attachmentId:'file+1',name:'original.gif',bytes:12};
const gifTask={task_id:'t/1',status:'completed',session_id:'s 1',animations:[{file:gifFile,frameCount:3,durationMs:700}],images:['first-frame'],images_are:'first_frames'};
const summaryBlock=summary=>({type:'text',text:JSON.stringify(summary)});

test('GIF cards play and download the original attachment without loading first frames',()=>{
  const app=harness(()=>assert.fail('Completed GIF should not poll'));
  assert.equal(app.registrations.get('imagen_generate').inject('s 1').sessionId,'s 1');
  const render=app.mount(app.slots.get('imagen_generate'));
  const block={content:[summaryBlock({...gifTask,animations:[null,...gifTask.animations]})]};
  const page=render({sessionId:'s 1',block});
  const imgs=nodes(page,'img'),links=nodes(page,'a');
  assert.equal(imgs.length,1);assert.equal(links.length,1);
  assert.equal(imgs[0].props.src,'./api/imagen/animation?session=s+1&id=t%2F1&attachment=file%2B1');
  assert.equal(links[0].props.href,imgs[0].props.src);
  assert.equal(links[0].props.download,'original.gif');
  const foreign=render({sessionId:'s 2',block});
  assert.equal(nodes(foreign,'img').length,0);assert.equal(nodes(foreign,'a').length,0);
  assert.match(textNodes(foreign,'p')[0],/another session/);
});

test('GIF frame cards load real image blocks when presentation metadata is absent',async()=>{
  const app=harness(()=>assert.fail('Frame cards should use loadImage'));
  const attachment={attachmentId:'frame',mediaType:'image/png'},loads=[];
  const render=app.mount(app.slots.get('imagen_task'));
  const frameRecord={attachment_id:'frame',frame_index:4,time_ms:300};
  const block={content:[summaryBlock({...gifTask,frames:[frameRecord,{...frameRecord,attachment_id:'missing'}]}),{type:'image',attachment}]};
  const tree=render({sessionId:'s 1',block,loadImage:async(ref)=>{loads.push(ref);return 'blob:frame';}});
  const list=nodes(tree,'div').find(node=>node.props.className==='gallery imn-samples');
  assert.equal(list.children.length,1);
  const frame=list.children[0],view=app.mount(frame.type,frame.props);
  assert.equal(nodes(view(),'img').length,0);
  await tick();assert.deepEqual(loads,[attachment]);
  const result=view();
  assert.equal(nodes(result,'img')[0].props.src,'blob:frame');
  assert.deepEqual(textNodes(result,'figcaption'),['300 ms']);
  assert.equal(nodes(view({...frame.props,frame:{...frame.props.frame,attachment:{attachmentId:'other'}}}),'img').length,0);
  await tick();
});

test('background GIF polling aborts on session change and ignores late same-task results',async()=>{
  const pending=[];
  const app=harness((path,_body,init)=>new Promise(resolve=>pending.push({path,signal:init.signal,resolve})));
  const render=app.mount(app.slots.get('imagen_generate'));
  const block={content:[summaryBlock({task_id:'t/1',status:'queued'})]};
  render({sessionId:'s 1',block});assert.equal(pending[0].signal.aborted,false);
  render({sessionId:'s 2',block});assert.equal(pending[0].signal.aborted,true);
  pending[0].resolve({task:gifTask});await tick();
  assert.equal(nodes(render({sessionId:'s 2',block}),'img').length,0);
  pending[1].resolve({task:{...gifTask,session_id:undefined}});await tick();
  const url=nodes(render({sessionId:'s 2',block}),'img')[0].props.src;
  assert.equal(url,'./api/imagen/animation?session=s+2&id=t%2F1&attachment=file%2B1');
});

test('provider edit toggles one editor at a time and drafts may be revealed without loading a saved key',async()=>{
  const app=harness(()=>({...cfg,connections:[{...cfg.connections[0],hasKey:true,keyPreview:'12345678••••1234'}]}));
  const page=settingsView(app);page();await tick();
  const first=connectionOf(page()),row=app.mount(first.type,first.props);
  assert.equal(nodes(row(),'input').length,0);
  btn(row(),'Edit').props.onClick();const edited=connectionOf(page());
  const key=tree=>nodes(tree,'input').find(n=>n.props.autoComplete==='new-password');
  const masked=key(row(edited.props));assert.equal(masked.props.value,'');assert.equal(masked.props.placeholder,'12345678••••1234');
  assert.equal(nodes(row(edited.props),'button').some(b=>b.props['aria-label']==='Show key'),false);
  await click(page,'Save settings');
  assert.equal('keyPreview' in app.calls.at(-1).body.connections[0],false);
  assert.equal('apiKey' in app.calls.at(-1).body.connections[0],false);
  enter(masked,'unsaved');const draft=connectionOf(page());const opened=row(draft.props);
  nodes(opened,'button').find(b=>b.props['aria-label']==='Show key').props.onClick();assert.equal(key(row(draft.props)).props.type,'text');
  nodes(page(),'button').find(b=>b.props['aria-label']==='Edit ComfyUI').props.onClick();assert.equal(connectionOf(page()).props.editing,false);
  btn(page(),'Add provider').props.onClick();assert.equal(nodes(page(),'ul')[0].children.filter(n=>typeof n.type==='function'&&n.props.editing).length,1);
});
