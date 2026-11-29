import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { createTaskStore, findTask, projectTask, recoverTask } from './tasks.mjs';

test('task store scopes lookup and cancellation-compatible updates by session', () => {
  const store = createTaskStore();
  store.create('s1', { task_id: 't1', status: 'queued', images: [] });
  assert.equal(store.get('s2', 't1'), undefined);
  assert.equal(store.update('s2', 't1', { status: 'cancelled' }), undefined);
  assert.equal(store.get('s1', 't1').status, 'queued');
  store.update('s1', 't1', { status: 'cancelled' });
  assert.equal(store.update('s1', 't1', { status: 'completed' }).status, 'cancelled');
});

test('task store publishes snapshots and list stays session-local', () => {
  const store = createTaskStore();
  const seen = [];
  store.subscribe(task => seen.push(task));
  store.create('s1', { task_id: 'a', status: 'running', images: [] });
  store.create('s2', { task_id: 'b', status: 'completed', images: [] });
  store.update('s1', 'a', { status: 'completed', progress: 1 });
  assert.deepEqual(store.list('s1').map(task => task.task_id), ['a']);
  assert.deepEqual(store.list('s2').map(task => task.task_id), ['b']);
  assert.equal(seen.length, 3);
  assert.equal(seen[2].progress, 1);
});

test('public projection includes task-card fields and excludes internal control fields', () => {
  const projected = projectTask({
    task_id: 'id', session_id: 'secret-session', status: 'completed', created_at: 1, updated_at: 2,
    model: 'm', prompt: 'p', count: 2, images: [{ attachmentId: 'att' }], error: undefined,
    progress: 1, background: true, wakeSent: true,
  });
  assert.deepEqual(projected, {
    task_id: 'id', status: 'completed', created_at: 1, updated_at: 2,
    model: 'm', prompt: 'p', count: 2, images: [{ attachmentId: 'att' }], progress: 1,
  });
});

const file = { attachmentId: 'gif', name: 'original.gif', bytes: 12 };
const image = { attachmentId: 'still', mediaType: 'image/png' };
const animations = [{ file, frameCount: 2, durationMs: 300 }];
const summary = { task_id: 't', session_id: 's', status: 'completed', animations, images: [image.attachmentId], images_are: 'first_frames' };
const text = value => ({ type: 'text', text: JSON.stringify(value) });
const content = [text(summary), { type: 'file', attachment: file }, { type: 'image', attachment: image }];
const call = (name = 'imagen_generate', callId = 'c') => ({ type: 'tool/call', data: { name, callId } });
const result = (payload = content, meta, callId = 'c', time = 1) => ({
  type: 'tool/result', time, data: { message: { source: { callId }, content: payload }, meta },
});
const notice = (payload = content, owner = 's') => ({
  type: 'user/message', time: 2, data: { source: { kind: 'imagen-task', form: 'notice', task_id: 't', session_id: owner }, content: payload },
});

test('completed GIFs recover from earlier tool results and background notices', () => {
  const frameResult = result([text({ ...summary, frames: [{ attachment_id: 'frame', time_ms: 100 }] })], { animations }, 'd', 3);
  assert.deepEqual(recoverTask([call(), result(), call('imagen_task', 'd'), frameResult], 't', 's'), {
    task_id: 't', status: 'completed', created_at: 1, updated_at: 1, images: [image], animations,
  });
  assert.deepEqual(recoverTask([notice()], 't', 's')?.animations, animations);
  assert.deepEqual(recoverTask([call(), result([{ type: 'file', attachment: file }], summary)], 't', 's')?.animations, animations);
});

test('GIF task history rejects unknown tools, wrong owners and unbacked file metadata', () => {
  assert.equal(recoverTask([call('unrelated'), result()], 't', 's'), undefined);
  assert.equal(recoverTask([result()], 't', 's'), undefined);
  assert.equal(recoverTask([call(), result(content, { session_id: 'another' })], 't', 's'), undefined);
  assert.equal(recoverTask([notice(content, 'another')], 't', 's'), undefined);
  assert.equal(recoverTask([call(), result([text(summary)])], 't', 's'), undefined);
  assert.equal(recoverTask([call(), result([text(summary), { type: 'file', attachment: { ...file, bytes: 999 } }])], 't', 's'), undefined);
});

test('single-task lookup uses live data first and excludes fork-inherited events', async () => {
  const store = createTaskStore(), events = [call(), result(), notice()], signal = new AbortController().signal;
  const snapshots = [], inspections = [];
  const ctx = { get: key => key === 'sessionQuery' ? { inspectSession(sid, read, abort) {
    inspections.push([sid, abort]);
    if (sid === 'missing') throw Object.assign(Error('not found'), { code: 'SESSION_QUERY_SESSION_NOT_FOUND' });
    return read({ id: sid, inheritedEventCount: 2, snapshotEvents(start) { snapshots.push(start); return events.slice(start); } });
  } } : undefined };
  store.create('live', { task_id: 't', status: 'running' });
  assert.equal((await findTask(ctx, store, 'live', 't', signal)).status, 'running');
  assert.deepEqual(inspections, []);
  assert.equal(await findTask(ctx, store, 'fork', 't', signal), undefined);
  const restored = await findTask(ctx, store, 's', 't', signal);
  assert.equal(restored.session_id, 's');
  assert.deepEqual(projectTask(restored).animations, animations);
  assert.equal(await findTask(ctx, store, 'missing', 't', signal), undefined);
  assert.deepEqual(inspections, [['fork', signal], ['s', signal], ['missing', signal]]);
  assert.deepEqual(snapshots, [2, 2]);
  await assert.rejects(findTask(ctx, store, 's', 't', AbortSignal.abort()), { name: 'AbortError' });
});

async function loadApi() {
  const standins = {
    '@deepseek-ai/schemastery': 'const schema=new Proxy({}, {get:()=>()=>schema}); export default schema;',
    '@deepseek-ai/dsh-credentials': 'export const credentialKey=(scope,id)=>`${scope}/${id}`;',
  };
  const hooks = registerHooks({ resolve(spec, ctx, next) {
    if (!Object.hasOwn(standins, spec)) return next(spec, ctx);
    return { url: `data:text/javascript,${encodeURIComponent(standins[spec])}`, shortCircuit: true };
  } });
  try { return await import('./api.mjs'); }
  finally { hooks.deregister(); }
}

test('animation route streams original chunks only for completed task attachments', async () => {
  const { installApi } = await loadApi();
  const body = new Uint8Array([71, 73, 70, 56, 57, 97, 1, 2, 3, 4, 5, 59]);
  const chunks = [body.slice(0, 6), body.slice(6)], routes = new Map(), reads = [], inspections = [];
  const ctx = {
    connection: { fetch: { register(route) { routes.set(route.path, route.fetch); return () => routes.delete(route.path); } } },
    logger: { warn(...args) { assert.fail(args.join(' ')); } },
    get: key => key === 'sessionQuery' ? { inspectSession(sid, read, signal) {
      inspections.push([sid, signal]);
      return read({ id: sid, inheritedEventCount: 0, snapshotEvents: () => sid === 's' ? [notice()] : [] });
    } } : undefined,
    attachments: {
      async *readFileStream(ref, signal) { reads.push([ref, signal]); yield* chunks; },
      async readImage(ref, signal) { assert.deepEqual(ref, image); assert.equal(signal.aborted, false); return { data: new Uint8Array([9]) }; },
    },
  };
  const api = installApi(ctx, { connections: [], workflows: [] });
  const request = (path, search, init) => new Request(`http://localhost/api/imagen/${path}?${search}`, init);
  const send = (path, req) => routes.get(`/api/imagen/${path}`)(req);
  api.taskStore.create('s', { task_id: 'active', status: 'running', animations, images: [image] });
  api.taskStore.create('s', { task_id: 'live', status: 'completed', animations, images: [image] });
  try {
    for (const search of ['session=wrong&id=t&attachment=gif', 'session=s&id=active&attachment=gif', 'session=s&id=t&attachment=still', 'id=t&attachment=gif']) {
      assert.equal((await send('animation', request('animation', search))).status, 404);
    }
    assert.deepEqual(reads, []);
    for (const id of ['t', 'live']) {
      const req = request('animation', `session=s&id=${id}&attachment=gif`);
      const res = await send('animation', req);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('content-type'), 'image/gif');
      assert.equal(res.headers.get('cache-control'), 'no-store');
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(res.headers.get('content-length'), null);
      const actual = [];
      for await (const chunk of res.body) actual.push(chunk);
      assert.deepEqual(actual, chunks);
      assert.deepEqual(reads.at(-1), [file, req.signal]);
      if (id === 't') assert.deepEqual(inspections.at(-1), ['s', req.signal]);
    }
    const task = await (await send('task', request('task', 'session=s&id=t'))).json();
    assert.deepEqual(task.task.animations, animations);
    const list = await (await send('tasks', request('tasks', 'session=s'))).json();
    assert.deepEqual(list.tasks.map(t => t.task_id), ['active', 'live']);
    const still = await send('image', request('image', 'session=s&id=live&attachment=still'));
    assert.equal(still.headers.get('content-type'), 'image/png');
    assert.deepEqual(new Uint8Array(await still.arrayBuffer()), new Uint8Array([9]));
    assert.equal((await send('image', request('image', 'session=s&id=live&attachment=gif'))).status, 404);
  } finally {
    api.dispose();
  }
});
