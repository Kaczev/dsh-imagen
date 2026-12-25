import { setTimeout as delay } from 'node:timers/promises';
import { MAX_GIF_BYTES, readBoundedBytes } from '../host/animation.mjs';
import { MAX_IMAGE_BYTES, MAX_SVG_BYTES } from '../host/media.mjs';
import { collectOutputs, providerIssue, readOutputs } from './outputs.mjs';
import { geminiRequest, geminiOutputs } from './gemini.mjs';
import { imageProtocol, jsonImageRequest, mappedImageOutputs, uploadPredictionMedia } from './image-protocols.mjs';

export function auth(key, mode) {
  if (!key) return {};
  return mode === 'google' ? {'x-goog-api-key':key} : {Authorization:`Bearer ${key}`};
}

export function asImage(data, i) {
  const hex = data.subarray(0, 8).toString('hex');
  const type = hex === '89504e470d0a1a0a' ? 'png' : hex.startsWith('ffd8ff') ? 'jpeg'
    : hex.startsWith('47494638') ? 'gif' : hex.startsWith('52494646') && data.toString('ascii',8,12) === 'WEBP' ? 'webp' : '';
  if (!type) throw Error('Provider returned an unsupported image format.');
  return {data, mediaType:`image/${type}`, name:`imagen-${i+1}.${type}`};
}

function checkOptions(s, a) {
  const caps = s.capabilities ?? {};
  const maxCount = caps.maxCount ?? (a.type === 'gif' ? 4 : 10);
  if (!Number.isSafeInteger(a.count) || a.count < 1 || a.count > maxCount) throw Error(`Image count must be an integer from 1 to ${maxCount}.`);
  if (caps.outputTypes && !caps.outputTypes.includes(a.type)) throw Error('Unsupported output type.');
  if (a.images.length > (caps.maxImages ?? ({gemini:14, 'grok-image':5}[s.protocol] ?? 16))) throw Error('Too many input images.');
  if ((a.mask || a.markup) && !a.images.length) throw Error('A mask or markup needs a source image.');
  if (a.mask && a.markup) throw Error('Cannot combine mask and markup.');
  if (a.type !== 'gif' && (a.frame_count !== undefined || a.frame_duration !== undefined)) throw Error('Frame settings require GIF output.');
  if (a.type !== 'image' && (a.format || a.compression !== undefined)) throw Error('Raster format and compression require a still image.');
  if (a.compression !== undefined && (!Number.isInteger(a.compression) || a.compression < 0 || a.compression > 100)) throw Error('Compression must be an integer from 0 to 100.');
  if (a.type === 'svg' && a.count !== 1) throw Error('SVG output requires a count of one.');
  if (a.task && s.protocol !== 'gemini') throw Error('Image tasks require Gemini.');
  if (s.protocol && s.protocol !== 'openai' && (a.type === 'gif' || a.markup)) throw Error('GIF and markup require the OpenAI Images protocol.');
  if (s.capabilities) {
    if (a.resolution !== undefined && !caps.customSize && !caps.resolutions?.includes(a.resolution)) throw Error('Unsupported resolution.');
    if (a.aspect_ratio !== undefined && !caps.customRatio && !caps.ratios?.includes(a.aspect_ratio)) throw Error('Unsupported aspect ratio.');
    for (const key of ['task','quality','complexity','format','background']) {
      if (a[key] !== undefined && !caps[key]?.includes(a[key])) throw Error(`Unsupported ${key}.`);
    }
    for (const key of ['mask','markup','compression']) {
      if (a[key] !== undefined && !caps[key]) throw Error(`Unsupported ${key}.`);
    }
    for (const [key,option] of [['seed','seed'],['strength','strength'],['negative_prompt','negativePrompt']]) {
      if (a[key] !== undefined && !caps[option]) throw Error(`Unsupported ${key}.`);
    }
    if (a.frame_count !== undefined && !caps.maxFrames || a.frame_duration !== undefined && !caps.maxFrameDuration) throw Error('Unsupported frame settings.');
  }
  if (!['image','gif','svg'].includes(a.type)) throw Error('Unsupported output type.');
}

function ratioUnits(ratio) {
  if (ratio == null) return undefined;
  if (!/^\d+(?:\.\d+)?:\d+(?:\.\d+)?$/.test(ratio)) throw Error('Expected a positive W:H aspect ratio.');
  const halves = ratio.split(':'), places = Math.max(...halves.map(n => n.split('.')[1]?.length ?? 0));
  const units = halves.map(n => Math.round(Number(n) * 10 ** places));
  if (!units.every(n => Number.isSafeInteger(n) && n > 0)) throw Error('Invalid aspect ratio.');
  return units.join(':');
}

function openaiSize(s, a, pixels) {
  const gif = a.type === 'gif';
  let ratio = a.aspect_ratio === 'auto' ? undefined : ratioUnits(a.aspect_ratio);
  let size = a.resolution ?? (!s.protocol && (!gif || ratio) ? s.resolution : undefined);
  if (size === 'auto' && ratio) size = undefined;
  if (typeof size === 'string' && /^\d+$/.test(size)) size = Number(size);
  if (size === 'auto' || size == null && !ratio) return gif ? 'auto' : size;
  let dims;
  if (typeof size === 'string') {
    if (!/^[1-9]\d*x[1-9]\d*$/.test(size)) throw Error('Expected WIDTHxHEIGHT or auto.');
    dims = size.split('x').map(Number);
    if (ratio) {
      const [x,y] = ratio.split(':').map(Number);
      if (dims[0] * y !== dims[1] * x) throw Error('Resolution and aspect ratio conflict.');
    }
  } else {
    const first = a.images[0];
    if (first?.width && first?.height && !ratio) ratio = `${first.width}:${first.height}`;
    const preset = (s.capabilities?.resolutions ?? s.resolutions)?.find(value => Number.isSafeInteger(value));
    dims = pixels(size ?? (gif ? preset : undefined) ?? 1024, ratio);
  }
  if (!dims.every(n => Number.isSafeInteger(n) && n % 16 === 0)) throw Error('Dimensions must be multiples of 16.');
  const area = dims[0] * dims[1], longest = Math.max(...dims);
  if (gif) {
    // Enforce our decode and batch budget. Providers may apply a tighter model-specific limit.
    if (longest > 4096 || area * (a.frame_count ?? 9) * a.count > 96_000_000) throw Error('GIF frame dimensions or total pixel budget exceeded.');
  } else if (s.protocol && !s.legacy && (longest > 3840 || longest > 3 * Math.min(...dims) || area < 655360 || area > 8294400)) {
    throw Error('Image dimensions require 655360–8294400 pixels, at most 3840 per side and an aspect ratio from 1:3 to 3:1.');
  }
  return dims.join('x');
}

async function checkOverlay(image, overlay, role) {
  if (overlay.data.byteLength >= 50 * 1024 * 1024) throw Error(`${role} must be smaller than 50 MB.`);
  const {default:sharp} = await import('sharp');
  const [base, meta] = await Promise.all([sharp(image.data).metadata(), sharp(overlay.data).metadata()]);
  if (meta.format !== 'png' || !meta.hasAlpha) throw Error(`${role} must be a PNG with an alpha channel.`);
  if (base.autoOrient.width !== meta.autoOrient.width || base.autoOrient.height !== meta.autoOrient.height) throw Error(`${role} dimensions must match the first image.`);
  if (role === 'markup' && meta.width * meta.height > 16_777_216) throw Error('Markup must not exceed 16777216 pixels.');
  const alpha = await sharp(overlay.data).extractChannel('alpha').raw().toBuffer();
  if (!alpha.includes(0)) throw Error(`${role} must contain transparent pixels.`);
}

async function openaiRequest(s, a, read, pixels) {
  const gif = a.type === 'gif';
  const caps = s.capabilities ?? {};
  if (a.type === 'svg' && a.images.length) throw Error('OpenAI SVG output does not support editing.');
  if (gif && a.mask) throw Error('GIF output does not support masks.');
  const format = a.type === 'image' ? a.format : a.type;
  if (a.background === 'transparent' && ![undefined,'png','webp'].includes(format)) throw Error('Transparent output requires PNG or WebP.');
  if (a.compression !== undefined && !['jpeg','webp'].includes(format)) throw Error('Compression requires JPEG or WebP.');
  if (a.frame_count !== undefined && (!Number.isInteger(a.frame_count) || a.frame_count < 2 || a.frame_count > (caps.maxFrames ?? 16))) throw Error('Invalid GIF frame count.');
  const ms = a.frame_duration;
  if (ms !== undefined && (!Number.isInteger(ms) || ms < (caps.minFrameDuration ?? 20) || ms > (caps.maxFrameDuration ?? 2000))) throw Error('Invalid GIF frame duration.');
  const size = openaiSize(s, a, pixels);
  const fields = {model:s.modelId, prompt:a.prompt, n:a.count, size, quality:a.quality, complexity:a.complexity,
    background:a.background, output_format:format, output_compression:a.compression,
    frame_count:a.frame_count, frame_duration_ms:ms === undefined ? undefined : Math.round(ms / 10) * 10};
  if (!a.images.length) return {body:fields, size};
  const body = new FormData();
  for (const [key,value] of Object.entries(fields)) if (value !== undefined) body.set(key, String(value));
  const append = (key, input) => body.append(key, new Blob([input.data], {type:input.mediaType}), input.name || `${key}.png`);
  let first;
  for (const ref of a.images) {
    const input = await read(ref);
    if (input.data.byteLength >= 50 * 1024 * 1024) throw Error('Input images must be smaller than 50 MB.');
    first ??= input;
    append(a.images.length === 1 ? 'image' : 'image[]', input);
  }
  if (a.mask || a.markup) {
    const role = a.mask ? 'mask' : 'markup';
    const overlay = await read(a[role]);
    await checkOverlay(first, overlay, role);
    append(role, overlay);
  }
  return {body, size};
}

async function grokRequest(s, a, read) {
  if (a.type !== 'image' || a.mask || a.format || a.background || a.complexity || a.compression !== undefined) throw Error('Unsupported Grok image options.');
  if (a.resolution !== undefined && (typeof a.resolution !== 'string' || (s.capabilities?.resolutions && !s.capabilities.resolutions.includes(a.resolution)))) throw Error('Expected a Grok resolution tier.');
  const body = {model:s.modelId, prompt:a.prompt, n:a.count, resolution:a.resolution, aspect_ratio:a.aspect_ratio, quality:a.quality};
  if (s.capabilities?.async) Object.assign(body, {deferred:true, response_format:'url'});
  const inputs = [];
  for (const ref of a.images) {
    const {mediaType, data} = await read(ref);
    inputs.push({url:`data:${mediaType};base64,${data.toString('base64')}`});
  }
  if (inputs.length === 1) body.image = inputs[0];
  else if (inputs.length) body.images = inputs;
  return {body};
}

function uncertainSubmission(reason) {
  return Error(`${reason} Image submission status unknown. Check the provider before resubmitting.`);
}

function validateRequestId(id, mapped) {
  if (typeof id !== 'string' || ['', '.', '..'].includes(id.trim()) || id.length > 512 || /[\x00-\x1f\x7f]/.test(id)) throw Error(mapped ? 'Invalid image request ID.' : 'Invalid Grok image request ID.');
}

async function poll(id, {signal,onProgress,pollMs=1000}, request, route) {
  validateRequestId(id,route);
  const path = (route?.path ?? '/images/{task_id}').replace('{task_id}',encodeURIComponent(id));
  const deadline = Date.now() + 30 * 60_000;
  let failures = 0;
  for (let ms = pollMs; Date.now() < deadline; ms = Math.min(ms * 1.5, 5000)) {
    signal?.throwIfAborted();
    let result;
    try {
      result = await request(path,undefined,route?.method);
      failures = 0;
    } catch (error) {
      signal?.throwIfAborted();
      const transient = error instanceof TypeError || error.name === 'TimeoutError' || error.status === 429 || error.status >= 500;
      if (!transient || ++failures > 3) throw error;
      await delay(ms, undefined, {signal});
      continue;
    }
    if (!result.pending) return result;
    onProgress?.(Number.isFinite(result.progress) ? `${result.progress}%` : 'pending');
    await delay(ms, undefined, {signal});
  }
  throw Error('Stopped waiting for the image result. The provider may still be running.');
}

async function imageBytes(item, limit, signal, apiKey, legacy = false) {
  if (item?.respect_moderation === false || item?.moderated === true) throw Error('Provider blocked this output.');
  if (typeof item?.b64_json === 'string' && item.b64_json.length) {
    const encoded = item.b64_json;
    if (encoded.length > Math.ceil(limit / 3) * 4) throw Error('Image exceeds the byte limit.');
    const bytes = Buffer.from(encoded, 'base64');
    if (bytes.length > limit || bytes.toString('base64') !== encoded) throw Error('Provider returned invalid image base64 data.');
    return bytes;
  }
  if (typeof item?.url !== 'string' || !/^https?:\/\//i.test(item.url)) throw Error(providerIssue(item, apiKey, true) || 'Provider returned no image data.');
  const target = URL.parse(item.url);
  if (!target || target.username || target.password) throw Error('Invalid image URL.');
  const timeout = AbortSignal.timeout(120_000);
  const downloadSignal = signal ? legacy ? signal : AbortSignal.any([signal, timeout]) : timeout;
  const download = await fetch(item.url, {signal:downloadSignal, credentials:'omit', redirect:'error'});
  if (!download.ok) {
    await download.body?.cancel().catch(() => {});
    throw Error(`Image download returned HTTP ${download.status}.`);
  }
  return readBoundedBytes(download.body, limit, downloadSignal, 'Image');
}

export async function generateImages(s, args, options, attachments, {apiRequest,pixels}) {
  const {signal, resume, onSubmitted} = options;
  const {protocol = 'openai', apiKey} = s;
  const a = {...args, images:args.images ?? [], count:args.count ?? 1, type:args.type ?? 'image'};
  const gemini = protocol === 'gemini', grok = protocol === 'grok-image';
  const mapped = imageProtocol(s);
  if (!gemini && !grok && !mapped && protocol !== 'openai') throw Error('Unsupported image protocol.');
  if (resume !== undefined && !grok && !mapped?.poll) throw Error('This image provider does not support resuming a job.');
  signal?.throwIfAborted();
  checkOptions(s, a);
  const gif = a.type === 'gif', svg = a.type === 'svg';
  const limit = gif ? MAX_GIF_BYTES : svg ? MAX_SVG_BYTES : MAX_IMAGE_BYTES;
  const maxBytes = Math.min(384 * 1024 * 1024, Math.ceil((gemini ? MAX_IMAGE_BYTES * 2 : limit * a.count) / 3) * 4 + 1024 * 1024);
  let remainingInput = 128 * 1024 * 1024;
  const read = async ref => {
    signal?.throwIfAborted();
    const {data} = await attachments.readImage(ref, signal);
    remainingInput -= data.byteLength;
    if (remainingInput < 0) throw Error('Image inputs exceed the request byte limit.');
    const image = asImage(Buffer.from(data.buffer, data.byteOffset, data.byteLength), 0);
    if (image.mediaType === 'image/gif') throw Error('Use still images as input.');
    return {...image, name:ref.name};
  };
  const upload = input => uploadPredictionMedia(s,input,signal,auth(apiKey,s.auth));
  const request = (path, body, method = body ? 'POST' : 'GET') => {
    const headers = auth(apiKey, s.auth);
    const timeout = AbortSignal.timeout(!body || mapped?.poll || grok && s.capabilities?.async ? 90_000 : 15 * 60_000);
    const bounded = !s.protocol && signal ? signal : signal ? AbortSignal.any([signal,timeout]) : timeout;
    const init = {headers, signal:bounded, method};
    if (body instanceof FormData) init.body = body;
    else if (body) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
      if (protocol === 'unified-image' && Buffer.byteLength(init.body) > 10*1024*1024) throw Error('Unified image request exceeds 10 MiB.');
    }
    const extract = gemini ? payload => geminiOutputs(payload, a, apiKey)
      : mapped?.response ? payload => mappedImageOutputs(mapped,payload,apiKey,!!body) : undefined;
    return apiRequest(s.url, path, init, (response, route) => readOutputs(response, route,
      {signal:bounded, apiKey, count:a.count, maxBytes, protocol, extract}), protocol);
  };
  let result, size, id = resume;
  if (resume === undefined) {
    const spec = mapped ? await jsonImageRequest(s,a,mapped,read,upload)
      : gemini ? await geminiRequest(s, a, read) : grok ? await grokRequest(s, a, read) : await openaiRequest(s, a, read, pixels);
    size = spec.size;
    const path = spec.path ?? (a.images.length ? '/images/edits' : '/images/generations');
    signal?.throwIfAborted();
    try { result = await request(path, spec.body, spec.method); }
    catch (error) {
      signal?.throwIfAborted();
      if (grok || mapped) {
        // Transport errors may contain signed URLs. Only forward sanitized response diagnostics.
        if (error.name === 'TimeoutError') throw uncertainSubmission('Image submission timed out.');
        if (error instanceof TypeError) throw uncertainSubmission('Network error while submitting the image request.');
        if (error.status >= 500 || error.unreadableResponse) throw uncertainSubmission(error.message);
      }
      throw error;
    }
    if (result.pending) {
      id = result.requestId;
      if (!id) throw uncertainSubmission('The provider returned no request ID.');
      validateRequestId(id,mapped);
      await onSubmitted?.(id);
    }
  }
  if (id !== undefined) result = await poll(id, options, request, mapped?.poll);
  const count = a.task === 'upscale' ? a.images.length : a.count;
  const outputs = collectOutputs({attachments, signal, count, size, gif, apiKey});
  outputs.report(result.issue);
  const load = async (item, i) => {
    if (item?.error && (item.b64_json || item.url)) outputs.report(`Output ${i+1}: ${providerIssue(item, apiKey)}`);
    const data = await imageBytes(item, limit, signal, apiKey, !s.protocol);
    if (gif) return data;
    if (!svg) return asImage(data, i);
    if (!/<svg(?:\s|\/?>)/.test(data.subarray(0, 65536).toString())) throw Error('Expected SVG data.');
    const input = {data, mediaType:'image/svg+xml', name:`imagen-${i+1}.svg`};
    if (item.preview) {
      try { input.preview = asImage(await imageBytes(item.preview, MAX_IMAGE_BYTES, signal, apiKey), i); }
      catch { signal?.throwIfAborted(); outputs.report('The supplied SVG preview was unusable.'); }
    }
    return input;
  };
  if (a.task === 'layers') {
    if (result.items.length > 32) throw Error('Provider returned more than 32 image layers.');
    const layers = [];
    for (const [i,item] of result.items.entries()) {
      try { layers.push(await load(item, i)); }
      catch (error) { signal?.throwIfAborted(); outputs.report(`Layer ${i+1}: ${error.message}`); }
    }
    if (layers.length < 2) outputs.report('The provider returned fewer than two usable layers.');
    await outputs.add(layers.length ? [{layers}] : [], item => item);
  } else await outputs.add(result.items, load);
  return outputs.finish();
}
