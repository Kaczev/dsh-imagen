import { createTaskStore, findTask, projectTask } from './tasks.mjs';
import { createConfiguration, ConfigRevisionConflict } from './config.mjs';

import { discoverWorkflows } from './workflows.mjs';

const ROOT = '/api/imagen';
const NO_STORE = { 'cache-control': 'no-store' };
const json = (body, status = 200) => Response.json(body, { status, headers: NO_STORE });
const failure = (error, status = 400) => json({ ok: false, message: error instanceof Error ? error.message : String(error) }, status);
const readJson = async request => {
  if (Number(request.headers.get('content-length') || 0) > 8_000_000) throw Error('Request body is too large.');
  return request.json();
};

function byteRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header);
  if (!match || (!match[1] && !match[2])) return;
  const start = match[1] ? Number(match[1]) : Math.max(0,size-Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]),size-1) : size-1;
  if (start <= end) return {start,end};
}

async function* byteSlice(stream, start, end, size) {
  let offset = 0;
  for await (const chunk of stream) {
    const next = offset + chunk.byteLength;
    if (next > size) throw Error('Attachment exceeds its recorded length.');
    if (next > start && offset <= end) yield chunk.subarray(Math.max(0,start-offset),end+1-offset);
    offset = next;
    if (offset > end && end < size-1) return;
  }
  if (offset !== size) throw Error('Incomplete file attachment.');
}

function originalResponse(request, attachments, item, download) {
  const {file,kind} = item;
  const size = file.bytes;
  const range = request.headers.get('range');
  const part = range === null ? {start:0,end:size-1} : byteRange(range,size);
  const headers = {...NO_STORE, 'accept-ranges':'bytes','x-content-type-options':'nosniff',
    'content-security-policy':"default-src 'none'; sandbox"};
  if (!part) return new Response(null,{status:416,headers:{...headers,'content-range':`bytes */${size}`}});
  const {start,end} = part;
  headers['content-length'] = String(end-start+1);
  if (range !== null) headers['content-range'] = `bytes ${start}-${end}/${size}`;
  // SVG and raster originals are never embedded: the only display route is /image.
  headers['content-type'] = kind === 'video' ? 'video/mp4' : kind === 'gif' ? 'image/gif' : 'application/octet-stream';
  if (!['video','gif'].includes(kind) || download) {
    const name = file.name.replace(/[^\w.-]/g,'_');
    headers['content-disposition'] = `attachment; filename="${name}"`;
  }
  const body = request.method === 'HEAD' ? null : ReadableStream.from(byteSlice(
    attachments.readFileStream(file,request.signal),start,end,size));
  return new Response(body,{status:range===null ? 200 : 206,headers});
}

export function installApi(ctx, config, onSave, taskStore = createTaskStore()) {
  let toolApi;
  const streams = new Set();
  const encoder = new TextEncoder();
  const selectionChanged = encoder.encode('data: selection\n\n');
  const configChanged = encoder.encode('data: config\n\n');
  const heartbeat = encoder.encode(': keep-alive\n\n');
  const state = createConfiguration(ctx, config, async next => {
    for (const stream of streams) stream.invalidate();
    await onSave?.(next);
    toolApi?.refreshSelections();
  }, sessionId => {
    for (const stream of streams) if (stream.sessionId === sessionId) stream.invalidate();
  });
  const routes = [];
  const route = (path, methods, fn) => routes.push(ctx.connection.fetch.register({ path, methods, requestBody: 'buffered', fetch: async request => {
    if (!methods.includes(request.method)) return failure(Error('Method not allowed.'), 405);
    try { return await fn(request); } catch (error) {
      if (error instanceof ConfigRevisionConflict) return failure(error, 409);
      ctx.logger.warn('dsh-imagen request failed', error);
      return failure(error);
    }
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
    return json(await state.discover(body.url, body.apiKey, body.id, body.useSavedKey, body.configRevision, body.protocol, body.auth, true));
  });
  route(`${ROOT}/selection`, ['GET', 'POST'], async request => {
    const url = new URL(request.url);
    const sessionId = url.searchParams.get('session');
    if (!sessionId) return failure(Error('A session id is required.'));
    if (request.method === 'GET') return json(await state.selection(sessionId));
    const body = await readJson(request);
    const selected = await state.setSelection(sessionId, body.id, body.resolution,body.slot);
    toolApi?.refreshSelections(sessionId);
    return json(selected);
  });
  function events(request, sessionId) {
    const message = sessionId ? selectionChanged : configChanged;
    let close, pending = false;
    const body = new ReadableStream({
      start(controller) {
        const invalidate = () => {
          if (controller.desiredSize > 0) controller.enqueue(message);
          else pending = true;
        };
        const stream = {sessionId, invalidate, close:() => close(true)};
        const abort = () => close(true);
        let timer;
        close = end => {
          if (!streams.delete(stream)) return;
          clearInterval(timer);
          request.signal.removeEventListener('abort', abort);
          if (end) controller.close();
        };
        streams.add(stream);
        if (request.signal.aborted) return abort();
        request.signal.addEventListener('abort', abort, {once:true});
        controller.enqueue(heartbeat);
        timer = setInterval(() => {
          if (controller.desiredSize > 0) controller.enqueue(heartbeat);
        }, 15_000);
        timer.unref();
      },
      pull(controller) {
        if (pending) {
          pending = false;
          controller.enqueue(message);
        }
      },
      cancel() { close(false); },
    });
    return new Response(body, {headers:{...NO_STORE, 'content-type':'text/event-stream; charset=utf-8'}});
  }
  route(`${ROOT}/config-events`, ['GET'], request => events(request));
  route(`${ROOT}/selection-events`, ['GET'], request => {
    const sessionId = new URL(request.url).searchParams.get('session');
    return sessionId ? events(request, sessionId) : failure(Error('A session id is required.'));
  });
  route(`${ROOT}/image`, ['GET'], async request => {
    const params = new URL(request.url).searchParams;
    const session = params.get('session'), id = params.get('id'), attachment = params.get('attachment');
    const task = session && id && attachment ? await findTask(ctx, taskStore, session, id, request.signal) : undefined;
    const ref = task?.status === 'completed' && task.images?.find(image => image.attachmentId === attachment);
    if (!ref) return failure(Error('Image not found.'), 404);
    const { data } = await ctx.attachments.readImage(ref, request.signal);
    return new Response(data, { headers: { ...NO_STORE, 'content-type': ref.mediaType, 'x-content-type-options':'nosniff' } });
  });
  route(`${ROOT}/media`, ['GET','HEAD'], async request => {
    const params = new URL(request.url).searchParams;
    const session = params.get('session'), id = params.get('id'), attachment = params.get('attachment');
    const task = session && id && attachment ? await findTask(ctx,taskStore,session,id,request.signal) : undefined;
    const item = task?.status === 'completed' && task.media?.find(row => row.file?.attachmentId === attachment);
    if (!item || !Number.isSafeInteger(item.file.bytes) || item.file.bytes <= 0) return failure(Error('Media not found.'),404);
    return originalResponse(request,ctx.attachments,item,params.has('download'));
  });
  route(`${ROOT}/animation`, ['GET'], async request => {
    const params = new URL(request.url).searchParams;
    const session = params.get('session'), id = params.get('id'), attachment = params.get('attachment');
    const task = session && id && attachment ? await findTask(ctx, taskStore, session, id, request.signal) : undefined;
    const ref = task?.status === 'completed' ? task.animations?.find(animation => animation.file.attachmentId === attachment)?.file : undefined;
    if (!ref) return failure(Error('Animation not found.'), 404);
    return new Response(ReadableStream.from(ctx.attachments.readFileStream(ref, request.signal)), {
      headers: { ...NO_STORE, 'content-type': 'image/gif', 'x-content-type-options': 'nosniff' },
    });
  });
  const taskRoute = async request => {
    const url = new URL(request.url);
    const session = url.searchParams.get('session'), id = url.searchParams.get('id');
    if (!session) return failure(Error('A session id is required.'));
    if (request.method === 'GET') {
      if (id) return json({ task: projectTask(await findTask(ctx, taskStore, session, id, request.signal)) ?? null });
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
    dispose() {
      for (const dispose of routes.splice(0)) dispose();
      for (const stream of streams) stream.close();
    },
  };
}
