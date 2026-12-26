import { prepareAnimation, readBoundedBytes } from '../host/animation.mjs';
import { saveImage, saveLayers } from '../host/media.mjs';

// Only report selected diagnostic fields. Never include a raw response or a signed asset URL.
function clean(value, key) {
  if (typeof value !== 'string') return '';
  const text = key ? value.replaceAll(key, '[redacted]') : value;
  return text.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]+/g, ' ')
    .replace(/(?:https?:\/\/|data:)[^\s]+/gi, '[URL]')
    .replace(/\b(?:bearer|basic)\s+\S+|\bsk-[\w-]+/gi, '[redacted]')
    .replace(/\b(?:authorization|api[-_ ]?key|token|password|secret|signature)["']?\s*[:=]\s*["']?[^\s,;]+/gi, '[redacted]')
    .replace(/[\w+\/=.-]{48,}/g, '[redacted]').trim().slice(0, 300);
}

export function providerIssue(payload, key, missing = false) {
  const error = payload?.error;
  const detail = typeof error === 'string' ? error : error?.message ?? error?.detail ?? (missing ? payload?.message ?? payload?.detail : undefined);
  const code = error?.code ?? error?.type ?? (missing ? payload?.code : undefined);
  const message = [typeof code === 'number' ? String(code) : clean(code, key), clean(detail, key)].filter(Boolean).join(': ');
  return message ? `Provider: ${message.slice(0, 300)}` : error ? 'Provider reported an error.' : '';
}

export async function readOutputs(response, path, {signal, apiKey, count, maxBytes, protocol, extract}) {
  const http = response.ok ? '' : `Provider returned HTTP ${response.status} for ${clean(path, apiKey)}.`;
  let payload, text;
  try {
    text = (await readBoundedBytes(response.body ?? [], maxBytes, signal, 'Provider response')).toString('utf8');
    payload = !text && response.status === 202 && protocol === 'grok-image' ? {status:'pending'} : JSON.parse(text);
  } catch (error) {
    signal?.throwIfAborted();
    const plain = !response.ok && response.headers.get('content-type')?.startsWith('text/plain') && !/^\s*[<{\[]/.test(text);
    const reason = error instanceof SyntaxError ? 'Provider returned invalid JSON.'
      : error?.code === 'ERR_BYTE_LIMIT' ? `Provider response exceeds the ${maxBytes} byte limit.`
      : 'Provider response stream could not be read.';
    if (response.ok && ['grok-image','prediction-image','unified-image','custom-image'].includes(protocol)) {
      const detail = signal?.reason?.name === 'TimeoutError' ? 'Reading the image response timed out.' : reason;
      throw Object.assign(Error(`Image provider returned HTTP ${response.status}. ${detail}`), {unreadableResponse:true});
    }
    if (response.ok) throw Error(reason);
    return {items:[], issue:`${http} ${(plain && clean(text, apiKey)) || reason}`};
  }
  if (extract && response.ok) return extract(payload, apiKey);
  if (protocol === 'grok-image' && response.ok) {
    const {request_id:requestId, status, progress} = payload ?? {};
    if (payload?.respect_moderation === false || payload?.moderated === true) throw Error('Provider blocked this output.');
    if (status === 'failed') throw Error(providerIssue(payload, apiKey, true) || 'Image generation failed.');
    if (!payload?.error && (status === 'pending' || (requestId && !status && !payload.data?.length))) return {items:[], requestId, pending:true, progress};
  }
  const data = payload?.data;
  const items = Array.isArray(data) ? data : [];
  let shape = '';
  if (!Array.isArray(data)) {
    shape = data === undefined ? (payload?.error ? '' : 'Missing data field.') : 'Expected data to be an array.';
    // Some gateways omit the array wrapper for a single result.
    const single = data ?? payload;
    if (typeof single?.b64_json === 'string' || typeof data?.url === 'string') items.push(single);
  } else if (!items.length) shape = `Requested ${count}, received 0.`;
  const detail = providerIssue(payload, apiKey, !items.length || !response.ok);
  const issue = [http, detail, shape].filter(Boolean).join(' ');
  if (response.ok && !items.length) throw Error(issue);
  return {items, issue};
}

// A rejected download, decode or save must not undo the other attachments.
export function collectOutputs({attachments, signal, count, size, gif = false, apiKey}) {
  const images = [], media = [], animations = [], issues = [], mismatches = [];
  const limits = attachments.imageLimits;
  const limit = limits?.maxImagesPerMessage ?? 16;
  let remaining = limits?.maxMessageImageBytes ?? Infinity;
  let returned = 0, saved = 0;
  function report(message) {
    if (message && issues.length < 8) issues.push(clean(message, apiKey));
  }
  return {
    report,
    get received() { return returned; },
    async add(items, load) {
      const start = returned;
      returned += items.length;
      for (const [i, item] of items.entries()) {
        signal?.throwIfAborted();
        if (saved >= limit) {
          report(`Reached the attachment limit of ${limit} images.`);
          break;
        }
        const index = start + i;
        try {
          const output = await load(item, index);
          signal?.throwIfAborted();
          let dimensions;
          if (gif) {
            const {preview, original, frameCount, durationMs} = await prepareAnimation(output, index, signal);
            signal?.throwIfAborted();
            const file = await attachments.saveFile(original);
            const animation = {file, frameCount, durationMs};
            try {
              if (preview.data.byteLength > remaining) throw Error('Image exceeds the remaining message byte limit.');
              const [ref] = await attachments.saveImages([preview]);
              if (!ref) throw Error('Image attachment was not saved.');
              remaining -= preview.data.byteLength;
              images.push(ref);
              animations.push(animation);
              dimensions = ref.originalDimensions ?? ref;
            } catch (error) {
              signal?.throwIfAborted();
              media.push({kind:'gif', ...animation});
              report(`Output ${index + 1}: GIF saved without a preview. ${error.message}`);
            }
          } else {
            const result = output.layers ? await saveLayers(output.layers, attachments, signal, {remaining})
              : await saveImage(output, attachments, signal, {remaining, preview:output.preview});
            if (!result.images.length && !result.media.length) throw Error('Image attachment was not saved.');
            for (const issue of result.warning?.issues ?? []) report(`Output ${index + 1}: ${issue}`);
            for (const ref of result.images) remaining -= ref.bytes ?? ref.data?.byteLength ?? output.data?.byteLength ?? 0;
            images.push(...result.images);
            media.push(...result.media);
            const ref = result.images[0];
            dimensions = result.media[0]?.width ? result.media[0] : ref?.originalDimensions ?? ref;
          }
          saved++;
          const {width, height} = dimensions ?? {};
          const actual = `${width}x${height}`;
          if (width && height && size && size !== 'auto' && actual !== size) {
            mismatches.push({image:saved, expected:size, actual});
          }
        } catch (error) {
          signal?.throwIfAborted();
          report(`Output ${index + 1}: ${error.message}`);
        }
      }
    },
    finish() {
      signal?.throwIfAborted();
      if (!saved) throw Error([`Requested ${count}, received ${returned}, no usable images.`, ...issues].join(' '));
      const warning = {};
      if (count !== returned || saved !== returned) {
        Object.assign(warning, {expected_count:count, returned_count:returned, saved_count:saved});
      }
      if (mismatches.length) warning.size_mismatches = mismatches;
      if (issues.length) warning.issues = issues;
      const partial = Object.keys(warning).length > 0;
      if (!partial && !gif && !media.length) return images;
      return {images, ...(gif && {animations}), ...(media.length && {media}), ...(partial && {warning})};
    },
  };
}
