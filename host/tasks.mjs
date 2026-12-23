const TERMINAL = new Set(['completed', 'failed', 'cancelled']);

function cloneTask(task) {
  return structuredClone(task);
}

/** Session-scoped task registry; task IDs are never looked up without an owner session. */
export function createTaskStore() {
  const sessions = new Map();
  const listeners = new Set();

  const emit = (task) => {
    for (const listener of listeners) listener(cloneTask(task));
  };
  const owned = (sessionId, id) => sessions.get(String(sessionId))?.get(String(id));

  return {
    create(sessionId, value) {
      const owner = String(sessionId);
      let rows = sessions.get(owner);
      if (!rows) sessions.set(owner, rows = new Map());
      const now = Date.now();
      const task = { ...value, session_id: owner, task_id: String(value.task_id), status: value.status ?? 'queued', created_at: now, updated_at: now };
      rows.set(task.task_id, task);
      emit(task);
      return cloneTask(task);
    },
    update(sessionId, id, patch) {
      const task = owned(sessionId, id);
      if (!task) return undefined;
      if (TERMINAL.has(task.status) && patch.status && patch.status !== task.status) return cloneTask(task);
      Object.assign(task, patch, { updated_at: Date.now() });
      emit(task);
      return cloneTask(task);
    },
    get(sessionId, id) {
      const task = owned(sessionId, id);
      return task ? cloneTask(task) : undefined;
    },
    list(sessionId) {
      return [...(sessions.get(String(sessionId))?.values() ?? [])].map(cloneTask).sort((a, b) => a.created_at - b.created_at);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    deleteSession(sessionId) {
      sessions.delete(String(sessionId));
    },
  };
}

const IMAGEN_TOOLS = new Set(['imagen_generate', 'imagen_task']);
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const nonempty = value => typeof value === 'string' && value.length > 0;
const positiveInteger = value => Number.isSafeInteger(value) && value > 0;
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function readSummary(content) {
  try {
    const summary = JSON.parse(content.find(block => block?.type === 'text')?.text);
    return isRecord(summary) ? summary : {};
  } catch { return {}; }
}

function attachmentBlocks(content, type) {
  return new Map(content.filter(block => block?.type === type).map(({ attachment }) => [attachment?.attachmentId, attachment]));
}

function imageRef(value) {
  if (!isRecord(value)) return undefined;
  const { attachmentId, mediaType, bytes, width, height, name, originalDimensions } = value;
  if (!nonempty(attachmentId) || !IMAGE_TYPES.has(mediaType) || !positiveInteger(bytes) || !positiveInteger(width) || !positiveInteger(height)) return undefined;
  if (name !== undefined && typeof name !== 'string') return undefined;
  if (originalDimensions !== undefined && (!positiveInteger(originalDimensions?.width) || !positiveInteger(originalDimensions?.height))) return undefined;
  return { attachmentId, mediaType, bytes, width, height, ...(name !== undefined && { name }),
    ...(originalDimensions && { originalDimensions: { width: originalDimensions.width, height: originalDimensions.height } }) };
}

function recoverImages(refs, summary, content) {
  const blocks = attachmentBlocks(content, 'image');
  // Vision receipts carry the ordered IDs in their blocks. Text-only receipts
  // carry abbreviations whose full identities are pinned by the original refs.
  const ids = summary.images === undefined && blocks.size
    ? content.filter(block => block?.type === 'image').map(block => block.attachment?.attachmentId)
    : summary.images;
  if (ids !== undefined && (!Array.isArray(ids) || !ids.every(nonempty))) return [];
  if (refs !== undefined && (!Array.isArray(refs) || (ids && ids.length !== refs.length))) return [];
  const images = [];
  for (const [index, value] of (refs ?? ids ?? []).entries()) {
    const ref = imageRef(refs ? value : blocks.get(value));
    if (!ref) return [];
    if (ids && ref.attachmentId !== ids[index] && !(/^[a-f0-9]{8,64}$/i.test(ids[index])
      && /^sha256:[a-f0-9]{64}$/.test(ref.attachmentId) && ref.attachmentId.startsWith(`sha256:${ids[index].toLowerCase()}`))) return [];
    const block = blocks.get(ref.attachmentId);
    if (blocks.has(ref.attachmentId) && (!imageRef(block) || ['mediaType', 'bytes', 'width', 'height'].some(key => block[key] !== ref[key]))) return [];
    images.push(ref);
  }
  return images;
}

function recoverAnimations(recorded, content) {
  if (!Array.isArray(recorded)) return [];
  const files = attachmentBlocks(content, 'file');
  return recorded.flatMap(animation => {
    const ref = animation?.file;
    const file = files.get(ref?.attachmentId);
    if (!file || !nonempty(file.attachmentId) || !nonempty(file.name) || !positiveInteger(file.bytes)) return [];
    if (file.name !== ref.name || file.bytes !== ref.bytes) return [];
    const { frameCount, durationMs } = animation;
    if (!positiveInteger(frameCount) || !Number.isSafeInteger(durationMs) || durationMs < 0) return [];
    return [{ file: { attachmentId: file.attachmentId, name: file.name, bytes: file.bytes }, frameCount, durationMs }];
  });
}

function recoverMedia(recorded, content, images) {
  if (!Array.isArray(recorded)) return [];
  const files=attachmentBlocks(content,'file');
  return recorded.flatMap(item=>{
    const ref=item?.file, file=files.get(ref?.attachmentId);
    if (!file || !nonempty(file.attachmentId) || !positiveInteger(file.bytes) || !nonempty(file.name)
      || file.name!==ref.name || file.bytes!==ref.bytes) return [];
    const kind=item.kind;
    if (!['image','svg','video','layer','gif'].includes(kind)) return [];
    const preview=images.find(image=>image.attachmentId===item.preview?.attachmentId);
    const metadata={};
    for (const key of ['width','height','durationMs','frameCount']) if (positiveInteger(item[key])) metadata[key]=item[key];
    return [{kind,file:{attachmentId:file.attachmentId,name:file.name,bytes:file.bytes},...(preview && {preview}),...metadata}];
  });
}

/** Validate original publications in one pass, including text-only results. */
export function recoverTasks(events, sessionId, requestedId) {
  const calls = new Map(), tasks = new Map();
  for (const { type, data, time, seq, surfaceOp, sourceEventSeqs } of events) {
    let message, meta, noticeSource;
    if (type === 'tool/call') {
      if (IMAGEN_TOOLS.has(data.name)) calls.set(data.callId, { turn:data.turn, step:data.step, seq });
      else calls.delete(data.callId);
      continue;
    }
    // A surface rewrite can change content blocks; use the original publication.
    if (surfaceOp !== undefined && surfaceOp !== 'append') continue;
    if (type === 'tool/result') {
      message = data.message;
      const callId = message?.source?.callId;
      const call = calls.get(callId);
      if (data.error || message?.isError || message?.role !== 'tool' || message.source?.kind !== 'tool' || !nonempty(callId) || message.toolCallId !== callId) continue;
      if (!call || data.turn !== call.turn || data.step !== call.step || (sourceEventSeqs && !sourceEventSeqs.includes(call.seq))) continue;
      calls.delete(callId);
      if (isRecord(data.meta)) meta = data.meta;
    } else if (type === 'user/message') {
      message = data;
      const source = message.source;
      if (message.role !== 'user' || source?.kind !== 'imagen-task' || source.form !== 'notice' || !nonempty(source.task_id)) continue;
      if (sessionId !== undefined && source.session_id !== undefined && source.session_id !== sessionId) continue;
      noticeSource = source;
    } else continue;

    const content = message.content ?? [];
    const summary = readSummary(content);
    const recorded = { ...summary, ...meta };
    const taskId = recorded.task_id;
    if (!nonempty(taskId) || (requestedId !== undefined && taskId !== requestedId) || (noticeSource && noticeSource.task_id !== taskId)) continue;
    // Ownerless legacy notices can recover block-backed images only.
    let imageRefs = meta?.images;
    if (nonempty(noticeSource?.session_id)) {
      if (Array.isArray(summary.images) || content.some(block => block?.type === 'image')) imageRefs = noticeSource.images;
      if (noticeSource.animations) recorded.animations = noticeSource.animations;
      if (noticeSource.media) recorded.media = noticeSource.media;
    }
    if (recorded.status !== 'completed') continue;
    if (summary.task_id !== undefined && summary.task_id !== taskId) continue;
    if (summary.status !== undefined && summary.status !== 'completed') continue;
    if (sessionId !== undefined && [summary.session_id, meta?.session_id].some(owner => owner !== undefined && owner !== sessionId)) continue;
    // Sampled frames are not task output, even when metadata repeats the task refs.
    if (summary.frames !== undefined || meta?.frames !== undefined) continue;

    const isGif = summary.images_are === 'first_frames' || recorded.animations !== undefined;
    const animations = recoverAnimations(recorded.animations, content);
    let images = recoverImages(imageRefs, summary, content);
    if (isGif) {
      if (!animations.length) continue;
      // Covers and GIF files are parallel arrays. Do not pair covers with a
      // filtered subset of files. Validated raw GIFs remain available.
      if (animations.length !== recorded.animations.length || images.length !== animations.length) images = [];
    }
    const media=recoverMedia(recorded.media,content,images);
    if (!images.length && !animations.length && !media.length) continue;
    const task = tasks.get(taskId);
    const existingAnimations = task?.animations?.length ?? 0;
    if (task && media.length <= (task.media?.length??0) && (animations.length < existingAnimations || (animations.length === existingAnimations && images.length <= task.images.length))) continue;
    tasks.set(taskId, { task_id: taskId, status: 'completed', created_at: task?.created_at ?? time, updated_at: time, images,
      ...(isRecord(recorded.warning) && { warning: recorded.warning }),
      ...(media.length && {media,output_type:recorded.output_type??media[0].kind}),
      ...(animations.length && { animations }) });
  }
  return tasks;
}

export function recoverTask(events, taskId, sessionId) {
  const task = recoverTasks(events, sessionId, taskId).get(taskId);
  return task && cloneTask(task);
}

/** Look up one task without exposing inherited or other Sessions' task records. */
export async function findTask(ctx, store, sid, id, signal) {
  if (!sid || !id) return undefined;
  signal?.throwIfAborted();
  const live = store.get(sid, id);
  if (live) return live;
  const history = typeof ctx.get === 'function' ? ctx.get('sessionQuery') : ctx.sessionQuery;
  if (!history) return undefined;
  try {
    const observation = await history.observeSession(sid, { signal, projectionMode: 'none' });
    try {
      if (observation.header.id !== sid) return undefined;
      const task = recoverTask(observation.events.slice(observation.inheritedEventCount), id, sid);
      return task && { ...task, session_id: sid };
    } finally {
      observation[Symbol.dispose]();
    }
  } catch (error) {
    if (error?.code === 'SESSION_QUERY_SESSION_NOT_FOUND') return undefined;
    throw error;
  }
}

/** Remove internal provider details before exposing one task to UI routes. */
export function projectTask(task) {
  if (!task) return undefined;
  const { task_id, status, created_at, updated_at, model, prompt, count, images, animations, error, progress } = task;
  return {
    task_id, status, created_at, updated_at,
    ...(model === undefined ? {} : { model }),
    ...(prompt === undefined ? {} : { prompt }),
    ...(count === undefined ? {} : { count }),
    images: images ?? [],
    ...(task.media?.length && {media:task.media,output_type:task.output_type}),
    ...(animations?.length ? { animations } : {}),
    ...(task.warning && { warning: task.warning }),
    ...(error === undefined ? {} : { error }),
    ...(progress === undefined ? {} : { progress }),
  };
}
