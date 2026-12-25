window.__ModuleLoader__.load({id:'@kaczev/dsh-imagen',factory(require){
  const R=require('react'), h=R.createElement, {createPortal}=require('react-dom');
  const pkg='@kaczev/dsh-imagen', base='./api/imagen/';
  const {PROFILES,profileFor,profileFromCatalog,resolveProfile,normalizeProfile,defaultResolution,defaultRatio}=(()=>{
    // @include providers/capabilities.mjs
    return {PROFILES,profileFor,profileFromCatalog,resolveProfile,normalizeProfile,defaultResolution,defaultRatio};
  })();
  const css=`
    .imn,.imn-menu,.imn-composer{color:var(--dsw-alias-label-primary);font:inherit;min-width:0}
    .imn *,.imn-menu *,.imn-composer *{box-sizing:border-box}
    .imn :focus-visible,.imn-menu :focus-visible,.imn-composer :focus-visible{outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px}
    /* Settings material and metrics from ModelsSection.module.css. */
    .imn-settings{max-width:720px}.imn-settings fieldset,.imn-providers,.imn-card,.imn-editor,.imn-catalog,.imn-field,.imn-model-body,.imn-custom-body{display:flex;flex-direction:column;min-width:0}
    .imn-settings fieldset{gap:12px;padding:0;margin:0;border:0}.imn-settings h3{font-size:16px;font-weight:500;line-height:24px;margin:0}.imn-intro{margin:0;font-size:14px;line-height:22px;color:var(--dsw-alias-label-tertiary)}
    .imn-providers{list-style:none;margin:12px 0 0;padding:0;gap:8px}.imn-card{gap:12px;padding:12px 14px;border:.5px solid var(--dsw-alias-settings-card-stroke);background:var(--dsw-alias-settings-card-fill);border-radius:var(--dsw-radius-xl)}
    .imn-provider-head,.imn-identity,.imn-actions,.imn-line,.imn-inline{display:flex;align-items:center}.imn-provider-head{gap:10px;min-height:28px}.imn-identity{min-width:0;gap:6px;flex-wrap:wrap}.imn-name{font-size:14px;line-height:22px;font-weight:500;overflow-wrap:anywhere}.imn-tag{padding:1px 6px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-xs);font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary)}
    .imn-dot{width:8px;height:8px;border-radius:50%;flex:none;background:var(--dsw-alias-state-error-primary)}.imn-dot[data-ready=true]{background:var(--dsw-alias-state-success-primary)}.imn-actions{margin-left:auto;gap:4px;flex:none}
    .imn :where(button:not([class]),button[class=""],button.imn-primary,button.imn-danger,button.imn-add-provider,button.imn-drag){display:inline-flex;align-items:center;justify-content:center;gap:4px;height:36px;padding:0 14px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-md);font:inherit;font-size:14px;line-height:22px;background:transparent;color:var(--dsw-alias-label-primary);cursor:pointer}.imn button:disabled,.imn-menu button:disabled{opacity:.4;cursor:default}
    .imn .imn-primary{border:0;background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground)}.imn .imn-danger{border:0;color:var(--dsw-alias-state-error-primary)}.imn .imn-actions button{height:28px;padding:0 10px;border-radius:var(--dsw-radius-sm);font-size:12px;line-height:18px}.imn button.imn-add-provider{width:100%;height:44px;gap:6px;border:1px dashed var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-lg)}.imn-add-provider::before{content:'+';font-size:16px}
    .imn-editor{gap:14px;padding:14px 16px;background:var(--dsw-alias-bg-module-platform);border-radius:var(--dsw-radius-lg)}.imn-field{gap:6px;font-weight:500;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
    .imn-input{width:100%;height:32px;min-width:0;padding:0 10px;border:.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:14px;font-weight:400;line-height:22px}.imn-input:focus{outline:0;border-color:var(--dsw-alias-state-business-primary)}.imn-input::placeholder{color:var(--dsw-alias-label-dimmed)}
    .imn-line{justify-content:space-between;gap:12px}.imn-inline{flex-wrap:wrap;gap:8px}.imn-inline>.imn-field{flex:1 1 160px}.imn-inline>.imn-field+button{align-self:flex-end}.imn-check{display:flex;align-items:center;gap:6px;min-height:28px;font-size:13px;overflow-wrap:anywhere}.imn-check input{margin:0;accent-color:var(--dsw-alias-state-business-primary)}
    .imn-custom{border-top:.5px solid var(--dsw-alias-border-l2);padding-top:10px}.imn-custom>summary{width:fit-content;font-size:12px;line-height:18px;font-weight:500;color:var(--dsw-alias-label-secondary);cursor:pointer}.imn-custom-body{padding-top:12px;gap:12px}.imn-catalog{gap:12px;padding-top:16px;border-top:.5px solid var(--dsw-alias-border-l2)}
    .imn-model{min-width:0;border:.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-lg);padding:6px}.imn-model summary{list-style:none;display:grid;grid-template-columns:minmax(0,1.4fr) minmax(0,1fr) 28px;align-items:center;gap:6px;cursor:pointer}.imn-model summary::-webkit-details-marker{display:none}.imn-model-value{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;line-height:30px}.imn-model[open] .imn-disclosure{transform:rotate(90deg)}.imn-model-body{gap:12px;padding:16px 4px 6px}.imn small,.imn [role=status]{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary);overflow-wrap:anywhere}.imn [role=status]{margin:0}.imn [role=status]:empty{display:none}
    .imn-fetch-dialog{max-width:520px}.imn-candidates{max-height:min(320px,50dvh);overflow:auto;padding:0;margin:12px 0 0;list-style:none}.imn-candidates .imn-check{width:100%;padding:4px 8px;font-size:14px;overflow-wrap:anywhere}.imn-candidates li:hover{background:var(--dsw-alias-interactive-bg-hover);border-radius:var(--dsw-radius-md)}
    .imn-model-entry{display:grid;grid-template-columns:28px minmax(0,1fr);gap:6px;border:.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-lg);padding:6px;align-items:start}.imn-model-entry .imn-model{border:0;padding:0}.imn .imn-drag{padding:0;width:28px;height:28px;border:0;cursor:grab;color:var(--dsw-alias-label-tertiary)}.imn .imn-model-body .imn-resolution-switch{display:block;padding:2px;border:0;width:36px;height:20px;border-radius:999px;background:var(--dsw-alias-border-l3)}.imn .imn-model-body .imn-resolution-switch[aria-checked=true]{background:var(--dsw-alias-brand-primary)}.imn .imn-model-body strong{font-size:12px;font-weight:500}
    /* Compose within the two flex groups in DSH InputBar. Let them wrap before
       trading away either picker, leaving the native model its preferred width. */
    [data-composer-card] div:has(>div>.imn-composer){flex:1 0 auto;max-width:100%;flex-wrap:wrap;justify-content:flex-end}
    [data-composer-card] div:has(>.imn-composer){flex:1 1 auto;min-width:0;max-width:100%;flex-wrap:wrap;justify-content:flex-end;--dsh-composer-model-text-display:block;--dsh-composer-model-icon-display:none}
    [data-composer-card] div:has(>.imn-composer)>:not(.imn-composer){flex:0 1 auto;max-width:100%}
    .imn-composer{display:flex;justify-content:flex-end;flex:1 0 104px;width:104px;min-width:min(104px,100%);max-width:190px;container-type:inline-size}
    .imn-composer[data-state=off]{min-width:32px;width:32px;flex-basis:32px;max-width:100px}
    @media(hover:hover){.imn :where(button:not([class]),button[class=""],button[class^="imn-"]:not([class^="imn-ms-"])):not(:disabled):hover{background:var(--dsw-alias-interactive-bg-hover)}.imn .imn-primary:hover{background:var(--dsw-alias-button-primary-hover)}}` + "@include model-select.css" + "@include model-settings.css" + "@include tool-views.css";
  const post=body=>({method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  async function request(path,init){
    const response=await fetch(base+path,{cache:'no-store',credentials:'same-origin',...init});
    let data;
    try{data=await response.json();}catch{throw Error(`Imagen: HTTP ${response.status} (expected JSON)`);}
    if(!response.ok||data?.ok===false)throw Object.assign(Error(data?.error||data?.message||'HTTP '+response.status),{status:response.status});
    return data;
  }
  const query=(session,id)=>new URLSearchParams(id?{session,id}:{session}).toString();
  const patchRow=(rows,id,patch)=>rows.map(row=>row.id===id?{...row,...patch}:row);
  const sheet=()=>h('style',null,css);
  const button=(label,click,disabled=false,className='')=>h('button',{type:'button',className,disabled,onClick:click},label);
  const field=(label,value,change,props={})=>h('label',{className:'imn-field'},label,h('input',{className:'imn-input',type:'text',value:value??'',onChange:e=>change(e.target.value),...props}));
  const check=(label,checked,change,disabled=false)=>h('label',{key:label,className:'imn-check'},h('input',{type:'checkbox',checked,disabled,onChange:e=>change(e.target.checked)}),label);
  // Lucide image, video, check, chevron-* (ISC). Glyphs inherit the DSH trigger color.
  function glyph(name,size=16,className){
    const paths={'image-off':'m2 2 20 20M10.41 10.41a2 2 0 1 1-2.83-2.83m5.92 5.92L6 21m12-9 3 3M3.59 3.59A2 2 0 0 0 3 5v14a2 2 0 0 0 2 2h14c.55 0 1.052-.22 1.41-.59M21 15V5a2 2 0 0 0-2-2H9',check:'M20 6L9 17l-5-5',down:'m6 9 6 6 6-6',right:'m9 18 6-6-6-6',left:'m15 18-6-6 6-6'};
    paths['video-off']='M10.66 6H14a2 2 0 0 1 2 2v2.5l5.248-3.062A.5.5 0 0 1 22 7.87v8.196M16 16a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h2M2 2l20 20';
    const svg=(...children)=>h('svg',{className,width:size,height:size,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:2,strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true},...children);
    if(name==='video')return svg(h('rect',{x:2,y:6,width:14,height:12,rx:2}),h('path',{d:'m16 13 5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5'}));
    if(name==='image')return svg(h('rect',{x:3,y:3,width:18,height:18,rx:2}),h('circle',{cx:9,cy:9,r:2}),h('path',{d:'m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21'}));
    return svg(h('path',{d:paths[name]}));
  }
  return {inject:['slots','locale'],apply(ctx){
    const t=(zh,en)=>ctx.locale.resolveText({zh,en});
    const selectionListeners=new Set();
    const ui=require('@deepseek-ai/dsh-client-ui-primitives');
    // @include model-select.js
    const ModelSelect = createImagenModelSelect({R, ui, createPortal, t, glyph});
    function Composer({sessionId}) {
      const [snapshot, setSnapshot] = R.useState(null);
      const version = R.useRef(0), writing = R.useRef(null);
      async function synchronize(choice, quiet = false) {
        if (!sessionId || writing.current?.sessionId === sessionId) return false;
        const revision = ++version.current;
        const write = choice ? {sessionId, invalidated:false} : null;
        if (write) writing.current = write;
        if (!quiet) setSnapshot(previous => ({sessionId, catalog: previous?.sessionId === sessionId ? previous.catalog : null, loading:true}));
        try {
          const catalog = await request('selection?' + query(sessionId), choice && post(choice));
          if (revision === version.current) setSnapshot({sessionId, catalog});
          return revision === version.current;
        } catch (error) {
          if (revision === version.current) setSnapshot(previous => ({...previous, sessionId, loading:false, error:error.message}));
          return false;
        } finally {
          if (write && writing.current === write) {
            writing.current = null;
            if (write.invalidated) void synchronize(undefined, true);
          }
        }
      }
      R.useEffect(() => {
        if (!sessionId) return;
        const refresh = () => synchronize();
        const events = typeof EventSource === 'function' ? new EventSource(base + 'selection-events?' + query(sessionId)) : null;
        if (events) {
          const invalidate = () => {
            const write = writing.current;
            if (write?.sessionId === sessionId) write.invalidated = true;
            else void synchronize(undefined, true);
          };
          events.onopen = invalidate;
          events.onmessage = invalidate;
        }
        void refresh();
        if (!events) selectionListeners.add(refresh);
        return () => {
          version.current++;
          if (writing.current?.sessionId === sessionId) writing.current = null;
          selectionListeners.delete(refresh);
          if (events) {
            events.onopen = events.onmessage = null;
            events.close();
          }
        };
      }, [sessionId]);
      const state = snapshot?.sessionId === sessionId ? snapshot : null;
      const catalog = state?.catalog;
      // Newer hosts keep independent image/video catalogs while older hosts
      // expose one flat options array. Keep both shapes here so the picker can
      // be upgraded without making an existing session lose its selection.
      const slotCatalog = slot => Array.isArray(catalog?.[slot]) ? {options:catalog[slot]} : catalog?.[slot] && typeof catalog[slot] === 'object' ? catalog[slot] : null;
      const slotOptions = slot => slotCatalog(slot)?.options ?? catalog?.options ?? [];
      const modelsFor = slot => slotOptions(slot).map(option => option.custom ? {...option, name:t('自定义工作流','Custom workflow')} : option);
      const legacy = catalog && !catalog.image && !catalog.video ? {id:catalog.id || 'off',resolution:catalog.resolution || ''} : null;
      const selection = slot => {
        const scoped=slotCatalog(slot), selected=scoped?.selection ?? scoped;
        return scoped ? {id:selected.id || 'off',resolution:selected.resolution || ''} : catalog?.[slot] ?? (slot === 'image' ? legacy : null);
      };
      const select = slot => choice => synchronize({...choice,slot});
      return h(R.Fragment, null, sheet(),
        h(ModelSelect, {sessionId, models:modelsFor('image'), mediaType:'image',
          selected:selection('image'), loading:state?.loading ?? !state, error:state?.error,
          onRetry:() => synchronize(), onSelect:select('image'), onOpen:() => synchronize(undefined,true)}),
        h(ModelSelect, {sessionId, models:modelsFor('video'), mediaType:'video',
          selected:selection('video'), loading:state?.loading ?? !state, error:state?.error,
          onRetry:() => synchronize(), onSelect:select('video'), onOpen:() => synchronize(undefined,true)}));
    }
    function providerHeader({name, custom, credential, pendingApproval, editing, toggle, remove, notice}) {
      const edit=t('编辑','Edit');
      const keyStatus=pendingApproval?t('密钥已保存，请确认新地址','Key saved. Review the new address.'):
        credential?t('密钥已配置','Key configured'):t('未配置密钥','Key missing');
      return h('div',{className:'imn-provider-head'},
        h('span',{className:'imn-identity'},h('span',{className:'imn-name'},name),
          custom&&h('span',{className:'imn-tag'},t('自定义','Custom')),
          pendingApproval?h('span',{className:ms('notice')},keyStatus):credential!==undefined&&h('span',{className:'imn-dot',role:'img','data-ready':credential,'aria-label':keyStatus,title:keyStatus}),
          notice&&h('span',{role:'status',className:ms('savedNotice')},notice)),
        h('span',{className:'imn-actions'},
          !editing&&h('button',{type:'button','aria-label':`${edit} ${name}`,'aria-expanded':false,onClick:toggle},edit),
          remove&&h('button',{type:'button',className:'imn-danger','aria-label':t('删除 ','Delete ')+name,onClick:remove},t('删除','Delete'))));
    }
    function makePicker(candidates){
      return {candidates:[...new Map(candidates.map(c=>[c.id,c])).values()],query:'',flipped:[]};
    }
    // Model catalog and rows adapted from DSH 0.3.0-rc.4 (client/DEEPSEEK-LICENSE).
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
    function discoveryDialog(picker, setPicker, state, workflows, accept, presetPicker) {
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
        description:workflows ? t('勾选此目录中要使用的工作流。','Choose the workflows to use from this folder.') : t('勾选要保留的模型。只有新增模型会预填能力，已有模型保留原设置。','Check the models to keep. Only new models get presets. Existing models keep their settings.'),
        footer:h(R.Fragment, null, h(ui.Button, {variant:'outline',onClick:cancel}, t('取消','Cancel')),
          h(ui.Button, {variant:'outline',disabled:empties,title:empties?t('请至少保留一个模型。','Keep at least one model checked.'):undefined,onClick:accept}, t('更新列表','Update list')))},
        presetPicker,
        h('div', {className:ms('candidateToolbar')}, h('input', {className:ms('input','candidateSearch'), type:'search', value:picker.query, placeholder:search, 'aria-label':search,
          onChange:e=>setPicker({...picker,query:e.target.value})}), h(ui.Button, {variant:'ghost',size:'sm',disabled:!visible.length,onClick:()=>choose(visible,!all)}, all?t('取消全选','Deselect all'):t('全选','Select all'))),
        !visible.length ? h('p',{role:'status',className:ms('candidateEmpty')},workflows?t('没有匹配的工作流。','No matching workflows.'):t('没有匹配的模型。','No matching models.')) :
          h('ul',{className:ms('candidateList')},...visible.map(c=>h('li',{key:c.id,className:ms('candidate')},h('label',{className:ms('candidateLabel')},
            h('input',{type:'checkbox',checked:state.checked(c.id),onChange:e=>choose([c],e.target.checked)}),
            h('span',{className:ms('candidateId'),title:workflows?c.name||c.id:c.id},workflows?(c.path||c.name):c.id))))));
    }
    const rowKeys = new WeakMap();
    const autofocusRows = new WeakSet();
    const rowKey = row => { if (!rowKeys.has(row)) rowKeys.set(row, crypto.randomUUID()); return rowKeys.get(row); };
    // Preserve the expanded row and focus across a fresh snapshot. Draft rows
    // keep their own keys while their IDs are being typed or reordered.
    function inheritRowKeys(previous, snapshot) {
      const providers=new Map(previous?.connections.map(c=>[c.id,c.models]));
      for(const c of snapshot.connections){
        const models=providers.get(c.id);
        if(!models)continue;
        const keys=new Map(models.map(row=>[row.id.trim(),rowKeys.get(row)]));
        for(const row of c.models)if(keys.get(row.id))rowKeys.set(row,keys.get(row.id));
      }
      return snapshot;
    }
    const modelIdError = (row, rows) => !row.id.trim() ? t('请输入模型 ID。','Enter a model ID.') : rows.some(other=>other!==row && other.id.trim()===row.id.trim()) ? t('模型 ID 已存在。','This model ID is already listed.') : '';
    // @include media-settings.js
    const levelsOf = item => item.resolutions ?? [1024];
    function levelError(levels, index) {
      const value = Number(levels[index]);
      if (!/^\d+$/.test(String(levels[index])) || !Number.isSafeInteger(value) || value < 1) {
        return t('请输入正整数。','Enter a positive whole number.');
      }
      return levels.some((other,i)=>i!==index && Number(other)===value)
        ? t('此尺寸已存在。','This size is already listed.') : '';
    }
    function resolutionEditor(item, update, position, sizeAllowed) {
      const levels = levelsOf(item);
      const nextPreset = [1024,2048,4096].find(size => !levels.some(value => Number(value) === size)) ?? '';
      const enabled = sizeAllowed && item.resolutionEnabled !== false;
      const label = t('分辨率','Resolution');
      const shortEdge = t('短边（像素）','Short edge (px)');
      const help = sizeAllowed
        ? t('在输入框旁选的分辨率是默认值，模型可在每次生成时另选分辨率。关闭后使用第一个档位（新建时为 1024 像素）。',
            'The resolution you pick next to the message box is the default. The model can choose a different resolution for each generation. With this off, the first preset is used (1024 px for new entries).')
        : t('此工作流使用图内保存的尺寸。','This workflow uses the dimensions saved in its graph.');
      return h('div',{className:ms('modelReasoning'),role:'group','aria-label':label+' '+position},
        h('div',{className:ms('modelReasoningHead')},h('span',{className:ms('modelFieldLabel','modelReasoningLabel')},label,
          h(ui.Tooltip,{label:help,side:'right',delayMs:0,focusDelayMs:0,portal:true,openOnClick:true},h('button',{type:'button',className:ms('helpButton'),'aria-label':help},'?'))),
          h(ui.Switch,{label:label+' '+position,checked:enabled,disabled:!sizeAllowed,onChange:resolutionEnabled=>update({resolutionEnabled})})),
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
    function modelRow(item, update, remove, apiModel, rows, reorder, editor, media) {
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
      const rawWorkflow = !apiModel && (item.format === 'api' || !item.path);
      const promptAllowed = apiModel || !rawWorkflow || Boolean(item.bindings?.prompt);
      const imageAllowed = apiModel || Boolean(item.bindings?.images?.length);
      const {width,height,ratio,megapixels,ratioValues} = item.bindings ?? {};
      const sizeAllowed = !rawWorkflow || Boolean((width && height) || (ratio && megapixels && ratioValues));
      function input(label, value, attrs) {
        return h('input',{className:ms('input'),type:'text',value,placeholder:label,'aria-label':label+' '+position,...attrs});
      }
      const idLabel=apiModel?t('模型 ID','Model ID'):t('工作流','Workflow');
      const id=apiModel?item.id:item.path||item.name;
      const name=t('显示名称','Display name');
      const options=t('模型选项','Model options');
      const alias=item.name===id?'':item.name||'';
      const hint=t('请求使用原始模型 ID。显示名称可自行修改。','Requests use the model ID. You can edit the display name.');
      const invalid=idError||(apiModel?profileError(item):levelsOf(item).some((_,i)=>levelError(levelsOf(item),i)));
      return h('div',{key,className:ms('modelEntry'),'data-row-key':key,'data-invalid':!!invalid||undefined,'data-dragging':editor.dragging===key||undefined,
        draggable:!expanded||undefined,
        onDragStart:expanded?undefined:e=>{e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('application/x-imagen-model-order',String(position));editor.start(key);editor.preview.start(e,e.currentTarget);},
        onDragEnd:()=>{editor.preview.clear();editor.end();},
        'data-drop-target':editor.target?.id===key?editor.target.side:undefined,
        onDragOver:e=>{if(canDrop){e.preventDefault();e.dataTransfer.dropEffect='move';editor.over({id:key,side:half(e)});}},
        onDragLeave:e=>{if(!e.currentTarget.contains(e.relatedTarget)&&editor.target?.id===key)editor.over(null);},
        onDrop:e=>{if(!canDrop)return;e.preventDefault();const from=rows.findIndex(r=>(apiModel?rowKey(r):r.id)===editor.dragging);move(from,index+(half(e)==='after'?1:0)-(from<index?1:0));editor.end();}},
        !expanded&&h('span',{className:ms('modelGrip'),'aria-hidden':true},h(ui.IconDragDotsFillRegular||ui.IconDragHandleOutlineRegular,{size:14})),
        h('div',{className:ms('modelRow'),'data-expanded':expanded||undefined},
          expanded?h(R.Fragment,null,
            h('label',{className:ms('modelField')},h('span',{className:ms('modelFieldLabel')},idLabel),
              input(idLabel,id,{readOnly:!apiModel,autoFocus:autofocusRows.has(item),onChange:apiModel?e=>update({id:e.target.value}):undefined,'aria-invalid':!!idError,'aria-describedby':idError?`imn-id-${key}`:undefined}),
              idError&&h('small',{id:`imn-id-${key}`,className:ms('error')},idError)),
            h('label',{className:ms('modelField','modelName')},h('span',{className:ms('modelFieldLabel')},name),
              input(name,item.name??(apiModel?defaultModelName(id):''),{readOnly:!apiModel,onChange:e=>update({name:e.target.value})})))
          :h('div',{className:ms('modelSummary'),onClick:()=>editor.toggle(key)},
            h('span',{className:ms('modelSummaryId'),title:id,'data-unnamed':!id||undefined},id||idLabel),
            alias&&h('span',{className:ms('modelSummaryName'),title:alias},alias)),
          h('button',{type:'button',className:ms('iconButton'),'aria-label':options+' '+position,'aria-expanded':expanded,title:options,
            'aria-keyshortcuts':expanded?undefined:'ArrowUp ArrowDown','aria-description':expanded?undefined:reorderHelp,
            onKeyDown:e=>{if(!expanded&&(e.key==='ArrowUp'||e.key==='ArrowDown')){e.preventDefault();e.stopPropagation();move(index,index+(e.key==='ArrowUp'?-1:1));}},
            onClick:e=>{e.currentTarget.focus();editor.toggle(key);}},h(expanded?ui.IconChevronDownOutlineRegular:ui.IconChevronRightOutlineRegular,{size:14})),
          h('button',{type:'button',className:ms('iconButton','iconButtonDanger'),'aria-label':t('删除模型','Delete model')+' '+position,title:t('删除模型','Delete model'),onClick:remove},h(ui.IconTrashOutlineRegular,{size:14})),
          expanded&&apiModel&&h('p',{className:ms('modelHint')},hint),
          expanded && (apiModel?mediaEditor(item,update,position,media):h('div',{className:ms('modelAdvanced')},h('div',{className:ms('modelTypes')},h('fieldset',{'aria-label':t('输入类型','Input types')+' '+position},
            h('legend',{className:ms('modelFieldLabel')},t('输入类型','Input types')),h('div',{className:ms('modelInputChoices')},
              h(ui.Checkbox,{label:t('文本','Text'),checked:promptAllowed&&item.supportsPrompt!==false,disabled:true}),h(ui.Checkbox,{label:t('图片','Image'),checked:imageAllowed&&(item.supportsImages??!apiModel),disabled:!imageAllowed,onChange:supportsImages=>update({supportsImages})})))),resolutionEditor(item,update,position,sizeAllowed)))));
    }
    // Adapted from DSH ApiKeyInput, apiKeyFailure and EditorFooter (MIT).
    function keyFailure({apiKey:raw='',hasKey}) {
      if (!raw) return '';
      const value=raw.trim();
      if (!value) return hasKey ? t('请输入 API 密钥；留空则保持已存储的密钥。','Enter the API key, or leave the field empty to keep the stored one.')
        : t('请输入 API 密钥；若该提供商以其他方式鉴权，可以留空。','Enter the API key, or leave the field empty if this provider authenticates another way.');
      if (!/^[\x21-\x7e]+$/.test(value) || /^[A-Z][A-Z0-9_]*=[^=]/.test(value) || /^(["'`]).*\1$/.test(value)) {
        return t('该 API 密钥格式错误，请检查。','This API key is not in a valid format. Please check it.');
      }
      return '';
    }
    function useApiKeyInput(c,update,disabled,error) {
      const [mode,setMode]=R.useState('readOnly'),[revealedValue,reveal]=R.useState();
      const saved=c.hasKey&&!c.clearKey, value=c.apiKey??'', label=t('API 密钥','API key');
      const canReveal=!!value&&!disabled, revealed=canReveal&&revealedValue===value;
      const settles=saved&&!error;
      const leave=next=>{reveal(undefined);setMode(next);};
      function action(title,icon,clear=false) {
        return h(ui.Tooltip,{label:title,side:'top',portal:true},h('button',{
          type:'button',className:clear?ms('iconButton','iconButtonDanger'):ms('iconButton'),'aria-label':title,
          disabled,autoFocus:!clear&&mode==='returned',onClick:()=>{setMode('editing');if(clear)update({apiKey:'',clearKey:true});}
        },h(icon,{size:14})));
      }
      const eye='M1.5 8C2.9 5.25 5.25 3.5 8 3.5C10.75 3.5 13.1 5.25 14.5 8C13.1 10.75 10.75 12.5 8 12.5C5.25 12.5 2.9 10.75 1.5 8Z';
      return h('div',{className:ms('field')},h('span',{className:ms('fieldLabel')},label),
        saved&&mode!=='editing' ? h('div',{className:ms('keyDisplay')},
          h('span',{className:ms('keyDisplayValue')},value?'•'.repeat(Array.from(value.trim()).length):c.keyPreview||'••••••••'),
          action(t('更换 API 密钥','Replace API key'),ui.IconEditOutlineRegular),
          c.keyWritable!==false&&action(t('清除 API 密钥','Clear API key'),ui.IconTrashOutlineRegular,true)) :
        h('div',{className:ms('keyInput'),onBlur:e=>{
          if(settles&&!e.currentTarget.contains(e.relatedTarget)&&document.hasFocus())leave('readOnly');
        }},h('input',{className:canReveal?ms('input','keyInputFilled'):ms('input'),type:revealed?'text':'password',disabled,
          'aria-label':label,'aria-invalid':!!error,autoFocus:mode==='editing',autoComplete:'new-password',value,
          placeholder:saved?t('输入新的 API 密钥','Enter a new API key'):t('输入 API 密钥','Enter your API key'),
          onChange:e=>{reveal(undefined);update({apiKey:e.target.value,clearKey:false});},
          onKeyDown:e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing&&settles){e.preventDefault();leave('returned');}}}),
          canReveal&&h('button',{type:'button',className:ms('keyToggle'),'aria-label':revealed?t('隐藏密钥','Hide secret'):t('显示密钥','Show secret'),
            'aria-pressed':revealed,onMouseDown:e=>e.preventDefault(),onClick:()=>reveal(revealed?undefined:value)},
            h('svg',{viewBox:'0 0 16 16',width:16,height:16,fill:'none',stroke:'currentColor',strokeWidth:1.3,strokeLinecap:'round','aria-hidden':true},
              h('path',{d:eye+(revealed?'M2.5 2.5L13.5 13.5':'M10 8C10 9.1 9.1 10 8 10C6.9 10 6 9.1 6 8C6 6.9 6.9 6 8 6C9.1 6 10 6.9 10 8Z')})))),
        error&&h('p',{className:ms('error')},error));
    }
    function editorFooter({saving,creating,blocked,cancel,submit,note,hint,dirty}) {
      const label=creating ? saving?t('创建中…','Creating…'):t('创建提供商','Create provider')
        : saving?t('保存中…','Applying…'):t('保存','Apply');
      return h('div',{className:ms('editorFooter','editorFooterSticky')},
        h('div',{className:ms('editorNotes')},note?h('p',{className:ms('error'),role:'alert'},note):hint&&h('p',{className:ms('notice')},hint),
          dirty&&!saving&&!note&&h('p',{role:'status',className:ms('notice')},creating?t('尚未保存。请创建提供商以保留修改。','Unsaved changes. Create the provider to keep them.'):t('尚未保存。请点击「保存」以保留修改。','Unsaved changes. Select Apply to keep them.'))),
        h('div',{className:ms('editorActions')},button(t('取消','Cancel'),cancel,saving,ms('secondaryButton')),
          button(label,submit,!!(saving||blocked),ms('primaryButton'))));
    }
    function focusInvalid(event,editor,key) {
      if(key&&!editor.expanded.includes(key))editor.toggle(key);
      const card=event?.currentTarget.closest('.imn-editor');
      if(card)requestAnimationFrame(()=>card.querySelector('[aria-invalid="true"]')?.focus());
    }
    function origin(url){
      try {
        const u=new URL(url);
        return ['http:','https:'].includes(u.protocol)&&!u.username&&!u.password&&!u.search&&!u.hash?u.origin:'';
      } catch {return '';}
    }
    function Connection({c,update,remove,editing,toggle,original,revision,actions={},notice,presets=[],savePresets,connections=[]}){
      const [advanced,setAdvanced]=R.useState(!c.url||!!c.keyNeedsApproval),[modelsOpen,setModelsOpen]=R.useState(true);
      const [catalog,setCatalog]=R.useState(null),[busy,work]=R.useState(false),[err,fail]=R.useState('');
      const [checkedUrl,checkUrl]=R.useState(false);
      const [dialog,openDialog]=R.useState(null);
      const protocol=c.protocol||'openai', auth=c.auth||'bearer';
      const editor=useRowEditor(),error=keyFailure(c);
      const keyInput=useApiKeyInput(c,update,actions.saving||c.keyWritable===false,error);
      const reuse=!!c.hasKey&&!c.clearKey&&!c.apiKey;
      const target=origin(c.url);
      const redirect=reuse&&target&&(c.keyNeedsApproval||target!==origin(original?.url??c.url));
      const hint=redirect?t(`获取模型或保存后，Imagen 将使用已存密钥访问 ${target}。`,`Fetching models or applying will use the saved key at ${target}.`):'';
      const urlError=checkedUrl&&!target?t('请输入不含凭据、查询参数和片段的 HTTP 或 HTTPS 地址。','Enter an HTTP(S) base URL without credentials, query or fragment.'):'';
      async function discover(){
        if(error||c.clearKey||actions.blocked||!target)return;
        work(true);fail('');try{
          const data=await request('models',post({id:c.id,url:c.url,protocol,auth,configRevision:revision,useSavedKey:reuse,...c.apiKey?{apiKey:c.apiKey.trim()}:{}}));
          const candidates=data.models.map(id=>({id,record:data.catalog?.[id]}));
          if(candidates.length)setCatalog({...makePicker(candidates),url:c.url,protocol,auth,revision});
          else fail(t('提供商没有返回模型。可手动添加。','The provider listed no models. Add them by hand.'));
        }catch(e){fail(e.message);}finally{work(false);}
      }
      function addModel() {
        const row = newModel('',protocol);
        prefillRows.add(row);
        autofocusRows.add(row);
        editor.toggle(rowKey(row));
        update({models:[...c.models,row]});
      }
      function editModel(row, patch) {
        const next = editMediaModel(row,patch,protocol);
        update({models:c.models.map(model=>model===row?next:model)});
      }
      const media={c,protocol,presets,connections,savePresets,dialog,openDialog,update};
      const proposed=catalog?pickerState(catalog,c.models,({id,record})=>newModel(id,protocol,chosenPreset(media,catalog.preset),record)):null;
      const uploads=t('允许上传素材并生成公网链接','Allow uploads to public URLs');
      const uploadHelp=t('仅在接口要求时，把本地素材上传到此服务商。任何拿到链接的人都可能查看素材。更改地址后需重新开启。','Upload local media to this provider only when required. Anyone with the link may view it. Changing the URL resets this permission.');
      const fold=(label,open,change)=>h('button',{type:'button',className:ms('foldToggle'),'aria-expanded':open,onClick:()=>change(!open)},label,h(open?ui.IconChevronDownOutlineRegular:ui.IconChevronRightOutlineRegular,{size:14}));
      function submit(event){
        if(error)return focusInvalid(event,editor);
        if(actions.invalid){setModelsOpen(true);return focusInvalid(event,editor,rowKey(actions.invalid));}
        if(!target){setAdvanced(true);checkUrl(true);return focusInvalid(event,editor);}
        return actions.submit();
      }
      return h('li',{className:'imn-card','data-open':editing||undefined},providerHeader({name:original?.name||c.name||t('新连接','New connection'),custom:true,credential:c.hasKey,pendingApproval:c.keyNeedsApproval,editing,toggle,remove,notice}),
        editing&&h('div',{className:'imn-editor','data-footer-note':!!(actions.note||hint||actions.dirty)||undefined},
          keyInput,
          c.clearKey&&h('p',{className:ms('notice')},t('保存以清除已保存的 API 密钥。','Apply to clear the saved API key.')),
          h('section',{className:ms('modelCatalog')},h('div',{className:ms('modelListHead')},fold(t('模型','Models'),modelsOpen,setModelsOpen),
            button(busy?t('正在获取…','Asking the provider…'):t('获取可用模型','Fetch available models'),discover,!!(busy||!target||error||c.clearKey||actions.blocked),ms('linkButton'))),
            catalog&&catalog.url===c.url&&catalog.protocol===protocol&&catalog.auth===auth&&catalog.revision===revision&&discoveryDialog(catalog,setCatalog,proposed,false,()=>{update({models:proposed.rows});setCatalog(null);setModelsOpen(true);},
              presetSelect(media,t('新增模型的预设','Preset for new models'),catalog.preset,preset=>setCatalog({...catalog,preset}),t('按型号和默认协议预填','Use model ID and default protocol'))),
            err&&h('p',{role:'alert',className:ms('error')},err),
            modelsOpen&&h(R.Fragment,null,
              c.models.length?h('div',{className:ms('modelList')},...c.models.map(m=>modelRow(m,p=>editModel(m,p),()=>update({models:c.models.filter(row=>row!==m)}),true,c.models,models=>update({models}),editor,media))):h('p',{className:ms('modelEmpty')},t('尚未添加模型。','No models added.')),
              h('div',{className:ms('modelListHead')},
                h('button',{type:'button',className:ms('addModelButton'),onClick:addModel},t('添加模型','Add model'),h(ui.IconPlusOutlineRegular,{size:14})),
                h('div',{className:'imn-inline'},
                  c.models.length>0&&button(t('批量应用预设','Apply preset to models'),()=>openDialog({kind:'batch',selected:[]}),false,ms('linkButton')),
                  button(t('管理预设','Manage presets'),()=>openDialog({kind:'manage',json:''}),false,ms('linkButton')))),
              dialog&&presetDialog(media))),
          h('section',{className:ms('modelCatalog')},h('div',{className:ms('modelListHead')},fold(t('高级设置','Advanced settings'),advanced,setAdvanced)),
            advanced&&h(R.Fragment,null,field(t('提供商显示名称','Provider display name'),c.name,name=>update({name})),
              field(t('API 基础地址（按服务商要求填写 /v1）','API base URL (include /v1 if required)'),c.url,url=>update({url,...c.allowPublicUploads&&url!==c.url&&{allowPublicUploads:false}}),{placeholder:'https://api.example.com/v1','aria-invalid':!!urlError}),
              urlError&&h('p',{className:ms('error')},urlError),
              h('div',{className:ms('mediaGrid')},
                mediaSelect(t('默认协议','Default protocol'),protocol,protocolOptions,protocol=>update({protocol})),
                mediaSelect(t('鉴权方式','Authentication'),auth,authOptions,auth=>update({auth}))),
              h('div',{className:ms('modelReasoningHead')},h('span',{className:ms('modelFieldLabel','modelReasoningLabel')},uploads,mediaHelp(uploadHelp)),
                h(ui.Switch,{label:uploads,checked:!!c.allowPublicUploads,disabled:!target,onChange:allowPublicUploads=>update({allowPublicUploads})})))),
          editorFooter({...actions,submit,hint})));
    }
    function Settings(){
      const [editing,setEditing]=R.useState('');
      const [switchTo,confirmSwitch]=R.useState(null);
      const [creating,setCreating]=R.useState(false),[deleting,setDeleting]=R.useState(null),[savedId,announce]=R.useState('');
      const [saving,setSaving]=R.useState(false);
      const editor=useRowEditor();
      const [latest,publish]=R.useState(null),[draft,setDraft]=R.useState(null),[catalog,discoveries]=R.useState(null);
      const [busy,work]=R.useState(false),[msg,notify]=R.useState('');
      const sync=R.useRef({version:0,saving:false,pending:false});
      function accept(snapshot) {
        const previous=sync.current.latest;
        if(previous && previous.configRevision===snapshot.configRevision)return;
        announce('');
        sync.current.latest=inheritRowKeys(previous,snapshot);
        publish(snapshot);
      }
      async function refresh(){
        const state=sync.current;
        if(state.saving){state.pending=true;return;}
        const version=++state.version;
        try {
          const snapshot=await request('config');
          if(version===state.version)accept(snapshot);
        } catch(error){if(version===state.version)notify(error.message);}
      }
      R.useEffect(()=>{
        const events=typeof EventSource==='function'?new EventSource(base+'config-events'):null;
        if(events) events.onopen=events.onmessage=refresh;
        void refresh();
        return ()=>{
          sync.current.version++;
          sync.current.pending=false;
          if(events){events.onopen=events.onmessage=null;events.close();}
        };
      },[]);
      const cfg=draft??latest;
      if(!cfg)return h('p',{role:'status'},msg||t('正在读取配置…','Loading settings…'));
      const conflict=draft && draft.configRevision!==latest.configRevision;
      const folder=cfg.folderInput??cfg.workflowFolder??'';
      const set=change=>{notify('');setDraft(current=>change(current??latest));};
      const update=(key,value)=>set(c=>({...c,[key]:value}));
      const patch=(key,id,value)=>set(c=>({...c,[key]:patchRow(c[key],id,value)}));
      const drop=(key,id)=>set(c=>({...c,[key]:c[key].filter(row=>row.id!==id)}));
      async function discover(){
        work(true);notify('');try{
          const target=folder.trim();const {workflows}=await request('workflows',post({folder:target}));
          discoveries({...makePicker(workflows),target,revision:cfg.configRevision});
        }catch(e){notify(e.message);}finally{work(false);}
      }
      const flowDraft=catalog?pickerState(catalog,cfg.workflows.filter(w=>!w.path||catalog.target===cfg.workflowFolder),entry=>({...entry,resolutions:[1024],resolutionEnabled:entry.format!=='api'})):[];
      function acceptFlow(){
        set(c=>({...c,workflowFolder:catalog.target,folderInput:catalog.target,workflows:flowDraft.rows}));discoveries(null);
      }
      const flows=editing==='@workflows';
      const active=cfg.connections.find(c=>c.id===editing);
      const invalidRow = (flows?cfg.workflows:active?.models??[]).find(row=>{
        if(!flows)return modelIdError(row,active.models)||profileError(row);
        const levels = levelsOf(row);
        return !levels.length || levels.some((_,i)=>levelError(levels,i));
      });
      const folderChanged=folder.trim()!==(cfg.workflowFolder||'');
      const blocked=!!conflict||(flows&&folderChanged&&cfg.workflows.some(w=>w.path));
      const numericRow = row => row.resolutions ? {...row,resolutions:row.resolutions.map(Number)} : row;
      function open(id=''){
        setDraft(null);discoveries(null);setCreating(false);setEditing(id);notify('');announce('');setDeleting(null);confirmSwitch(null);
      }
      function switchEditor(id){
        if(draft)return confirmSwitch(id);
        return id?open(id):addConnection();
      }
      async function save(remove=false){
        const state=sync.current;
        if(state.saving||busy||conflict||(!remove&&(blocked||invalidRow||active&&keyFailure(active))))return;
        if(remove&&deleting.revision!==latest.configRevision)return;
        notify('');setSaving(true);
        state.saving=true;
        state.version++;
        try{
          // Deletion commits against the saved snapshot, never against an open draft.
          const clean={...latest};
          if(!remove&&cfg.mediaPresets)clean.mediaPresets=cfg.mediaPresets;
          if(!remove&&flows){clean.workflowFolder=folder.trim();clean.workflows=cfg.workflows.map(numericRow);}
          const rows=remove?latest.connections.filter(row=>row.id!==deleting.id):cfg.connections;
          clean.connections=rows.map(({hasKey,keyPreview,keyWritable,keyNeedsApproval,apiKey,clearKey,...c})=>({
            ...c,models:c.models.map(row=>({...serializeModel(row),id:row.id.trim()})),
            ...(!remove&&c.id===editing&&(apiKey?{apiKey:apiKey.trim()}:clearKey?{clearKey:true}:keyNeedsApproval?{useSavedKey:true}:{}))
          }));
          const saved=await request('config',post(clean));
          state.latest=inheritRowKeys(cfg,{...saved,connections:saved.connections.map(({apiKey,clearKey,useSavedKey,...c})=>c)});
          publish(state.latest);open();
          if(!remove)announce(editing);
          for(const listener of selectionListeners)void listener();
        }catch(e){
          if(e.status===409)state.pending=true;
          notify(e.message);
        }finally{
          setSaving(false);state.saving=false;
          if(state.pending){state.pending=false;void refresh();}
        }
      }
      function addConnection(){
        const id=crypto.randomUUID();
        open(id);setCreating(true);
        setDraft({...latest,connections:[...latest.connections,{id,name:'',url:'',protocol:'openai',auth:'bearer',models:[]}]});
      }
      const actions={saving,creating,blocked,dirty:!!draft,cancel:()=>open(),invalid:invalidRow,submit:()=>save(),
        note:conflict?t('配置已更新，请在页首处理草稿。','Settings changed. Review your draft at the top of the page.'):deleting?'':msg};
      const savedNotice=(id,name)=>savedId===id?t(`已保存 ${name}。`,`Saved ${name}.`):'';
      const closeDelete=()=>{if(!saving){setDeleting(null);notify('');}};
      const staleDelete=deleting&&deleting.revision!==latest.configRevision;
      return h('section',{className:'imn imn-settings'},sheet(),h('fieldset',{disabled:busy||saving},
        h('h3',null,t('模型','Models')),
        h('p',{className:'imn-intro'},t('管理图片和视频模型的能力与默认值，以及 ComfyUI 工作流。','Manage image and video models, their capabilities and defaults, and ComfyUI workflows.')),
        conflict&&h('div',{className:'imn-inline',role:'alert'},
          h('span',null,t('配置已在别处更新。当前保留了你的草稿，请先复制需要保留的内容。','Settings changed elsewhere. Copy any edits you want to keep before reloading.')),
          button(t('放弃草稿并重新加载','Discard draft and reload'),()=>open())),
        h('ul',{className:'imn-providers'},
          ...cfg.connections.map(c=>{
            const original=latest.connections.find(row=>row.id===c.id),editingRow=editing===c.id;
            return h(Connection,{key:c.id+':'+editingRow,c,original,revision:cfg.configRevision,editing:editingRow,actions,connections:cfg.connections,presets:cfg.mediaPresets,savePresets:value=>update('mediaPresets',value),
              notice:savedNotice(c.id,c.name||c.id),toggle:()=>switchEditor(c.id),update:p=>patch('connections',c.id,p),
              remove:original&&!conflict&&(!draft||editingRow)?()=>{notify('');setDeleting({id:c.id,name:original.name||c.id,revision:cfg.configRevision});}:undefined});
          }),
          h('li',{className:'imn-card','data-open':flows||undefined},providerHeader({name:'ComfyUI',editing:flows,toggle:()=>switchEditor('@workflows'),notice:savedNotice('@workflows','ComfyUI')}),
            flows&&h('div',{className:'imn-editor','data-footer-note':!!(actions.note||actions.dirty)||undefined},field(t('ComfyUI 安装目录或工作流目录','ComfyUI installation or workflow folder'),folder,value=>update('folderInput',value)),
              folderChanged&&cfg.workflows.some(w=>w.path)&&h('small',null,t('获取新目录将替换原目录的工作流选择。','Fetching a new folder replaces workflow selections from the previous folder.')),
              h('section',{className:ms('modelCatalog')},h('div',{className:ms('modelListHead')},h('span',{className:ms('modelCatalogTitle')},t('工作流','Workflows')),button(t('获取工作流','Fetch workflows'),discover,busy||!folder.trim(),ms('linkButton'))),
                catalog?.revision===cfg.configRevision&&discoveryDialog(catalog,discoveries,flowDraft,true,acceptFlow),
                h('div',{className:ms('modelList')},...cfg.workflows.map(w=>modelRow(w,p=>patch('workflows',w.id,p),()=>drop('workflows',w.id),false,cfg.workflows,rows=>update('workflows',rows),editor)))),
              editorFooter({...actions,submit:event=>invalidRow?focusInvalid(event,editor,invalidRow.id):save()})))),
        !creating&&button(t('添加提供商','Add provider'),()=>switchEditor(''),false,'imn-add-provider'),
        !editing&&!deleting&&msg&&h('p',{role:'alert',className:ms('error')},msg)),
        switchTo!==null&&h(ui.Modal,{open:true,onClose:()=>confirmSwitch(null),closeLabel:t('关闭','Close'),title:t('放弃未保存的修改？','Discard unsaved changes?'),
          description:t('切换后，当前修改和预设草稿都会丢失。若要保留，请返回并保存。','Switching discards this draft, including preset changes. Return and save first to keep it.'),
          footer:h(R.Fragment,null,h(ui.Button,{variant:'outline',onClick:()=>confirmSwitch(null)},t('继续编辑','Keep editing')),
            h(ui.Button,{onClick:()=>switchTo?open(switchTo):addConnection()},t('放弃并切换','Discard and switch')))}),
        deleting&&h(ui.Modal,{open:true,onClose:closeDelete,closeLabel:t('关闭','Close'),title:t(`删除 ${deleting.name}？`,`Delete ${deleting.name}?`),
          description:t(`删除 ${deleting.name} 会移除其配置和存储的 API 密钥。`,`Deleting ${deleting.name} removes its configuration and stored API key.`),
          footer:h(R.Fragment,null,h(ui.Button,{variant:'outline',disabled:saving,onClick:closeDelete},t('取消','Cancel')),
            h(ui.Button,{disabled:saving||staleDelete,onClick:()=>save(true)},t('删除 ','Delete ')+deleting.name))},
          (msg||staleDelete)&&h('p',{role:'alert',className:ms('error')},staleDelete?t('配置已更新，请关闭后重试。','Settings changed. Close and try again.'):msg)));
    }
    // @include tool-views.js
    const {GenerateView,TaskView} = createImagenToolViews({R,t,glyph,base,request,post,query,sheet});
    const slot=(name,props,view)=>ctx.slots.inject(name,()=>ctx.slots.register({name,...props},view));
    slot('conversation.input.right',{id:'imagen',order:120,inject:sessionId=>({sessionId})},Composer);
    slot('plugins.bundle.config',{key:pkg,id:'imagen-settings'},Settings);
    slot('tool.call.toolview',{key:'imagen_generate',inject:sessionId=>({sessionId})},GenerateView);
    slot('tool.call.toolview',{key:'imagen_task',inject:sessionId=>({sessionId})},TaskView);
  }};
}});
