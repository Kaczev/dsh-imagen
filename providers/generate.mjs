import { randomInt, randomUUID } from 'node:crypto';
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
export function pixels(tier, ratio) {
  const target = { '1K': 1024, '2K': 2048, '4K': 4096 }[tier || '1K'];
  const [w, h] = (ratio || '1:1').split(':').map(Number);
  // Match the familiar 1024x1536 portrait and 1536x1024 landscape image sizes.
  const scale = target / Math.min(w, h);
  return [w, h].map(x => Math.max(16, Math.round(x * scale / 16) * 16));
}
async function apiGenerate(s, a, { signal }, attachments) {
  const refs = a.images || [];
  const route = refs.length ? 'edits' : 'generations';
  const args = { model: s.modelId, prompt: a.prompt, n: a.count };
  if (a.resolution || a.aspect_ratio) args.size = pixels(a.resolution, a.aspect_ratio).join('x');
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
  const payload = await response.json();
  if (!Array.isArray(payload.data) || payload.data.length !== a.count) throw Error('Provider returned an unexpected image count.');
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
async function importedGraph(s, base, signal) {
  const canvas = await loadWorkflowCanvas(s.workflowFolder, s.path);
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
  const compiled = s.path ? await importedGraph(s, endpoint(s.url), signal) : {graph:structuredClone(s.graph), bindings:s.bindings};
  const {graph, bindings} = compiled;
  bind(graph, bindings.prompt, a.prompt);
  const tier = a.resolution || s.resolution || s.resolutions[0];
  if (s.path && bindings.megapixels) {
    bind(graph, bindings.megapixels, {'1K':1,'2K':4,'4K':16}[tier]);
    if (a.aspect_ratio) {
      const value = bindings.ratioValues ? bindings.ratioValues[a.aspect_ratio] : a.aspect_ratio;
      if (!value || !bindings.ratio) throw Error(`The workflow does not support aspect ratio ${a.aspect_ratio}.`);
      bind(graph, bindings.ratio, value);
    }
  } else {
    let size;
    if (s.path) {
      if (!bindings.width || !bindings.height) throw Error('Cannot identify the workflow’s resolution controls.');
      const saved = slot => { const [id,key] = slot.split('.'); return Number(graph[id].inputs[key]); };
      const [w,h] = a.aspect_ratio ? a.aspect_ratio.split(':').map(Number) : [saved(bindings.width),saved(bindings.height)];
      const edge = {'1K':1024,'2K':2048,'4K':4096}[tier];
      const factor = edge / Math.sqrt(w * h);
      size = [w,h].map(n => Math.max(8,Math.round(n * factor / 8) * 8));
    } else {
      const shapes = s.sizes[tier];
      size = shapes?.[a.aspect_ratio || Object.keys(shapes || {})[0]];
    }
    if (!size || !size.every(Number.isFinite)) throw Error('This workflow has no size for the selected resolution and ratio.');
    bind(graph,bindings.width,size[0]); bind(graph,bindings.height,size[1]);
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
  return (selection.kind === 'comfy' ? comfyGenerate : apiGenerate)(selection,args,options,attachments);
}
