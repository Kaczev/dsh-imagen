window.__ModuleLoader__.load({id:'@kaczev/dsh-imagen',factory(require){
  const R=require('react'), h=R.createElement, {createPortal}=require('react-dom');
  const pkg='@kaczev/dsh-imagen', base='./api/imagen/';
  const css=`
    .imn,.imn-menu,.imn-composer{color:var(--dsw-alias-label-primary);font:inherit;min-width:0}
    .imn *,.imn-menu *,.imn-composer *{box-sizing:border-box}
    .imn :focus-visible,.imn-menu :focus-visible,.imn-composer :focus-visible{outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px}
    /* Settings material and metrics from rc.5 ModelsSection.module.css. */
    .imn-settings{max-width:720px}.imn-settings fieldset,.imn-providers,.imn-card,.imn-editor,.imn-catalog,.imn-field,.imn-model-body,.imn-custom-body{display:flex;flex-direction:column;min-width:0}
    .imn-settings fieldset{gap:12px;padding:0;margin:0;border:0}.imn-settings h3{font-size:16px;font-weight:500;line-height:24px;margin:0}.imn-intro{margin:0;font-size:14px;line-height:22px;color:var(--dsw-alias-label-tertiary)}
    .imn-providers{list-style:none;margin:12px 0 0;padding:0;gap:8px}.imn-card{gap:12px;padding:12px 14px;border:.5px solid var(--dsw-alias-settings-card-stroke);background:var(--dsw-alias-settings-card-fill);border-radius:var(--dsw-radius-xl)}
    .imn-provider-head,.imn-identity,.imn-actions,.imn-line,.imn-inline,.imn-editor-actions{display:flex;align-items:center}.imn-provider-head{gap:10px}.imn-identity{min-width:0;gap:6px;flex-wrap:wrap}.imn-name{font-size:14px;line-height:22px;font-weight:500;overflow-wrap:anywhere}.imn-tag{padding:1px 6px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-xs);font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary)}
    .imn-dot{width:8px;height:8px;border-radius:50%;flex:none;background:var(--dsw-alias-state-error-primary)}.imn-dot[data-ready=true]{background:var(--dsw-alias-state-success-primary)}.imn-actions{margin-left:auto;gap:4px;flex:none}
    .imn :where(button:not([class]),button[class=""],button.imn-primary,button.imn-danger,button.imn-add-provider,button.imn-key-toggle,button.imn-drag){display:inline-flex;align-items:center;justify-content:center;gap:4px;height:36px;padding:0 14px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-md);font:inherit;font-size:14px;line-height:22px;background:transparent;color:var(--dsw-alias-label-primary);cursor:pointer}.imn button:disabled,.imn-menu button:disabled{opacity:.4;cursor:default}
    .imn .imn-primary{border:0;background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground)}.imn .imn-danger{border:0;color:var(--dsw-alias-state-error-primary)}.imn .imn-actions button{height:28px;padding:0 10px;border-radius:var(--dsw-radius-sm);font-size:12px;line-height:18px}.imn button.imn-add-provider{width:100%;height:44px;gap:6px;border:1px dashed var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-lg)}.imn-add-provider::before{content:'+';font-size:16px}
    .imn-editor{gap:14px;padding:14px 16px;background:var(--dsw-alias-bg-module-platform);border-radius:var(--dsw-radius-lg)}.imn-field{gap:6px;font-weight:500;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
    .imn-input{width:100%;height:32px;min-width:0;padding:0 10px;border:.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:14px;font-weight:400;line-height:22px}.imn-input:focus{outline:0;border-color:var(--dsw-alias-state-business-primary)}.imn-input::placeholder{color:var(--dsw-alias-label-dimmed)}.imn-key{position:relative}.imn-key[data-saved=true] input::placeholder{color:var(--dsw-alias-label-primary)}.imn-key input{padding-right:40px}.imn .imn-key-toggle{position:absolute;inset:1px 1px 1px auto;width:32px;height:auto;padding:0;border:0;color:var(--dsw-alias-label-secondary)}
    .imn-line{justify-content:space-between;gap:12px}.imn-inline{flex-wrap:wrap;gap:8px}.imn-inline>.imn-field{flex:1 1 160px}.imn-inline>.imn-field+button{align-self:flex-end}.imn-editor-actions{justify-content:flex-end;gap:8px}.imn-check{display:flex;align-items:center;gap:6px;min-height:28px;font-size:13px;overflow-wrap:anywhere}.imn-check input{margin:0;accent-color:var(--dsw-alias-state-business-primary)}
    .imn-custom{border-top:.5px solid var(--dsw-alias-border-l2);padding-top:10px}.imn-custom>summary{width:fit-content;font-size:12px;line-height:18px;font-weight:500;color:var(--dsw-alias-label-secondary);cursor:pointer}.imn-custom-body{padding-top:12px;gap:12px}.imn-catalog{gap:12px;padding-top:16px;border-top:.5px solid var(--dsw-alias-border-l2)}
    .imn-model{min-width:0;border:.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-lg);padding:6px}.imn-model summary{list-style:none;display:grid;grid-template-columns:minmax(0,1.4fr) minmax(0,1fr) 28px;align-items:center;gap:6px;cursor:pointer}.imn-model summary::-webkit-details-marker{display:none}.imn-model-value{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;line-height:30px}.imn-model[open] .imn-disclosure{transform:rotate(90deg)}.imn-model-body{gap:12px;padding:16px 4px 6px}.imn small,.imn [role=status]{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary);overflow-wrap:anywhere}.imn [role=status]{margin:0}.imn [role=status]:empty{display:none}
    .imn-fetch-dialog{max-width:520px}.imn-candidates{max-height:min(320px,50dvh);overflow:auto;padding:0;margin:12px 0 0;list-style:none}.imn-candidates .imn-check{width:100%;padding:4px 8px;font-size:14px;overflow-wrap:anywhere}.imn-candidates li:hover{background:var(--dsw-alias-interactive-bg-hover);border-radius:var(--dsw-radius-md)}
    .imn-model-entry{display:grid;grid-template-columns:28px minmax(0,1fr);gap:6px;border:.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-lg);padding:6px;align-items:start}.imn-model-entry .imn-model{border:0;padding:0}.imn .imn-drag{padding:0;width:28px;height:28px;border:0;cursor:grab;color:var(--dsw-alias-label-tertiary)}.imn .imn-model-body .imn-resolution-switch{display:block;padding:2px;border:0;width:36px;height:20px;border-radius:999px;background:var(--dsw-alias-border-l3)}.imn .imn-model-body .imn-resolution-switch[aria-checked=true]{background:var(--dsw-alias-brand-primary)}.imn .imn-model-body strong{font-size:12px;font-weight:500}
    .imn .gallery{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,160px),1fr));gap:8px}.imn .gallery img{width:100%;max-height:28rem;object-fit:contain}
    .imn .imn-media{display:flex;flex-direction:column;align-items:flex-start;min-width:0;gap:4px;margin:0}.imn .imn-media img{display:block}.imn .imn-download{display:inline-flex;align-items:center;min-height:36px;color:var(--dsw-alias-label-primary);text-decoration:underline;text-underline-offset:3px}.imn .imn-samples{margin-top:8px}
    /* Compose within the two flex groups in DSH InputBar. Let them wrap before
       trading away either picker, leaving the native model its preferred width. */
    [data-composer-card] div:has(>div>.imn-composer){flex:1 0 auto;max-width:100%;flex-wrap:wrap;justify-content:flex-end}
    [data-composer-card] div:has(>.imn-composer){flex:1 1 auto;min-width:0;max-width:100%;flex-wrap:wrap;justify-content:flex-end;--dsh-composer-model-text-display:block;--dsh-composer-model-icon-display:none}
    [data-composer-card] div:has(>.imn-composer)>:not(.imn-composer){flex:0 1 auto;max-width:100%}
    .imn-composer{display:flex;justify-content:flex-end;flex:1 0 104px;width:104px;min-width:min(104px,100%);max-width:190px;container-type:inline-size}
    .imn-composer[data-state=off]{min-width:32px;width:32px;flex-basis:32px;max-width:100px}
    @media(hover:hover){.imn :where(button:not([class]),button[class=""],button[class^="imn-"]):not(:disabled):hover{background:var(--dsw-alias-interactive-bg-hover)}.imn .imn-primary:hover{background:var(--dsw-alias-button-primary-hover)}}` + "@include model-select.css" + "@include model-settings.css";
  const post=body=>({method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  async function request(path,init){
    const response=await fetch(base+path,{cache:'no-store',credentials:'same-origin',...init});
    let data;
    try{data=await response.json();}catch{throw Error(`Imagen: HTTP ${response.status} (expected JSON)`);}
    if(!response.ok||data?.ok===false)throw Error(data?.error||data?.message||'HTTP '+response.status);
    return data;
  }
  const query=(session,id)=>new URLSearchParams(id?{session,id}:{session}).toString();
  const patchRow=(rows,id,patch)=>rows.map(row=>row.id===id?{...row,...patch}:row);
  const sheet=()=>h('style',null,css);
  const button=(label,click,disabled=false,className='')=>h('button',{type:'button',className,disabled,onClick:click},label);
  const field=(label,value,change,props={})=>h('label',{className:'imn-field'},label,h('input',{className:'imn-input',type:'text',value:value??'',onChange:e=>change(e.target.value),...props}));
  const check=(label,checked,change,disabled=false)=>h('label',{key:label,className:'imn-check'},h('input',{type:'checkbox',checked,disabled,onChange:e=>change(e.target.checked)}),label);
  // Lucide image, check, chevron-* (ISC). Glyphs inherit the DSH trigger color.
  function glyph(name,size=16,className){
    const paths={'image-off':'m2 2 20 20M10.41 10.41a2 2 0 1 1-2.83-2.83m5.92 5.92L6 21m12-9 3 3M3.59 3.59A2 2 0 0 0 3 5v14a2 2 0 0 0 2 2h14c.55 0 1.052-.22 1.41-.59M21 15V5a2 2 0 0 0-2-2H9',check:'M20 6L9 17l-5-5',down:'m6 9 6 6 6-6',right:'m9 18 6-6-6-6',left:'m15 18-6-6 6-6'};
    return h('svg',{className,width:size,height:size,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:2,strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true},name==='image'?h('g',null,h('rect',{x:3,y:3,width:18,height:18,rx:2}),h('circle',{cx:9,cy:9,r:2}),h('path',{d:'m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21'})):h('path',{d:paths[name]}));
  }
  return {inject:['slots','locale'],apply(ctx){
    const t=(zh,en)=>ctx.locale.resolveText({zh,en});
    const selectionListeners=new Set();
    const ui=require('@deepseek-ai/dsh-client-ui-primitives');
    // @include model-select.js
    const ModelSelect = createImagenModelSelect({R, ui, createPortal, t, glyph});
    function Composer({sessionId}) {
      const [snapshot, setSnapshot] = R.useState(null);
      const version = R.useRef(0);
      async function synchronize(choice) {
        if (!sessionId) return;
        const revision = ++version.current;
        setSnapshot(previous => ({sessionId, catalog: previous?.sessionId === sessionId ? previous.catalog : null, loading:true}));
        try {
          const catalog = await request('selection?' + query(sessionId), choice && post(choice));
          if (revision === version.current) setSnapshot({sessionId, catalog});
        } catch (error) {
          if (revision === version.current) setSnapshot(previous => ({...previous, loading:false, error:error.message}));
        }
      }
      R.useEffect(() => {
        const refresh = () => synchronize();
        void refresh();
        selectionListeners.add(refresh);
        return () => { version.current++; selectionListeners.delete(refresh); };
      }, [sessionId]);
      const state = snapshot?.sessionId === sessionId ? snapshot : null;
      const catalog = state?.catalog;
      return h(R.Fragment, null, sheet(), h(ModelSelect, {sessionId, models:catalog?.options,
        selected:catalog && {id:catalog.id || 'off', resolution:catalog.resolution || ''},
        loading:state?.loading ?? !state, error:state?.error, onRetry:() => synchronize(), onSelect:synchronize}));
    }
    function providerHeader({name, custom, credential, editing, toggle, remove}) {
      const edit=t('编辑','Edit');
      return h('div',{className:'imn-provider-head'},
        h('span',{className:'imn-identity'},h('span',{className:'imn-name'},name),
          custom&&h('span',{className:'imn-tag'},t('自定义','Custom')),
          credential!==undefined&&h('span',{className:'imn-dot',role:'img','data-ready':credential,'aria-label':credential?t('密钥已配置','Key configured'):t('未配置密钥','Key missing'),title:credential?t('密钥已配置','Key configured'):t('未配置密钥','Key missing')})),
        h('span',{className:'imn-actions'},
          h('button',{type:'button','aria-label':`${edit} ${name}`,'aria-expanded':editing,onClick:toggle},edit),
          remove&&button(t('删除','Delete'),remove,false,'imn-danger')));
    }
    function makePicker(candidates){
      return {candidates:[...new Map(candidates.map(c=>[c.id,c])).values()],query:'',flipped:[]};
    }
    // Adapted from DSH 0.2.2-rc.5 ModelListEditor, ModelRow and ModelReasoningEfforts.
    const ms = (...names) => names.map(name => 'imn-ms-' + name).join(' ');
    function pickerState(picker, rows, create) {
      const configured = new Set(rows.map(row => row.id));
      const defaultChecked = id => !configured.size || configured.has(id);
      const flipped = new Set(picker.flipped);
      const checked = id => defaultChecked(id) !== flipped.has(id);
      const listed = new Set(picker.candidates.map(c => c.id));
      const kept = rows.filter(row => !listed.has(row.id) || checked(row.id));
      const added = picker.candidates.filter(c => checked(c.id) && !configured.has(c.id)).map(create);
      return {defaultChecked, checked, rows:[...kept, ...added], forbidEmpty:rows.length>0 && !kept.length && !added.length};
    }
    function discoveryDialog(picker, setPicker, state, workflows, accept) {
      if (!picker) return null;
      const query = picker.query.trim().toLowerCase();
      const visible = picker.candidates.filter(c => [c.id, c.name, c.path].some(value => value?.toLowerCase().includes(query)));
      const all = visible.length > 0 && visible.every(c => state.checked(c.id));
      function choose(items, checked) {
        setPicker(current => {
          const flipped = new Set(current.flipped);
          for (const c of items) {
            if (state.defaultChecked(c.id) === checked) flipped.delete(c.id);
            else flipped.add(c.id);
          }
          return {...current, flipped:[...flipped]};
        });
      }
      const cancel = () => setPicker(null);
      const search = workflows ? t('搜索工作流','Search workflows') : t('搜索模型','Search models');
      const empties = !workflows && state.forbidEmpty;
      return h(ui.Modal, {className:ms('fetchDialog'), open:true, onClose:cancel, closeLabel:t('关闭','Close'),
        title:workflows ? t('选择工作流','Choose workflows') : t('选择模型','Choose models'),
        description:workflows ? t('勾选此目录中要使用的工作流。','Choose the workflows to use from this folder.') : t('这些是此提供商可用的模型。勾选的模型将组成模型列表。','These are the models this provider has available. Checked models make up the list.'),
        footer:h(R.Fragment, null, h(ui.Button, {variant:'outline',onClick:cancel}, t('取消','Cancel')),
          h(ui.Button, {variant:'outline',disabled:empties,title:empties?t('请至少保留一个模型。','Keep at least one model checked.'):undefined,onClick:accept}, t('更新列表','Update list')))},
        h('div', {className:ms('candidateToolbar')}, h('input', {className:ms('input','candidateSearch'), type:'search', value:picker.query, placeholder:search, 'aria-label':search,
          onChange:e=>setPicker({...picker,query:e.target.value})}), h(ui.Button, {variant:'ghost',size:'sm',disabled:!visible.length,onClick:()=>choose(visible,!all)}, all?t('取消全选','Deselect all'):t('全选','Select all'))),
        !visible.length ? h('p',{role:'status',className:ms('candidateEmpty')},workflows?t('没有匹配的工作流。','No matching workflows.'):t('没有匹配的模型。','No matching models.')) :
          h('ul',{className:ms('candidateList')},...visible.map(c=>h('li',{key:c.id,className:ms('candidate')},h('label',{className:ms('candidateLabel')},
            h('input',{type:'checkbox',checked:state.checked(c.id),onChange:e=>choose([c],e.target.checked)}),
            h('span',{className:ms('candidateId'),title:c.name||c.id},workflows?(c.path||c.name):c.id))))));
    }
    const rowKeys = new WeakMap();
    const autofocusRows = new WeakSet();
    const rowKey = row => { if (!rowKeys.has(row)) rowKeys.set(row, crypto.randomUUID()); return rowKeys.get(row); };
    const modelIdError = (row, rows) => !row.id.trim() ? t('请输入模型 ID。','Enter a model ID.') : rows.some(other=>other!==row && other.id.trim()===row.id.trim()) ? t('模型 ID 已存在。','This model ID is already listed.') : '';
    const newModel=c=>({id:c.id,name:c.name||c.id,supportsImages:false,resolutionEnabled:true,resolutions:[1024]});
    const levelsOf = item => item.resolutions ?? [1024];
    function levelError(levels, index) {
      const value = Number(levels[index]);
      if (!/^\d+$/.test(String(levels[index])) || !Number.isSafeInteger(value) || value < 1) {
        return t('请输入正整数。','Enter a positive whole number.');
      }
      return levels.some((other,i)=>i!==index && Number(other)===value)
        ? t('此尺寸已存在。','This size is already listed.') : '';
    }
    function resolutionEditor(item, update, position) {
      const levels = levelsOf(item);
      const nextPreset = [1024,2048,4096].find(size => !levels.some(value => Number(value) === size)) ?? '';
      const enabled = item.resolutionEnabled !== false;
      const label = t('分辨率','Resolution');
      const shortEdge = t('短边（像素）','Short edge (px)');
      const help = t('按短边像素数设置档位。关闭后使用第一个档位。','Set presets by short-edge length in pixels. Turning this off uses the first preset.');
      return h('div',{className:ms('modelReasoning'),role:'group','aria-label':label+' '+position},
        h('div',{className:ms('modelReasoningHead')},h('span',{className:ms('modelFieldLabel','modelReasoningLabel')},label,
          h(ui.Tooltip,{label:help,side:'right',delayMs:0,focusDelayMs:0,portal:true,openOnClick:true},h('button',{type:'button',className:ms('helpButton'),'aria-label':help},'?'))),
          h(ui.Switch,{label:label+' '+position,checked:enabled,onChange:resolutionEnabled=>update({resolutionEnabled})})),
        enabled && h(R.Fragment,null,h('span',{className:ms('modelFieldLabel')},shortEdge),
          ...levels.map((level,index)=>{
            const error = levelError(levels,index), errorId = `imn-size-error-${position}-${index}`;
            return h('div',{key:index,className:ms('modelReasoningRow')},
              h('input',{className:ms('input'),type:'number',inputMode:'numeric',min:1,step:1,value:level,
                'aria-label':shortEdge+' '+(index+1),'aria-invalid':!!error,'aria-describedby':error?errorId:undefined,
                onChange:e=>update({resolutions:levels.map((v,i)=>i===index?e.target.value:v)})}),
              h('button',{type:'button',className:ms('iconButton','iconButtonDanger'),'aria-label':t('移除档位','Remove preset')+' '+(index+1),disabled:levels.length<2,onClick:()=>update({resolutions:levels.filter((_,i)=>i!==index)})},h(ui.IconTrashOutlineRegular,{size:14})),
              error && h('small',{id:errorId,className:ms('error')},error));
          }),
          h('button',{type:'button',className:ms('addModelButton'),onClick:()=>update({resolutions:[...levels,nextPreset]})},h(ui.IconPlusOutlineRegular,{size:14}),t('添加档位','Add preset'))));
    }
    function useRowEditor() {
      const [expanded,setExpanded] = R.useState([]);
      const [dragging,start] = R.useState(null), [target,over] = R.useState(null);
      const preview = ui.useRowDragPreview(ms('modelDragPreview'));
      return {expanded, toggle:id=>setExpanded(ids=>ids.includes(id)?ids.filter(x=>x!==id):[...ids,id]),dragging,start,target,over,preview,
        end(){start(null);over(null);}};
    }
    function outputEditor(item, update, position) {
      const outputs = item.outputTypes ?? ['image'];
      const label = t('输出类型','Output types');
      const options = [['image', t('图片','Image')], ['gif', 'GIF']];
      return h('fieldset',{'aria-label':label+' '+position},
        h('legend',{className:ms('modelFieldLabel')},label),
        h('div',{className:ms('modelInputChoices')},...options.map(([type, name]) => {
          const checked = outputs.includes(type);
          const disabled = checked && outputs.length === 1;
          return h(ui.Checkbox,{key:type,label:name,checked,disabled,onChange:enabled=>{
            if (disabled && !enabled) return;
            update({outputTypes:options.map(([value])=>value).filter(value=>value===type?enabled:outputs.includes(value))});
          }});
        })));
    }
    function modelRow(item, update, remove, apiModel, rows, reorder, editor) {
      const index = rows.indexOf(item), position = index + 1;
      const key = apiModel ? rowKey(item) : item.id;
      const idError = apiModel && modelIdError(item,rows);
      const expanded = editor.expanded.includes(key);
      const half = event => {const rect=event.currentTarget.getBoundingClientRect();return event.clientY<rect.top+rect.height/2?'before':'after';};
      const move = (from,to) => {
        if(from===to||from<0||to<0||to>=rows.length)return;
        const ordered=[...rows];ordered.splice(to,0,ordered.splice(from,1)[0]);reorder(ordered);
      };
      const canDrop = editor.dragging !== null && editor.dragging !== key;
      const reorderHelp=t('拖拽排序，或使用上下方向键。','Drag to reorder, or use the up and down arrow keys.');
      const imageAllowed=apiModel||Boolean(item.bindings?.images?.length);
      function input(label, value, attrs) {
        return h('input',{className:ms('input'),type:'text',value,placeholder:label,'aria-label':label+' '+position,...attrs});
      }
      const name=t('显示名称','Display name');
      return h('div',{key,className:ms('modelEntry'),'data-row-key':key,'data-dragging':editor.dragging===key||undefined,
        'data-drop-target':editor.target?.id===key?editor.target.side:undefined,
        onDragOver:e=>{if(canDrop){e.preventDefault();e.dataTransfer.dropEffect='move';editor.over({id:key,side:half(e)});}},
        onDragLeave:e=>{if(!e.currentTarget.contains(e.relatedTarget)&&editor.target?.id===key)editor.over(null);},
        onDrop:e=>{if(!canDrop)return;e.preventDefault();const from=rows.findIndex(r=>(apiModel?rowKey(r):r.id)===editor.dragging);move(from,index+(half(e)==='after'?1:0)-(from<index?1:0));editor.end();}},
        h('div',{className:ms('modelRow'),'data-expanded':expanded||undefined},h(ui.Tooltip,{label:reorderHelp,portal:true},
          h('button',{type:'button',className:ms('iconButton','modelDragHandle'),'aria-label':t('排序','Reorder')+' '+position,'aria-keyshortcuts':'ArrowUp ArrowDown','aria-description':reorderHelp,draggable:true,
            onDragStart:e=>{e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('application/x-imagen-model-order',String(position));editor.start(key);editor.preview.start(e,e.currentTarget.closest('[data-row-key]'));},
            onDragEnd:()=>{editor.preview.clear();editor.end();},onKeyDown:e=>{if(e.key==='ArrowUp'||e.key==='ArrowDown'){e.preventDefault();e.stopPropagation();move(index,index+(e.key==='ArrowUp'?-1:1));}}},h(ui.IconDragHandleOutlineRegular,{size:14}))),
          input(apiModel?t('模型 ID','Model ID'):t('工作流','Workflow'),apiModel?item.id:item.path||item.name,{readOnly:!apiModel,autoFocus:autofocusRows.has(item),onChange:apiModel?e=>update({id:e.target.value}):undefined,'aria-invalid':!!idError,'aria-describedby':idError?`imn-id-${key}`:undefined}),
          h('button',{type:'button',className:ms('iconButton'),'aria-label':t('模型选项','Model options')+' '+position,'aria-expanded':expanded,title:t('模型选项','Model options'),onClick:e=>{e.currentTarget.focus();editor.toggle(key);}},h(expanded?ui.IconChevronDownOutlineRegular:ui.IconChevronRightOutlineRegular,{size:14})),
          h('button',{type:'button',className:ms('iconButton','iconButtonDanger'),'aria-label':t('删除模型','Delete model')+' '+position,title:t('删除模型','Delete model'),onClick:remove},h(ui.IconTrashOutlineRegular,{size:14})),
          idError && h('small',{id:`imn-id-${key}`,className:ms('error'),style:{gridColumn:'1 / -1'}},idError),
          h('label',{className:ms('modelField','modelName')},h('span',{className:ms('modelFieldLabel','modelNameLabel')},name),input(name,item.name||'',{readOnly:!apiModel,onFocus:()=>{if(!expanded)editor.toggle(key);},onChange:e=>update({name:e.target.value})})),
          expanded && h('div',{className:ms('modelAdvanced')},h('div',{className:ms('modelTypes')},h('fieldset',{'aria-label':t('输入类型','Input types')+' '+position},
            h('legend',{className:ms('modelFieldLabel')},t('输入类型','Input types')),h('div',{className:ms('modelInputChoices')},
              h(ui.Checkbox,{label:t('文本','Text'),checked:true,disabled:true}),h(ui.Checkbox,{label:t('图片','Image'),checked:imageAllowed&&(item.supportsImages??!apiModel),disabled:!imageAllowed,onChange:supportsImages=>update({supportsImages})}))),apiModel&&outputEditor(item,update,position)),resolutionEditor(item,update,position))));
    }
    function Connection({c,update,remove,editing,toggle}){
      const [customOpen,setCustomOpen]=R.useState(!c.url),[catalog,setCatalog]=R.useState(null),[busy,work]=R.useState(false),[err,fail]=R.useState('');
      const [revealed,reveal]=R.useState(false),editor=useRowEditor();
      async function discover(){
        work(true);fail('');try{const data=await request('models',post({id:c.id,url:c.url,...c.apiKey?{apiKey:c.apiKey}:{}}));if(data.models.length)setCatalog(makePicker(data.models.map(id=>({id,name:id}))));else fail(t('提供商没有返回模型。可手动添加。','The provider listed no models. Add them by hand.'));}catch(e){fail(e.message);}finally{work(false);}
      }
      function addModel() {
        const row = newModel({id:''});
        autofocusRows.add(row);
        update({models:[...c.models,row]});
      }
      function editModel(row, patch) {
        const next = {...row,...patch};
        rowKeys.set(next,rowKey(row));
        update({models:c.models.map(model=>model===row?next:model)});
      }
      const proposed=catalog?pickerState(catalog,c.models,newModel):null;
      const keyLabel=t('API 密钥','API key');
      const saved=c.hasKey&&!c.apiKey&&!c.endpointEdited;
      const eye='M1.5 8C2.9 5.25 5.25 3.5 8 3.5C10.75 3.5 13.1 5.25 14.5 8C13.1 10.75 10.75 12.5 8 12.5C5.25 12.5 2.9 10.75 1.5 8Z';
      return h('li',{className:'imn-card'},providerHeader({name:c.name||t('新连接','New connection'),custom:true,credential:c.hasKey,editing,toggle:()=>{reveal(false);toggle();},remove}),
        editing&&h('div',{className:'imn-editor'},
          h('div',{className:'imn-field'},h('label',{htmlFor:'imagen-key-'+c.id},keyLabel),h('div',{className:'imn-key','data-saved':saved},
            h('input',{id:'imagen-key-'+c.id,className:'imn-input',type:c.apiKey&&revealed?'text':'password',autoComplete:'new-password',value:c.apiKey||'',placeholder:saved?(c.keyPreview||'••••••••'):'',onChange:e=>{reveal(false);update({apiKey:e.target.value});}}),
            !!c.apiKey&&h('button',{type:'button',className:'imn-key-toggle','aria-label':revealed?t('隐藏密钥','Hide key'):t('显示密钥','Show key'),'aria-pressed':revealed,onClick:()=>reveal(!revealed)},h('svg',{viewBox:'0 0 16 16',width:16,height:16,fill:'none',stroke:'currentColor',strokeWidth:1.3,strokeLinecap:'round','aria-hidden':true},h('path',{d:eye+(revealed?'M2.5 2.5L13.5 13.5':'M10 8A2 2 0 1 1 6 8A2 2 0 1 1 10 8Z')}))))),
          h('details',{className:'imn-custom',open:customOpen,onToggle:e=>setCustomOpen(e.currentTarget.open)},h('summary',null,t('自定义设置','Custom settings')),h('div',{className:'imn-custom-body'},field(t('连接名称','Connection name'),c.name,name=>update({name})),field(t('API 地址','API URL'),c.url,url=>update({url,endpointEdited:true})),
          h('section',{className:ms('modelCatalog')},h('div',{className:ms('modelListHead')},h('span',{className:ms('modelCatalogTitle')},t('模型目录','Model catalog')),button(busy?t('正在获取…','Asking the provider…'):t('获取模型','Fetch models'),discover,busy||!c.url,ms('linkButton'))),
            discoveryDialog(catalog,setCatalog,proposed,false,()=>{update({models:proposed.rows});setCatalog(null);}),
            c.models.length?h('div',{className:ms('modelList')},...c.models.map(m=>modelRow(m,p=>editModel(m,p),()=>update({models:c.models.filter(row=>row!==m)}),true,c.models,models=>update({models}),editor))):h('p',{className:ms('modelEmpty')},t('尚未添加模型。','No models added.')),
            h('button',{type:'button',className:ms('addModelButton'),onClick:addModel},t('添加模型','Add model'),h(ui.IconPlusOutlineRegular,{size:14}))),err&&h('p',{role:'alert',className:ms('error')},err)))));
    }
    function Settings(){
      const [editing,setEditing]=R.useState('');
      const editor=useRowEditor();
      const [cfg,set]=R.useState(null),[folder,draftFolder]=R.useState(''),[catalog,discoveries]=R.useState(null);
      const [busy,work]=R.useState(false),[msg,notify]=R.useState('');
      R.useEffect(()=>{let live=true;request('config').then(v=>{if(live){set(v);draftFolder(v.workflowFolder||'');}},e=>live&&notify(e.message));return()=>{live=false;};},[]);
      if(!cfg)return h('p',{role:'status'},msg||t('正在读取配置…','Loading settings…'));
      const update=(key,value)=>set(c=>({...c,[key]:value}));
      const patch=(key,id,value)=>set(c=>({...c,[key]:patchRow(c[key],id,value)}));
      const drop=(key,id)=>set(c=>({...c,[key]:c[key].filter(row=>row.id!==id)}));
      async function discover(){
        work(true);notify('');try{
          const target=folder.trim();const {workflows}=await request('workflows',post({folder:target}));
          discoveries({...makePicker(workflows),target});
        }catch(e){notify(e.message);}finally{work(false);}
      }
      const flowDraft=catalog?pickerState(catalog,cfg.workflows.filter(w=>!w.path||catalog.target===cfg.workflowFolder),({id,name,path})=>({id,name,path,resolutions:[1024],resolutionEnabled:true})):[];
      function acceptFlow(){
        set(c=>({...c,workflowFolder:catalog.target,workflows:flowDraft.rows}));draftFolder(catalog.target);discoveries(null);
      }
      const invalidRow = [...cfg.workflows,...cfg.connections.flatMap(c=>c.models)].find(row=>{
        const levels = levelsOf(row);
        return !levels.length || levels.some((_,i)=>levelError(levels,i));
      });
      const invalidProvider = cfg.connections.find(c=>c.models.some(row=>modelIdError(row,c.models)));
       const invalidMessage = invalidProvider ? t('请检查模型 ID：','Check model IDs for ') + invalidProvider.name : invalidRow ? t('请检查分辨率档位：','Check resolution presets for ') + (invalidRow.name || invalidRow.id) : '';
      const numericRow = row => row.resolutions ? {...row,resolutions:row.resolutions.map(Number)} : row;
      async function save(){if(invalidRow||invalidProvider)return;notify('');work(true);try{
        const clean={...cfg,workflowFolder:folder.trim(),workflows:cfg.workflows.map(numericRow),connections:cfg.connections.map(({hasKey,keyPreview,endpointEdited,apiKey,...c})=>({...c,models:c.models.map(row=>({...numericRow(row),id:row.id.trim()})),...apiKey?{apiKey}:{}}))};
        const saved=await request('config',post(clean));
        set({...saved,connections:saved.connections.map(({apiKey,...c})=>c)});draftFolder(saved.workflowFolder||'');notify(t('配置已保存','Settings saved'));for(const refresh of selectionListeners)void refresh();
      }catch(e){notify(e.message);}finally{work(false);}}
      const folderChanged=folder.trim()!==(cfg.workflowFolder||'');
      const toggle=id=>setEditing(current=>current===id?'':id);
      function addConnection(){
        const id=crypto.randomUUID();
        update('connections',[...cfg.connections,{id,name:'',url:'',models:[]}]);
        setEditing(id);
      }
      return h('section',{className:'imn imn-settings'},sheet(),h('fieldset',{disabled:busy},
        h('h3',null,t('模型','Models')),
        h('p',{className:'imn-intro'},t('管理生图模型和 ComfyUI 工作流，以及各自支持的分辨率。','Manage image models, ComfyUI workflows and their supported resolutions.')),
        h('ul',{className:'imn-providers'},
          ...cfg.connections.map(c=>h(Connection,{key:c.id,c,editing:editing===c.id,toggle:()=>toggle(c.id),update:p=>patch('connections',c.id,p),remove:()=>drop('connections',c.id)})),
          h('li',{className:'imn-card'},providerHeader({name:'ComfyUI',editing:editing==='workflows',toggle:()=>toggle('workflows')}),
            editing==='workflows'&&h('div',{className:'imn-editor'},field(t('ComfyUI 安装目录或工作流目录','ComfyUI installation or workflow folder'),folder,draftFolder),
              folderChanged&&cfg.workflows.some(w=>w.path)&&h('small',null,t('获取新目录将替换原目录的工作流选择。','Fetching a new folder replaces workflow selections from the previous folder.')),
              h('section',{className:ms('modelCatalog')},h('div',{className:ms('modelListHead')},h('span',{className:ms('modelCatalogTitle')},t('工作流','Workflows')),button(t('获取工作流','Fetch workflows'),discover,busy||!folder.trim(),ms('linkButton'))),
                discoveryDialog(catalog,discoveries,flowDraft,true,acceptFlow),
                h('div',{className:ms('modelList')},...cfg.workflows.map(w=>modelRow(w,p=>patch('workflows',w.id,p),()=>drop('workflows',w.id),false,cfg.workflows,rows=>update('workflows',rows),editor))))))), 
        button(t('添加提供商','Add provider'),addConnection,false,'imn-add-provider'),
        h('div',{className:'imn-editor-actions'},h('p',{role:'status'},invalidMessage||msg),button(t('保存配置','Save settings'),save,busy||!!invalidRow||!!invalidProvider||(folderChanged&&cfg.workflows.some(w=>w.path)),'imn-primary'))));
    }
    const activeTask=status=>['queued','running','cancelling'].includes(status);
    const mediaUrl=(kind,session,id,attachment)=>base+kind+'?'+new URLSearchParams({session,id,attachment});
    function SampledFrame({frame, loadImage}) {
      const {attachment,timeMs}=frame;
      const [loaded,setLoaded]=R.useState(null);
      R.useEffect(()=>{
        let live=true;
        if(loadImage)Promise.resolve().then(()=>loadImage(attachment)).then(url=>{if(live)setLoaded({id:attachment.attachmentId,url});},()=>{});
        return ()=>{live=false;};
      },[attachment,loadImage]);
      const src=loadImage&&loaded?.id===attachment.attachmentId?loaded.url:null;
      const label=t(`${timeMs} 毫秒`,`${timeMs} ms`);
      return h('figure',{className:'imn-media'},src&&h('a',{href:src,target:'_blank',rel:'noopener'},
        h('img',{src,alt:t(`GIF 帧：${label}`,`GIF frame at ${label}`)})),h('figcaption',null,label));
    }
    function Card({block,sessionId,loadImage}) {
      const [fresh,set]=R.useState(null),[error,fail]=R.useState(null);
      const content=block.content||[],texts=content.filter(x=>x.type==='text');
      let summary;
      try{summary=JSON.parse(texts[0]?.text);}catch{summary={};}
      const original={...summary,...block.meta},id=original.task_id;
      const belongsHere=[summary?.session_id,block.meta?.session_id].every(owner=>owner===undefined||owner===sessionId);
      const route=belongsHere&&sessionId&&id?'task?'+query(sessionId,id):null;
      R.useEffect(()=>{
        if(!route||!activeTask(original.status))return;
        let live=true,timer;
        const controller=new AbortController();
        async function poll(){
          try{
            const {task}=await request(route,{signal:controller.signal});
            if(!live)return;
            if(!task){fail({route,message:t('未找到任务','Task not found')});return;}
            set({route,task});fail(null);
            if(activeTask(task.status))timer=setTimeout(poll,1800);
          }catch(e){if(live){fail({route,message:e.message});timer=setTimeout(poll,7000);}}
        }
        void poll();
        return ()=>{live=false;clearTimeout(timer);controller.abort();};
      },[route,original.status]);
      const task=activeTask(original.status)&&fresh?.route===route&&fresh.task?.task_id===id?fresh.task:original;
      const animations=Array.isArray(task.animations)?task.animations:[];
      const images=!animations.length&&task.images_are!=='first_frames'&&Array.isArray(task.images)?task.images:[];
      const imageBlocks=new Map(content.filter(x=>x.type==='image').map(({attachment})=>[attachment?.attachmentId,attachment]));
      const frames=route&&Array.isArray(task.frames)?task.frames.flatMap(frame=>{
        const attachment=frame?.attachment??imageBlocks.get(frame?.attachment_id),timeMs=frame?.timeMs??frame?.time_ms;
        return attachment?.attachmentId&&Number.isFinite(timeMs)?[{attachment,timeMs}]:[];
      }):[];
      const stills=route?images.flatMap((ref,i)=>{
        const aid=typeof ref==='string'?ref:ref?.attachmentId||ref?.attachment_id;
        if(!aid)return [];
        const src=mediaUrl('image',sessionId,id,aid);
        return [h('a',{key:aid,href:src,target:'_blank',rel:'noopener'},h('img',{src,alt:ref.name||'Imagen '+(i+1)}))];
      }):[];
      const gifs=route&&task.status==='completed'?animations.flatMap(animation=>{
        const file=animation?.file;
        if(!file?.attachmentId||!file.name)return [];
        const src=mediaUrl('animation',sessionId,id,file.attachmentId);
        const download=t('下载 GIF','Download GIF');
        return [h('figure',{key:file.attachmentId,className:'imn-media'},h('img',{src,alt:file.name}),
          h('a',{className:'imn-download',href:src,download:file.name,'aria-label':`${download}: ${file.name}`},download))];
      }):[];
      const problem=!belongsHere?t('任务属于另一个会话','Task belongs to another session'):error?.route===route?error.message:null;
      return h('section',{className:'imn'},sheet(),h('strong',null,'Imagen'),
        h('p',{role:'status'},task.error||problem||task.progress||task.status||(block.isError?texts.map(x=>x.text).join('\n'):t('生成中…','Generating…'))),
        activeTask(task.status)&&route&&!problem&&button(t('请求取消','Request cancellation'),async()=>{
          try{set({route,task:(await request(route,post({action:'cancel'}))).task});}catch(e){fail({route,message:e.message});}
        }),
        h('div',{className:'gallery'},...stills,...gifs),
        frames.length>0&&h('div',{className:'gallery imn-samples'},...frames.map((frame,i)=>
          h(SampledFrame,{key:`${route}:${frame.attachment.attachmentId}:${i}`,frame,loadImage}))));
    }
    const slot=(name,props,view)=>ctx.slots.inject(name,()=>ctx.slots.register({name,...props},view));
    slot('conversation.input.right',{id:'imagen',order:120,inject:sessionId=>({sessionId})},Composer);
    slot('plugins.bundle.config',{key:pkg},Settings);
    for(const key of ['imagen_generate','imagen_task'])slot('tool.call.toolview',{key,inject:sessionId=>({sessionId})},Card);
  }};
}});
