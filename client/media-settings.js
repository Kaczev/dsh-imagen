// Included in the settings factory. Presets are snapshots, never references to a
// connection: copying one must not change its source or carry authentication.
const protocolOptions=[['openai','OpenAI Images'],['gemini','Gemini'],['grok-image','Grok Images'],['grok-video','Grok Videos']];
const authOptions=[['bearer','Bearer'],['google','x-goog-api-key']];
const prefillRows=new WeakSet();
const mediaProfile=(row,protocol)=>row.capabilities ? {protocol:row.protocol||protocol,capabilities:row.capabilities,defaults:row.defaults||{}} : resolveProfile(row,protocol);
function defaultModelName(id) {
  return id.trim().replace(/[-_\s]+/g,'-').replace(/(^|[-/:])([a-z][a-z0-9]*)/gi,(_,sep,word)=>
    sep+(word.toLowerCase()==='gpt'?'GPT':word[0].toUpperCase()+word.slice(1).toLowerCase()));
}
function newModel(id,protocol,preset) {
  return {id,name:defaultModelName(id),...(preset||profileFor(id.trim(),protocol))};
}
const pickerVisible=(row,tiers)=>row.showResolution??row.resolutionEnabled??(tiers?.length>1);
function editMediaModel(row,patch,protocol) {
  const prefill=prefillRows.has(row)&&!Object.keys(patch).some(key=>key!=='id'&&key!=='name');
  const next={...row,...patch};
  if('id' in patch&&!('name' in patch)&&(row.name==null||row.name===defaultModelName(row.id)))next.name=defaultModelName(next.id);
  if(prefill){
    if('id' in patch)Object.assign(next,profileFor(patch.id.trim(),protocol));
    prefillRows.add(next);
  }
  rowKeys.set(next,rowKey(row));
  return next;
}
function serializeModel(row){
  if(!row.capabilities)return row;
  const {protocol,capabilities,defaults}=normalizeProfile(row);
  return {...row,protocol,capabilities,defaults,showResolution:pickerVisible(row,capabilities.resolutions),
    outputTypes:capabilities.outputTypes,supportsImages:capabilities.maxImages>0,resolutions:capabilities.resolutions,
    ratios:capabilities.ratios??[],resolutionEnabled:Boolean(capabilities.resolutions?.length||capabilities.customSize)};
}
function profileError(row){
  if(!row.capabilities)return '';
  try {normalizeProfile(row);return '';}
  catch(error){return profileMessage(error.message);}
}
function profileMessage(message){
  const descriptions={
    'Invalid media protocol or capabilities.':'请检查协议和模型能力。',
    'Invalid aspect ratio.':'宽高比应为两个正数，中间用英文冒号分隔。',
    'Expected a pixel count or WIDTHxHEIGHT.':'分辨率应为短边像素数或宽x高。',
    'Select at least one output type.':'请至少选择一种输出类型。',
    'Invalid image count limit.':'请检查图片输入和输出上限。',
    'Transparent backgrounds require PNG or WebP.':'透明背景需要 PNG 或 WebP，请更改默认格式或背景。',
    'Default resolution and aspect ratio conflict.':'默认尺寸与宽高比冲突，请检查分辨率。',
    'Invalid media duration or frame range.':'请检查时长、帧数和帧间隔的上下限。',
    'Reference resolutions must be supported video resolutions.':'参考图模式的分辨率必须包含在视频分辨率选项中。',
    'SVG layering requires image input.':'SVG 分层需要开启图片输入。'
  };
  const translated=descriptions[message]||message
    .replace(/^Expected distinct (\w+) options\.$/,'请为 $1 设置不重复的选项，最多 128 项。')
    .replace(/^Invalid (\w+) option\.$/,'请检查 $1 的选项格式。')
    .replace(/^Unsupported (\w+) option: (.+)\.$/,'$1 不支持选项 $2。')
    .replace(/^Invalid capability: (\w+)\.$/,'请检查能力设置：$1。')
    .replace(/^Invalid default for (\w+)\.$/,'请为 $1 重新选择有效的默认值。');
  return t(translated,message);
}
function mediaSelect(label,value,options,change,props={}) {
  return h('label',{className:ms('modelField'),key:label},h('span',{className:ms('modelFieldLabel')},label),
    h('select',{className:ms('input','selectInput'),value:value??'','aria-label':label,onChange:e=>change(e.target.value),...props},
      ...options.map(([key,name])=>h('option',{key,value:key},name))));
}
function presetSources({presets,connections}) {
  const labels={basic:t('通用图片','Basic image'),gpt:'GPT Image · Flare / Sunburst',gemini:'Gemini · Nano Banana 3',grok:'Grok Imagine Image 2.0',quality:'Grok Imagine Image Quality',video:'Grok Imagine Video 1.5'};
  const entries=Object.entries(PROFILES).map(([id,profile])=>[id,labels[id]||id,profile]);
  for(const preset of presets)entries.push(['preset:'+preset.name,t('预设 · ','Preset · ')+preset.name,preset]);
  for(const connection of connections){
    for(const model of connection.models){
      if(model.id.trim()&&!profileError(model))entries.push(['row:'+rowKey(model),`${connection.name||connection.id} · ${model.id}`,mediaProfile(model,connection.protocol)]);
    }
  }
  return entries;
}
function chosenPreset(media,key){
  if(!key)return;
  const selected=presetSources(media).find(([id])=>id===key);
  return selected&&normalizeProfile(selected[2]);
}
function presetSelect(media,label,key,change,placeholder=t('选择预设或复制其他模型','Select a preset or copy a model')){
  return mediaSelect(label,key,[['',placeholder],...presetSources(media)],value=>{if(value||key)change(value);});
}
function presetDialog(media){
  const {dialog,c,openDialog,update,savePresets,presets}=media;
  const save=dialog.kind==='save', batch=dialog.kind==='batch';
  const change=patch=>openDialog({...dialog,error:'',...patch}), close=()=>openDialog(null);
  const cancel=h(ui.Button,{variant:'outline',onClick:close},t('取消','Cancel'));
  const title=save?t('另存为预设','Save as preset'):batch?t('批量应用预设','Apply preset to models'):t('管理预设','Manage presets');
  function add(records){
    try{
      const names=new Set(presets.map(p=>p.name));
      const incoming=records.map(record=>{
        const name=typeof record?.name==='string'?record.name.trim():'';
        if(!name||!protocolOptions.some(([id])=>id===record.protocol)||!Array.isArray(record.capabilities?.outputTypes))throw Error(t('预设需要名称、协议和模型能力。','A preset needs a name, protocol and capabilities.'));
        if(names.has(name))throw Error(t('预设名称已存在：','Duplicate preset name: ')+name);
        names.add(name);
        return {name,...normalizeProfile(record)};
      });
      if(!incoming.length)throw Error(t('未找到预设。','No presets found.'));
      savePresets([...presets,...incoming]);
      if(save)close();else change({json:'',notice:t(`已导入 ${incoming.length} 个预设。`,`Imported ${incoming.length} presets.`)});
    }catch(error){change({error:profileMessage(error.message)});}
  }
  function importText(){
    let data;
    try{data=JSON.parse(dialog.json);}catch{return change({error:t('请输入有效的 JSON。','Enter valid JSON.')});}
    add(Array.isArray(data)?data:[data]);
  }
  function applyBatch(){
    const profile=chosenPreset(media,dialog.preset);
    if(!profile)return;
    update({models:c.models.map(row=>dialog.selected.includes(rowKey(row))?editMediaModel(row,profile,c.protocol):row)});
    close();
  }
  function exportText(items){
    const profiles=items.map(p=>({name:p.name,...normalizeProfile(p)}));
    change({json:JSON.stringify(profiles,null,2),notice:t('已生成预设 JSON，可复制到其他连接或设备。','Copy the JSON to another connection or device.')});
  }
  const description=batch?t('只替换所选模型的协议、能力和默认值，保留模型 ID 和名称。','Replace the protocol, capabilities and defaults. Model IDs and names stay the same.'):
    save?t('保存这套协议、能力和默认值，供其他模型复用。预设不含地址或密钥。','Reuse this protocol, capabilities and defaults on other models. URLs and keys are excluded.'):
    t('导出后复制下方的 JSON，或粘贴其他预设的 JSON 再导入。保存提供商后生效。','Copy the JSON after exporting, or paste preset JSON below to import it. Apply the provider changes to keep your edits.');
  return h(ui.Modal,{className:ms('fetchDialog'),open:true,onClose:close,closeLabel:t('关闭','Close'),title,description,
    footer:save?h(R.Fragment,null,cancel,h(ui.Button,{disabled:!dialog.name.trim(),onClick:()=>add([{name:dialog.name,...dialog.profile}])},t('添加预设','Add preset'))):
      batch?h(R.Fragment,null,cancel,h(ui.Button,{disabled:!dialog.selected.length||!chosenPreset(media,dialog.preset),onClick:applyBatch},t('应用预设','Apply preset'))):
      h(ui.Button,{variant:'outline',onClick:close},t('完成','Done'))},
    h('div',{className:ms('mediaStack')},
      save&&field(t('预设名称','Preset name'),dialog.name,name=>change({name}),{autoFocus:true}),
      batch&&h(R.Fragment,null,presetSelect(media,t('能力预设','Capability preset'),dialog.preset,preset=>change({preset})),
        h('div',{className:ms('modelListHead')},h('span',{className:ms('modelFieldLabel')},t('应用到','Apply to')),
          button(dialog.selected.length===c.models.length?t('取消全选','Deselect all'):t('全选','Select all'),()=>change({selected:dialog.selected.length===c.models.length?[]:c.models.map(rowKey)}),false,ms('linkButton'))),
        h('ul',{className:ms('candidateList')},...c.models.map((row,index)=>{
          const key=rowKey(row);
          return h('li',{key,className:ms('candidate')},h('label',{className:ms('candidateLabel')},
            h('input',{type:'checkbox',checked:dialog.selected.includes(key),onChange:e=>change({selected:e.target.checked?[...dialog.selected,key]:dialog.selected.filter(k=>k!==key)})}),
            h('span',{className:ms('candidateId'),title:row.id},row.id||'#'+(index+1))));
        }))),
      !save&&!batch&&h(R.Fragment,null,
        presets.length>0&&h('ul',{className:ms('candidateList')},...presets.map(p=>h('li',{key:p.name,className:ms('candidateLabel')},
          h('span',{className:ms('candidateId'),title:p.name},p.name),
          button(t('导出','Export'),()=>exportText([p]),false,ms('linkButton')),
          h('button',{type:'button',className:ms('iconButton','iconButtonDanger'),'aria-label':t('删除预设 ','Delete preset ')+p.name,onClick:()=>{savePresets(presets.filter(v=>v!==p));change({notice:''});}},h(ui.IconTrashOutlineRegular,{size:14}))))),
        h('label',{className:ms('modelField')},h('span',{className:ms('modelFieldLabel')},t('预设 JSON','Preset JSON')),
          h('textarea',{className:ms('input','presetJson'),rows:6,spellCheck:false,value:dialog.json,onChange:e=>change({json:e.target.value,notice:''})})),
        h('div',{className:ms('modelListHead')},button(t('全部导出','Export all'),()=>exportText(presets),!presets.length,ms('secondaryButton')),
          button(t('导入 JSON','Import JSON'),importText,!dialog.json.trim(),ms('secondaryButton'))),
        dialog.notice&&h('p',{role:'status',className:ms('modelHint')},dialog.notice)),
      dialog.error&&h('p',{role:'alert',className:ms('error')},dialog.error)));
}

// Keep separators in a draft while the user is still typing. Only the parsed
// array is part of the model, so raw editing text cannot leak into a preset.
const listDrafts=new WeakMap(), pendingChoice=new WeakMap(), fixedSizeRatio=new WeakMap();
function mediaEditor(row,update,position,media){
  const profile=mediaProfile(row,media.protocol);
  const {protocol,capabilities:c,defaults}=profile;
  const allowed=Object.values(PROFILES).filter(p=>p.protocol===protocol).reduce((out,p)=>({...out,...p.capabilities}),{});
  const error=profileError(row);
  const inputImages=Number(c.maxImages)>0;
  const video=protocol==='grok-video';
  const gif=c.outputTypes.includes('gif');
  const change=patch=>{
    const next=patch.defaults;
    if(next){
      const caps=patch.capabilities??c;
      const previous=fixedSizeRatio.get(defaults);
      if(/^\d+x\d+$/.test(next.resolution??defaultResolution(caps.resolutions))){
        const ratio=next.aspect_ratio??previous;
        if(ratio)fixedSizeRatio.set(next,ratio);
        delete next.aspect_ratio;
      }else if(previous&&caps.ratios?.includes(previous))next.aspect_ratio??=previous;
    }
    update({...profile,...patch});
  };
  const caps=patch=>change({capabilities:{...c,...patch}});
  const fallback=t('服务商默认','Provider default');
  const optionNames={auto:t('自动','Auto'),low:t('低','Low'),medium:t('中','Medium'),high:t('高','High'),xhigh:t('极高','Extra high'),max:t('最高','Maximum'),minimal:t('最低','Minimal'),opaque:t('不透明','Opaque'),transparent:t('透明','Transparent')};
  const optionName=value=>Object.hasOwn(optionNames,value)?optionNames[value]:value;
  const setDefault=(key,value)=>{
    const next={...defaults};
    if(value===''||value===undefined)delete next[key];else next[key]=value;
    change({defaults:next});
  };
  function defaultSelect(key,label,list){
    if(!list?.length&&defaults[key]==null)return;
    const options=(list||[]).map(value=>[value,optionName(value)]);
    if(key==='resolution'||key==='aspect_ratio'){
      if(key==='aspect_ratio'&&/^\d+x\d+$/.test(defaults.resolution??defaultResolution(c.resolutions)))return;
      const selected=defaults[key]??(key==='resolution'?defaultResolution(list):defaultRatio(list));
      return mediaSelect(label,selected,options,v=>setDefault(key,list.find(option=>String(option)===v)));
    }
    if(defaults[key]!=null&&!list?.includes(defaults[key]))options.push([defaults[key],`${defaults[key]} · ${t('不可用','Unavailable')}`]);
    return mediaSelect(label,defaults[key],[['',fallback],...options],v=>setDefault(key,list?.find(option=>String(option)===v)));
  }
  function numeric(label,key,min=0,max,asDefault=false){
    if(!asDefault&&!(key in allowed))return;
    const disabled=key==='maxVoices'&&!c.audio;
    const value=disabled?0:(asDefault?defaults:c)[key];
    return field(label,value,raw=>{
      const n=raw===''?'':Number(raw);
      if(asDefault)setDefault(key,n);else caps({[key]:n});
    },{min,max,disabled,step:1,type:'number',inputMode:'numeric','aria-label':label,placeholder:asDefault?fallback:undefined});
  }
  function optionList(key,label){
    if(!(key in allowed))return;
    return field(label,listDrafts.get(c[key])??c[key]?.join(', ')??'',raw=>{
      const values=raw.split(/[\s,，]+/).filter(v=>v&&!((key==='resolutions'||key==='quality')&&v==='auto')).map(v=>key==='resolutions'&&protocol==='openai'&&/^\d+$/.test(v)?Number(v):v);
      listDrafts.set(values,raw);
      if(key==='resolutions'||key==='ratios'){
        // Keep the user's choice while the list is temporarily empty during typing.
        const setting=key==='resolutions'?'resolution':'aspect_ratio';
        const preferred=defaults[setting]??pendingChoice.get(c[key]);
        const next={...defaults};
        if(values.includes(preferred))next[setting]=preferred;
        else if(preferred!=null){pendingChoice.set(values,preferred);delete next[setting];}
        return change({capabilities:{...c,[key]:values},defaults:next});
      }
      caps({[key]:values});
    },{'aria-label':label,spellCheck:false,autoCapitalize:'none'});
  }
  function optionBox(key,label,help,checked,disabled,onChange){
    // Keep the entire label hoverable even when the underlying checkbox is disabled.
    return h(ui.Tooltip,{key,label:help,side:'top',portal:true,delayMs:350,focusDelayMs:0},
      h('span',{className:ms('optionHint'),'data-disabled':disabled||undefined,tabIndex:disabled?0:undefined},
        h(ui.Checkbox,{label,checked,disabled,onChange,'aria-description':help})));
  }
  function flag(key,label,help,disabled=false){
    if(!(key in allowed))return;
    return optionBox(key,label,help,!!c[key]&&!disabled,disabled,value=>{
      if(key==='audio'&&!value){
        const {audio,...withoutAudio}=defaults;
        change({capabilities:{...c,audio:false},defaults:withoutAudio});
      }else caps({[key]:value});
    });
  }
  function choices(key,label,disabled=false){
    const values=allowed[key];
    if(!values)return;
    const labels={image:t('图片','Image'),video:t('视频','Video'),gif:'GIF',svg:'SVG',upscale:t('放大','Upscale'),layers:t('图层分解','Layers')};
    const tips={
      image:t('生成静态图片。','Generate still images.'),video:t('生成视频。','Generate video.'),
      gif:t('生成 GIF 动图。','Generate animated GIFs.'),svg:t('生成可缩放的矢量图。','Generate scalable vector graphics.'),
      png:t('无损图片，支持透明背景。','Lossless images with transparency.'),jpeg:t('有损压缩，不支持透明背景。','Lossy compression without transparency.'),webp:t('支持压缩和透明背景。','Supports compression and transparency.'),
      auto:t('由服务商决定背景。','Let the provider choose the background.'),opaque:t('背景完全不透明。','Use a fully opaque background.'),transparent:t('保留透明区域，需要 PNG 或 WebP。','Keep transparent areas. Requires PNG or WebP.'),
      upscale:t('放大输入图片的分辨率。','Increase the resolution of input images.'),layers:t('将输入图片拆成独立图层。','Separate an input image into layers.')
    };
    const current=c[key]||[];
    return h('fieldset',{'aria-label':label+' '+position},h('legend',{className:ms('modelFieldLabel')},label),
      h('div',{className:ms('modelInputChoices')},...values.map(value=>{
        const checked=current.includes(value);
        const onlyOutput=key==='outputTypes'&&checked&&current.length===1;
        const help=disabled?t('请先开启图片输入。','Enable image input first.'):onlyOutput?t('至少保留一种输出类型。','Keep at least one output type.'):tips[value];
        return optionBox(value,labels[value]||optionName(value),help,checked&&!disabled,disabled||onlyOutput,on=>{
          if(onlyOutput&&!on)return;
          const next={[key]:values.filter(v=>v===value?on:current.includes(v))};
          if(key==='outputTypes'&&value==='gif'&&on){
            for(const limit of ['maxFrames','minFrameDuration','maxFrameDuration'])next[limit]=c[limit]??allowed[limit];
          }
          caps(next);
        });
      })));
  }
  const picker=t('在会话中显示分辨率','Show resolution in the composer');
  const description=t('隐藏选择器不改变默认值，模型仍可按需指定分辨率。','Hiding the picker keeps your default. The model can still specify a resolution.');
  const showResolution=pickerVisible(row,c.resolutions);
  const enabled=!!c.resolutions?.length;
  const setImages=checked=>caps({maxImages:checked?allowed.maxImages:0});
  return h('section',{className:ms('mediaStack','mediaEditor'),'aria-label':t('模型设置 ','Model settings ')+position},
    h('div',{className:ms('mediaGrid')},mediaSelect(t('接口协议','Protocol'),protocol,protocolOptions,value=>update(profileFor('',value)))),
    h('p',{className:ms('modelHint')},t('按服务商的接口选择。切换协议会重置下方的模型能力和默认值。','Match the provider’s API. Switching protocols resets the capabilities and defaults below.')),
    h('div',{className:ms('modelTypes')},
      h('fieldset',{'aria-label':t('输入类型','Input types')+' '+position},h('legend',{className:ms('modelFieldLabel')},t('输入类型','Input types')),
        h('div',{className:ms('modelInputChoices')},optionBox('text',t('文本','Text'),t('支持文字提示，始终开启。','Text prompts are always supported.'),true,true),
          optionBox('images',video?t('参考图','Reference images'):t('图片','Image'),video?t('参考图引导画面内容，不固定出现时间。','Guide the video without pinning a frame to a particular time.'):t('允许使用参考图或编辑已有图片。','Use references or edit existing images.'),inputImages,false,setImages))),
      choices('outputTypes',t('输出类型','Output types'))),
    h('div',{className:ms('modelReasoningHead')},h('span',{className:ms('modelFieldLabel','modelReasoningLabel')},picker,
      h(ui.Tooltip,{label:description,side:'top',portal:true,openOnClick:true},h('button',{type:'button',className:ms('helpButton'),'aria-label':description},'?'))),
      h(ui.Switch,{label:picker+' '+position,checked:enabled&&showResolution,disabled:!enabled,onChange:showResolution=>update({...profile,showResolution})})),
    h('div',{className:ms('mediaStack')},
      h('span',{className:ms('modelCatalogTitle')},t('默认值','Defaults')),
      h('div',{className:ms('mediaGrid')},
        defaultSelect('resolution',t('分辨率','Resolution'),c.resolutions),defaultSelect('aspect_ratio',t('宽高比','Aspect ratio'),c.ratios),
        defaultSelect('quality',t('成图质量','Quality'),c.quality),defaultSelect('complexity',t('思考程度','Complexity'),c.complexity),
        defaultSelect('format',t('格式','Format'),c.format),defaultSelect('background',t('背景','Background'),c.background),
        (c.maxCount>1||defaults.count!=null)&&numeric(t('图片数量','Image count'),'count',1,c.maxCount,true),
        (c.maxDuration||defaults.duration!=null)?numeric(t('时长（秒）','Duration (s)'),'duration',c.minDuration||1,c.maxDuration,true):null,
        (c.audio||defaults.audio!=null)&&mediaSelect(t('声音','Audio'),defaults.audio,[['',fallback],['true',t('生成声音','Generate audio')],['false',t('静音','Mute')]],value=>setDefault('audio',value===''?'':value==='true'))),
      h('p',{className:ms('modelHint')},t('模型可以按本次请求调整默认值，不会改写设置。','The model can override these defaults for one request without changing your settings.'))),
    h('details',{className:ms('mediaDetails')},h('summary',null,t('复制模型设置或保存预设','Copy settings or save a preset')),
      h('div',{className:ms('mediaStack')},
        h('p',{className:ms('modelHint')},t('选择后会替换当前模型的协议、能力和默认值，保留 ID 和名称。','Selecting a source replaces this model’s protocol, capabilities and defaults. Its ID and name stay the same.')),
        h('div',{className:ms('mediaPresetRow')},
          presetSelect(media,t('应用能力预设','Apply capability preset'),'',key=>update(chosenPreset(media,key))),
          button(t('另存为预设','Save as preset'),()=>media.openDialog({kind:'save',profile,name:''}),!!error,ms('addModelButton'))))),
    h('details',{className:ms('mediaDetails')},h('summary',null,t('模型支持的选项和上限','Supported options and limits')),
      h('div',{className:ms('mediaStack')},
        h('p',{className:ms('modelHint')},t('这里决定助手能用哪些参数。按服务商文档填写原始值，用逗号分隔。留空可清除该组选项。','These settings control which parameters the assistant can use. Enter comma-separated values from the provider’s docs. Clear a list to remove its options.')),
        h('div',{className:ms('mediaGrid')},
          optionList('resolutions',protocol==='openai'?t('分辨率（短边像素或宽x高）','Resolutions (short edge or WxH)'):t('分辨率选项','Resolution options')),
          optionList('referenceResolutions',t('使用参考图时可选的分辨率','Reference resolutions')),
          optionList('ratios',t('宽高比选项','Aspect ratio options')),optionList('quality',t('成图质量选项','Quality options')),
          optionList('complexity',t('思考程度选项','Complexity options')),
          numeric(video?t('参考图上限','Max reference images'):t('图片输入上限','Max input images'),'maxImages'),
          allowed.maxCount>1&&numeric(t('图片输出上限','Max image count'),'maxCount',1),
          gif&&numeric(t('GIF 帧数上限','Max GIF frames'),'maxFrames',2),
          gif&&numeric(t('最短帧间隔（毫秒）','Min frame delay (ms)'),'minFrameDuration',1),
          gif&&numeric(t('最长帧间隔（毫秒）','Max frame delay (ms)'),'maxFrameDuration',1),
          numeric(t('最短时长（秒）','Min duration (s)'),'minDuration',1),numeric(t('最长时长（秒）','Max duration (s)'),'maxDuration',1),
          numeric(t('关键帧上限','Max keyframes'),'maxKeyframes'),numeric(t('参考音色上限','Max voices'),'maxVoices')),
        h('div',{className:ms('modelTypes')},choices('format',t('静态图片格式','Image formats')),choices('background',t('背景模式','Background modes')),choices('task',t('图片处理','Image tasks'),!inputImages)),
        h('div',{className:ms('modelInputChoices')},
          flag('customSize',t('自定义尺寸','Custom size'),t('允许指定列表外的图片尺寸。','Allow image sizes outside the list.')),
          flag('customRatio',t('自定义比例','Custom ratio'),t('允许指定列表外的宽高比。','Allow aspect ratios outside the list.')),
          flag('mask',t('遮罩','Mask'),t('用遮罩限定修改区域。需要开启图片输入。','Limit edits to a masked area. Requires image input.'),!inputImages),
          flag('markup',t('标注层','Markup'),t('用箭头、圈画或文字说明怎么改图。需要开启图片输入。','Guide edits with arrows, outlines or notes. Requires image input.'),!inputImages),
          flag('compression',t('压缩','Compression'),t('勾选 JPEG 或 WebP 后可调整压缩程度。','Enable JPEG or WebP to adjust compression.'),!c.format?.some(v=>v==='jpeg'||v==='webp')),
          flag('async',t('异步生成','Async generation'),t('提交后由 Imagen 凭任务 ID 查询结果。','Imagen uses a task ID to retrieve the result later.')),
          flag('firstFrame',t('首帧','First frame'),t('用图片指定视频的开头画面。','Pin an image to the start of the video.')),
          flag('lastFrame',t('尾帧','Last frame'),t('用图片指定视频的结尾画面。','Pin an image to the end of the video.')),
          flag('audio',t('音轨','Audio generation'),t('允许生成带声音的视频。','Allow videos with sound.')),
          flag('customVoices',t('自定义音色','Custom voices'),t('使用已授权的音频链接。需要开启音轨并设置参考音色上限。','Use authorized audio URLs. Enable audio and set a positive voice limit first.'),!c.audio||!c.maxVoices)))),
    error&&h('p',{className:ms('error'),role:'alert','aria-invalid':true,tabIndex:-1},error));
}
