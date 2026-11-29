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

function readSummary(content) {
  try { return JSON.parse(content.find(block => block.type === 'text')?.text) ?? {}; }
  catch { return {}; }
}

/** Recover only completed GIF output carried by a tool result or an Imagen notice. */
export function recoverTask(events, taskId, sessionId) {
  const calls = new Set();
  let task;
  for (const { type, data, time } of events) {
    let message, meta;
    if (type === 'tool/call') {
      if (IMAGEN_TOOLS.has(data.name)) calls.add(data.callId);
      continue;
    }
    if (type === 'tool/result') {
      message = data.message;
      if (data.error || message?.isError || !calls.has(message?.source?.callId)) continue;
      meta = data.meta;
    } else if (type === 'user/message') {
      message = data;
      const source = message.source;
      if (source?.kind !== 'imagen-task' || source.form !== 'notice' || source.task_id !== taskId) continue;
      if (sessionId !== undefined && source.session_id !== undefined && source.session_id !== sessionId) continue;
    } else continue;

    const content = message?.content ?? [];
    const summary = readSummary(content);
    const recorded = { ...summary, ...meta };
    if (recorded.task_id !== taskId || recorded.status !== 'completed' || !Array.isArray(recorded.animations)) continue;
    if (sessionId !== undefined && [summary.session_id, meta?.session_id].some(owner => owner !== undefined && owner !== sessionId)) continue;
    const files = new Map(content.filter(block => block.type === 'file').map(({ attachment }) => [attachment?.attachmentId, attachment]));
    const animations = recorded.animations.flatMap(animation => {
      const ref = animation?.file;
      const file = files.get(ref?.attachmentId);
      if (!file || typeof file.attachmentId !== 'string' || !file.attachmentId || typeof file.name !== 'string' || !file.name || !Number.isSafeInteger(file.bytes) || file.bytes <= 0) return [];
      if (file.name !== ref.name || file.bytes !== ref.bytes) return [];
      const { frameCount, durationMs } = animation;
      if (!Number.isSafeInteger(frameCount) || frameCount < 1 || !Number.isSafeInteger(durationMs) || durationMs < 0) return [];
      return [{ file: { attachmentId: file.attachmentId, name: file.name, bytes: file.bytes }, frameCount, durationMs }];
    });
    // A later frames inspection has no file blocks and must not replace a durable result.
    if (!animations.length) continue;
    const imageBlocks = new Map(content.filter(block => block.type === 'image').map(({ attachment }) => [attachment?.attachmentId, attachment]));
    const images = Array.isArray(recorded.images) ? recorded.images.map(ref => typeof ref === 'string' ? imageBlocks.get(ref) : ref).filter(ref => typeof ref?.attachmentId === 'string') : [];
    task = { task_id: taskId, status: 'completed', created_at: task?.created_at ?? time, updated_at: time, images, animations };
  }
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
    return await history.inspectSession(sid, session => {
      if (session.id !== sid) return undefined;
      const task = recoverTask(session.snapshotEvents(session.inheritedEventCount), id, sid);
      return task && { ...task, session_id: sid };
    }, signal);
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
    ...(animations?.length ? { animations } : {}),
    ...(error === undefined ? {} : { error }),
    ...(progress === undefined ? {} : { progress }),
  };
}
