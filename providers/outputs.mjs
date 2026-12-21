import { prepareAnimation, readBoundedBytes } from '../host/animation.mjs';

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

export async function readOutputs(response, path, {signal, apiKey, count, maxBytes}) {
  const http = response.ok ? '' : `Provider returned HTTP ${response.status} for ${clean(path, apiKey)}.`;
  let payload, text;
  try {
    text = (await readBoundedBytes(response.body ?? [], maxBytes, signal, 'Provider response')).toString('utf8');
    payload = JSON.parse(text);
  } catch (error) {
    signal?.throwIfAborted();
    const plain = !response.ok && response.headers.get('content-type')?.startsWith('text/plain') && !/^\s*[<{\[]/.test(text);
    const reason = error instanceof SyntaxError ? 'Provider returned invalid JSON.' : 'Could not read the provider response within the byte limit.';
    if (response.ok) throw Error(reason);
    return {items:[], issue:`${http} ${(plain && clean(text, apiKey)) || reason}`};
  }
  const data = payload?.data;
  const items = Array.isArray(data) ? data : [];
  let shape = '';
  if (!Array.isArray(data)) {
    shape = data === undefined ? 'Missing data field.' : 'Expected data to be an array.';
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
  const images = [], animations = [], issues = [], mismatches = [];
  const limits = attachments.imageLimits;
  const limit = limits?.maxImagesPerMessage ?? 16;
  let remaining = limits?.maxMessageImageBytes ?? Infinity;
  let returned = 0;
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
        if (images.length >= limit) {
          report(`Reached the attachment limit of ${limit} images.`);
          break;
        }
        const index = start + i;
        try {
          const output = await load(item, index);
          const animation = gif ? await prepareAnimation(output, index, signal) : undefined;
          const input = animation?.preview ?? output;
          signal?.throwIfAborted();
          if (input.data.byteLength > remaining) throw Error('Image exceeds the remaining message byte limit.');
          const [ref] = await attachments.saveImages([input]);
          if (!ref) throw Error('Image attachment was not saved.');
          if (animation) {
            signal?.throwIfAborted();
            const {original, frameCount, durationMs} = animation;
            const file = await attachments.saveFile(original);
            animations.push({file, frameCount, durationMs});
          }
          remaining -= input.data.byteLength;
          images.push(ref);
          const {width, height} = ref.originalDimensions ?? ref;
          const actual = `${width}x${height}`;
          if (width && height && size && size !== 'auto' && actual !== size) {
            mismatches.push({image:images.length, expected:size, actual});
          }
        } catch (error) {
          signal?.throwIfAborted();
          report(`Output ${index + 1}: ${error.message}`);
        }
      }
    },
    finish() {
      signal?.throwIfAborted();
      if (!images.length) throw Error([`Requested ${count}, received ${returned}, no usable images.`, ...issues].join(' '));
      const warning = {};
      if (count !== returned || images.length !== returned) {
        Object.assign(warning, {expected_count:count, returned_count:returned, saved_count:images.length});
      }
      if (mismatches.length) warning.size_mismatches = mismatches;
      if (issues.length) warning.issues = issues;
      const partial = Object.keys(warning).length > 0;
      if (!partial && !gif) return images;
      return {images, ...(gif && {animations}), ...(partial && {warning})};
    },
  };
}
