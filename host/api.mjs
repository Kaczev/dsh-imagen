import { createTaskStore, projectTask } from './tasks.mjs';
import { createConfiguration, defaults, loadKreaGraph } from './config.mjs';
import { isDeepStrictEqual } from 'node:util';

import { discoverWorkflows } from './workflows.mjs';

const ROOT = '/api/imagen';
const NO_STORE = { 'cache-control': 'no-store' };
const json = (body, status = 200) => Response.json(body, { status, headers: NO_STORE });
const failure = (error, status = 400) => json({ ok: false, message: error instanceof Error ? error.message : String(error) }, status);
const readJson = async request => {
  if (Number(request.headers.get('content-length') || 0) > 8_000_000) throw Error('Request body is too large.');
  return request.json();
};

export function installApi(ctx, config, onSave, taskStore = createTaskStore()) {
  const state = createConfiguration(ctx, config, onSave);
  let toolApi;
  const routes = [];
  const route = (path, methods, fn) => routes.push(ctx.connection.fetch.register({ path, methods, requestBody: 'buffered', fetch: async request => {
    if (!methods.includes(request.method)) return failure(Error('Method not allowed.'), 405);
    try { return await fn(request); } catch (error) { ctx.logger.warn('dsh-imagen request failed', error); return failure(error); }
  } }));
  route(`${ROOT}/config`, ['GET', 'POST'], async request => request.method === 'GET'
    ? json(await state.publicConfig())
    : json(await state.save(await readJson(request))));
  route(`${ROOT}/workflows`, ['POST'], async request => {
    const {folder} = await readJson(request);
    return json({workflows:await discoverWorkflows(folder)});
  });
  route(`${ROOT}/models`, ['POST'], async request => {
    const body = await readJson(request);
    return json({ models: await state.discover(body.url, body.apiKey, body.id) });
  });
  route(`${ROOT}/selection`, ['GET', 'POST'], async request => {
    const url = new URL(request.url);
    const sessionId = url.searchParams.get('session');
    if (!sessionId) return failure(Error('A session id is required.'));
    if (request.method === 'GET') return json(await state.selection(sessionId));
    const body = await readJson(request);
    return json(await state.setSelection(sessionId, body.id, body.resolution));
  });
  route(`${ROOT}/image`, ['GET'], async request => {
    const params = new URL(request.url).searchParams;
    const task = taskStore.get(params.get('session'), params.get('id'));
    const ref = task?.images?.find(image => image.attachmentId === params.get('attachment'));
    if (!ref) return failure(Error('Image not found.'), 404);
    const { data } = await ctx.attachments.readImage(ref, request.signal);
    return new Response(data, { headers: { ...NO_STORE, 'content-type': ref.mediaType } });
  });
  const taskRoute = async request => {
    const url = new URL(request.url);
    const session = url.searchParams.get('session'), id = url.searchParams.get('id');
    if (!session) return failure(Error('A session id is required.'));
    if (request.method === 'GET') {
      if (id) return json({ task: toolApi?.getTask(session, id) ?? null });
      return json({ tasks: toolApi?.listTasks(session) ?? taskStore.list(session).map(projectTask) });
    }
    if (!id) return failure(Error('A task id is required.'));
    const cancelled = toolApi?.cancelTask(session, id);
    if (cancelled === undefined) return failure(Error('Task not found.'), 404);
    return json({ task: cancelled });
  };
  route(`${ROOT}/task`, ['GET', 'POST'], taskRoute);
  route(`${ROOT}/tasks`, ['GET'], taskRoute);
  return {
    state, taskStore,
    attachTools(value) { toolApi = value; },
    dispose() { for (const dispose of routes.splice(0)) dispose(); },
  };
}

export async function applySavedDefaults(config) {
  const clean = defaults(config);
  // Older versions could save the bundled example along with unrelated settings.
  const isBundledExample = flow => flow.id === 'krea-2' && !flow.path && flow.krea &&
    flow.name === 'Krea 2 Turbo' && flow.url === 'http://127.0.0.1:8188';
  if (clean.workflows.some(isBundledExample)) {
    const bundledGraph = await loadKreaGraph();
    clean.workflows = clean.workflows.filter(flow =>
      !isBundledExample(flow) || !isDeepStrictEqual(flow.graph, bundledGraph));
  }
  return clean;
}
