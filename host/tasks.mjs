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

/** Remove internal provider details before exposing one task to UI routes. */
export function projectTask(task) {
  if (!task) return undefined;
  const { task_id, status, created_at, updated_at, model, prompt, count, images, error, progress } = task;
  return {
    task_id, status, created_at, updated_at,
    ...(model === undefined ? {} : { model }),
    ...(prompt === undefined ? {} : { prompt }),
    ...(count === undefined ? {} : { count }),
    images: images ?? [],
    ...(error === undefined ? {} : { error }),
    ...(progress === undefined ? {} : { progress }),
  };
}
