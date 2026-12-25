import {applyExtensions, normalizeImageMapping} from './capabilities.mjs';
import {providerIssue} from './outputs.mjs';
import {readBoundedBytes} from '../host/animation.mjs';

const prediction = {
  submit:{method:'POST', path:'/model/generateImage'},
  poll:{method:'GET', path:'/model/prediction/{task_id}'},
  response:{id:'id', status:'status', url:'outputs', progress:'progress', successValue:'completed',
    pendingValues:['created','queued','processing','unknown'], failedValues:['failed','timeout','canceled','cancelled']},
};
const unified = {submit:{method:'POST', path:'/images'}};

export function imageProtocol(s) {
  if (s.protocol === 'prediction-image') return prediction;
  if (s.protocol === 'unified-image') return unified;
  if (s.protocol === 'custom-image') return normalizeImageMapping(s.imageProtocolConfig);
}

function field(value, path) {
  return path?.split('.').reduce((obj,key) => obj != null && Object.hasOwn(obj,key) ? obj[key] : undefined, value);
}

function mappedBody(mapping, values) {
  const body = Object.create(null);
  for (const [name,value] of Object.entries(values)) {
    if (value === undefined || name === 'count' && value === 1 && !mapping.count) continue;
    if (!mapping[name]) throw Error(`Missing image request mapping for ${name}.`);
    const keys = mapping[name].split('.');
    let node = body;
    for (const key of keys.slice(0,-1)) node = node[key] ??= Object.create(null);
    node[keys.at(-1)] = value;
  }
  return body;
}

async function dataUrl(ref, read) {
  const {data,mediaType} = await read(ref);
  return `data:${mediaType};base64,${data.toString('base64')}`;
}

export async function uploadPredictionMedia(s, input, signal, headers) {
  signal?.throwIfAborted();
  if (s.allowPublicUploads !== true) throw Error('This model requires permission to upload media for a temporary public URL.');
  const base = new URL(s.url);
  if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash) throw Error('Media uploads require an HTTPS provider base URL.');
  let path = base.pathname.replace(/\/+$/, '');
  if (!path) path = '/api/v1';
  base.pathname = `${path}/model/uploadMedia`;
  const body = new FormData();
  body.append('file',new Blob([input.data], {type:input.mediaType}),`input.${input.mediaType.split('/')[1]}`);
  const timeout = AbortSignal.timeout(90_000);
  const bounded = signal ? AbortSignal.any([signal,timeout]) : timeout;
  let payload;
  try {
    const response = await fetch(base.href,{method:'POST',body,headers,signal:bounded,redirect:'error',credentials:'omit'});
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw Error('Upload rejected.');
    }
    payload = JSON.parse((await readBoundedBytes(response.body,1024*1024,bounded,'Media upload')).toString('utf8'));
  } catch {
    signal?.throwIfAborted();
    throw Error('Could not upload reference media to the provider.');
  }
  const url = URL.parse(payload?.url ?? payload?.data?.url);
  if (!url || url.protocol !== 'https:' || url.username || url.password) throw Error('Media upload returned no usable HTTPS URL.');
  return url.href;
}

export async function jsonImageRequest(s, a, protocol, read, upload) {
  if (a.type !== 'image' || a.complexity || a.mask && !protocol.request?.mask) throw Error('Unsupported image options.');
  const {seed, negative_prompt, strength, resolution, aspect_ratio, quality, background, format, compression} = a;
  const basic = {model:s.modelId, prompt:a.prompt, seed, negative_prompt, aspect_ratio, quality, background};
  const refs = [];
  let body, size;
  if (protocol === prediction) {
    const inline = s.capabilities.inlineImages;
    if (s.capabilities.requireImages && !a.images.length) throw Error('The edit model requires a reference image.');
    body = {...basic, resolution, strength, output_format:format, output_compression:compression};
    if (a.count > 1) body.num_images = a.count;
    if (a.images.length) body[inline ? 'image_urls' : 'images'] = refs;
    applyExtensions(body,s,a);
    for (const ref of a.images) refs.push(inline ? await dataUrl(ref,read) : await upload(await read(ref)));
  } else if (protocol === unified) {
    if (strength !== undefined) throw Error('Unsupported image strength.');
    if (/^\d+x\d+$/.test(resolution)) size = resolution;
    body = {...basic, n:a.count, size, resolution:size ? undefined : resolution, output_format:format, output_compression:compression};
    if (a.images.length) body.input_references = refs;
    applyExtensions(body,s,a);
    for (const ref of a.images) refs.push({type:'image_url', image_url:{url:await dataUrl(ref,read)}});
  } else {
    body = mappedBody(protocol.request, {...basic, count:a.count, resolution, format, compression, strength,
      images:a.images.length ? refs : undefined, mask:a.mask ? await dataUrl(a.mask,read) : undefined});
    applyExtensions(body,s,a);
    for (const ref of a.images) refs.push(await dataUrl(ref,read));
  }
  return {body, size, ...protocol.submit};
}

function imageItem(value) {
  if (typeof value !== 'string') return value;
  if (/^https?:\/\//i.test(value)) return {url:value};
  return {b64_json:value.replace(/^data:image\/[\w.+-]+;base64,/i,'')};
}

export function mappedImageOutputs(protocol, payload, apiKey, submitting) {
  const r = protocol.response;
  // Prediction endpoints document both an envelope and a bare prediction object.
  const data = protocol === prediction ? payload?.data ?? payload : payload;
  if (data?.respect_moderation === false || data?.moderated === true || field(data,r.moderated) === false) throw Error('Provider blocked this output.');
  const requestId = field(data,r.id), status = field(data,r.status), outputs = field(data,r.url);
  const issue = providerIssue(data,apiKey) || providerIssue(payload,apiKey);
  if (protocol.poll && status !== r.successValue) {
    if (issue || r.failedValues.includes(status)) throw Error(issue || providerIssue(data,apiKey,true) || 'Image generation failed.');
    if (r.pendingValues.includes(status) || submitting && !status && !outputs?.length) {
      return {items:[], pending:true, requestId, progress:field(data,r.progress)};
    }
    if (status || !submitting) throw Error('Unknown image task status.');
  }
  const items = (Array.isArray(outputs) ? outputs : outputs ? [outputs] : []).map(imageItem);
  if (!items.length) throw Error(issue || 'Image generation completed without any images.');
  return {items, issue};
}
