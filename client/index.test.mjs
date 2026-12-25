import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';
import {assembleClient} from '../scripts/build-client.mjs';
const source=await assembleClient();
const tick=()=>new Promise(r=>setImmediate(r));
function harness(handler, language = 'en', browser = {}){
  let bucket,index,descriptor;
  const slots=new Map(),registrations=new Map(),calls=[];
  const react={
    createElement:(type,props,...children)=>({type,props:props??{},children}),
    Fragment: Symbol.for('react.fragment'),
    useMemo(factory,deps){const i=index++,key=JSON.stringify(deps);if(bucket[i]?.key!==key)bucket[i]={key,value:factory()};return bucket[i].value;},
    useLayoutEffect(fn,deps){react.useEffect(fn,deps);},
    useCallback(fn,deps){return react.useMemo(()=>fn,deps);},
    useSyncExternalStore(subscribe,getSnapshot){index++;return getSnapshot();},
    useRef(initial){return bucket[index++]??={current:initial};},
    useId(){return 'r'+index++;},
    useState(init){const i=index++,list=bucket;if(!(i in list))list[i]=init;return [list[i],v=>{list[i]=typeof v==='function'?v(list[i]):v;}];},
    useEffect(fn,deps){const i=index++,key=JSON.stringify(deps);if(bucket[i]?.key!==key){bucket[i]?.cleanup?.();bucket[i]={key,cleanup:fn()};}}
  };
  vm.runInNewContext(source,{
    structuredClone,
    window:{__ModuleLoader__:{load:x=>{descriptor=x;}}},
    fetch:async(path,init)=>{
      const body=init.body?JSON.parse(init.body):null;
      calls.push({path,body,credentials:init.credentials});
      const result=await handler(path,body,init);
      return result instanceof Response?result:{ok:true,json:()=>result};
    },document:{body:{},hasFocus:()=>true,addEventListener(){},removeEventListener(){}}, Node:class {},Element:class {},HTMLButtonElement:class {},HTMLInputElement:class {},queueMicrotask,URL,URLSearchParams,AbortController,setTimeout,clearTimeout,crypto,...browser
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
  const app = harness(() => ({...cfg,workflows:[...cfg.workflows,{id:'canvas',name:'Canvas',path:'Canvas.json'}]}), 'zh');
  const key = '@kaczev/dsh-imagen';
  assert.equal(app.registrations.get(key).name, 'plugins.bundle.config');
  const render = app.mount(app.slots.get(key));
  assert.deepEqual(render().children, ['正在读取配置…']);
  await tick();
  const page = render();
  assert.equal(nodes(page, 'h3')[0].children[0], '模型');
  assert.equal(nodes(page,'button').find(b=>b.props['aria-label']==='编辑 ComfyUI').props['aria-expanded'],false);
  assert.ok(btn(page,'添加提供商'));
  assert.equal(btn(page, '保存配置'),undefined);
  nodes(page,'button').find(b=>b.props['aria-label']==='编辑 ComfyUI').props.onClick();
  assert.ok(btn(render(),'取消'));assert.ok(btn(render(),'保存'));
  for (const i of [1,2]) nodes(render(),'button').find(b=>b.props['aria-label']===`模型选项 ${i}`).props.onClick({currentTarget:{focus(){}}});
  const [graph, canvas] = nodes(render(),'switch');
  assert.equal(graph.props.checked,false);
  assert.equal(graph.props.disabled,true);
  assert.equal(canvas.props.checked,true);
  const tips=nodes(render(),'tooltip').filter(n=>n.children[0]?.children[0]==='?');
  assert.equal(tips[0].props.label,'此工作流使用图内保存的尺寸。');
  assert.match(tips[1].props.label,/输入框旁.*默认值.*每次生成.*另选分辨率/);
  assert.match(tips[1].props.label,/关闭后.*第一个档位.*1024 像素/);
});
const catalog={id:'comfy:a',resolution:4096,options:[{id:'comfy:a',kind:'comfy',name:'Flow',resolutions:[1536,4096]},{id:'api:c:b',kind:'api',name:'API model',resolutions:[1024]}]};
const trigger=tree=>nodes(tree,'button').find(b=>b.props['aria-haspopup']==='menu');
const click=(render,label)=>{const tree=render();return (btn(tree,label)||nodes(tree,'button').find(b=>b.props.title===label)).props.onClick();};
const show=(render,pane)=>{trigger(render()).props.onClick();if(pane)click(render,pane);};
const settingsView=app=>app.mount(app.slots.get('@kaczev/dsh-imagen'));
const connectionOf=page=>nodes(page,'ul')[0].children.find(c=>typeof c?.type==='function');
function editProvider(app,view){
  const connection=connectionOf(view());connection.props.toggle();
  const mount=app.mount(connection.type);
  return ()=>mount(connectionOf(view()).props);
}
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
  const off = findButton(tree,'Media off');
  off.props.onMouseMove();
  tree = render();
  assert.equal(findButton(tree,'Media off').props['data-highlighted'],'');
  nodes(tree,'button').find(n=>n.props.title==='Portrait Flow').props.onMouseMove();
  tree = render();
  assert.equal(findButton(tree,'Media off').props['data-highlighted'],undefined);
  assert.equal(nodes(tree,'button').find(n=>n.props.title==='Portrait Flow').props['data-highlighted'],'');
  assert.equal(calls.length,1);
  findButton(tree,'Media off').props.onClick();assert.equal(JSON.stringify(calls.at(-1)),JSON.stringify({id:'off',resolution:''}));
  assert.equal(selectTrigger(render()).props['aria-label'],'Image model · Off');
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
test('switching media models displays concrete resolution tiers and respects hidden pickers',()=>{
  const app=modelSelectHarness(),models=['Film','Scene','Hidden'].map((name,i)=>({name,id:`api:c:${name}`,kind:'api',resolutions:['720p','1080p'],showResolution:i!==2,defaults:i===0?{}:{resolution:'720p'}}));
  let selected={id:models[0].id,resolution:'1080p'};
  const render=()=>app.render({models,selected,onSelect:next=>{selected=next;}});
  const pick=name=>findButton(render(),name).props.onClick();
  const choose=name=>{selectTrigger(render()).props.onClick();pick('Image model');pick(name);};
  choose('Scene');assert.equal(selected.resolution,'');assert.match(selectTrigger(render()).props.title,/720p/);
  choose('Film');assert.equal(selected.resolution,'');assert.match(selectTrigger(render()).props.title,/720p/);
  selectTrigger(render()).props.onClick();pick('Resolution');assert.equal(findButton(render(),'Provider default'),undefined);
  assert.equal(findButton(render(),'Auto'),undefined);pick('Back');assert.ok(findButton(render(),'Image model'));
  assert.equal(selected.resolution,'');selectTrigger(render()).props.onClick();
  selectTrigger(render()).props.onClick();pick('Resolution');pick('1080p');assert.equal(selected.resolution,'1080p');
  selectTrigger(render()).props.onClick();pick('Resolution');pick('720p');assert.equal(selected.resolution,'');
  choose('Hidden');assert.equal(selected.resolution,'');
  selectTrigger(render()).props.onClick();assert.equal(findButton(render(),'Resolution'),undefined);
});
test('successful settings save reloads the mounted composer catalog',async()=>{
  let saved=false;const app=harness((path,body)=>{if(path.endsWith('config')){if(body)saved=true;return cfg;}return saved?catalog:{options:[],id:''};});
  const settings=settingsView(app),pane=app.mount(app.slots.get('imagen'),{sessionId:'s'});
  settings();pane();await tick();await click(editProvider(app,settings),'Apply');await tick();const picker=pane().children[1];assert.match(trigger(app.mount(picker.type,picker.props)()).props.title,/Flow/);
  await picker.props.onSelect({id:'off',resolution:'',slot:'image'});assert.deepEqual(app.calls.at(-1),{path:'./api/imagen/selection?session=s',body:{id:'off',resolution:'',slot:'image'},credentials:'same-origin'});
});
test('composer follows workflow activations and defers refresh during a manual selection', async () => {
  const sources = [];
  class EventSource {
    constructor(url) { this.url = url; sources.push(this); }
    close() { this.closed = true; }
  }
  const custom = {id:'comfy:@custom',kind:'comfy',name:'Custom workflow',custom:true,resolutionEnabled:false,resolutions:[]};
  const saved = {id:'comfy:b',kind:'comfy',name:'Saved B',resolutions:[1024]};
  const initial = {...catalog,options:[...catalog.options,saved,custom]};
  let current = initial, finishPost;
  const app = harness((url, body) => {
    if (body) return new Promise(resolve => { finishPost = resolve; });
    return url.endsWith('session=author') ? current : initial;
  }, 'zh', {EventSource});
  const pane = app.mount(app.slots.get('imagen'),{sessionId:'author'});
  const picker = () => pane().children[1];
  const label = () => {
    const view = picker();
    return trigger(app.mount(view.type,view.props)()).props.title;
  };
  picker(); await tick();
  assert.match(label(),/Flow/);
  const source = sources[0];
  assert.equal(source.url,'./api/imagen/selection-events?session=author');
  current = {...initial,id:saved.id,resolution:1024};
  source.onopen(); await tick();
  assert.match(label(),/Saved B/);
  current = {...initial,id:custom.id,resolution:''};
  source.onmessage(); await tick();
  assert.match(label(),/自定义工作流/);

  const post = picker().props.onSelect({id:saved.id,resolution:1024});
  const count = app.calls.length;
  source.onmessage();
  assert.equal(app.calls.length,count);
  finishPost({...initial,id:saved.id,resolution:1024});
  await post; await tick();
  assert.equal(app.calls.length,count + 1);
  assert.match(label(),/自定义工作流/);

  pane({sessionId:'other'}); await tick();
  assert.equal(source.closed,true);
  assert.equal(source.onmessage,null);
  assert.equal(sources[1].url,'./api/imagen/selection-events?session=other');
  assert.equal(pane({sessionId:'other'}).children[1].props.selected.id,initial.id);
});

test('composer accepts separate image and video catalogs and sends the selected slot', async () => {
  const current={image:{id:'api:image:one',resolution:'1024',options:[{id:'api:image:one',name:'Still',outputTypes:['image'],resolutions:[1024]}]},video:{id:'api:video:one',resolution:'720p',options:[{id:'api:video:one',name:'Clip',outputTypes:['video'],resolutions:['720p']}]}};
  const app=harness((path,body)=>body?body:current),pane=app.mount(app.slots.get('imagen'),{sessionId:'split'});
  pane();await tick();
  const image=pane().children[1],video=pane().children[2];
  assert.equal(image.props.selected.id,'api:image:one');assert.equal(video.props.selected.id,'api:video:one');
  const icons=new Set();
  for(const picker of [image,video])for(const off of [false,true]){
    const props=off?{...picker.props,selected:{id:'off'}}:picker.props;
    const button=trigger(app.mount(picker.type,props)());
    assert.ok(button.props.title.startsWith(picker===video?'Video model':'Image model'));
    if(off)assert.equal(button.props.title,picker===video?'Video model · Off':'Image model · Off');
    assert.equal(button.props['data-state'],off?'off':'active');
    const icon=nodes(button,'svg').find(node=>node.props.className==='imn-ms-triggerIcon');
    assert.ok(nodes(icon,'path')[0].props.d);
    icons.add(JSON.stringify(icon.children));
  }
  assert.equal(icons.size,4,'Image and video each need distinct on/off glyphs');
  await image.props.onSelect({id:'api:image:one',resolution:'1024'});
  assert.deepEqual(app.calls.at(-1).body,{id:'api:image:one',resolution:'1024',slot:'image'});
  await video.props.onSelect({id:'api:video:one',resolution:'720p'});
  assert.deepEqual(app.calls.at(-1).body,{id:'api:video:one',resolution:'720p',slot:'video'});
});

test('saving preserves embedded graph and internal settings and clears the write-only key',async()=>{
  const data={...cfg,background:true,kreaEnabled:true};const app=harness(()=>data),render=settingsView(app);render();await tick();
  const card=editProvider(app,render);
  assert.equal(nodes(render(),'textarea').length,0);connectionOf(render()).props.update({apiKey:'draft'});
  await click(card,'Apply');const body=app.calls.at(-1).body;assert.deepEqual(body.workflows,cfg.workflows);
  assert.equal(body.background,true);assert.equal(body.kreaEnabled,true);assert.equal(body.connections[0].apiKey,'draft');assert.equal(connectionOf(render()).props.c.apiKey,undefined);
});
test('settings follow pushes and reconnects without overwriting a draft or accepting stale responses',async()=>{
  let source,version=1,release;
  class EventSource { constructor(url){this.url=url;source=this;} }
  const app=harness(async()=>{
    const snapshot={...cfg,configRevision:version,connections:[{...cfg.connections[0],name:`Provider ${version}`,models:[{id:'a',name:`Image ${version}`}]}]};
    if(version===2)await new Promise(resolve=>{release=resolve;});
    return snapshot;
  },'en',{EventSource});
  const view=settingsView(app);view();await tick();
  assert.equal(source.url,'./api/imagen/config-events');
  const row=()=>connectionOf(view()).props;
  row().toggle();
  const connection=app.mount(connectionOf(view()).type);
  const render=()=>connection(row());
  const name=()=>nodes(render(),'input').find(n=>n.props['aria-label']==='Display name 1');
  nodes(render(),'div').find(n=>n.props.className==='imn-ms-modelSummary').props.onClick();
  assert.equal(name().props.value,'Image 1');
  version=2;const slow=source.onmessage();
  version=3;await source.onopen();release();await slow;
  assert.equal(row().c.name,'Provider 3');
  assert.equal(row().editing,true);
  assert.equal(name().props.value,'Image 3');
  row().update({name:'My draft'});
  await source.onmessage();
  assert.equal(btn(render(),'Apply').props.disabled,false);
  version=4;await source.onmessage();
  assert.equal(row().c.name,'My draft');
  assert.equal(btn(render(),'Apply').props.disabled,true);
  assert.match(nodes(render(),'p').find(n=>n.props.role==='alert').children[0],/Review your draft/);
  click(view,'Discard draft and reload');
  assert.equal(row().c.name,'Provider 4');
  assert.equal(row().editing,false);
  assert.ok(app.calls.every(call=>!call.body));
});

test('a push during save waits for the write and then reads the newest snapshot',async()=>{
  let source,finish;
  class EventSource { constructor(){source=this;} }
  const snapshot=configRevision=>({...cfg,configRevision,connections:[{...cfg.connections[0],name:`Provider ${configRevision}`}]});
  const app=harness((path,body)=>body?new Promise(resolve=>{finish=resolve;}):snapshot(finish?3:1),'en',{EventSource});
  const view=settingsView(app);view();await tick();
  const card=editProvider(app,view);
  connectionOf(view()).props.update({name:'Provider 2'});
  const saving=click(card,'Apply');
  assert.ok(btn(card(),'Applying…').props.disabled);assert.ok(btn(card(),'Cancel').props.disabled);
  await source.onmessage();assert.equal(app.calls.length,2);
  finish(snapshot(2));await saving;await tick();
  assert.equal(connectionOf(view()).props.c.name,'Provider 3');
  assert.equal(nodes(view(),'div').some(n=>n.props.role==='alert'),false);
});

test('model catalog opens above advanced settings and new rows expand with labeled fields',async()=>{
  const app=harness((p,body)=>p.endsWith('models')?{models:['m1','m2']}:body||cfg);
  const settings=settingsView(app);settings();await tick();
  const first=connectionOf(settings());first.props.toggle();
  const mount=app.mount(first.type),render=()=>mount(connectionOf(settings()).props);
  assert.equal(btn(render(),'Models').props['aria-expanded'],true);
  assert.equal(btn(render(),'Advanced settings').props['aria-expanded'],false);
  click(render,'Advanced settings');
  const address=fieldControl(render(),'API base URL (include /v1 if required)');
  assert.equal(address.props.placeholder,'https://api.example.com/v1');
  enter(address,'https://changed.invalid');
  assert.ok(btn(render(),'Fetch available models'));
  await click(render,'Fetch available models');assert.equal(app.calls.at(-1).body.id,'c');
  assert.equal(connectionOf(settings()).props.c.models.length,0);
  btn(nodes(render(),'dialog')[0].props.footer,'Cancel').props.onClick();
  assert.ok(btn(render(),'Add model'));
  const ids=()=>nodes(render(),'input').filter(n=>n.props['aria-label']?.startsWith('Model ID '));
  const rows=()=>nodes(render(),'div').filter(n=>n.props['data-row-key']);
  click(render,'Add model');
  assert.equal(ids()[0].props.value,'');assert.equal(ids()[0].props.autoFocus,true);
  assert.equal(ids()[0].props['aria-invalid'],true);
  const before=app.calls.length;await click(render,'Apply');assert.equal(app.calls.length,before);
  assert.equal(findButton(render(),'Model options 1').props['aria-expanded'],true);
  assert.equal(nodes(render(),'input').find(n=>n.props['aria-label']==='Display name 1').props.value,'');
  assert.ok(nodes(render(),'p').some(n=>n.children[0]?.includes('Requests use the model ID')));
  const initial=nodes(render(),'switch')[0];
  assert.equal(initial.props.checked,false);
  assert.equal(initial.props.disabled,false);
  const help=nodes(render(),'tooltip').find(n=>n.children[0]?.children[0]==='?'&&n.props.label.includes('Hiding the picker')).props.label;
  assert.match(help,/Hiding the picker keeps your default/);
  assert.match(help,/model can still specify a resolution/);
  initial.props.onChange(true);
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
  assert.equal(btn(render(),'Apply').props.disabled,false);
  await click(render,'Apply');
  const added=app.calls.at(-1).body.connections[0].models[0];
  assert.equal(added.id,'custom');
  assert.equal(added.supportsImages,true);
  assert.equal(added.showResolution,true);
  assert.equal(added.resolutionEnabled,true);
  assert.deepEqual(added.resolutions,[1024]);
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
    const before=app.calls.length;await click(render,'Apply');assert.equal(app.calls.length,before);
  }
  enter(inputs()[1],'1536');nodes(render(),'switch')[0].props.onChange(false);
  assert.equal(inputs().length,0);await click(render,'Apply');
  assert.deepEqual(app.calls.at(-1).body.workflows,[{...candidate,resolutionEnabled:false,resolutions:[1024,1536]}]);assert.equal(app.calls.at(-1).body.workflowFolder,'C:/ComfyUI');
  findButton(render(),'Edit ComfyUI').props.onClick();
  enter(fieldControl(render(),'ComfyUI installation or workflow folder'),'D:/ComfyUI');assert.equal(btn(render(),'Apply').props.disabled,true);
  await click(render,'Fetch workflows');const checkbox=nodes(nodes(render(),'dialog')[0],'input').find(n=>n.props.type==='checkbox');assert.equal(checkbox.props.checked,true);
  checkbox.props.onChange({target:{checked:false}});confirm();assert.deepEqual(nodes(render(),'li').filter(n=>n.props.className==='imn-ms-modelEntry'),[]);
});
test('picker stages search changes, preserves unlisted models and tuned rows',async()=>{
  const kept={id:'m1',name:'First',resolutions:[4096],supportsImages:true,resolutionEnabled:true},manual={id:'local',resolutions:[1536],resolutionEnabled:false};
  const data={...cfg,connections:[{...cfg.connections[0],models:[kept,manual]}]};
  const app=harness(p=>p.endsWith('models')?{models:['m1','m2','m3']}:data),settings=settingsView(app);settings();await tick();
  const c=connectionOf(settings());let result;const render=app.mount(c.type,{...c.props,editing:true,update:p=>{result=p;}});
  await click(render,'Fetch available models');const modal=()=>nodes(render(),'dialog')[0];
  enter(nodes(modal(),'input').find(n=>n.props.type==='search'),'m2');click(render,'Select all');
  assert.equal(result,undefined);btn(modal().props.footer,'Cancel').props.onClick();assert.equal(result,undefined);
  await click(render,'Fetch available models');const m2=()=>nodes(modal(),'li').find(li=>nodes(li,'span').some(span=>span.children[0]==='m2'&&span.props.title==='m2'));
  assert.ok(nodes(modal(),'span').some(span=>span.children[0]==='m1'&&span.props.title==='m1'));
  assert.equal(nodes(m2(),'input')[0].props.checked,false);
  enter(nodes(modal(),'input').find(n=>n.props.type==='search'),'m2');click(render,'Select all');btn(modal().props.footer,'Update list').props.onClick();
  assert.deepEqual([...result.models].map(m=>m.id),['m1','local','m2']);
  assert.equal(result.models[0],kept);
  assert.equal(result.models[1],manual);
  const fetched=result.models[2];
  assert.equal(fetched.name,'M2');
  assert.equal(fetched.showResolution,undefined);
  assert.deepEqual([...fetched.capabilities.resolutions],[1024]);
});
test('row supports drag, keyboard order and independent image and resolution capabilities',async()=>{
  const rows=['a','b'].map(id=>({id,name:id,resolutions:[1024,1536]}));const data={...cfg,connections:[{...cfg.connections[0],models:rows}]};
  const app=harness(()=>data),settings=settingsView(app);settings();await tick();
  const c=connectionOf(settings());let result;const render=app.mount(c.type,{...c.props,editing:true,update:p=>{result=p;}});
  const handles=nodes(render(),'div').filter(n=>n.props.draggable);findButton(render(),'Model options 2').props.onKeyDown({key:'ArrowUp',preventDefault(){},stopPropagation(){}});assert.deepEqual([...result.models].map(m=>m.id),['b','a']);
  handles[0].props.onDragStart({dataTransfer:{setData(){}},currentTarget:{closest:()=>({})}});
  const target=nodes(render(),'div').find(n=>n.props.onDrop&&nodes(n,'span').some(span=>span.children[0]==='b'));
  target.props.onDrop({preventDefault(){},currentTarget:{getBoundingClientRect:()=>({top:0,height:10})},clientY:9});assert.deepEqual([...result.models].map(m=>m.id),['b','a']);
  nodes(render(),'div').find(n=>n.props.className==='imn-ms-modelSummary').props.onClick();
  assert.equal(nodes(render(),'div').filter(n=>n.props.draggable).length,1);
  const rowA=()=>result.models.find(m=>m.id==='a');
  nodes(render(),'checkbox').find(n=>n.props.label==='Image').props.onChange(true);assert.ok(rowA().capabilities.maxImages>0);
  enter(fieldControl(render(),'Resolutions (short edge or WxH)'),'1024');assert.deepEqual([...rowA().capabilities.resolutions],[1024]);
  const updated=app.mount(c.type,{...c.props,c:{...c.props.c,models:result.models},editing:true,update:p=>{result=p;}});updated();
  nodes(updated(),'button').find(b=>b.props['aria-label']==='Model options 1').props.onClick({currentTarget:{focus(){}}});
  const resolutionSwitch=nodes(updated(),'switch')[0];resolutionSwitch.props.onChange(false);assert.equal(rowA().showResolution,false);
  assert.equal(rowA().defaults.count,2);assert.equal(rowA().defaults.resolution,1024);
  resolutionSwitch.props.onChange(true);enter(fieldControl(updated(),'Resolutions (short edge or WxH)'),'1024, 4096');assert.deepEqual([...rowA().capabilities.resolutions],[1024,4096]);
});
const selectField=(tree,label)=>nodes(tree,'select').find(node=>node.props['aria-label']===label);
const apiRows=tree=>nodes(tree,'div').filter(n=>n.props['data-row-key']);
const idInput=(tree,index=1)=>nodes(tree,'input').find(n=>n.props['aria-label']==='Model ID '+index);
const modalOf=view=>nodes(view(),'dialog')[0];
const dataOf=view=>connectionOf(view()).props.c;
test('protocol choices say what the API does and show matching help',async()=>{
  const app=harness((_,body)=>body||cfg,'zh'),page=settingsView(app);page();await tick();const card=editProvider(app,page);
  click(card,'添加模型');enter(nodes(card(),'input').find(node=>node.props['aria-label']==='模型 ID 1'),'media-model');
  const protocol=()=>selectField(card(),'接口协议');
  const labels=nodes(protocol(),'option').map(option=>option.children[0]);
  assert.ok(labels.includes('视频 · POST /videos/generations（mode）'));
  assert.ok(labels.includes('视频 · POST /model/generateVideo'));
  assert.ok(labels.includes('图片 · POST /model/generateImage'));
  assert.ok(labels.includes('视频 · POST /videos（input_references）'));
  assert.ok(labels.includes('图片 · POST /images（input_references）'));
  assert.ok(labels.includes('OpenAI Images · POST /images/generations'));
  assert.ok(labels.includes('Gemini · POST /models/{model}:generateContent'));
  assert.ok(labels.includes('Grok Videos · POST /videos/generations'));
  assert.ok(labels.includes('Seedance Ark · POST /contents/generations/tasks'));
  assert.ok(labels.includes('MiniMax V2 · POST /video_generation'));
  assert.ok(labels.includes('HappyWan · POST /services/aigc/video-generation/video-synthesis'));
  const help=()=>nodes(card(),'tooltip').find(node=>node.children[0]?.children[0]==='?'&&node.props.label.includes('JSON 有 model'));
  enter(protocol(),'mode-video');assert.match(help().props.label,/POST \{API 基础地址\}\/videos\/generations/);assert.match(help().props.label,/mode.*GET \{API 基础地址\}\/videos\/\{task_id\}/);
  enter(protocol(),'prediction-image');const imageHelp=nodes(card(),'tooltip').find(node=>node.children[0]?.children[0]==='?'&&node.props.label.includes('图片字段为 images'));
  assert.match(imageHelp.props.label,/POST \{API 基础地址\}\/model\/generateImage/);assert.match(imageHelp.props.label,/image_urls/);assert.match(imageHelp.props.label,/GET \{API 基础地址\}\/model\/prediction\/\{task_id\}/);
  enter(protocol(),'unified-video');const unifiedHelp=nodes(card(),'tooltip').find(node=>node.children[0]?.children[0]==='?'&&node.props.label.includes('input_references\[\]'));
  assert.match(unifiedHelp.props.label,/POST \{API 基础地址\}\/videos/);assert.match(unifiedHelp.props.label,/frame_images/);assert.match(unifiedHelp.props.label,/GET \{API 基础地址\}\/videos\/\{task_id\}/);
  enter(protocol(),'grok-video');const grokHelp=nodes(card(),'tooltip').find(node=>node.children[0]?.children[0]==='?'&&node.props.label.includes('reference_images'));
  assert.match(grokHelp.props.label,/POST \{API 基础地址\}\/videos\/generations/);assert.match(grokHelp.props.label,/last_frame/);assert.match(grokHelp.props.label,/GET \{API 基础地址\}\/videos\/\{task_id\}/);
  enter(protocol(),'seedance');const seedanceHelp=nodes(card(),'tooltip').find(node=>node.children[0]?.children[0]==='?'&&node.props.label.includes('content\[\]'));
  assert.match(seedanceHelp.props.label,/POST \{API 基础地址\}\/contents\/generations\/tasks/);assert.match(seedanceHelp.props.label,/first_frame/);assert.match(seedanceHelp.props.label,/GET \{API 基础地址\}\/contents\/generations\/tasks\/\{task_id\}/);
  enter(protocol(),'minimax');const minimaxHelp=nodes(card(),'tooltip').find(node=>node.children[0]?.children[0]==='?'&&node.props.label.includes('content\[\]\.type'));
  assert.match(minimaxHelp.props.label,/POST \{API 基础地址\}\/video_generation/);assert.match(minimaxHelp.props.label,/GET \{API 基础地址\}\/query\/video_generation\/\{task_id\}/);
  enter(protocol(),'happywan');const happywanHelp=nodes(card(),'tooltip').find(node=>node.children[0]?.children[0]==='?'&&node.props.label.includes('X-DashScope-Async'));
  assert.match(happywanHelp.props.label,/POST \{API 基础地址\}\/services\/aigc\/video-generation\/video-synthesis/);assert.match(happywanHelp.props.label,/input\.media/);assert.match(happywanHelp.props.label,/GET \{API 基础地址\}\/tasks\/\{task_id\}/);
  enter(protocol(),'gemini');const geminiHelp=nodes(card(),'tooltip').find(node=>node.children[0]?.children[0]==='?'&&node.props.label.includes('inlineData'));
  assert.match(geminiHelp.props.label,/POST \{API 基础地址\}\/models\/\{model\}:generateContent/);
  enter(protocol(),'openai');const openaiHelp=nodes(card(),'tooltip').find(node=>node.children[0]?.children[0]==='?'&&node.props.label.includes('/images/edits'));
  assert.match(openaiHelp.props.label,/POST \{API 基础地址\}\/images\/generations/);assert.match(openaiHelp.props.label,/multipart POST \{API 基础地址\}\/images\/edits/);
});
test('newly fetched image models accept references by default; disabling them survives rediscovery',async()=>{
  const app=harness((path,body)=>path.endsWith('models')?{models:['gpt-image-2.6','my-model']}:body||cfg);
  const page=settingsView(app);page();await tick();const card=editProvider(app,page);
  async function fetchModels(){
    await click(card,'Fetch available models');
    assert.match(modalOf(card).props.description,/Existing models keep/);
    btn(modalOf(card).props.footer,'Update list').props.onClick();
  }
  await fetchModels();
  for(const model of dataOf(page).models)assert.ok(model.capabilities.maxImages>0);
  findButton(card(),'Model options 1').props.onClick({currentTarget:{focus(){}}});
  const images=()=>nodes(card(),'checkbox').find(box=>box.props.label==='Image');
  assert.equal(images().props.checked,true);
  images().props.onChange(false);await fetchModels();
  assert.equal(images().props.checked,false);
  await click(card,'Apply');const [bare,other]=app.calls.at(-1).body.connections[0].models;
  assert.equal(bare.supportsImages,false);assert.equal(other.supportsImages,true);
  assert.equal(bare.showResolution,false);assert.equal(bare.defaults.resolution,1024);
});
test('resolution defaults follow available tiers until the user chooses a value or a switch state',async()=>{
  const app=harness((_,body)=>body||cfg),page=settingsView(app);page();await tick();const card=editProvider(app,page);
  const picker=()=>nodes(card(),'switch')[0].props;
  const resolution=()=>selectField(card(),'Resolution');
  const options=()=>nodes(resolution(),'option').map(n=>n.props.value);
  click(card,'Add model');enter(idInput(card()),'gpt-image-2.6-flare');
  assert.deepEqual(options(),[1024,1536,2048]);assert.equal(resolution().props.value,1024);assert.equal(picker().checked,true);
  enter(idInput(card()),'gemini-nano-banana-3');
  assert.deepEqual(options(),['1K','2K','4K','8K']);assert.equal(resolution().props.value,'1K');
  const tiers=value=>enter(fieldControl(card(),'Resolution options'),value);
  tiers('1K');assert.equal(picker().checked,false);
  tiers('4K,2K,1K');assert.equal(picker().checked,true);assert.equal(resolution().props.value,'1K');
  enter(resolution(),'2K');picker().onChange(false);
  tiers('');assert.equal(resolution(),undefined);
  tiers('4K,2K,1K,8K');assert.equal(resolution().props.value,'2K');assert.equal(picker().checked,false);
  tiers('4K,1K');assert.equal(resolution().props.value,'1K');
  await click(card,'Apply');const saved=app.calls.at(-1).body.connections[0].models[0];
  assert.equal(saved.showResolution,false);assert.equal(saved.defaults.resolution,'1K');
});
test('aspect ratio has a concrete default and quality offers provider default without auto',async()=>{
  const app=harness((_,body)=>body||cfg),page=settingsView(app);page();await tick();const card=editProvider(app,page);
  const select=label=>selectField(card(),label);
  const options=label=>nodes(select(label),'option').map(n=>n.props.value);
  click(card,'Add model');enter(idInput(card()),'gpt-image-2.6-flare');
  assert.equal(select('Aspect ratio').props.value,'1:1');assert.ok(!options('Aspect ratio').includes(''));
  assert.deepEqual(options('Quality'),['','low','medium','high','xhigh','max']);
  assert.ok(options('Background').includes('auto'));
  enter(idInput(card()),'gemini-nano-banana-3');assert.equal(select('Aspect ratio').props.value,'1:1');
  enter(select('Aspect ratio'),'16:9');enter(fieldControl(card(),'Resolution options'),'1K,1536x1024');
  enter(select('Resolution'),'1536x1024');assert.equal(select('Aspect ratio'),undefined);
  enter(select('Resolution'),'1K');assert.equal(select('Aspect ratio').props.value,'16:9');
  enter(select('Protocol'),'grok-image');assert.deepEqual(options('Quality'),['','low','medium']);
  enter(select('Aspect ratio'),'3:2');enter(select('Quality'),'medium');
  enter(fieldControl(card(),'Aspect ratio options'),'16:9,3:2,1:1');
  assert.equal(select('Aspect ratio').props.value,'3:2');
  await click(card,'Apply');const saved=app.calls.at(-1).body.connections[0].models[0];
  assert.equal(saved.defaults.aspect_ratio,'3:2');assert.equal(saved.defaults.quality,'medium');
});
test('hand-entered IDs prefill only new untouched models; only the connection controls authentication',async()=>{
  const app=harness((_,body)=>body||cfg),settings=settingsView(app);settings();await tick();
  const card=editProvider(app,settings);
  click(card,'Add model');enter(idInput(card()),'grok-imagine-video-1.5');
  assert.equal(selectField(card(),'Protocol').props.value,'grok-video');
  assert.equal(selectField(card(),'Resolution').props.value,'480p');
  assert.equal(selectField(card(),'Quality'),undefined);assert.equal(selectField(card(),'Complexity'),undefined);
  const model=()=>dataOf(settings).models[0];
  const change=(name,value)=>enter(fieldControl(card(),name),value);
  change('Resolution options','480p, 720p, 1080p, ');
  assert.equal(fieldControl(card(),'Resolution options').props.value,'480p, 720p, 1080p, ');
  change('Resolution options','480p, 720p, 1080p, 1440p');
  enter(selectField(card(),'Resolution'),'1440p');
  change('Max duration (s)','30');change('Duration (s)','24');change('Max voices','0');
  enter(selectField(card(),'Audio'),'false');assert.equal(selectField(card(),'Model authentication'),undefined);
  click(card,'Advanced settings');assert.equal(selectField(card(),'Authentication').props.value,'bearer');
  enter(selectField(card(),'Authentication'),'google');
  nodes(card(),'switch')[0].props.onChange(false);
  enter(idInput(card()),'custom-film');assert.equal(model().protocol,'grok-video');
  await click(card,'Apply');const saved=app.calls.at(-1).body.connections[0].models[0];
  assert.equal(app.calls.at(-1).body.connections[0].auth,'google');
  assert.equal(saved.showResolution,false);assert.equal('auth' in saved,false);assert.equal(saved.id,'custom-film');
  assert.deepEqual(saved.defaults,{resolution:'1440p',aspect_ratio:'1:1',duration:24,audio:false});
  assert.equal(saved.capabilities.maxVoices,0);assert.equal(saved.capabilities.maxDuration,30);
  assert.deepEqual(saved.capabilities.resolutions,['480p','720p','1080p','1440p']);
});
test('public upload permission starts off and expires when the connection address changes',async()=>{
  const app=harness((_,body)=>body||cfg),settings=settingsView(app);settings();await tick();const card=editProvider(app,settings);
  click(card,'Advanced settings');
  const consent=()=>nodes(card(),'switch').at(-1).props;
  const url=value=>enter(fieldControl(card(),'API base URL (include /v1 if required)'),value);
  assert.equal(consent().checked,false);assert.equal(consent().disabled,false);
  consent().onChange(true);assert.equal(dataOf(settings).allowPublicUploads,true);
  url('');assert.equal(consent().checked,false);assert.equal(consent().disabled,true);
  url('https://different.invalid/v1');assert.equal(consent().checked,false);
  await click(card,'Apply');assert.equal(app.calls.at(-1).body.connections[0].allowPublicUploads,false);
});
test('catalog records prefill only new rows and never grant upload permission',async()=>{
  const id='seedance-2.0-time',record={id,max_duration:12,modes:['omni'],max_images:3,max_audios:2,allowPublicUploads:true};
  const data={...cfg,connections:[{...cfg.connections[0],url:'https://video.example.invalid',protocol:'mode-video'}]};
  const app=harness((p,body)=>p.endsWith('models')?{models:[id],catalog:{[id]:record}}:body||data);
  const settings=settingsView(app);settings();await tick();const card=editProvider(app,settings);
  const discover=async()=>{await click(card,'Fetch available models');btn(modalOf(card).props.footer,'Update list').props.onClick();};
  await discover();const row=dataOf(settings).models[0];
  assert.equal(row.protocol,'mode-video');assert.equal(row.capabilities.maxDuration,12);
  assert.equal(row.capabilities.maxImages,3);assert.equal(row.capabilities.maxReferenceAudio,2);
  assert.ok(!dataOf(settings).allowPublicUploads);assert.ok(!row.allowPublicUploads);
  record.max_duration=8;await discover();assert.equal(dataOf(settings).models[0],row);
  await click(card,'Apply');assert.equal(app.calls.at(-1).body.connections[0].models[0].capabilities.maxDuration,12);
});
test('new models prefill by ID and keep a manually selected protocol on further edits',async()=>{
  const data={...cfg,connections:[{...cfg.connections[0],url:'https://video.example.invalid'}]};
  const app=harness((_,body)=>body||data),settings=settingsView(app);settings();await tick();const card=editProvider(app,settings);
  click(card,'Add model');enter(idInput(card()),'minimax-h3-time');
  assert.equal(selectField(card(),'Protocol').props.value,'mode-video');
  enter(selectField(card(),'Protocol'),'unified-image');enter(idInput(card()),'my-model');
  await click(card,'Apply');assert.equal(app.calls.at(-1).body.connections[0].models[0].protocol,'unified-image');
});
test('alternate routes are manual and never carried over when switching protocols',async()=>{
  const app=harness((_,body)=>body||cfg),settings=settingsView(app);settings();await tick();const card=editProvider(app,settings);
  click(card,'Add model');enter(idInput(card()),'my-film');enter(selectField(card(),'Protocol'),'seedance');
  const route=()=>selectField(card(),'API route');assert.equal(route().props.value,'');
  enter(route(),'ark');assert.equal(dataOf(settings).models[0].routeVariant,'ark');
  enter(selectField(card(),'Protocol'),'minimax');assert.equal(route().props.value,'');
  enter(route(),'minimax');await click(card,'Apply');
  assert.equal(app.calls.at(-1).body.connections[0].models[0].routeVariant,'minimax');
});
test('additional parameters block incomplete or invalid drafts and preserve typed defaults',async()=>{
  const app=harness((_,body)=>body||cfg),settings=settingsView(app);settings();await tick();const card=editProvider(app,settings);
  click(card,'Add model');enter(idInput(card()),'film');enter(selectField(card(),'Protocol'),'unified-video');
  const row=()=>nodes(card(),'div').filter(n=>n.props.className==='imn-ms-extensionRow').at(-1);
  const set=(label,value)=>enter(fieldControl(row(),label),value);
  const add=(name,type)=>{click(card,'Add parameter');set('Name',name);enter(selectField(row(),'Type'),type);set('Request path','options.'+name);};
  add('steady','boolean');const before=app.calls.length;await click(card,'Apply');assert.equal(app.calls.length,before);
  set('Parameter description','Stabilize camera');enter(selectField(row(),'Default'),'false');
  add('focus_depth','integer');set('Parameter description','Focus depth');set('Minimum','0');set('Maximum','5');set('Default','6');
  await click(card,'Apply');assert.equal(app.calls.length,before);
  set('Default','0');set('Allowed values','0,2,5');await click(card,'Apply');
  assert.deepEqual(app.calls.at(-1).body.connections[0].models[0].extensions,[
    {name:'steady',type:'boolean',default:false,path:'options.steady',description:'Stabilize camera'},
    {name:'focus_depth',type:'integer',default:0,min:0,max:5,enum:[0,2,5],path:'options.focus_depth',description:'Focus depth'}]);
});
test('custom images can use direct results or polling without saving invalid drafts',async()=>{
  const app=harness((_,body)=>body||cfg),settings=settingsView(app);settings();await tick();const card=editProvider(app,settings);
  click(card,'Add model');enter(idInput(card()),'custom-paint');enter(selectField(card(),'Protocol'),'custom-image');
  const toggle=()=>nodes(card(),'checkbox').find(n=>n.props.label==='Poll for results').props;
  const response=()=>nodes(card(),'textarea').find(n=>n.props['aria-label']==='Response JSON mapping');
  assert.equal(toggle().checked,false);assert.equal(selectField(card(),'Poll method'),undefined);
  enter(response(),'{');assert.equal(toggle().disabled,true);const before=app.calls.length;await click(card,'Apply');assert.equal(app.calls.length,before);
  enter(response(),'{"url":"result.image"}');toggle().onChange(true);enter(selectField(card(),'Poll method'),'POST');
  assert.equal(dataOf(settings).models[0].imageProtocolConfig.response.url,'result.image');
  toggle().onChange(false);assert.deepEqual(JSON.parse(response().props.value),{url:'result.image'});
  toggle().onChange(true);enter(fieldControl(card(),'Poll path'),'/art/{task_id}');await click(card,'Apply');
  const model=app.calls.at(-1).body.connections[0].models[0];
  assert.equal(model.imageProtocolConfig.poll.path,'/art/{task_id}');assert.equal(model.capabilities.async,true);
});
test('custom video protocol exposes editable submit, poll and JSON mappings',async()=>{
  const app=harness((_,body)=>body||cfg),settings=settingsView(app);settings();await tick();const card=editProvider(app,settings);
  click(card,'Add model');enter(idInput(card()),'custom-film');enter(selectField(card(),'Protocol'),'custom');
  const details=()=>nodes(card(),'details').find(node=>nodes(node,'summary').some(summary=>summary.children[0]==='Custom video protocol'));
  assert.ok(details());
  assert.equal(selectField(card(),'Submit method').props.value,'POST');
  assert.equal(fieldControl(card(),'Poll path').props.value,'/videos/{task_id}');
  const request=()=>nodes(card(),'textarea').find(node=>node.props['aria-label']==='Request JSON mapping');
  enter(request(),'{');const before=app.calls.length;
  enter(selectField(card(),'Poll method'),'POST');
  assert.equal(request().props.value,'{');await click(card,'Apply');assert.equal(app.calls.length,before);
  enter(request(),'{"model":"model","content":"content"}');
  enter(fieldControl(card(),'Poll path'),'/tasks/{task_id}');
  await click(card,'Apply');
  const saved=app.calls.at(-1).body.connections[0].models[0];
  assert.equal(saved.protocol,'custom');assert.equal(saved.videoProtocolConfig.poll.path,'/tasks/{task_id}');
  assert.equal(saved.videoProtocolConfig.poll.method,'POST');
  assert.deepEqual(saved.videoProtocolConfig.request,{model:'model',content:'content'});
});
test('discovery allows protocol and authentication overrides; preset applies only to newly checked IDs',async()=>{
  const original={id:'known',supportsImages:false,resolutions:[2048],resolutionEnabled:false};
  const snapshot={...cfg,connections:[{...cfg.connections[0],models:[original]}]};
  const app=harness((path,body)=>path.endsWith('models')?{models:['known','future','future-2']}:body||snapshot);
  const settings=settingsView(app);settings();await tick();const card=editProvider(app,settings);
  click(card,'Advanced settings');enter(selectField(card(),'Default protocol'),'gemini');enter(selectField(card(),'Authentication'),'google');
  await click(card,'Fetch available models');assert.equal(app.calls.at(-1).body.protocol,'gemini');assert.equal(app.calls.at(-1).body.auth,'google');
  enter(selectField(card(),'Preset for new models'),'video');click(card,'Select all');btn(modalOf(card).props.footer,'Update list').props.onClick();
  const [first,second,third]=dataOf(settings).models;
  assert.equal(first,original);assert.equal(second.protocol,'grok-video');assert.equal(third.protocol,'grok-video');
  await click(card,'Apply');assert.deepEqual(app.calls.at(-1).body.connections[0].models[0],original);
});
test('model settings copy between connections and preset JSON excludes credentials and unrelated fields',async()=>{
  const data={...cfg,connections:[cfg.connections[0],{id:'secret-origin',name:'Source',url:'https://remote.invalid',hasKey:true,keyPreview:'secret',models:[{id:'first',resolutions:[4096]}]}]};
  const app=harness((_,body)=>body||data),settings=settingsView(app);settings();await tick();const card=editProvider(app,settings);
  click(card,'Add model');enter(idInput(card()),'alias');
  const selector=()=>selectField(card(),'Apply capability preset');
  const source=nodes(selector(),'option').find(n=>n.children[0]==='Source · first');enter(selector(),source.props.value);
  assert.equal(selectField(card(),'Resolution').props.value,4096);assert.equal(dataOf(settings).models[0].id,'alias');
  click(card,'Save as preset');enter(fieldControl(card(),'Preset name'),'Portable');btn(modalOf(card).props.footer,'Add preset').props.onClick();
  click(card,'Manage presets');click(card,'Export all');
  const json=()=>nodes(card(),'textarea')[0];
  const exported=JSON.parse(json().props.value);assert.equal(exported.length,1);
  assert.doesNotMatch(json().props.value,/secret|remote|first|alias|auth|apiKey/);
  click(card,'Import JSON');assert.match(nodes(card(),'p').find(n=>n.props.role==='alert').children[0],/Duplicate/);
  const copy={...exported[0],name:'Imported',apiKey:'discard',auth:'google',url:'https://other.invalid'};
  copy.capabilities.secret='discard';copy.defaults.auth='discard';
  enter(json(),JSON.stringify(copy));click(card,'Import JSON');btn(modalOf(card).props.footer,'Done').props.onClick();
  click(card,'Add model');enter(idInput(card(),2),'other');
  click(card,'Apply preset to models');enter(selectField(card(),'Capability preset'),'preset:Imported');click(card,'Select all');
  btn(modalOf(card).props.footer,'Apply preset').props.onClick();
  for(const row of apiRows(card()))assert.equal(selectField(row,'Resolution').props.value,4096);
  await click(card,'Apply');const body=app.calls.at(-1).body;
  assert.equal(body.mediaPresets.length,2);assert.doesNotMatch(JSON.stringify(body.mediaPresets),/discard|google|other.invalid/);
  assert.deepEqual(body.connections[0].models.map(model=>model.id),['alias','other']);
  assert.deepEqual(body.connections[1].models,data.connections[1].models);
});
test('invalid choices block saving and a cancelled draft discards staged presets',async()=>{
  const app=harness(()=>cfg),settings=settingsView(app);settings();await tick();const card=editProvider(app,settings);
  click(card,'Add model');enter(idInput(card()),'gpt-image-2.6-flare');
  enter(selectField(card(),'Quality'),'high');enter(selectField(card(),'Complexity'),'medium');
  enter(fieldControl(card(),'Quality options'),'low, low');
  assert.equal(btn(card(),'Save as preset').props.disabled,true);await click(card,'Apply');assert.equal(app.calls.length,1);
  enter(fieldControl(card(),'Quality options'),'low, medium, high, custom');enter(selectField(card(),'Quality'),'custom');
  click(card,'Save as preset');enter(fieldControl(card(),'Preset name'),'Draft');btn(modalOf(card).props.footer,'Add preset').props.onClick();
  assert.equal(connectionOf(settings()).props.presets[0].defaults.quality,'custom');
  click(card,'Cancel');assert.equal(connectionOf(settings()).props.presets,undefined);assert.equal(dataOf(settings).models.length,0);
});
const gifFile={attachmentId:'file+1',name:'original.gif',bytes:12};
const gifTask={task_id:'t/1',status:'completed',session_id:'s 1',animations:[{file:gifFile,frameCount:3,durationMs:700}],images:['first-frame'],images_are:'first_frames'};
const summaryBlock=summary=>({type:'text',text:JSON.stringify(summary)});
const args=values=>({text:name=>values[name]});
const asCall=(record,values={},extra={})=>({sessionId:'s 1',callId:'c',phase:'result',block:{args:args(values),content:[summaryBlock(record)],...extra}});
const noRequest=()=>assert.fail('Settled tool views must not poll or request assets directly');
function component(tree,name) {
  if (!tree || typeof tree!=='object') return undefined;
  if (tree.type?.name===name) return tree;
  for (const child of tree.children??[]) {const match=component(child,name);if (match) return match;}
}
const renderTool=(app,name,props)=>{
  const registration=app.slots.get(name),entry=registration(props);
  const view=app.mount(entry.type);
  return (next=props)=>view(registration(next).props);
};
const child=(app,tree,name)=>{const node=component(tree,name);assert.ok(node,name);return app.mount(node.type,node.props)();};
const summaryOf=(app,tree)=>nodes(child(app,tree,'Row'),'span').find(node=>node.props.className==='imn-tool-summary')?.children[0];
const opener={currentTarget:{isConnected:true,focus(){}}};

function playbackEnvironment() {
  function events(fields={}) {
    const handlers = new Map();
    return {...fields,addEventListener(name,fn){handlers.set(name,fn);},removeEventListener(name,fn){if(handlers.get(name)===fn)handlers.delete(name);},emit(name){handlers.get(name)?.();}};
  }
  const doc=events({hidden:false}),motion=events({matches:false}),timers=new Map();
  let observed, timerId=0;
  class IntersectionObserver {
    constructor(callback){this.callback=callback;}
    observe(target){observed={owner:this,target};}
    disconnect(){if(observed?.owner===this)observed=undefined;}
  }
  return {browser:{document:doc,IntersectionObserver,matchMedia:query=>{
    assert.equal(query,'(prefers-reduced-motion: reduce)');return motion;
  },setTimeout(fn,ms){const id=++timerId;timers.set(id,{fn,ms});return id;},clearTimeout:id=>timers.delete(id)},timers,
    intersection(isIntersecting){assert.ok(observed,'thumbnail is observed');observed.owner.callback([{target:observed.target,isIntersecting}]);},
    hidden(value){doc.hidden=value;doc.emit('visibilitychange');},reduced(value){motion.matches=value;motion.emit('change');}};
}
const posterUrl='./api/imagen/image?session=s+1&id=t%2F1&attachment=first-frame';
const gifUrl='./api/imagen/animation?session=s+1&id=t%2F1&attachment=file%2B1';
function mountGifTile(app) {
  const tile=component(renderTool(app,'imagen_generate',asCall(gifTask))(),'Tile');
  const mount=app.mount(tile.type);
  const render=(props=tile.props)=>mount(props);
  const thumbnail=render().children[0].props;
  assert.equal(typeof thumbnail.ref,'function');
  thumbnail.ref({});
  render();
  return {render,props:tile.props};
}

test('GIF thumbnail plays once when visible and motion is allowed, then restores its poster',()=>{
  const env=playbackEnvironment();env.hidden(true);env.reduced(true);
  const {render}=mountGifTile(harness(noRequest,'en',env.browser));
  const images=()=>nodes(render(),'img');
  assert.deepEqual(images().map(img=>img.props.src),[posterUrl]);
  env.intersection(true);env.hidden(false);
  assert.deepEqual(images().map(img=>img.props.src),[posterUrl]);
  env.reduced(false);
  assert.deepEqual(images().map(img=>img.props.src),[posterUrl,gifUrl]);
  assert.equal(images()[1].props['data-ready'],undefined);
  images()[1].props.onLoad();
  assert.equal(images()[1].props['data-ready'],true);
  assert.equal(env.timers.size,1);
  const timer=[...env.timers.values()][0];assert.ok(timer.ms>0&&timer.ms<=5000);timer.fn();
  assert.deepEqual(images().map(img=>img.props.src),[posterUrl]);
  env.intersection(false);env.intersection(true);
  assert.deepEqual(images().map(img=>img.props.src),[posterUrl]);
});

test('GIF thumbnail stops on scroll, hidden page, reduced motion, modal opening or media failure',()=>{
  for (const stop of ['scroll','hidden','reduced','modal','error']) {
    const env=playbackEnvironment();const {render,props}=mountGifTile(harness(noRequest,'en',env.browser));
    env.intersection(true);assert.equal(nodes(render(),'img')[1].props.src,gifUrl);
    if (stop==='scroll') env.intersection(false);
    if (stop==='hidden') env.hidden(true);
    if (stop==='reduced') env.reduced(true);
    if (stop==='error') nodes(render(),'img')[1].props.onError();
    const tree=render(stop==='modal'?{...props,suspendMotion:true}:props);
    assert.deepEqual(nodes(tree,'img').map(img=>img.props.src),[posterUrl],stop);
    assert.equal(env.timers.size,0,stop);
    assert.match(nodes(tree,'button')[0].props['aria-label'],/Open GIF preview/);
  }
});

test('completed GIF starts with a still cover and opens the downloadable original in the viewer',()=>{
  const app=harness(noRequest);
  assert.equal(app.registrations.get('imagen_generate').inject('s 1').sessionId,'s 1');
  const props=asCall(gifTask);
  const render=renderTool(app,'imagen_generate',props);
  const tree=render(),tile=child(app,tree,'Tile');
  assert.equal(summaryOf(app,tree),'Completed · 1 GIF');
  assert.equal(nodes(tile,'img')[0].props.src,'./api/imagen/image?session=s+1&id=t%2F1&attachment=first-frame');
  assert.equal(nodes(tree,'a').length,0);assert.equal(component(tree,'Viewer'),undefined);
  nodes(tile,'button')[0].props.onClick(opener);
  const viewer=child(app,render(),'Viewer'),link=nodes(viewer,'a')[0];
  assert.equal(nodes(viewer,'img')[0].props.src,'./api/imagen/animation?session=s+1&id=t%2F1&attachment=file%2B1');
  assert.equal(link.props.href,nodes(viewer,'img')[0].props.src);assert.equal(link.props.download,'original.gif');
  const foreign=render({...props,sessionId:'s 2'});
  assert.equal(component(foreign,'Tile'),undefined);assert.equal(component(foreign,'Viewer'),undefined);
  assert.match(summaryOf(app,foreign),/another session/);
});

test('historical GIF without a cover still opens and downloads the animation',()=>{
  const app=harness(noRequest),render=renderTool(app,'imagen_generate',asCall({...gifTask,images:[]}));
  const tile=child(app,render(),'Tile');
  assert.equal(nodes(tile,'img').length,0);
  const open=nodes(tile,'button')[0];assert.match(open.props['aria-label'],/Cover unavailable/);
  open.props.onClick(opener);assert.equal(nodes(child(app,render(),'Viewer'),'a')[0].props.download,'original.gif');
});

test('four stills are numbered and the viewer downloads only the selected image',()=>{
  const app=harness(noRequest),images=Array.from({length:4},(_,i)=>({attachmentId:`s${i}`,name:`View ${i+1}.png`,width:400,height:600}));
  const render=renderTool(app,'imagen_generate',asCall({task_id:'still',status:'completed',images}));
  const assetList=nodes(render(),'li');assert.deepEqual(assetList.map(li=>component(li,'Tile').props.index),[1,2,3,4]);
  nodes(child(app,assetList[0],'Tile'),'button')[0].props.onClick(opener);
  const view=()=>child(app,render(),'Viewer');
  assert.equal(nodes(view(),'a')[0].props.download,'View 1.png');
  const event=key=>({key,preventDefault(){},stopPropagation(){}});
  view().props.onKeyDown(event('ArrowLeft'));
  assert.deepEqual(textNodes(view(),'span'),['4 / 4']);assert.equal(nodes(view(),'a')[0].props.download,'View 4.png');
  view().props.onCancel({preventDefault(){}});assert.equal(component(render(),'Viewer'),undefined);
});

test('partial outputs show a warning alongside downloadable images; failures have no gallery',()=>{
  const app=harness(noRequest),warning={expected_count:2,returned_count:1,saved_count:1,
    size_mismatches:[{image:1,expected:'1024x1024',actual:'768x512'}],issues:['Provider: incomplete']};
  const task={task_id:'partial',status:'completed',images:[{attachmentId:'i',name:'saved.png'}],warning};
  const render=renderTool(app,'imagen_generate',asCall(task));
  assert.equal(summaryOf(app,render()),'Partial success · 1 image');
  const head=child(app,render(),'Row');
  assert.equal(head.props['data-warning'],true);
  assert.equal(head.props['data-error'],undefined);
  assert.match(textNodes(render(),'p')[0],/Requested 2, received 1, kept 1.*768x512.*1024x1024.*incomplete/s);
  nodes(child(app,render(),'Tile'),'button')[0].props.onClick(opener);
  assert.equal(nodes(child(app,render(),'Viewer'),'a')[0].props.download,'saved.png');
  component(render(),'Row').props.toggle();
  assert.equal(component(render(),'Tile'),undefined);
  assert.equal(textNodes(render(),'p').length,0);
  const query=renderTool(app,'imagen_task',asCall(task));
  assert.equal(summaryOf(app,query()),'Partial success · 1 image');
  component(query(),'Row').props.toggle();
  assert.match(textNodes(query(),'p')[0],/incomplete/);
  const failed=renderTool(app,'imagen_generate',asCall({task_id:'bad',status:'failed',error:'No data'}));
  assert.equal(child(app,failed(),'Row').props['data-error'],true);
  assert.equal(component(failed(),'Tile'),undefined);
  component(failed(),'Row').props.toggle();
  assert.equal(textNodes(failed(),'p')[0],'No data');
});

test('a video can be opened from a lookup when its original card is not mounted',()=>{
  const app=harness(noRequest),task={task_id:'movie',status:'completed',media:[{kind:'video',file:{name:'clip.mp4',attachmentId:'original'}}]};
  const lookup=renderTool(app,'imagen_task',asCall(task,{action:'get'}));
  assert.ok(component(lookup(),'Tile'));
  assert.equal(findButton(child(app,lookup(),'Row'),'Locate result'),undefined);
  const make=renderTool(app,'imagen_generate',asCall(task));
  assert.ok(component(make(),'Tile'));
  assert.equal(component(lookup(),'Tile'),undefined);
  assert.ok(findButton(child(app,lookup(),'Row'),'Locate result'));
});

test('query locates an existing result without rendering media and cancel is only a receipt',()=>{
  const app=harness(noRequest),task={...gifTask};
  const queryView=renderTool(app,'imagen_task',asCall(task,{action:'get'}));
  assert.equal(component(queryView(),'Tile'),undefined);
  assert.equal(findButton(child(app,queryView(),'Row'),'Locate result'),undefined);
  const make=renderTool(app,'imagen_generate',asCall(task));
  const row=component(make(),'Row'),events=[];
  row.props.rowRef.current={scrollIntoView:()=>events.push('scroll'),focus:()=>events.push('focus')};
  row.props.toggle();assert.equal(component(make(),'Tile'),undefined);
  findButton(child(app,queryView(),'Row'),'Locate result').props.onClick();
  assert.deepEqual(events,['scroll','focus']);assert.ok(component(make(),'Tile'));
  const cancelView=status=>renderTool(app,'imagen_task',asCall({...task,status},{action:'cancel'}))();
  assert.match(summaryOf(app,cancelView('cancelling')),/awaiting confirmation/);
  assert.equal(summaryOf(app,cancelView('completed')),'Task completed without cancellation');
  assert.equal(summaryOf(app,cancelView('cancelled')),'Cancelled');
  assert.equal(component(cancelView('completed'),'Tile'),undefined);assert.equal(app.calls.length,0);
});

test('GIF samples are sorted, lazy and use durable image references without GIF playback',async()=>{
  const app=harness(noRequest),loads=[];
  const ref={attachmentId:'f2',mediaType:'image/png'},first={...ref,attachmentId:'f1'};
  const frames=[{attachment_id:'f2',time_ms:300},{attachment_id:'f1',time_ms:0},{attachment_id:'missing',time_ms:200}];
  const props=asCall({...gifTask,frames},{},{content:[summaryBlock({...gifTask,frames}),{type:'image',attachment:ref},{type:'image',attachment:first}]});
  const render=renderTool(app,'imagen_task',{...props,loadImage:async attachment=>{loads.push(attachment);return 'blob:'+attachment.attachmentId;}});
  assert.equal(summaryOf(app,render()),'Sampled 2 frames');assert.equal(component(render(),'FrameTile'),undefined);assert.equal(loads.length,0);
  component(render(),'Row').props.toggle();
  const lis=nodes(render(),'li');assert.deepEqual(lis.map(li=>component(li,'FrameTile').props.item.timeMs),[0,300]);
  const frame=component(lis[1],'FrameTile'),view=app.mount(frame.type,frame.props);view();await tick();
  assert.deepEqual(loads,[ref]);
  const tile=child(app,view(),'Tile');assert.equal(nodes(tile,'img')[0].props.src,'blob:f2');
  nodes(tile,'button')[0].props.onClick(opener);
  const viewer=child(app,render(),'Viewer');assert.equal(nodes(viewer,'a').length,0);assert.equal(nodes(viewer,'img')[0].props.src,'blob:f2');
});

test('an unavailable frame is distinguishable from a loading frame',async()=>{
  const app=harness(noRequest);
  const render=renderTool(app,'imagen_task',{...asCall({task_id:'t',status:'completed',frames:[{attachment:{attachmentId:'f'},timeMs:0}]}),loadImage:async()=>{throw Error('missing');}});
  component(render(),'Row').props.toggle();
  const frame=component(render(),'FrameTile'),view=app.mount(frame.type,frame.props);
  const thumb=()=>nodes(child(app,view(),'Tile'),'button')[0];
  assert.match(thumb().props['aria-label'],/Loading/);
  await tick();
  assert.match(thumb().props['aria-label'],/Unavailable/);
  assert.equal(thumb().props.disabled,true);
});

test('a failed tool keeps the summary visible and error details folded',()=>{
  const app=harness(noRequest),props={...asCall({},{action:'frames'}),block:{args:args({action:'frames'}),isError:true,content:[{type:'text',text:'No completed GIF at that index.'}]}};
  const render=renderTool(app,'imagen_task',props);
  assert.equal(summaryOf(app,render()),'Frame sampling failed');assert.equal(nodes(render(),'p').length,0);
  component(render(),'Row').props.toggle();assert.equal(textNodes(render(),'p')[0],'No completed GIF at that index.');
});

test('background polling aborts on session changes and accepts only the matching task',async()=>{
  const pending=[];
  const app=harness((path,_body,init)=>new Promise(resolve=>pending.push({path,signal:init.signal,resolve})));
  const props=asCall({task_id:'t/1',status:'queued',output_type:'gif'});
  const render=renderTool(app,'imagen_generate',props);
  assert.equal(summaryOf(app,render()),'Queued');assert.equal(pending[0].signal.aborted,false);
  const next={...props,sessionId:'s 2'};
  render(next);assert.equal(pending[0].signal.aborted,true);
  pending[0].resolve({task:gifTask});await tick();assert.equal(component(render(next),'Tile'),undefined);
  pending[1].resolve({task:{...gifTask,session_id:'s 2'}});await tick();
  assert.equal(nodes(child(app,render(next),'Tile'),'img')[0].props.src,'./api/imagen/image?session=s+2&id=t%2F1&attachment=first-frame');
  assert.equal(pending[1].signal.aborted,true);
});

test('live generation offers one cancel request and preserves its receipt during polling',async()=>{
  const pending=[];
  const app=harness((_path,body)=>new Promise(resolve=>pending.push({body,resolve})));
  const render=renderTool(app,'imagen_generate',asCall({task_id:'t/1',status:'running'}));
  const cancel=findButton(child(app,render(),'Row'),'Request cancellation');
  const done=cancel.props.onClick();await cancel.props.onClick();
  assert.equal(pending.length,2);assert.deepEqual(pending[1].body,{action:'cancel'});
  pending[1].resolve({task:{...gifTask,status:'cancelling'}});await done;
  pending[0].resolve({task:{...gifTask,status:'cancelled'}});await tick();
  assert.equal(summaryOf(app,render()),'Cancelled');
});

const keyed={...cfg,configRevision:'v1',connections:[{...cfg.connections[0],hasKey:true,keyPreview:'sk-12345••••••••1234'}]};
const keyInput=tree=>nodes(tree,'input').find(n=>n.props.autoComplete==='new-password');
const keyText=tree=>nodes(tree,'span').find(n=>n.props.className==='imn-ms-keyDisplayValue')?.children[0];
test('saved key stays read-only across address edits and discovery; Apply closes only this card',async()=>{
  const app=harness(path=>path.endsWith('models')?{models:[]}:keyed),page=settingsView(app);page();await tick();
  const row=editProvider(app,page);
  assert.equal(btn(row(),'Edit'),undefined);assert.equal(keyInput(row()),undefined);
  assert.equal(keyText(row()),keyed.connections[0].keyPreview);
  const footer=nodes(row(),'div').find(n=>n.props.className?.includes('editorFooterSticky'));
  assert.deepEqual(nodes(footer,'button').map(b=>b.children[0]),['Cancel','Apply']);
  click(row,'Advanced settings');enter(fieldControl(row(),'API base URL (include /v1 if required)'),'https://new.invalid');
  assert.equal(keyText(row()),keyed.connections[0].keyPreview);
  assert.match(nodes(row(),'div').find(n=>n.props.className==='imn-ms-editorNotes').children[0].children[0],/https:\/\/new.invalid/);
  await click(row,'Fetch available models');
  assert.deepEqual(app.calls.at(-1).body,{id:'c',url:'https://new.invalid',protocol:'openai',auth:'bearer',configRevision:'v1',useSavedKey:true});
  await click(row,'Apply');assert.equal(connectionOf(page()).props.editing,false);
  assert.deepEqual(app.calls.at(-1).body.connections[0],{...cfg.connections[0],url:'https://new.invalid'});
});
test('external origin changes show a pending key, and malformed addresses cannot submit',async()=>{
  const app=harness(()=>({...keyed,connections:[{...keyed.connections[0],keyNeedsApproval:true}]}));
  const page=settingsView(app);page();await tick();const card=editProvider(app,page);
  assert.ok(nodes(card(),'span').some(n=>n.children[0]==='Key saved. Review the new address.'));
  const address=()=>fieldControl(card(),'API base URL (include /v1 if required)');
  for(const bad of ['file:///temp','https://example.invalid?x=y','https://user@example.invalid']){
    enter(address(),bad);await click(card,'Apply');assert.equal(address().props['aria-invalid'],true);
    assert.equal(btn(card(),'Fetch available models').props.disabled,true);
  }
  assert.equal(app.calls.length,1);
  enter(address(),keyed.connections[0].url);await click(card,'Apply');
  assert.equal(app.calls.at(-1).body.connections[0].useSavedKey,true);
});
test('replacement validates, reveals only the typed value, and returns to masked text on Enter or blur',async()=>{
  const app=harness(()=>keyed),page=settingsView(app);page();await tick();
  const row=editProvider(app,page),key=()=>keyInput(row()),replace=()=>findButton(row(),'Replace API key').props.onClick();
  replace();assert.equal(key().props.value,'');assert.equal(key().props.autoFocus,true);
  const blur=()=>nodes(row(),'div').find(n=>n.props.className==='imn-ms-keyInput').props.onBlur({currentTarget:{contains:()=>false}});
  blur();assert.equal(keyText(row()),keyed.connections[0].keyPreview);replace();
  for(const value of ['  ','bad key','KEY=value','"quoted"','非法']){
    enter(key(),value);blur();assert.equal(key().props['aria-invalid'],true);await click(row,'Apply');
  }
  assert.equal(app.calls.length,1);
  enter(key(),'  new-key  ');findButton(row(),'Show secret').props.onClick();assert.equal(key().props.type,'text');
  const press=isComposing=>key().props.onKeyDown({key:'Enter',nativeEvent:{isComposing},preventDefault(){}});
  press(true);assert.ok(key());press(false);assert.equal(keyText(row()),'•••••••');
  assert.equal(findButton(row(),'Replace API key').props.autoFocus,true);replace();assert.equal(key().props.type,'password');
  blur();assert.equal(keyText(row()),'•••••••');await click(row,'Apply');
  assert.equal(app.calls.at(-1).body.connections[0].apiKey,'new-key');
});
test('switching editors asks before discarding a staged clear and failed saves retain it',async()=>{
  const app=harness((path,body)=>body?Response.json({message:'not writable'},{status:400}):keyed),page=settingsView(app);page();await tick();
  function stage(){const row=editProvider(app,page);findButton(row(),'Clear API key').props.onClick();return row;}
  const row=stage();assert.equal(keyInput(row()).props.value,'');assert.equal(btn(row(),'Fetch available models').props.disabled,true);
  click(row,'Cancel');assert.equal(connectionOf(page()).props.c.clearKey,undefined);
  stage();findButton(page(),'Edit ComfyUI').props.onClick();assert.equal(connectionOf(page()).props.c.clearKey,true);
  btn(modalOf(page).props.footer,'Discard and switch').props.onClick();assert.equal(connectionOf(page()).props.c.clearKey,undefined);
  assert.equal(app.calls.length,1);
  const retry=stage();await click(retry,'Apply');assert.equal(app.calls.at(-1).body.connections[0].clearKey,true);
  assert.ok(nodes(retry(),'p').some(p=>p.children[0]==='not writable'));assert.ok(keyInput(retry()));
  click(retry,'Cancel');assert.equal(connectionOf(page()).props.c.clearKey,undefined);
});
test('pending preset changes survive attempts to edit another connection or create one',async()=>{
  const app=harness(()=>({...cfg,connections:[...cfg.connections,{...cfg.connections[0],id:'second'}]})),page=settingsView(app);
  page();await tick();const row=editProvider(app,page);
  click(row,'Add model');enter(idInput(row()),'gpt-image-2.6-flare');click(row,'Save as preset');
  enter(fieldControl(row(),'Preset name'),'Draft');btn(modalOf(row).props.footer,'Add preset').props.onClick();
  assert.ok(nodes(row(),'p').some(p=>p.props.role==='status'&&p.children[0].includes('Unsaved')));
  nodes(page(),'ul')[0].children[1].props.toggle();btn(modalOf(page).props.footer,'Keep editing').props.onClick();
  assert.equal(connectionOf(page()).props.presets[0].name,'Draft');
  click(page,'Add provider');modalOf(page).props.onClose();assert.equal(connectionOf(page()).props.presets[0].name,'Draft');
  click(page,'Add provider');btn(modalOf(page).props.footer,'Discard and switch').props.onClick();
  assert.equal(connectionOf(page()).props.presets,undefined);assert.equal(nodes(page(),'ul')[0].children[2].props.editing,true);
  assert.equal(app.calls.length,1);
});
test('video reference images do not disable pinned frames; turning off audio disables voices',async()=>{
  const app=harness((_,body)=>body||cfg),page=settingsView(app);page();await tick();const row=editProvider(app,page);
  click(row,'Add model');enter(idInput(row()),'grok-imagine-video-1.5');
  const box=label=>nodes(row(),'checkbox').find(check=>check.props.label===label);
  box('Reference images').props.onChange(false);assert.equal(fieldControl(row(),'Max reference images').props.value,0);
  assert.ok(box('First frame').props.checked&&box('Last frame').props.checked);
  enter(selectField(row(),'Audio'),'true');box('Audio generation').props.onChange(false);
  assert.equal(fieldControl(row(),'Max voices').props.disabled,true);assert.equal(selectField(row(),'Audio'),undefined);
  assert.equal(box('Custom voices').props.disabled,true);
  await click(row,'Apply');const saved=app.calls.at(-1).body.connections[0].models[0];
  assert.equal(saved.capabilities.maxVoices,0);assert.equal(saved.defaults.audio,undefined);
});
test('Chinese validation identifies the invalid preset setting',async()=>{
  const app=harness(()=>cfg,'zh'),page=settingsView(app);page();await tick();const row=editProvider(app,page);
  click(row,'添加模型');enter(nodes(row(),'input').find(input=>input.props['aria-label']==='模型 ID 1'),'grok-imagine-video-1.5');
  enter(fieldControl(row(),'最长时长（秒）'),'0');
  assert.match(nodes(row(),'p').find(p=>p.props.role==='alert').children[0],/时长/);
});
test('Chinese model settings explain presets, editing tools and translated options without changing request values',async()=>{
  const app=harness(()=>cfg,'zh'),page=settingsView(app);page();await tick();const row=editProvider(app,page);
  click(row,'添加模型');enter(idInputZh(),'gpt-image-2.6-flare');
  function idInputZh(){return nodes(row(),'input').find(input=>input.props['aria-label']==='模型 ID 1');}
  assert.equal(selectField(row(),'模型鉴权'),undefined);
  const presets=nodes(row(),'details').find(section=>btn(section,'另存为预设'));
  assert.match(nodes(presets,'summary')[0].children[0],/复制模型设置/);
  const hint=label=>nodes(row(),'tooltip').find(tip=>nodes(tip,'checkbox').some(box=>box.props.label===label));
  for(const label of ['自定义尺寸','自定义比例','遮罩','标注层','压缩'])assert.ok(hint(label).props.portal);
  assert.match(hint('遮罩').props.label,/修改区域/);
  assert.match(hint('压缩').props.label,/JPEG.*WebP/);
  nodes(row(),'checkbox').find(box=>box.props.label==='jpeg').props.onChange(false);
  nodes(row(),'checkbox').find(box=>box.props.label==='webp').props.onChange(false);
  assert.equal(nodes(hint('压缩'),'checkbox')[0].props.disabled,true);
  assert.equal(nodes(hint('压缩'),'span')[0].props.tabIndex,0);
  const background=selectField(row(),'背景');
  assert.equal(nodes(background,'option').find(n=>n.props.value==='transparent').children[0],'透明');
  enter(background,'transparent');assert.equal(dataOf(page).models[0].defaults.background,'transparent');
});
test('discovery lists exact IDs and prefills an editable display name on addition',async()=>{
  const id='gpt-image-2.6';
  const app=harness((path,body)=>path.endsWith('models')?{models:[id]}:body||cfg),page=settingsView(app);
  page();await tick();const row=editProvider(app,page);
  await click(row,'Fetch available models');
  const candidate=nodes(modalOf(row),'span').find(n=>n.props.className==='imn-ms-candidateId');
  assert.equal(candidate.children[0],id);
  btn(modalOf(row).props.footer,'Update list').props.onClick();
  const label=nodes(row(),'span').find(n=>n.props.className==='imn-ms-modelSummaryId');
  assert.equal(label.children[0],id);
  nodes(row(),'div').find(n=>n.props.className==='imn-ms-modelSummary').props.onClick();
  assert.equal(idInput(row()).props.value,id);
  const name=nodes(row(),'input').find(n=>n.props['aria-label']==='Display name 1');
  assert.equal(name.props.value,'GPT-Image-2.6');assert.equal(name.props.readOnly,false);
  await click(row,'Apply');const saved=app.calls.at(-1).body.connections[0].models[0];
  assert.equal(saved.id,id);assert.equal(saved.name,'GPT-Image-2.6');
});
test('changing a picker setting does not rename a legacy model',async()=>{
  const original={id:'gpt-image-2.6',resolutions:[1024],resolutionEnabled:true};
  const data={...cfg,connections:[{...cfg.connections[0],models:[original]}]};
  const app=harness((_,body)=>body||data),page=settingsView(app);page();await tick();const row=editProvider(app,page);
  nodes(row(),'div').find(n=>n.props.className==='imn-ms-modelSummary').props.onClick();
  assert.equal(nodes(row(),'input').find(n=>n.props['aria-label']==='Display name 1').props.value,'GPT-Image-2.6');
  nodes(row(),'switch')[0].props.onChange(false);
  await click(row,'Apply');const saved=app.calls.at(-1).body.connections[0].models[0];
  assert.equal(saved.showResolution,false);assert.equal(saved.name,undefined);
});
test('manual IDs update the default display name but leave custom names alone',async()=>{
  const app=harness((_,body)=>body||cfg),page=settingsView(app);page();await tick();const row=editProvider(app,page);
  click(row,'Add model');enter(idInput(row()),'gpt-image-2.6');
  const name=()=>nodes(row(),'input').find(n=>n.props['aria-label']==='Display name 1');
  assert.equal(name().props.value,'GPT-Image-2.6');
  enter(idInput(row()),'gpt_image_2.6_flare');assert.equal(name().props.value,'GPT-Image-2.6-Flare');
  enter(name(),'my custom NAME');enter(idInput(row()),'grok-imagine-video-1.5');
  assert.equal(name().props.value,'my custom NAME');
  enter(name(),'');assert.equal(name().props.value,'');enter(name(),'My video');
  findButton(row(),'Model options 1').props.onClick({currentTarget:{focus(){}}});
  const label=nodes(row(),'span').find(n=>n.props.className==='imn-ms-modelSummaryId');
  assert.equal(label.children[0],'grok-imagine-video-1.5');assert.equal(label.props.title,'grok-imagine-video-1.5');
  assert.equal(nodes(row(),'span').find(n=>n.props.className==='imn-ms-modelSummaryName').children[0],'My video');
  await click(row,'Apply');const saved=app.calls.at(-1).body.connections[0].models[0];
  assert.equal(saved.id,'grok-imagine-video-1.5');assert.equal(saved.name,'My video');
});
test('creation uses its own footer; deletion asks first and never submits draft secrets',async()=>{
  const app=harness((p,b)=>b||keyed),page=settingsView(app);page();await tick();click(page,'Add provider');
  const added=()=>nodes(page(),'ul')[0].children.find(n=>n.props.editing);
  const mount=app.mount(added().type),card=()=>mount(added().props);
  assert.ok(btn(card(),'Create provider'));click(card,'Cancel');assert.equal(added(),undefined);
  const row=editProvider(app,page);findButton(row(),'Replace API key').props.onClick();enter(keyInput(row()),'unsaved');
  click(row,'Delete');assert.equal(app.calls.length,1);
  const footer=nodes(page(),'dialog')[0].props.footer;await btn(footer,'Delete C').props.onClick();
  assert.deepEqual(app.calls.at(-1).body.connections,[]);assert.equal(connectionOf(page()),undefined);
});

test('MP4 without a poster still opens a native player and downloads the original',()=>{
  const app=harness(noRequest),file={name:'movie.mp4',attachmentId:'video/1'};
  const render=renderTool(app,'imagen_generate',asCall({task_id:'movie',status:'completed',images:[],media:[{kind:'video',file}]}));
  assert.equal(summaryOf(app,render()),'Completed · 1 video');
  const tile=child(app,render(),'Tile');
  assert.equal(nodes(tile,'img').length,0);
  nodes(tile,'button')[0].props.onClick(opener);
  const viewer=child(app,render(),'Viewer'),video=nodes(viewer,'video')[0].props;
  assert.equal(video.controls,true);assert.equal(video.playsInline,true);
  assert.equal(video.src,'./api/imagen/media?session=s+1&id=movie&attachment=video%2F1');
  assert.equal(nodes(viewer,'a')[0].props.href,video.src+'&download=1');
});

test('missing previews never move an adjacent SVG preview or embed an original',()=>{
  const app=harness(noRequest),preview={attachmentId:'png'};
  const media=[{kind:'image',file:{name:'first.png',attachmentId:'first'}},
    {kind:'svg',file:{name:'art.svg',attachmentId:'original'},preview}];
  const render=renderTool(app,'imagen_generate',asCall({task_id:'still',status:'completed',images:[preview],media}));
  const [first,second]=nodes(render(),'li').map(li=>child(app,li,'Tile'));
  assert.equal(nodes(first,'img').length,0);
  nodes(second,'button')[0].props.onClick(opener);
  const viewer=child(app,render(),'Viewer');
  assert.match(nodes(viewer,'img')[0].props.src,/\/image\?.*attachment=png$/);
  assert.match(nodes(viewer,'a')[0].props.href,/\/media\?.*attachment=original&download=1$/);
  assert.equal(nodes(viewer,'a')[0].props.download,'art.svg');
});

test('a composite opens one preview with a separate download for each original layer',()=>{
  const app=harness(noRequest),media=['base','top'].map(name=>({kind:'layer',file:{attachmentId:name,name:name+'.png'}}));
  media[0].preview={attachmentId:'composite'};
  const render=renderTool(app,'imagen_generate',asCall({task_id:'layers',status:'completed',media}));
  assert.equal(nodes(render(),'li').length,1);
  nodes(child(app,render(),'Tile'),'button')[0].props.onClick(opener);
  const viewer=child(app,render(),'Viewer');
  assert.match(nodes(viewer,'img')[0].props.src,/attachment=composite$/);
  assert.deepEqual(nodes(viewer,'a').map(link=>link.props.download),['base.png','top.png']);
});
