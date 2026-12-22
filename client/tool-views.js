// The keyed Tool views use the DSH call lifecycle and per-call disclosure hook.
function createImagenToolViews({R, t, glyph, base, request, post, query, sheet}) {
  const h = R.createElement;
  const array = value => Array.isArray(value) ? value : [];
  const string = value => typeof value === 'string' && value ? value : undefined;
  const refId = ref => string(ref) || string(ref?.attachmentId) || string(ref?.attachment_id);
  const active = status => ['queued', 'running', 'cancelling'].includes(status);
  const terminal = status => ['completed', 'failed', 'cancelled'].includes(status);
  const own = (record, sessionId) => record?.session_id === undefined || record.session_id === sessionId;
  const url = (kind, session, id, attachment) => base + kind + '?' + new URLSearchParams({session,id,attachment});
  const frameTime = ms => `${ms} ms`;
  const extension = {'image/jpeg':'jpg','image/webp':'webp','image/png':'png','image/avif':'avif','image/gif':'gif'};
  const leaders = {
    list:'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
    stop:'M8 6h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z',
    film:'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM7 3v18M17 3v18M3 7.5h4m-4 9h4m10-9h4m-4 9h4M7 12h10',
    jump:'M7 17 17 7H7m10 0v10', close:'m18 6-12 12M6 6l12 12', download:'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4m4-3 5 5 5-5m-5 5V3',
  };
  function icon(name, size) {
    if (!leaders[name]) return glyph(name,size);
    // Lucide list, square, film, arrow-up-right, x, download (ISC).
    return h('svg',{width:size??16,height:size??16,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:2,strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true},h('path',{d:leaders[name]}));
  }

  function result(block) {
    const content = array(block?.content);
    const texts = content.filter(item => item?.type === 'text' && typeof item.text === 'string');
    let summary;
    try { summary = JSON.parse(texts[0]?.text); } catch {}
    const meta = block?.meta;
    const record = {...summary,...meta};
    const images = new Map(content.flatMap(item => item?.type === 'image' && refId(item.attachment) ? [[refId(item.attachment),item.attachment]] : []));
    const failure = string(record.error) || (block?.isError && (string(block.error?.reason) || texts.map(item=>item.text).join('\n'))) || '';
    return {record, summary, meta, images, failure};
  }

  function media(record, images, sessionId, id) {
    const animations = array(record.animations);
    const refs = array(record.images);
    const reference = ref => images.get(refId(ref)) ?? ref;
    function poster(ref) {
      const key = refId(ref);
      return key && url('image',sessionId,id,key);
    }
    const assets = animations.flatMap((animation,i) => {
      const file = animation?.file;
      const key = refId(file), name = string(file?.name);
      if (!key || !name) return [];
      const ref = reference(refs[i]);
      return [{key, type:'gif', name, poster:poster(ref), src:url('animation',sessionId,id,key), ref, durationMs:animation.durationMs, frameCount:animation.frameCount}];
    });
    for (const item of array(record.media)) {
      const file = item?.file, key = refId(file), name = string(file?.name), type = item?.kind;
      if (!key || !name || !['image','svg','layer','video','gif'].includes(type)) continue;
      const ref = reference(item.preview), cover = poster(ref);
      const original = url('media',sessionId,id,key);
      const download = original + '&download=1';
      const src = type === 'video' || type === 'gif' ? original : cover;
      const asset = {key,type,name,ref,poster:cover,src,download,width:item.width,height:item.height,
        durationMs:item.durationMs,frameCount:item.frameCount};
      if (type === 'layer') {
        const previous = assets.at(-1);
        const layer = {name,download};
        if (previous?.layers && !cover) { previous.layers.push(layer); continue; }
        asset.layers = [layer];
      }
      assets.push(asset);
    }
    if (assets.length || record.images_are === 'first_frames') return assets;
    return refs.flatMap((item,i) => {
      const key = refId(item);
      if (!key) return [];
      const ref = reference(item), src = poster(item);
      const ext = extension[ref?.mediaType];
      return [{key,type:'image',name:string(ref?.name) || `imagen-${i+1}${ext ? '.'+ext : ''}`,poster:src,src,ref}];
    });
  }

  function frameRecords(record, images) {
    return array(record.frames).flatMap(frame => {
      const ref = frame?.attachment ?? images.get(frame?.attachment_id);
      const timeMs = frame?.timeMs ?? frame?.time_ms;
      const key = refId(ref);
      return key && Number.isFinite(timeMs) && timeMs >= 0 ? [{key:`${key}:${timeMs}`,ref,timeMs,type:'frame'}] : [];
    }).sort((a,b)=>a.timeMs-b.timeMs);
  }

  function useTask(route, original, sessionId, id) {
    const [live,setLive] = R.useState(null);
    const [issue,setIssue] = R.useState(null);
    const [pending,setPending] = R.useState(null);
    const cancelOp = R.useRef(null);
    const applicable = route && active(original.status);
    const match = task => task?.task_id === id && own(task,sessionId);
    function adopt(task) {
      // Ignore a poll which raced a cancellation receipt or a terminal result.
      setLive(current => current?.route === route && (terminal(current.task.status) || (current.task.status === 'cancelling' && ['queued','running'].includes(task.status))) ? current : {route,task});
      setIssue(current => current?.route === route && current.cancel && !terminal(task.status) ? current : null);
    }
    const task = applicable && live?.route === route && match(live.task) ? live.task : original;
    const finished = terminal(task.status);
    R.useEffect(()=>{
      if (!applicable || finished) return;
      let timer;
      const controller = new AbortController();
      async function poll() {
        try {
          const {task} = await request(route,{signal:controller.signal});
          if (controller.signal.aborted) return;
          if (!match(task)) {
            setIssue({route,message:t('未找到此任务。','Task not found.')});
            return;
          }
          adopt(task);
          if (active(task.status)) timer = setTimeout(poll,1800);
        } catch (error) {
          if (controller.signal.aborted) return;
          setIssue({route,message:error.message});
          timer = setTimeout(poll,7000);
        }
      }
      void poll();
      return ()=>{controller.abort();clearTimeout(timer);};
    },[route,applicable,finished]);
    R.useEffect(()=>()=>{
      const op = cancelOp.current;
      if (op?.route === route) {cancelOp.current = null;op.controller.abort();}
    },[route]);
    async function cancel() {
      if (!applicable || !['queued','running'].includes(task.status) || cancelOp.current) return;
      const op = {route,controller:new AbortController()};
      cancelOp.current = op;
      setPending(route);
      try {
        const {task} = await request(route,{...post({action:'cancel'}),signal:op.controller.signal});
        if (op.controller.signal.aborted) return;
        if (!match(task)) throw Error(t('未找到此任务。','Task not found.'));
        setIssue(null);
        adopt(task);
      } catch (error) {
        if (!op.controller.signal.aborted) setIssue({route,message:error.message,cancel:true});
      } finally {
        if (cancelOp.current === op) {cancelOp.current = null;setPending(null);}
      }
    }
    return {task,cancel,pending:!!route && route === pending,issue:route && issue?.route === route ? issue : null};
  }

  const anchors = new Map(), subscribers = new Map();
  function changed(key) {for (const listener of subscribers.get(key) ?? []) listener();}
  const anchorKey = (sessionId,id) => sessionId && id ? JSON.stringify([sessionId,id]) : null;
  function useAnchor(key) {
    const subscribe = R.useCallback(listener => {
      if (!key) return ()=>{};
      if (!subscribers.has(key)) subscribers.set(key,new Set());
      const listeners = subscribers.get(key);
      listeners.add(listener);
      return ()=>{listeners.delete(listener);if (!listeners.size) subscribers.delete(key);};
    },[key]);
    return R.useSyncExternalStore(subscribe,()=>key ? anchors.get(key) : undefined);
  }

  function statusText(status, kind) {
    switch (status) {
      case 'queued': return t('排队中','Queued');
      case 'running': return kind === 'generate' ? t('生成中','Generating') : t('进行中','Running');
      case 'completed': return kind === 'cancel' ? t('任务已完成，未取消','Task completed without cancellation') : t('已完成','Completed');
      case 'failed': return kind === 'generate' ? t('生成失败','Generation failed') : kind === 'frames' ? t('抽帧失败','Frame sampling failed') : t('任务失败','Task failed');
      case 'cancelled': return t('已取消','Cancelled');
      case 'cancelling': return t('已请求取消 · 等待确认','Cancellation requested · awaiting confirmation');
      default: return '';
    }
  }
  function countLabel(count,gif,video,layers) {
    if (video) return t(`${count} 个视频`,`${count} video${count===1?'':'s'}`);
    if (layers) return t(`${count} 个图层`,`${count} layer${count===1?'':'s'}`);
    return gif ? t(`${count} 个 GIF`,`${count} GIF${count===1?'':'s'}`) : t(`${count} 张`,`${count} image${count===1?'':'s'}`);
  }

  function warningText(warning) {
    if (!warning) return '';
    const {expected_count:expected, returned_count:received, saved_count:saved} = warning;
    const lines = [];
    if ([expected,received,saved].every(Number.isSafeInteger)) {
      lines.push(t(`请求 ${expected} 张，返回 ${received} 张，已保留 ${saved} 张。`,`Requested ${expected}, received ${received}, kept ${saved}.`));
    }
    for (const item of array(warning.size_mismatches)) {
      if (!Number.isSafeInteger(item?.image) || !string(item.expected) || !string(item.actual)) continue;
      lines.push(t(`第 ${item.image} 张尺寸为 ${item.actual}，请求的是 ${item.expected}。`,`Image ${item.image}: received ${item.actual}, requested ${item.expected}.`));
    }
    return [...lines,...array(warning.issues).filter(string)].join('\n');
  }

  function Row({title,leading,summary,expanded,controls,toggle,action,rowRef,error,warning}) {
    const content = [h('span',{key:'icon',className:'imn-tool-leading'},icon(leading)),h('span',{key:'title',className:'imn-tool-title'},title),
      summary && h('span',{key:'dot',className:'imn-tool-dot','aria-hidden':true}),
      summary && h('span',{key:'summary',className:'imn-tool-summary'},summary),
      toggle && h('span',{key:'arrow',className:'imn-tool-arrow'},icon(expanded?'down':'right',14))];
    return h('div',{className:'imn-tool-head','data-error':error||undefined,'data-warning':warning||undefined},
      toggle ? h('button',{ref:rowRef,type:'button',className:'imn-tool-row','aria-expanded':expanded,'aria-controls':controls,onClick:toggle},...content)
        : h('div',{ref:rowRef,className:'imn-tool-row',tabIndex:-1},...content),action,
      h('span',{className:'imn-tool-live',role:'status'},summary ? `${title}: ${summary}` : ''));
  }

  function useThumbnailMotion(src, suspended) {
    const [node,setNode] = R.useState(null);
    const [playback,setPlayback] = R.useState(null);
    const attempted = R.useRef(null);
    R.useEffect(()=>{
      setPlayback(null);
      if (!src || !node || suspended || attempted.current === src || typeof IntersectionObserver !== 'function' || typeof matchMedia !== 'function') return;
      const motion = matchMedia('(prefers-reduced-motion: reduce)');
      let intersecting = false, disposed = false, timer;
      function stop() {clearTimeout(timer);if (!disposed) setPlayback(value=>value?.stop === stop ? null : value);}
      function update() {
        if (disposed) return;
        if (!intersecting || document.hidden || motion.matches) {
          if (attempted.current === src) stop();
        } else if (attempted.current !== src) {
          // One short preview per mount: avoid nonstop motion and re-fetching on scroll.
          attempted.current = src;
          setPlayback({src,stop});
          timer = setTimeout(stop,5000);
        }
      }
      const observer = new IntersectionObserver(entries=>{
        const entry = entries.at(-1);
        intersecting = !!entry?.isIntersecting;
        update();
      });
      observer.observe(node);
      motion.addEventListener('change',update);
      document.addEventListener('visibilitychange',update);
      return ()=>{
        disposed = true;
        clearTimeout(timer);
        observer.disconnect();
        motion.removeEventListener('change',update);
        document.removeEventListener('visibilitychange',update);
      };
    },[src,node,suspended]);
    return {setNode,playback:!suspended && playback?.src === src ? playback : null,
      ready:current=>setPlayback(value=>value?.stop === current.stop ? {...value,ready:true} : value)};
  }

  function Tile({src, animation, suspendMotion, fallback, label, open, index, caption, metadata, gif, loading}) {
    const [failed,setFailed] = R.useState(null);
    const motion = useThumbnailMotion(animation,suspendMotion);
    const usable = src && failed !== src;
    const frame = caption !== undefined;
    const missing = !usable && !motion.playback?.ready && !loading ? (gif ? t('封面不可用','Cover unavailable') : t('不可用','Unavailable')) : null;
    const state = loading ? t('加载中','Loading') : missing;
    const hint = state ? `${label} · ${state}` : label;
    const canOpen = open && (usable || gif || !frame);
    const note = [metadata,!frame && missing].filter(Boolean).join(' · ');
    const {playback} = motion;
    return h(R.Fragment,null,h('button',{type:'button',ref:animation ? motion.setNode : undefined,className:'imn-tool-thumb','data-frame':frame||undefined,
      'aria-label':hint,title:hint,'aria-haspopup':canOpen ? 'dialog' : undefined,disabled:!canOpen,onClick:canOpen ? open : undefined},
      h('span',{className:'imn-tool-square'},usable ? h('img',{src,alt:'',loading:'lazy',decoding:'async',onError:()=>setFailed(src)})
        : frame ? h('span',{className:'imn-tool-frameState'},state) : icon(fallback,20),
        playback && h('img',{key:playback.src,className:'imn-tool-motion','data-ready':playback.ready,src:playback.src,alt:'',decoding:'async',onLoad:()=>motion.ready(playback),onError:playback.stop}),
        index!==undefined && h('span',{className:'imn-tool-number','aria-hidden':true},index)),
      frame && h('span',{className:'imn-tool-time'},caption)),
      index===undefined && note && h('span',{className:'imn-tool-meta'},note));
  }
  function FrameTile({item,index,loadImage,open}) {
    const [loaded,setLoaded] = R.useState(null);
    R.useEffect(()=>{
      if (!loadImage) return;
      let live = true;
      const finish = src => {if (live) setLoaded({ref:item.ref,loadImage,src:string(src)});};
      Promise.resolve().then(()=>loadImage(item.ref)).then(finish,()=>finish());
      return ()=>{live = false;};
    },[item.ref,loadImage]);
    const resolved = loaded?.ref === item.ref && loaded.loadImage === loadImage;
    const src = resolved ? loaded.src : undefined;
    const label = t(`查看第 ${index+1} 张抽样帧，${item.timeMs} 毫秒`,`View sample ${index+1} at ${frameTime(item.timeMs)}`);
    return h(Tile,{src,fallback:'film',caption:frameTime(item.timeMs),label,loading:!!loadImage && !resolved,open:src ? e=>open(e,{...item,src}) : undefined});
  }

  function Viewer({items,index,move,close,returnTo}) {
    const dialog = R.useRef(null);
    const titleId = R.useId();
    const item = items[index];
    const [failed,setFailed] = R.useState(null);
    R.useEffect(()=>{
      const node = dialog.current;
      if (!node) return;
      if (!node.open) node.showModal();
      return ()=>{if (node.open) node.close();if (returnTo?.isConnected) returnTo.focus({preventScroll:true});};
    },[returnTo]);
    const video = item.type === 'video';
    const title = item.type === 'frame' ? t(`抽样帧 · ${item.timeMs} 毫秒`,`Sampled frame · ${frameTime(item.timeMs)}`)
      : item.layers ? t('合成预览','Composite preview') : item.name;
    const download = item.type === 'gif' ? t('下载 GIF','Download GIF') : video ? t('下载视频','Download video')
      : item.type === 'svg' ? t('下载 SVG','Download SVG') : item.download ? t('下载原图','Download original') : t('下载图片','Download image');
    function handleKey(event) {
      if (event.target?.tagName === 'VIDEO' || items.length < 2 || !['ArrowLeft','ArrowRight'].includes(event.key) || event.altKey || event.ctrlKey || event.metaKey) return;
      event.stopPropagation();event.preventDefault();move(event.key === 'ArrowLeft' ? -1 : 1);
    }
    return h('dialog',{ref:dialog,className:'imn-tool-viewer','data-gallery':items.length>1||undefined,'data-video':video||undefined,'aria-labelledby':titleId,onKeyDown:handleKey,
      onCancel:e=>{e.preventDefault();close();},onClick:e=>{if (e.target === e.currentTarget) close();}},
      h('div',{className:'imn-tool-viewerInner'},
        h('div',{className:'imn-tool-viewerTop'},h('h2',{id:titleId,title},title),
          item.type !== 'frame' && !item.layers && h('a',{className:'imn-tool-action',href:item.download || item.src,download:item.name,'aria-label':`${download}: ${item.name}`},icon('download',14),download),
          h('button',{className:'imn-tool-viewerButton',type:'button',autoFocus:true,onClick:close,'aria-label':t('关闭预览','Close preview')},icon('close'))),
        h('div',{className:'imn-tool-stage'},!item.src || failed === item.src ? h('p',{role:'status'},t('无法打开预览。','Preview unavailable.'))
          : video ? h('video',{key:item.src,src:item.src,poster:item.poster,controls:true,playsInline:true,preload:'metadata','aria-label':title,onError:()=>setFailed(item.src)})
          : h('img',{key:item.src,src:item.src,alt:title,decoding:'async',onError:()=>setFailed(item.src)})),
        item.layers && h('div',{className:'imn-tool-layers','aria-label':t('下载各图层','Download layers')},
          ...item.layers.map(({name,download},i)=>h('a',{key:i,className:'imn-tool-action',title:name,href:download,download:name},icon('download',14),t(`图层 ${i+1}`,`Layer ${i+1}`)))),
        items.length > 1 && h('div',{className:'imn-tool-viewerNav'},
          h('button',{className:'imn-tool-viewerButton',type:'button',onClick:()=>move(-1),'aria-label':t('上一张','Previous image')},icon('left')),
          h('span',{role:'status'},`${index+1} / ${items.length}`),
          h('button',{className:'imn-tool-viewerButton',type:'button',onClick:()=>move(1),'aria-label':t('下一张','Next image')},icon('right')))));
  }

  function dimensions(ref) {return ref?.width > 0 && ref?.height > 0 ? `${ref.width} × ${ref.height}` : null;}
  function meta(item) {
    return [dimensions(item) || dimensions(item.ref), Number.isFinite(item.durationMs) ? t(`${item.durationMs/1000} 秒`,`${item.durationMs/1000} s`) : null,
      Number.isFinite(item.frameCount) ? t(`${item.frameCount} 帧`,`${item.frameCount} frames`) : null].filter(Boolean).join(' · ');
  }

  // A fallback for standalone consumers; DSH always supplies its per-turn hook.
  function useLocalDisclosure() {
    const [expanded,set] = R.useState(false);
    return {expanded,toggle:()=>set(value=>!value)};
  }

  function ToolView({sessionId,callId,phase,block,useDisclosure=useLocalDisclosure,loadImage,kind}) {
    const [folded,setFolded] = R.useState(false);
    const [preview,setPreview] = R.useState(null);
    const rowRef = R.useRef(null);
    const bodyId = R.useId();
    const {expanded:detailsOpen,toggle:toggleDetails} = useDisclosure();
    const {record,summary,meta:resultMeta,images,failure} = result(block);
    const foreign = !own(summary,sessionId) || !own(resultMeta,sessionId);
    const id = string(record.task_id);
    const route = !foreign && sessionId && id ? 'task?' + query(sessionId,id) : null;
    const generation = kind === 'generate';
    const operation = block?.args?.text('action');
    const action = generation ? kind : operation === 'cancel' ? 'cancel' : operation === 'frames' || Array.isArray(record.frames) ? 'frames' : 'get';
    const state = useTask(generation ? route : null,record,sessionId,id);
    const {task} = state;
    const status = task.status;
    const frames = !foreign && action === 'frames' ? frameRecords(record,images) : [];
    const outputs = array(task.media).filter(item=>refId(item?.file));
    const format = outputs[0]?.kind ?? task.output_type ?? record.output_type ?? block?.args?.text('type');
    const video = format === 'video';
    const gif = !video && (array(task.animations).length > 0 || task.images_are === 'first_frames' || format === 'gif');
    const key = route ? anchorKey(sessionId,id) : null;
    const locate = useAnchor(action === 'get' && status === 'completed' && !block?.isError ? key : null);
    const showResult = generation || (action === 'get' && !locate && outputs.length);
    const assets = showResult && route && status === 'completed' ? media(task,images,sessionId,id) : [];
    const hasAssets = assets.length > 0 && !block?.isError;
    R.useEffect(()=>{
      if (!generation || !key || !hasAssets) return;
      const reveal = () => {
        setFolded(false);
        rowRef.current?.scrollIntoView({block:'nearest'});
        rowRef.current?.focus({preventScroll:true});
      };
      anchors.set(key,reveal);changed(key);
      return ()=>{if (anchors.get(key) === reveal) {anchors.delete(key);changed(key);}};
    },[key,hasAssets,generation]);

    const why = foreign ? t('任务属于另一个会话。','Task belongs to another session.') : string(task.error) || failure || state.issue?.message;
    const failed = foreign || status === 'failed' || !!block?.isError || !!state.issue;
    const goodFrames = !failed && frames.length > 0;
    const warning = !failed && status === 'completed' && ['generate','get'].includes(action) ? warningText(task.warning) : '';
    const hasDetails = failed && !!why || goodFrames || (!!warning && !hasAssets);
    const expandAssets = hasAssets && !folded;
    const heading = action === 'generate' ? (video ? t('生成视频','Generate video') : gif ? t('生成 GIF','Generate GIF') : t('生成图片','Generate images'))
      : action === 'frames' ? t('抽取画面','Sample frames') : action === 'cancel' ? t('取消任务','Cancel task') : t('查询任务','Check task');
    const leading = {generate:video?'film':'image',frames:'film',cancel:'stop',get:'list'}[action];
    const count = outputs.length + array(task.animations).filter(item=>refId(item?.file)).length || array(task.images).filter(refId).length;
    let caption = foreign ? why : failed ? (state.issue ? state.issue.cancel ? t('取消请求失败','Cancellation request failed') : t('无法读取任务状态','Could not check task status')
      : action === 'get' && block?.isError ? t('查询失败','Task check failed') : action === 'cancel' && block?.isError ? t('取消请求失败','Cancellation request failed') : statusText('failed',action))
      : goodFrames ? t(`已抽取 ${frames.length} 帧`,`Sampled ${frames.length} frame${frames.length===1?'':'s'}`) : statusText(status,action);
    if (warning) caption = t('部分成功','Partial success');
    if (status==='cancelled' && task.error?.includes('Local wait cancelled')) caption=t('已停止等待，服务商仍可能计费','Stopped waiting. Provider charges may still apply.');
    if (!failed && status === 'completed' && count && ['generate','get'].includes(action)) caption += ` · ${countLabel(count,gif,video,format==='layer')}`;
    if (!caption) caption = phase === 'preparing' ? t('准备中','Preparing') : phase === 'result' ? '' : generation ? t('生成中','Generating') : t('处理中','Working');
    const cancelable = generation && route && !foreign && ['queued','running'].includes(status) && (!state.issue || state.issue.cancel);
    const cancelLabel = state.pending ? t('正在请求取消…','Requesting cancellation…') : t('请求取消','Request cancellation');
    const scope = JSON.stringify([sessionId,callId,id]);
    function openAsset(event,index) {setPreview({scope,index,returnTo:event.currentTarget});}
    function openFrame(event,frame) {setPreview({scope,frame,index:0,returnTo:event.currentTarget});}
    const viewer = preview?.scope === scope && !foreign && (preview.frame ? detailsOpen && goodFrames && [preview.frame] : expandAssets && assets[preview.index] && assets);
    const close = ()=>setPreview(null);
    function toggle() {
      close();
      if (hasAssets) setFolded(value=>!value);
      if (hasDetails) toggleDetails();
    }
    const expandable = hasAssets || hasDetails;
    const expanded = hasAssets ? expandAssets : hasDetails && detailsOpen;
    return h('section',{className:'imn-tool'},sheet(),
      h(Row,{title:heading,leading,summary:caption,controls:bodyId,rowRef,expanded,error:failed,warning:!!warning,toggle:expandable?toggle:undefined,
        action:locate ? h('button',{type:'button',className:'imn-tool-action',onClick:locate},icon('jump',14),t('定位结果','Locate result'))
          : cancelable ? h('button',{type:'button',className:'imn-tool-action',onClick:state.cancel,disabled:state.pending},cancelLabel) : null}),
      expandable && h('div',{id:bodyId,className:'imn-tool-body',hidden:!expanded},
        expandAssets && h('ul',{className:'imn-tool-assets'},...assets.map((item,i)=>h('li',{key:`${item.key}:${i}`,className:'imn-tool-asset'},
          h(Tile,{src:item.poster,animation:item.type==='gif'?item.src:undefined,suspendMotion:!!viewer,gif:item.type==='gif'||item.type==='video',metadata:meta(item),fallback:['gif','video'].includes(item.type)?'film':'image-off',
            label:item.type==='gif'?t(`打开 GIF 预览：${item.name}`,`Open GIF preview: ${item.name}`)
              :item.type==='video'?t(`打开视频：${item.name}`,`Open video: ${item.name}`)
              :item.layers?t('查看合成预览并下载图层','View composite and download layers')
              :t(`查看图片：${item.name}`,`View image: ${item.name}`),index:assets.length > 1 ? i+1 : undefined,open:e=>openAsset(e,i)})))),
        expanded && warning && h('p',{className:'imn-tool-warning'},warning),
        detailsOpen && failed && why && h('p',{className:'imn-tool-error'},why),
        detailsOpen && goodFrames && h('ul',{className:'imn-tool-frames','aria-label':t('按时间排列的抽样帧','Samples in time order')},...frames.map((item,index)=>h('li',{key:item.key},h(FrameTile,{item,index,loadImage,open:openFrame}))))),
      viewer && h(Viewer,{items:viewer,index:preview.index,returnTo:preview.returnTo,close,move:delta=>setPreview(p=>({...p,index:(p.index+delta+viewer.length)%viewer.length}))}));
  }

  return {GenerateView:props=>h(ToolView,{...props,kind:'generate'}),TaskView:props=>h(ToolView,{...props,kind:'task'})};
}
