// Included in the settings factory. Presets are snapshots, never references to a
// connection: copying one must not change its source or carry authentication.
const protocolOptions=[[ 'openai',t('OpenAI Images · POST /images/generations','OpenAI Images · POST /images/generations')],['gemini',t('Gemini · POST /models/{model}:generateContent','Gemini · POST /models/{model}:generateContent')],['grok-image',t('Grok Images · POST /images/generations','Grok Images · POST /images/generations')],['grok-video',t('Grok Videos · POST /videos/generations','Grok Videos · POST /videos/generations')],['seedance',t('Seedance Ark · POST /contents/generations/tasks','Seedance Ark · POST /contents/generations/tasks')],['minimax',t('MiniMax V2 · POST /video_generation','MiniMax V2 · POST /video_generation')],['happywan',t('HappyWan · POST /services/aigc/video-generation/video-synthesis','HappyWan · POST /services/aigc/video-generation/video-synthesis')],
  ['mode-video',t('视频 · POST /videos/generations（mode）','Video · POST /videos/generations (mode)')],['prediction-video',t('视频 · POST /model/generateVideo','Video · POST /model/generateVideo')],['prediction-image',t('图片 · POST /model/generateImage','Image · POST /model/generateImage')],
  ['unified-video',t('视频 · POST /videos（input_references）','Video · POST /videos (input_references)')],['unified-image',t('图片 · POST /images（input_references）','Image · POST /images (input_references)')],['custom-image',t('自定义图片请求','Custom image request')],['custom',t('自定义视频请求','Custom video request')]];
const extendedProtocols=new Set(['mode-video','prediction-video','prediction-image','unified-video','unified-image','custom-image','custom']);
const mediaHelp=label=>h(ui.Tooltip,{label,side:'top',portal:true,openOnClick:true},h('button',{type:'button',className:ms('helpButton'),'aria-label':label},'?'));
const protocolHelp={
  openai:t('提交：POST {API 基础地址}/images/generations；带参考图或遮罩时改用 multipart POST {API 基础地址}/images/edits。图片直接返回。裸域名会自动补 /v1。','Submit: POST {API base}/images/generations; with references or a mask, multipart POST {API base}/images/edits. Images return directly. A bare domain gets /v1 automatically.'),
  gemini:t('提交：POST {API 基础地址}/models/{model}:generateContent；图片在 contents.parts.inlineData 中，图片直接返回。裸域名会自动补 /v1beta。','Submit: POST {API base}/models/{model}:generateContent; images go in contents.parts.inlineData and return directly. A bare domain gets /v1beta automatically.'),
  'grok-image':t('提交：无输入图时 POST {API 基础地址}/images/generations；带参考图时 multipart POST {API 基础地址}/images/edits。图片直接返回。裸域名会自动补 /v1。','Submit: POST {API base}/images/generations without input images; multipart POST {API base}/images/edits with references. Images return directly. A bare domain gets /v1 automatically.'),
  'grok-video':t('提交：POST {API 基础地址}/videos/generations；JSON 字段含 model、prompt、image、last_frame、reference_images、keyframes。返回 request_id 后：GET {API 基础地址}/videos/{task_id}。裸域名会自动补 /v1。','Submit: POST {API base}/videos/generations; JSON fields include model, prompt, image, last_frame, reference_images and keyframes. Then GET {API base}/videos/{task_id} using request_id. A bare domain gets /v1 automatically.'),
  seedance:t('提交：POST {API 基础地址}/contents/generations/tasks；JSON 用 content[]，role 区分 first_frame、last_frame、reference_image、video、audio。返回 id 后：GET {API 基础地址}/contents/generations/tasks/{task_id}。裸域名会自动补 /api/v3。','Submit: POST {API base}/contents/generations/tasks; JSON uses content[] with roles first_frame, last_frame, reference_image, video and audio. Then GET {API base}/contents/generations/tasks/{task_id} using id. A bare domain gets /api/v3 automatically.'),
  minimax:t('提交：POST {API 基础地址}/video_generation；JSON 用 model、prompt 和 content[].type 区分素材。返回 task_id 后：GET {API 基础地址}/query/video_generation/{task_id}。裸域名会自动补 /v2。','Submit: POST {API base}/video_generation; JSON uses model, prompt and content[].type for media roles. Then GET {API base}/query/video_generation/{task_id} using task_id. A bare domain gets /v2 automatically.'),
  happywan:t('提交：POST {API 基础地址}/services/aigc/video-generation/video-synthesis；设置 X-DashScope-Async: enable，媒体放在 input.media。返回 output.task_id 后：GET {API 基础地址}/tasks/{task_id}。裸域名会自动补 /api/v1。','Submit: POST {API base}/services/aigc/video-generation/video-synthesis with X-DashScope-Async: enable; media goes in input.media. Then GET {API base}/tasks/{task_id} using output.task_id. A bare domain gets /api/v1 automatically.'),
  'mode-video':t('请求：POST {API 基础地址}/videos/generations；JSON 有 model、prompt、mode、素材字段。完成后：GET {API 基础地址}/videos/{task_id}。裸域名会自动补 /v1。','Request: POST {API base}/videos/generations; JSON has model, prompt, mode and media fields. Then GET {API base}/videos/{task_id}. A bare domain gets /v1 automatically.'),
  'prediction-video':t('请求：POST {API 基础地址}/model/generateVideo；首尾帧字段为 image、last_image。返回任务 ID 后：GET {API 基础地址}/model/prediction/{task_id}。裸域名会自动补 /api/v1。','Request: POST {API base}/model/generateVideo; frame fields are image and last_image. Then GET {API base}/model/prediction/{task_id}. A bare domain gets /api/v1 automatically.'),
  'prediction-image':t('请求：POST {API 基础地址}/model/generateImage；图片字段为 images 或 image_urls。返回任务 ID 后：GET {API 基础地址}/model/prediction/{task_id}。裸域名会自动补 /api/v1。','Request: POST {API base}/model/generateImage; image field is images or image_urls. Then GET {API base}/model/prediction/{task_id}. A bare domain gets /api/v1 automatically.'),
  'unified-video':t('请求：POST {API 基础地址}/videos；JSON 用 input_references[] 放提示词和带类型的素材，首尾帧另放 frame_images。然后 GET {API 基础地址}/videos/{task_id}。裸域名会自动补 /v1。','Request: POST {API base}/videos; JSON uses input_references[] for text and typed media, with pinned frames in frame_images. Then GET {API base}/videos/{task_id}. A bare domain gets /v1 automatically.'),
  'unified-image':t('请求：POST {API 基础地址}/images；JSON 用 input_references[] 放提示词和参考图，响应直接返回图片。裸域名会自动补 /v1。','Request: POST {API base}/images; JSON uses input_references[] for text and reference images, and returns images directly. A bare domain gets /v1 automatically.'),
  'custom-image':t('按接口文档手动设置图片提交路径和字段映射。','Set the image submit route and field mapping from the API docs.'),
  custom:t('按接口文档手动设置视频提交、查询路径和字段映射。','Set video submit and poll routes and field mappings from the API docs.'),
};
const authOptions=[['bearer','Bearer'],['google','x-goog-api-key']];
const prefillRows=new WeakSet();
// Each edit gets a fresh config object. A shared preset or model ID must not
// share incomplete JSON with another row or with the saved configuration.
const customProtocolDrafts=new WeakMap();
const extensionDrafts=new WeakMap();
const profileExtras=['routeVariant','imageProtocolConfig','videoProtocolConfig','extensions'];
function mediaProfile(row,protocol){
  if(!row.capabilities)return resolveProfile(row,protocol);
  const profile={protocol:row.protocol||protocol,capabilities:row.capabilities,defaults:row.defaults||{}};
  for(const key of profileExtras)if(row[key]!=null)profile[key]=row[key];
  return profile;
}
function defaultModelName(id) {
  return id.trim().replace(/[-_\s]+/g,'-').replace(/(^|[-/:])([a-z][a-z0-9]*)/gi,(_,sep,word)=>
    sep+(word.toLowerCase()==='gpt'?'GPT':word[0].toUpperCase()+word.slice(1).toLowerCase()));
}
function newModel(id,protocol,preset,catalogRecord) {
  const inferred=preset|| (catalogRecord?profileFromCatalog(id.trim(),protocol,catalogRecord):profileFor(id.trim(),protocol));
  return {id,name:defaultModelName(id),...inferred};
}
const pickerVisible=(row,tiers)=>row.showResolution??row.resolutionEnabled??(tiers?.length>1);
function editMediaModel(row,patch,protocol) {
  const prefill=prefillRows.has(row)&&!Object.keys(patch).some(key=>key!=='id'&&key!=='name');
  const next={...row,...patch};
  const replacement=prefill&&'id' in patch?profileFor(patch.id.trim(),protocol):patch;
  if(replacement.protocol&&replacement.capabilities){
    for(const key of profileExtras)if(!(key in replacement))delete next[key];
    Object.assign(next,replacement);
  }
  if('id' in patch&&!('name' in patch)&&(row.name==null||row.name===defaultModelName(row.id)))next.name=defaultModelName(next.id);
  if(prefill)prefillRows.add(next);
  rowKeys.set(next,rowKey(row));
  return next;
}
function serializeModel(row){
  if(!row.capabilities)return row;
  const profile=normalizeProfile(row), {capabilities}=profile;
  return {...row,...profile,showResolution:pickerVisible(row,capabilities.resolutions),
    outputTypes:capabilities.outputTypes,supportsImages:capabilities.maxImages>0,resolutions:capabilities.resolutions,
    ratios:capabilities.ratios??[],resolutionEnabled:Boolean(capabilities.resolutions?.length||capabilities.customSize)};
}
function profileError(row){
  const draft=customProtocolDrafts.get(row.protocol==='custom-image'?row.imageProtocolConfig:row.videoProtocolConfig);
  if(draft?.error)return profileMessage(draft.error);
  const extensionError=extensionDrafts.get(row.extensions)?.error;
  if(extensionError)return extensionError;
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
    'SVG layering requires image input.':'SVG 分层需要开启图片输入。',
    'Expected up to 24 additional fields.':'最多可以添加 24 个扩展参数。',
    'Invalid or duplicate additional field.':'请检查扩展参数的名称和类型，名称不能重复或与内置参数冲突。'
  };
  const translated=descriptions[message]||message
    .replace(/^Invalid description for (.+)\.$/,'请检查 $1 的参数说明，最多 180 个字符。')
    .replace(/^Conflicting path for (.+)\.$/,'$1 的请求字段路径与其他参数冲突。')
    .replace(/^Invalid options for (.+)\.$/,'请检查 $1 的选项，最多 64 项，不能重复。')
    .replace(/^Expected distinct (\w+) options\.$/,'请为 $1 设置不重复的选项，最多 128 项。')
    .replace(/^Invalid (\w+) option\.$/,'请检查 $1 的选项格式。')
    .replace(/^Unsupported (\w+) option: (.+)\.$/,'$1 不支持选项 $2。')
    .replace(/^Invalid capability: (\w+)\.$/,'请检查能力设置：$1。')
    .replace(/^Invalid default for (\w+)\.$/,'请为 $1 重新选择有效的默认值。');
  return t(translated,message);
}
function customProtocolEditor(row,change){
  const image=row.protocol==='custom-image',fieldName=image?'imageProtocolConfig':'videoProtocolConfig';
  const config=row[fieldName]||(image?PROFILES.customImage:PROFILES.custom)[fieldName];
  const draft=customProtocolDrafts.get(config)??{requestText:JSON.stringify(config.request,null,2),responseText:JSON.stringify(config.response,null,2)};
  const commit=(next,texts)=>{
    customProtocolDrafts.set(next,texts);
    change({[fieldName]:next});
  };
  const updateRoute=(key,method,path)=>commit({...config,[key]:{method,path}},draft);
  const updateJSON=(key,text)=>{
    const next={...config}, texts={...draft,[key+'Text']:text,error:''};
    try{
      for(const name of ['request','response']){
        const value=JSON.parse(texts[name+'Text']);
        if(!value||typeof value!=='object'||Array.isArray(value))throw Error(t('映射必须是 JSON 对象。','Mappings must be JSON objects.'));
        next[name]=value;
      }
    }catch(error){texts.error=error.message;}
    commit(next,texts);
  };
  const route=(key,label,method,path)=>h('div',{className:ms('customRoute')},
    mediaSelect(label+' '+t('方法','method'),method,key==='poll'?[['GET','GET'],['POST','POST']]:[['POST','POST'],['PUT','PUT'],['PATCH','PATCH']],value=>updateRoute(key,value,path)),
    field(label+' '+t('路径','path'),path,value=>updateRoute(key,method,value),{placeholder:key==='poll'?'/videos/{task_id}':'/videos'}));
  const help=t('轮询路径须包含 {task_id}。用点号分隔嵌套字段。','Include {task_id} in the poll path. Separate nested fields with dots.');
  const togglePoll=enabled=>{
    const next={...config};
    if(enabled){
      next.poll={method:'GET',path:'/images/{task_id}'};
      next.response={id:'task_id',status:'status',successValue:'completed',failedValues:['failed'],pendingValues:['processing'],...config.response};
    }else{delete next.poll;next.response={url:config.response.url};}
    commit(next,{...draft,responseText:JSON.stringify(next.response,null,2)});
  };
  return h('details',{className:ms('mediaDetails','customProtocol')},h('summary',null,image?t('自定义图片协议','Custom image protocol'):t('自定义视频协议','Custom video protocol'),mediaHelp(help)),
    h('div',{className:ms('mediaStack','customProtocolBody')},
      route('submit',t('提交','Submit'),config.submit.method,config.submit.path),
      image?h(ui.Checkbox,{label:t('轮询任务','Poll for results'),checked:!!config.poll,disabled:!!draft.error,onChange:togglePoll}):
        h('div',{className:ms('modelReasoningLabel')},h(ui.Checkbox,{label:t('自动选择创作模式','Infer creation mode'),checked:!!config.mode,onChange:mode=>commit({...config,mode},draft)}),
          mediaHelp(t('根据素材设置 mode。此协议需要公网素材链接时，会自动上传本地素材到当前 HTTPS 服务商。','Set mode from the inputs. When this protocol needs public media URLs, local inputs are uploaded to the configured HTTPS provider.'))),
      config.poll&&route('poll',t('轮询','Poll'),config.poll.method,config.poll.path),
      h('label',{className:ms('modelField')},h('span',{className:ms('modelFieldLabel')},t('请求 JSON 映射','Request JSON mapping')),
        h('textarea',{className:ms('input','customProtocolJson'),rows:7,spellCheck:false,value:draft.requestText,onChange:e=>updateJSON('request',e.target.value),'aria-label':t('请求 JSON 映射','Request JSON mapping')})),
      h('label',{className:ms('modelField')},h('span',{className:ms('modelFieldLabel')},t('响应 JSON 映射','Response JSON mapping')),
        h('textarea',{className:ms('input','customProtocolJson'),rows:8,spellCheck:false,value:draft.responseText,onChange:e=>updateJSON('response',e.target.value),'aria-label':t('响应 JSON 映射','Response JSON mapping')}))));
}
function extensionEditor(row,change){
  const original=row.extensions||[];
  const draft=extensionDrafts.get(original)||{rows:original.map(({enum:values,...item})=>({...item,enumText:(values||[]).join(', ')}))};
  const commit=rows=>{
    const next=rows.map(({name,type,path,description,enumText,default:value,min,max})=>{
      const item={name,type,path,description};
      const parse=v=>type==='string'?v:type==='boolean'?v===true||v==='true':Number(v);
      if(type!=='boolean'&&enumText?.trim())item.enum=enumText.split(/[,，]/).map(v=>v.trim()).filter(Boolean).map(parse);
      if(value!=null&&value!=='')item.default=parse(value);
      if(type==='number'||type==='integer'){
        if(min!=null&&min!=='')item.min=Number(min);
        if(max!=null&&max!=='')item.max=Number(max);
      }
      return item;
    });
    const invalid=rows.some(item=>!item.name?.trim()||!item.path?.trim()||!item.description?.trim());
    const state={rows,error:invalid?t('每个扩展参数都需要名称、路径和说明。','Each extension needs a name, path and description.'):''};
    extensionDrafts.set(next,state);change({extensions:next});
  };
  const patch=(index,key,value)=>commit(draft.rows.map((item,i)=>i!==index?item:{...item,...key==='type'&&{default:'',enumText:'',min:'',max:''},[key]:value}));
  const explanation=t('按服务商文档填写请求路径。参数说明会随工具提供给模型，切勿填写密钥。','Use the request path from the provider’s documentation. Descriptions are visible to the model; never include credentials.');
  return h('details',{className:ms('mediaDetails','extensions')},h('summary',null,t('扩展参数','Additional parameters'),mediaHelp(explanation)),
    h('div',{className:ms('mediaStack','extensionList')},...draft.rows.map((item,index)=>h('div',{key:index,className:ms('extensionRow')},
      field(t('名称','Name'),item.name,value=>patch(index,'name',value),{placeholder:'camera_motion'}),
      mediaSelect(t('类型','Type'),item.type||'string',[['string',t('文本','String')],['boolean',t('开关','Boolean')],['integer',t('整数','Integer')],['number',t('数值','Number')]],value=>patch(index,'type',value)),
      field(t('请求字段路径','Request path'),item.path,value=>patch(index,'path',value),{placeholder:'parameters.camera_motion'}),
      field(t('工具参数说明','Parameter description'),item.description,value=>patch(index,'description',value)),
      item.type!=='boolean'&&field(t('选项','Allowed values'),item.enumText??'',value=>patch(index,'enumText',value),{placeholder:t('可选，逗号分隔','Optional, comma separated')}),
      item.type==='boolean'?mediaSelect(t('默认值','Default'),String(item.default??''),[['',t('服务商默认','Provider default')],['true',t('开','On')],['false',t('关','Off')]],value=>patch(index,'default',value)):
        field(t('默认值','Default'),String(item.default??''),value=>patch(index,'default',value),{placeholder:t('可选','Optional')}),
      ['integer','number'].includes(item.type)&&field(t('最小值','Minimum'),item.min??'',value=>patch(index,'min',value)),
      ['integer','number'].includes(item.type)&&field(t('最大值','Maximum'),item.max??'',value=>patch(index,'max',value)),
      button(t('移除','Remove'),()=>commit(draft.rows.filter((_,i)=>i!==index)),false,ms('linkButton')))),
      button(t('添加参数','Add parameter'),()=>commit([...draft.rows,{name:'',type:'string',path:'',description:'',enumText:''}]),false,ms('linkButton'))));
}
function mediaSelect(label,value,options,change,props={}) {
  return h('label',{className:ms('modelField'),key:label},h('span',{className:ms('modelFieldLabel')},label),
    h('select',{className:ms('input','selectInput'),value:value??'','aria-label':label,onChange:e=>change(e.target.value),...props},
      ...options.map(([key,name])=>h('option',{key,value:key},name))));
}
function presetSources({presets,connections}) {
  const labels={basic:t('通用图片','Basic image'),gpt:'GPT Image · Flare / Sunburst',gemini:'Gemini · Nano Banana 3',grok:'Grok Imagine Image 2.0',quality:'Grok Imagine Image Quality',video:'Grok Imagine Video 1.5'};
  const entries=Object.entries(PROFILES).map(([id,profile])=>[id,labels[id]||protocolOptions.find(([key])=>key===profile.protocol)?.[1]||id,profile]);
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
  const allowed=Object.values(PROFILES).filter(p=>p.protocol===protocol).reduce((out,p)=>({...out,...p.capabilities}),{...c});
  const error=profileError(row);
  const inputImages=Number(c.maxImages)>0;
   const video=c.outputTypes.includes('video');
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
    const labels={image:t('图片','Image'),video:t('视频','Video'),gif:'GIF',svg:'SVG',upscale:t('放大','Upscale'),layers:t('图层分解','Layers'),text_to_video:t('文生视频','Text to video'),image_to_video:t('图生视频','Image to video'),first_last_frame:t('首尾帧','First and last frames'),omni:t('多素材参考','Multimodal references')};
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
        const help=disabled?t('请先开启图片输入。','Enable image input first.'):onlyOutput?t('至少保留一种输出类型。','Keep at least one output type.'):tips[value]||value;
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
  const setImages=checked=>caps({maxImages:checked?(allowed.maxImages||1):0});
  return h('section',{className:ms('mediaStack','mediaEditor'),'aria-label':t('模型设置 ','Model settings ')+position},
      h('div',{className:ms('mediaPresetRow')},mediaSelect(t('接口协议','Protocol'),protocol,protocolOptions,value=>update(profileFor('',value))),
        mediaHelp(protocolHelp[protocol]||t('按服务商接口文档选择。切换会重置模型能力和默认值。','Choose the format described by the API docs. Switching resets capabilities and defaults.'))),
     (protocol==='custom'||protocol==='custom-image')&&customProtocolEditor(row,change),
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
          (protocol==='seedance'||protocol==='minimax')&&mediaSelect(t('接口路径','API route'),profile.routeVariant||'',protocol==='seedance'?
            [['','/api/v3'],['ark','/v1']]:[['','/v2'],['minimax','/minimax/v2']],routeVariant=>change({routeVariant:routeVariant||undefined})),
          optionList('resolutions',protocol==='openai'?t('分辨率（短边像素或宽x高）','Resolutions (short edge or WxH)'):t('分辨率选项','Resolution options')),
          optionList('referenceResolutions',t('使用参考图时可选的分辨率','Reference resolutions')),
          optionList('ratios',t('宽高比选项','Aspect ratio options')),optionList('quality',t('成图质量选项','Quality options')),
          optionList('complexity',t('思考程度选项','Complexity options')),
          optionList('fps',t('帧率选项','Frame rate options')),
          protocol==='mode-video'&&numeric(t('参考素材总数上限（图片、视频和音频）','Max total image, video and audio references'),'maxReferences'),
          protocol==='mode-video'&&numeric(t('提示词最大字符数','Maximum prompt characters'),'maxPromptLength',1),
          numeric(t('参考视频上限','Max reference videos'),'maxVideos'),numeric(t('参考音频上限','Max reference audio clips'),'maxReferenceAudio'),
          numeric(t('分镜上限','Max shots'),'maxShots'),
          numeric(video?t('参考图上限','Max reference images'):t('图片输入上限','Max input images'),'maxImages'),
          allowed.maxCount>1&&numeric(t('图片输出上限','Max image count'),'maxCount',1),
          gif&&numeric(t('GIF 帧数上限','Max GIF frames'),'maxFrames',2),
          gif&&numeric(t('最短帧间隔（毫秒）','Min frame delay (ms)'),'minFrameDuration',1),
          gif&&numeric(t('最长帧间隔（毫秒）','Max frame delay (ms)'),'maxFrameDuration',1),
          numeric(t('最短时长（秒）','Min duration (s)'),'minDuration',1),numeric(t('最长时长（秒）','Max duration (s)'),'maxDuration',1),
          numeric(t('关键帧上限','Max keyframes'),'maxKeyframes'),numeric(t('参考音色上限','Max voices'),'maxVoices')),
        h('div',{className:ms('modelTypes')},choices('modes',t('创作模式','Creation modes')),choices('format',t('静态图片格式','Image formats')),choices('background',t('背景模式','Background modes')),choices('task',t('图片处理','Image tasks'),!inputImages)),
        h('div',{className:ms('modelInputChoices')},
          flag('seed',t('随机种子','Seed'),t('允许指定随机种子。','Allow a random seed.')),
          flag('requireImages',t('参考图必填','Require images'),t('生成时至少需要一张输入图。','Require at least one input image.'),!inputImages),
          flag('inlineImages',t('内嵌图片','Inline images'),t('在请求中直接发送图片数据，无需公网链接。','Send image data directly in the request without public URLs.'),!inputImages),
          flag('frameInput',t('单图固定首帧','Single image pins first frame'),inputImages?t('图生视频模式将图片固定为首帧。普通参考图使用混合素材模式。','Use image-to-video for a pinned start and omni for unpinned references.'):t('请先开启图片输入。','Enable image input first.'),!inputImages),
          flag('negativePrompt',t('反向提示词','Negative prompt'),t('指定画面中应避免的内容。','Describe content to avoid.')),
          flag('strength',t('修改强度','Edit strength'),t('控制修改原图的程度。','Control how much the source image changes.'),!inputImages),
          flag('sourceVideo',t('源视频','Source video'),t('允许修改或续写原视频。','Modify or extend a source video.')),
          protocol!=='mode-video'&&flag('promptRequired',t('必填提示词','Require a prompt'),t('即使输入了素材也需要提示词。','Require a text prompt even when media is supplied.')),
          flag('customSize',t('自定义尺寸','Custom size'),t('允许指定列表外的图片尺寸。','Allow image sizes outside the list.')),
          flag('customRatio',t('自定义比例','Custom ratio'),t('允许指定列表外的宽高比。','Allow aspect ratios outside the list.')),
          flag('mask',t('遮罩','Mask'),t('用遮罩限定修改区域。需要开启图片输入。','Limit edits to a masked area. Requires image input.'),!inputImages),
          flag('markup',t('标注层','Markup'),t('用箭头、圈画或文字说明怎么改图。需要开启图片输入。','Guide edits with arrows, outlines or notes. Requires image input.'),!inputImages),
          flag('compression',t('压缩','Compression'),t('勾选 JPEG 或 WebP 后可调整压缩程度。','Enable JPEG or WebP to adjust compression.'),!c.format?.some(v=>v==='jpeg'||v==='webp')),
          protocol!=='custom-image'&&protocol!=='prediction-image'&&flag('async',t('异步生成','Async generation'),t('提交后由 Imagen 凭任务 ID 查询结果。','Imagen uses a task ID to retrieve the result later.')),
          flag('firstFrame',t('首帧','First frame'),t('用图片指定视频的开头画面。','Pin an image to the start of the video.')),
          flag('lastFrame',t('尾帧','Last frame'),t('用图片指定视频的结尾画面。','Pin an image to the end of the video.')),
          protocol==='prediction-video'&&flag('requireFirstFrame',t('首帧必填','Require first frame'),t('每次生成都必须提供首帧图片。','Require a starting image for every generation.'),!c.firstFrame),
          protocol==='prediction-video'&&flag('requireLastFrame',t('尾帧必填','Require last frame'),t('每次生成都必须提供尾帧图片。','Require an ending image for every generation.'),!c.lastFrame),
          flag('audio',t('音轨','Audio generation'),t('允许生成带声音的视频。','Allow videos with sound.')),
          flag('customVoices',t('自定义音色','Custom voices'),t('传入已授权的 HTTPS 音频链接；原生协议不会把音色 ID 当作链接。需要开启音轨并设置参考音色上限。','Pass authorized HTTPS audio URLs; native protocols do not treat voice IDs as URLs. Enable audio and set a positive voice limit first.'),!c.audio||!c.maxVoices)))),
    extendedProtocols.has(protocol)&&extensionEditor(row,change),
    error&&h('p',{className:ms('error'),role:'alert','aria-invalid':true,tabIndex:-1},error));
}
