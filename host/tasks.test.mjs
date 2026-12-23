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
const image = { attachmentId: 'still', mediaType: 'image/png', name: 'cover.png', bytes: 45, width: 16, height: 24 };
const staticImage = { ...image, attachmentId: 'static', name: 'static.png', originalDimensions: { width: 32, height: 48 } };
const animations = [{ file, frameCount: 2, durationMs: 300 }];
const summary = { task_id: 't', session_id: 's', status: 'completed', animations, images: [image.attachmentId], images_are: 'first_frames' };
const staticSummary = { task_id: 'static-task', status: 'completed', images: [staticImage.attachmentId] };
const staticMeta = { ...staticSummary, images: [staticImage] };
const text = value => ({ type: 'text', text: JSON.stringify(value) });
const content = [text(summary), { type: 'file', attachment: file }, { type: 'image', attachment: image }];
const call = (name = 'imagen_generate', callId = 'c', step = 1) => ({ type: 'tool/call', data: { turn: 1, step, name, callId } });
const result = (payload = content, meta, callId = 'c', time = 1, step = 1) => ({
  type: 'tool/result', time, surfaceOp: 'append', data: { turn: 1, step, message: { role: 'tool', source: { kind: 'tool', callId }, toolCallId: callId, content: payload }, meta },
});
const notice = (payload = content, owner = 's', taskId = 't', images) => ({
  type: 'user/message', time: 2, surfaceOp: 'append', data: { role: 'user', source: { kind: 'imagen-task', form: 'notice', task_id: taskId,
    ...(owner && { session_id: owner }), ...(images !== undefined && { images }) }, content: payload },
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

test('completed static images recover from full tool metadata without vision, or matching summary image blocks', () => {
  const plain = [text(staticSummary)];
  const visible = [...plain, { type: 'image', attachment: staticImage }];
  const histories = [
    [call(), result(plain, staticMeta)],
    [call(), result(visible)],
    [notice(visible, null, 'static-task')],
  ];
  for (const events of histories) {
    assert.equal(recoverTask(events, 'static-task', 's')?.status, 'completed');
    assert.deepEqual(recoverTask(events, 'static-task', 's')?.images, [staticImage]);
  }
  assert.equal(recoverTask([notice(plain, null, 'static-task')], 'static-task', 's'), undefined);
});

test('static history rejects untrusted callers, unbacked blocks, and mismatched or malformed image metadata', () => {
  const plain = [text(staticSummary)];
  const visible = [...plain, { type: 'image', attachment: staticImage }];
  const wrongToolCallId = result(plain, staticMeta);
  wrongToolCallId.data.message.toolCallId = 'unrelated';
  const wrongSourceKind = result(plain, staticMeta);
  wrongSourceKind.data.message.source.kind = 'user';
  const failed = result(plain, staticMeta);
  failed.data.message.isError = true;
  const ordinaryUser = notice(visible, null, 'static-task');
  ordinaryUser.data.source = { kind: 'user' };
  const histories = [
    [result(plain, staticMeta)],
    [call('unrelated'), result(plain, staticMeta)],
    [call(), call('unrelated', 'c', 2), result(plain, staticMeta, 'c', 2, 2)],
    [call(), wrongToolCallId],
    [call(), wrongSourceKind],
    [call(), failed],
    [ordinaryUser],
    [notice(visible, 'wrong', 'static-task')],
    [notice(visible, null, 'other-task')],
    [notice([text({ ...staticSummary, images: ['not-present'] }), visible[1]], null, 'static-task')],
    [notice([text({ ...staticSummary, images: [staticImage] })], null, 'static-task')],
    [call(), result(plain, { ...staticMeta, task_id: 'another' })],
    [call(), result([text({ ...staticSummary, task_id: 'another' })], staticMeta)],
    [call(), result(plain, { ...staticMeta, session_id: 'wrong' })],
    [call(), result(plain, { ...staticMeta, images: [image] })],
    [call(), result(plain, { ...staticMeta, images: [{ ...staticImage, mediaType: 'text/html' }] })],
    [call(), result(plain, { ...staticMeta, images: [{ ...staticImage, width: 0 }] })],
    [call(), result(visible, { ...staticMeta, images: [{ ...staticImage, bytes: 54 }] })],
  ];
  for (const events of histories) assert.equal(recoverTask(events, 'static-task', 's'), undefined);
});

test('text-only background notices recover owned static images and GIF covers from their source refs', () => {
  const plain = [text(staticSummary)];
  const staticNotice = notice(plain, 's', 'static-task', [staticImage]);
  assert.deepEqual(recoverTask([staticNotice], 'static-task', 's')?.images, [staticImage]);

  const gifNotice = notice([text(summary), { type: 'file', attachment: file }], 's', 't', [image]);
  const gifTask = recoverTask([gifNotice], 't', 's');
  assert.deepEqual(gifTask?.images, [image]);
  assert.deepEqual(gifTask?.animations, animations);
  assert.equal(recoverTask([notice([text(summary)], 's', 't', [image])], 't', 's'), undefined);

  const wrongKind = structuredClone(staticNotice);
  wrongKind.data.source.kind = 'user';
  const wrongRole = structuredClone(staticNotice);
  wrongRole.data.role = 'assistant';
  for (const candidate of [
    wrongKind,
    wrongRole,
    notice(plain, 'another', 'static-task', [staticImage]),
    notice(plain, null, 'static-task', [staticImage]),
    notice([text({ ...staticSummary, images: undefined })], 's', 'static-task', [staticImage]),
    notice(plain, 's', 'other-task', [staticImage]),
    notice(plain, 's', 'static-task', [image]),
    notice([...plain, { type: 'image', attachment: { ...staticImage, bytes: 54 } }], 's', 'static-task', [staticImage]),
  ]) assert.equal(recoverTask([candidate], 'static-task', 's'), undefined);
});

test('history pairs original tool results with the cited call in the same turn and step', () => {
  const originalCall = { ...call(), seq: 4 };
  const original = { ...result([text(staticSummary)], staticMeta), seq: 5, sourceEventSeqs: [4] };
  const otherImage = { ...staticImage, attachmentId: 'rewrite' };
  const rewrittenSummary = { ...staticSummary, images: [otherImage.attachmentId] };
  const rewrite = { ...result([text(rewrittenSummary), { type: 'image', attachment: otherImage }]), seq: 6, sourceEventSeqs: [4], surfaceOp: 'patch' };
  assert.deepEqual(recoverTask([originalCall, original, rewrite], 'static-task', 's')?.images, [staticImage]);
  for (const candidate of [
    { ...original, sourceEventSeqs: [3] },
    { ...original, data: { ...original.data, turn: 2 } },
    { ...original, data: { ...original.data, step: 2 } },
    rewrite,
  ]) assert.equal(recoverTask([originalCall, candidate], 'static-task', 's'), undefined);
});

test('later GIF lookups and sampled-frame results cannot shrink or reorder complete GIF output', () => {
  const secondImage = { ...image, attachmentId: 'still-2' };
  const secondFile = { ...file, attachmentId: 'gif-2', name: 'second.gif' };
  const bothImages = [image, secondImage];
  const bothAnimations = [...animations, { ...animations[0], file: secondFile }];
  const completeSummary = { ...summary, images: bothImages.map(ref => ref.attachmentId), animations: bothAnimations };
  const files = bothAnimations.map(ref => ({ type: 'file', attachment: ref.file }));
  const noVision = result([text(completeSummary), ...files], { ...completeSummary, images: bothImages });
  const reorderedBlocks = [text(completeSummary), ...files, ...[...bothImages].reverse().map(attachment => ({ type: 'image', attachment }))];
  const noCovers = [text(completeSummary), ...files];
  const frames = [{ attachment_id: 'sampled', time_ms: 100 }];
  const sampled = result([text({ ...completeSummary, frames }), { type: 'image', attachment: { ...image, attachmentId: 'sampled' } }], { ...completeSummary, images: bothImages, frames }, 'f', 4);
  const narrow = result(content, { ...summary, images: [image] }, 'n', 3);
  const coverless = result(noCovers, undefined, 'x', 5);
  const extraStatic = result([text({ ...staticSummary, task_id: 't' })], { ...staticMeta, task_id: 't' }, 'z', 6);
  for (const first of [[call(), noVision], [notice(reorderedBlocks)]]) {
    const events = [...first, call('imagen_task', 'n'), narrow, call('imagen_task', 'f'), sampled, call('imagen_task', 'x'), coverless, call('imagen_task', 'z'), extraStatic];
    const recovered = recoverTask(events, 't', 's');
    assert.deepEqual(recovered?.animations, bothAnimations);
    assert.deepEqual(recovered?.images, bothImages);
  }
  const partialNotice = notice([...noCovers, reorderedBlocks.at(-2)]);
  assert.deepEqual(recoverTask([partialNotice], 't', 's')?.animations, bothAnimations);
  assert.deepEqual(recoverTask([partialNotice], 't', 's')?.images, []);
  const missingFirstFile = notice([text(completeSummary), files[1]], 's', 't', bothImages);
  assert.deepEqual(recoverTask([missingFirstFile], 't', 's')?.animations, [bothAnimations[1]]);
  assert.deepEqual(recoverTask([missingFirstFile], 't', 's')?.images, []);
  assert.deepEqual(recoverTask([notice(noCovers), call(), noVision], 't', 's')?.images, bothImages);
});

test('single-task lookup uses live data first and excludes fork-inherited events', async () => {
  const store = createTaskStore(), events = [call(), result(), notice()], signal = new AbortController().signal;
  const disposed = [], inspections = [];
  const ctx = { get: key => key === 'sessionQuery' ? { observeSession(sid, { signal: abort, projectionMode }) {
    assert.equal(projectionMode, 'none');
    inspections.push([sid, abort]);
    if (sid === 'missing') throw Object.assign(Error('not found'), { code: 'SESSION_QUERY_SESSION_NOT_FOUND' });
    return { header: { id: sid }, inheritedEventCount: 2, events, [Symbol.dispose]() { disposed.push(sid); } };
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
  assert.deepEqual(disposed, ['fork', 's']);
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
    get: key => key === 'sessionQuery' ? { observeSession(sid, { signal }) {
      inspections.push([sid, signal]);
      return { header: { id: sid }, inheritedEventCount: 0, events: sid === 's' ? [notice()] : [], [Symbol.dispose]() {} };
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
    for (const id of ['t', 'live']) {
      const still = await send('image', request('image', `session=s&id=${id}&attachment=still`));
      assert.equal(still.status, 200);
      assert.equal(still.headers.get('content-type'), 'image/png');
      assert.deepEqual(new Uint8Array(await still.arrayBuffer()), new Uint8Array([9]));
    }
    assert.equal((await send('image', request('image', 'session=s&id=live&attachment=gif'))).status, 404);
  } finally {
    api.dispose();
  }
});

test('image route resolves durable static bytes and never reads an attachment outside its owned task', async () => {
  const { installApi } = await loadApi();
  const events = [call(), result([text(staticSummary)], staticMeta)];
  const routes = new Map(), reads = [], inspections = [];
  const bytes = new Uint8Array([1, 4, 9]);
  const ctx = {
    connection: { fetch: { register(route) { routes.set(route.path, route.fetch); return () => routes.delete(route.path); } } },
    logger: { warn(...args) { assert.fail(args.join(' ')); } },
    get: key => key === 'sessionQuery' ? { observeSession(sid, { signal }) {
      inspections.push([sid, signal]);
      if (sid === 'missing') throw Object.assign(Error('not found'), { code: 'SESSION_QUERY_SESSION_NOT_FOUND' });
      return { header: { id: sid }, inheritedEventCount: sid === 'fork' ? 1 : 0, events: sid === 'wrong' ? [] : events, [Symbol.dispose]() {} };
    } } : undefined,
    attachments: { async readImage(ref, signal) { reads.push([ref, signal]); return { data: bytes }; } },
  };
  const api = installApi(ctx, { connections: [], workflows: [] });
  const request = search => new Request(`http://localhost/api/imagen/image?${search}`);
  const send = req => routes.get('/api/imagen/image')(req);
  const match = 'id=static-task&attachment=static';
  try {
    for (const search of ['attachment=static', match, 'session=s&id=static-task', 'session=s&attachment=static']) {
      assert.equal((await send(request(search))).status, 404);
    }
    assert.deepEqual(inspections, []);
    for (const search of [`session=fork&${match}`, `session=wrong&${match}`, `session=missing&${match}`, 'session=s&id=unrelated&attachment=static', 'session=s&id=static-task&attachment=arbitrary']) {
      assert.equal((await send(request(search))).status, 404);
    }
    assert.deepEqual(reads, []);
    const req = request(`session=s&${match}`);
    const response = await send(req);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'image/png');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(new Uint8Array(await response.arrayBuffer()), bytes);
    assert.deepEqual(reads, [[staticImage, req.signal]]);
    assert.deepEqual(inspections.at(-1), ['s', req.signal]);
  } finally {
    api.dispose();
  }
});
