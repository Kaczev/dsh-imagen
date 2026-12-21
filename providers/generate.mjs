import { randomInt, randomUUID } from 'node:crypto';
import { MAX_GIF_BYTES, readBoundedBytes } from '../host/animation.mjs';
import { collectOutputs, providerIssue, readOutputs } from './outputs.mjs';
import { loadWorkflowFile, validateWorkflowGraph } from '../host/workflows.mjs';
import { activeTrigger } from './lora.mjs';
import { setTimeout as delay } from 'node:timers/promises';

export function endpoint(value) {
  const u = new URL(value);
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || u.search || u.hash) throw Error('Enter an HTTP(S) base URL without credentials, query or fragment.');
  return u.href.replace(/\/+$/, '');
}
async function request(url, init = {}, fallback, readGeneration) {
  const r = await fetch(url, { redirect: 'error', ...init });
  const result = readGeneration && await readGeneration(r, new URL(url).pathname);
  if (!r.ok) {
    // An error response with output is already a submitted job. Never resubmit it.
    if (result?.items.length) return result;
    if (!readGeneration) await r.body?.cancel().catch(() => {});
    const message = result ? result.issue : `Provider returned HTTP ${r.status} for ${new URL(url).pathname}.`;
    if (!fallback || ![403, 404, 405].includes(r.status)) throw Error(message);
    try { return await request(fallback, init, undefined, readGeneration); }
    catch (error) {
      init.signal?.throwIfAborted();
      throw Error(`${message} ${error.message}`, {cause:error});
    }
  }
  return result ?? r;
}
function apiRequest(url, path, init, readGeneration) {
  const base = endpoint(url);
  // Keep explicit prefixes and credential bindings intact. Only bare origins are ambiguous.
  return request(base + path, init, new URL(base).pathname === '/' ? `${base}/v1${path}` : undefined, readGeneration);
}
const auth = key => key ? { Authorization: `Bearer ${key}` } : {};
export async function listModels(url, key) {
  const response = await apiRequest(url, '/models', { headers: auth(key), signal: AbortSignal.timeout(20000) });
  const { data } = await response.json();
  if (!Array.isArray(data)) throw Error('Expected an OpenAI-compatible model list.');
  return [...new Set(data.map(item => item.id).filter(id => typeof id === 'string'))];
}
export function pixels(edge, ratio = '1:1') {
  if (!Number.isSafeInteger(edge) || edge <= 0) throw Error('Resolution must be a positive safe integer.');
  if (typeof ratio !== 'string' || !/^[1-9]\d*:[1-9]\d*$/.test(ratio)) throw Error('Expected a positive W:H aspect ratio.');
  const parts = ratio.split(':').map(Number);
  if (!parts.every(Number.isSafeInteger)) throw Error('Aspect ratio components must be safe integers.');
  // Round to the nearest 16 without losing precision in edge * part at large ratios.
  const short = BigInt(Math.min(...parts));
  return parts.map(part => {
    const units = (BigInt(edge) * BigInt(part) + 8n * short) / (16n * short);
    const aligned = Number((units || 1n) * 16n);
    if (!Number.isSafeInteger(aligned)) throw Error('Image dimensions exceed the safe integer range.');
    return aligned;
  });
}
const MAX_GIF_BASE64 = Math.ceil(MAX_GIF_BYTES / 3) * 4;
async function gifBytes(item, signal) {
  if (typeof item?.b64_json === 'string') {
    if (item.b64_json.length > MAX_GIF_BASE64) throw Error('GIF data exceeds the byte limit.');
    const data = Buffer.from(item.b64_json, 'base64');
    if (data.length > MAX_GIF_BYTES) throw Error('GIF data exceeds the byte limit.');
    if (data.toString('base64') !== item.b64_json) throw Error('Provider returned invalid GIF base64 data.');
    return data;
  }
  if (typeof item?.url === 'string' && /^https?:\/\//i.test(item.url)) {
    const response = await request(item.url, { signal });
    if (!response.body) throw Error('Provider returned no GIF data.');
    return readBoundedBytes(response.body, MAX_GIF_BYTES, signal);
  }
  throw Error('Provider returned no GIF data.');
}

async function apiGenerate(s, a, { signal }, attachments) {
  const refs = a.images || [];
  const route = refs.length ? 'edits' : 'generations';
  const gif = a.type === 'gif';
  const n = gif ? a.count ?? 1 : a.count;
  const args = { model: s.modelId, prompt: a.prompt, n };
  const edge = a.resolution === undefined ? s.resolution : a.resolution;
  if (gif) {
    if (!Number.isInteger(n) || n < 1 || n > 4) throw Error('GIF count must be an integer from 1 to 4.');
    args.output_format = 'gif';
    args.size = a.resolution === undefined && a.aspect_ratio === undefined
      ? 'auto'
      : pixels(edge === undefined ? s.resolutions?.[0] ?? 1024 : edge, a.aspect_ratio).join('x');
  } else if (edge !== undefined || a.aspect_ratio !== undefined) {
    args.size = pixels(edge === undefined ? 1024 : edge, a.aspect_ratio).join('x');
  }
  const headers = auth(s.apiKey);
  let body;
  if (refs.length) {
    body = new FormData();
    for (const [k,v] of Object.entries(args)) body.set(k,String(v));
    for (const ref of refs) {
      const { data } = await attachments.readImage(ref, signal);
      body.append(refs.length === 1 ? 'image' : 'image[]', new Blob([data], {type:ref.mediaType}), ref.name || 'input.png');
    }
  } else {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(args);
  }
  const maxBytes = (gif ? n * MAX_GIF_BASE64 : 2 * (attachments.imageLimits?.maxMessageImageBytes ?? 64 * 1024 * 1024)) + 1024 * 1024;
  const {items, issue} = await apiRequest(s.url, `/images/${route}`, { method:'POST', headers, body, signal },
    (response, path) => readOutputs(response, path, {signal, apiKey:s.apiKey, count:n, maxBytes}));
  const outputs = collectOutputs({attachments, signal, count:n, size:args.size, gif, apiKey:s.apiKey});
  outputs.report(issue);
  await outputs.add(items, async (item,i) => {
    const encoded = typeof item?.b64_json === 'string' && item.b64_json.length > 0;
    if (!encoded && !(typeof item?.url === 'string' && /^https?:\/\//i.test(item.url))) {
      throw Error(providerIssue(item, s.apiKey, true) || 'Provider returned no image data.');
    }
    if (item.error) outputs.report(`Output ${i+1}: ${providerIssue(item, s.apiKey)}`);
    if (gif) return gifBytes(encoded ? item : {url:item.url}, signal);
    let data;
    if (encoded) data = Buffer.from(item.b64_json,'base64');
    else {
      const download = await request(item.url,{signal});
      data = await readBoundedBytes(download.body, attachments.imageLimits?.maxImageBytes ?? 64 * 1024 * 1024, signal, 'Image');
    }
    return asImage(data,i);
  });
  return outputs.finish();
}
function asImage(data,i) {
  const hex = data.subarray(0,8).toString('hex');
  const type = hex === '89504e470d0a1a0a' ? 'png' : hex.startsWith('ffd8ff') ? 'jpeg' : hex.startsWith('47494638') ? 'gif' : data.toString('ascii',8,12) === 'WEBP' ? 'webp' : '';
  if (!type) throw Error('Provider returned an unsupported image format.');
  return { data, mediaType:`image/${type}`, name:`imagen-${i+1}.${type}` };
}
export function resolveWorkflowBinding(graph, slot) {
  let target;
  if (typeof slot === 'string') {
    for (let dot = slot.indexOf('.'); dot !== -1; dot = slot.indexOf('.', dot + 1)) {
      const id = slot.slice(0, dot);
      const key = slot.slice(dot + 1);
      if (!id || !key || !Object.hasOwn(graph, id)) continue;
      const inputs = graph[id]?.inputs;
      if (!inputs || !Object.hasOwn(inputs, key)) continue;
      if (target) throw Error(`Ambiguous workflow binding: ${slot}`);
      target = {inputs, key};
    }
  }
  if (!target) throw Error(`Invalid workflow binding: ${slot}`);
  return target;
}
export function bind(graph, slot, value) {
  const {inputs, key} = resolveWorkflowBinding(graph, slot);
  inputs[key] = value;
}
export async function compileWorkflowCanvas(canvas, base, signal, options) {
  base = endpoint(base);
  const subgraphs = canvas.definitions?.subgraphs || [];
  const virtual = new Set(['Reroute','PrimitiveNode','Note','MarkdownNote',...subgraphs.map(g => g.id)]);
  const types = [...new Set([canvas,...subgraphs].flatMap(g => g.nodes.map(node => node.type)).filter(type => !virtual.has(type)))];
  const objectInfo = Object.create(null);
  for (let i = 0; i < types.length; i += 8) {
    await Promise.all(types.slice(i, i + 8).map(async type => {
      const response = await request(`${base}/object_info/${encodeURIComponent(type)}`, {signal});
      Object.assign(objectInfo, await response.json());
    }));
  }
  const {compileCanvas} = await import('./canvas.mjs');
  return compileCanvas(canvas, objectInfo, options);
}

const MAX_BINDING_DEFINITIONS = 32;
const MAX_DEFINITION_BYTES = 512 * 1024;
const BINDING_DEFINITIONS_TIMEOUT = 2000;

async function readBindingDefinition(base, type, signal) {
  const response = await request(`${base}/object_info/${encodeURIComponent(type)}`, {signal});
  if (!response.body) return;
  const chunks = [];
  let length = 0;
  for await (const chunk of response.body) {
    length += chunk.byteLength;
    if (length > MAX_DEFINITION_BYTES) return;
    chunks.push(chunk);
  }
  const data = JSON.parse(Buffer.concat(chunks, length).toString('utf8'));
  if (!data || !Object.hasOwn(data, type)) return;
  const info = data[type];
  if (info && typeof info === 'object' && !Array.isArray(info)) return info;
}

async function bindingDefinitions(base, types, signal) {
  const definitions = Object.create(null);
  if (!base || !types.length) return definitions;
  try { base = endpoint(base); } catch { return definitions; }
  const timeout = AbortSignal.timeout(BINDING_DEFINITIONS_TIMEOUT);
  const lookupSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const candidates = types.filter(type => type !== '.' && type !== '..').slice(0, MAX_BINDING_DEFINITIONS);
  for (let i = 0; i < candidates.length && !lookupSignal.aborted; i += 8) {
    await Promise.all(candidates.slice(i, i + 8).map(async type => {
      try {
        const info = await readBindingDefinition(base, type, lookupSignal);
        if (info) definitions[type] = info;
      } catch { /* Node definitions are optional for raw API workflows. */ }
    }));
  }
  signal?.throwIfAborted();
  return definitions;
}

export async function detectWorkflowBindings(graph, base, signal) {
  signal?.throwIfAborted();
  validateWorkflowGraph(graph);
  const {bindingDefinitionTypes, inferBindings} = await import('./canvas.mjs');
  signal?.throwIfAborted();
  const objectInfo = await bindingDefinitions(base, bindingDefinitionTypes(graph), signal);
  signal?.throwIfAborted();
  const {bindings, warnings} = inferBindings(graph, objectInfo, {strict:false});

  // Dotted node IDs and nested input names may produce the same slot string.
  for (const [capability, keys] of [
    ['positive prompt', ['prompt']], ['seed', ['seed']], ['reference image', ['images']],
    ['resolution', ['width', 'height', 'ratio', 'megapixels', 'ratioValues']],
  ]) {
    const slots = keys.filter(key => key !== 'ratioValues').flatMap(key => bindings[key] ?? []);
    try {
      for (const slot of slots) resolveWorkflowBinding(graph, slot);
    } catch {
      for (const key of keys) delete bindings[key];
      warnings.push(`An ambiguous ${capability} binding was omitted.`);
    }
  }
  return {bindings, warnings};
}

export async function prepareWorkflow(s, a, signal) {
  if (s.supportsImages === false && a.images?.length) throw Error('This workflow does not accept input images.');
  const source = s.path ? await loadWorkflowFile(s.workflowFolder, s.path) : undefined;
  const canvas = source?.canvas;
  if (a.lora_trigger_word !== undefined && s.path) {
    const trigger = canvas && activeTrigger(canvas);
    if (!trigger) throw Error('The saved workflow no longer exposes an active LoRA trigger. Check the saved LoRA switch before retrying.');
    trigger.apply(a.lora_trigger_word);
  }
  const compiled = canvas
    ? await compileWorkflowCanvas(canvas, s.url, signal)
    : {graph:source?.graph ?? structuredClone(s.graph), bindings:s.bindings ?? {}};
  const {graph, bindings} = compiled;
  if (s.supportsPrompt !== false) bind(graph, bindings.prompt, a.prompt);
  const override = a.resolution !== undefined || a.aspect_ratio !== undefined;
  if (override && (s.resolutionEnabled === false || s.resolutionBound === false)) {
    throw Error('Resolution overrides are disabled for this workflow.');
  }
  const sizing = bindings.width || bindings.height;
  const selector = bindings.ratio || bindings.megapixels || bindings.ratioValues;
  if (!sizing && !selector) {
    if (override || canvas || s.resolutionBound === true) throw Error('Cannot identify the workflow’s resolution controls.');
    return compiled;
  }
  const edge = a.resolution === undefined ? s.resolution ?? s.resolutions?.[0] : a.resolution;
  if (edge === undefined && !override && !canvas) return compiled;
  const saved = slot => {
    const {inputs, key} = resolveWorkflowBinding(graph, slot);
    return inputs[key];
  };
  if (selector) {
    if (!bindings.ratio || !bindings.megapixels || !bindings.ratioValues) throw Error('Cannot identify the workflow’s resolution controls.');
    const label = saved(bindings.ratio);
    const ratio = a.aspect_ratio === undefined ? Object.keys(bindings.ratioValues).find(key => bindings.ratioValues[key] === label) : a.aspect_ratio;
    if (!Object.hasOwn(bindings.ratioValues, ratio)) throw Error(`The workflow does not support aspect ratio ${ratio ?? label}.`);
    const [width, height] = pixels(edge, ratio);
    bind(graph, bindings.ratio, bindings.ratioValues[ratio]);
    // ComfyUI's ResolutionSelector uses 1024² pixels per megapixel and applies its own multiple.
    bind(graph, bindings.megapixels, width * height / (1024 ** 2));
    compiled.size = `${width}x${height}`;
  } else {
    if (!bindings.width || !bindings.height) throw Error('Cannot identify the workflow’s resolution controls.');
    const ratio = a.aspect_ratio === undefined ? `${saved(bindings.width)}:${saved(bindings.height)}` : a.aspect_ratio;
    const [width, height] = pixels(edge, ratio);
    bind(graph, bindings.width, width);
    bind(graph, bindings.height, height);
    compiled.size = `${width}x${height}`;
  }
  return compiled;
}
async function comfyGenerate(s,a,{signal,onProgress},attachments) {
  const base = endpoint(s.url);
  const {graph,bindings,size} = await prepareWorkflow(s,a,signal);
  const slots = bindings.images || [];
  if ((a.images || []).length > slots.length) throw Error('Too many workflow input images.');
  for (const [i,ref] of (a.images || []).entries()) {
    const form = new FormData();
    const {data} = await attachments.readImage(ref,signal);
    form.append('image',new Blob([data],{type:ref.mediaType}),`${randomUUID()}.${ref.mediaType.split('/')[1]}`);
    const uploaded = await (await request(`${base}/upload/image`,{method:'POST',body:form,signal})).json();
    bind(graph,slots[i],[uploaded.subfolder,uploaded.name].filter(Boolean).join('/'));
  }
  const outputs = collectOutputs({attachments, signal, count:a.count, size});
  async function submitBatch() {
    signal.throwIfAborted();
    if (bindings.seed) bind(graph,bindings.seed,randomInt(2**46));
    const submit = await request(`${base}/prompt`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({prompt:graph,client_id:randomUUID()}),signal});
    const {prompt_id:id} = await submit.json();
    if (!id) throw Error('ComfyUI rejected the workflow.');
    try {
      for (;;) {
        const history = await (await request(`${base}/history/${encodeURIComponent(id)}`,{signal})).json();
        const row = history[id];
        const failed = row?.status?.status_str === 'error';
        if (failed || row?.status?.completed) {
          const returned = Object.values(row.outputs || {}).flatMap(x => x.images || []);
          let files = returned.filter(file => file.type === 'output');
          if (!files.length) files = returned.filter(file => file.type === 'temp');
          await outputs.add(files, async (file, index) => {
            const params = new URLSearchParams({filename:file.filename,subfolder:file.subfolder || '',type:file.type});
            const bytes = Buffer.from(await (await request(`${base}/view?${params}`,{signal})).arrayBuffer());
            const image = asImage(bytes,index);
            if (image.mediaType === 'image/gif') throw Error('GIF output is only supported by OpenAI-compatible models.');
            return image;
          });
          if (failed) throw Error('ComfyUI workflow execution failed.');
          if (!files.length) throw Error('ComfyUI completed without a saved or preview image.');
          onProgress?.(`${outputs.received}/${a.count}`);
          break;
        }
        await delay(1000,undefined,{signal});
      }
    } catch (error) {
      if (signal.aborted) await request(`${base}/queue`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({delete:[id]}),signal:AbortSignal.timeout(3000)}).catch(()=>{});
      throw error;
    }
  }
  try {
    while (outputs.received < a.count) await submitBatch();
  } catch (error) {
    signal.throwIfAborted();
    outputs.report(error.message);
  }
  return outputs.finish();
}
export function generate(selection,args,options,attachments) {
  if (selection.kind === 'comfy' && args.type === 'gif') return Promise.reject(Error('GIF output is only supported by OpenAI-compatible models.'));
  return (selection.kind === 'comfy' ? comfyGenerate : apiGenerate)(selection,args,options,attachments);
}
