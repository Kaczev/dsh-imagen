import { randomInt, randomUUID } from 'node:crypto';
import { MAX_GIF_BYTES, readBoundedBytes, saveAnimations } from '../host/animation.mjs';
import { loadWorkflowCanvas } from '../host/workflows.mjs';
import { setTimeout as delay } from 'node:timers/promises';

export function endpoint(value) {
  const u = new URL(value);
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || u.search || u.hash) throw Error('Enter an HTTP(S) base URL without credentials, query or fragment.');
  return u.href.replace(/\/+$/, '');
}
async function request(url, init = {}) {
  const r = await fetch(url, { redirect: 'error', ...init });
  if (!r.ok) throw Error(`Provider returned HTTP ${r.status} for ${new URL(url).pathname}.`);
  return r;
}
const auth = key => key ? { Authorization: `Bearer ${key}` } : {};
export async function listModels(url, key) {
  const response = await request(`${endpoint(url)}/models`, { headers: auth(key), signal: AbortSignal.timeout(20000) });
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
  const response = await request(`${endpoint(s.url)}/images/${route}`, { method:'POST', headers, body, signal });
  const payload = gif && response.body
    ? JSON.parse((await readBoundedBytes(response.body, n * MAX_GIF_BASE64 + 1024 * 1024, signal)).toString('utf8'))
    : await response.json();
  if (!Array.isArray(payload?.data) || payload.data.length !== n) throw Error('Provider returned an unexpected image count.');
  if (gif) {
    const items = [];
    for (const item of payload.data) items.push(await gifBytes(item, signal));
    return saveAnimations(attachments, items, signal);
  }
  const images = await Promise.all(payload.data.map(async (item,i) => {
    let data;
    if (typeof item.b64_json === 'string') data = Buffer.from(item.b64_json,'base64');
    else if (typeof item.url === 'string' && /^https?:\/\//i.test(item.url)) data = Buffer.from(await (await request(item.url,{signal})).arrayBuffer());
    else throw Error('Provider returned no image data.');
    return asImage(data,i);
  }));
  return attachments.saveImages(images);
}
function asImage(data,i) {
  const hex = data.subarray(0,8).toString('hex');
  const type = hex === '89504e470d0a1a0a' ? 'png' : hex.startsWith('ffd8ff') ? 'jpeg' : data.toString('ascii',8,12) === 'WEBP' ? 'webp' : hex.startsWith('47494638') ? 'gif' : '';
  if (!type) throw Error('Provider returned an unsupported image format.');
  return { data, mediaType:`image/${type}`, name:`imagen-${i+1}.${type}` };
}
export function bind(graph, slot, value) {
  const match = /^(\w+)\.([\w-]+)$/.exec(slot || '');
  if (!match || !Object.hasOwn(graph,match[1]) || !Object.hasOwn(graph[match[1]].inputs || {}, match[2])) throw Error(`Invalid workflow binding: ${slot}`);
  graph[match[1]].inputs[match[2]] = value;
}
async function importedGraph(s, base, signal, triggerWord) {
  const canvas = await loadWorkflowCanvas(s.workflowFolder, s.path);
  if (triggerWord !== undefined) {
    const { activeTrigger } = await import('./lora.mjs');
    const trigger = activeTrigger(canvas);
    if (!trigger) throw Error('The saved workflow no longer exposes an active LoRA trigger. Check the saved LoRA switch before retrying.');
    trigger.apply(triggerWord);
  }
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
  return compileCanvas(canvas, objectInfo);
}
export async function prepareWorkflow(s, a, signal) {
  const compiled = s.path ? await importedGraph(s, endpoint(s.url), signal, a.lora_trigger_word) : {graph:structuredClone(s.graph), bindings:s.bindings};
  const {graph, bindings} = compiled;
  bind(graph, bindings.prompt, a.prompt);
  const edge = a.resolution === undefined ? s.resolution ?? s.resolutions?.[0] : a.resolution;
  const saved = slot => { const [id,key] = slot.split('.'); return graph[id].inputs[key]; };
  if (s.path && bindings.megapixels) {
    const ratio = a.aspect_ratio === undefined
      ? Object.keys(bindings.ratioValues).find(key => bindings.ratioValues[key] === saved(bindings.ratio))
      : a.aspect_ratio;
    if (!Object.hasOwn(bindings.ratioValues, ratio)) throw Error(`The workflow does not support aspect ratio ${ratio ?? saved(bindings.ratio)}.`);
    const [width, height] = pixels(edge, ratio);
    bind(graph, bindings.ratio, bindings.ratioValues[ratio]);
    // ComfyUI's ResolutionSelector uses 1024² pixels per megapixel and applies its own multiple.
    bind(graph, bindings.megapixels, width * height / (1024 ** 2));
  } else {
    if (!bindings.width || !bindings.height) throw Error('Cannot identify the workflow’s resolution controls.');
    const ratio = a.aspect_ratio === undefined ? `${saved(bindings.width)}:${saved(bindings.height)}` : a.aspect_ratio;
    const [width, height] = pixels(edge, ratio);
    bind(graph, bindings.width, width);
    bind(graph, bindings.height, height);
  }
  return compiled;
}
async function comfyGenerate(s,a,{signal,onProgress},attachments) {
  const base = endpoint(s.url);
  const {graph,bindings} = await prepareWorkflow(s,a,signal);
  const slots = bindings.images || [];
  if ((a.images || []).length > slots.length) throw Error('Too many workflow input images.');
  for (const [i,ref] of (a.images || []).entries()) {
    const form = new FormData();
    const {data} = await attachments.readImage(ref,signal);
    form.append('image',new Blob([data],{type:ref.mediaType}),`${randomUUID()}.${ref.mediaType.split('/')[1]}`);
    const uploaded = await (await request(`${base}/upload/image`,{method:'POST',body:form,signal})).json();
    bind(graph,slots[i],[uploaded.subfolder,uploaded.name].filter(Boolean).join('/'));
  }
  const images = [];
  while (images.length < a.count) {
    signal.throwIfAborted();
    if (bindings.seed) bind(graph,bindings.seed,randomInt(2**46));
    const submit = await request(`${base}/prompt`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({prompt:graph,client_id:randomUUID()}),signal});
    const {prompt_id:id} = await submit.json();
    if (!id) throw Error('ComfyUI rejected the workflow.');
    try {
      for (;;) {
        const history = await (await request(`${base}/history/${encodeURIComponent(id)}`,{signal})).json();
        const row = history[id];
        if (row?.status?.status_str === 'error') throw Error('ComfyUI workflow execution failed.');
        if (row?.status?.completed) {
          const returned = Object.values(row.outputs || {}).flatMap(x => x.images || []);
          let files = returned.filter(file => file.type === 'output');
          if (!files.length) files = returned.filter(file => file.type === 'temp');
          if (!files.length) throw Error('ComfyUI completed without a saved or preview image.');
          for (const file of files.slice(0,a.count-images.length)) {
            const params = new URLSearchParams({filename:file.filename,subfolder:file.subfolder || '',type:file.type});
            const bytes = Buffer.from(await (await request(`${base}/view?${params}`,{signal})).arrayBuffer());
            images.push(asImage(bytes,images.length));
          }
          onProgress?.(`${images.length}/${a.count}`);
          break;
        }
        await delay(1000,undefined,{signal});
      }
    } catch (error) {
      if (signal.aborted) await request(`${base}/queue`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({delete:[id]}),signal:AbortSignal.timeout(3000)}).catch(()=>{});
      throw error;
    }
  }
  return attachments.saveImages(images);
}
export function generate(selection,args,options,attachments) {
  if (selection.kind === 'comfy' && args.type === 'gif') return Promise.reject(Error('GIF output is only supported by OpenAI-compatible models.'));
  return (selection.kind === 'comfy' ? comfyGenerate : apiGenerate)(selection,args,options,attachments);
}
