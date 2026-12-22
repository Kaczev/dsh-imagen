import { providerIssue } from './outputs.mjs';

function checkDimensions(width, height) {
  const pixels = width * height;
  if (!Number.isSafeInteger(pixels) || pixels < 512 ** 2 || pixels > 2048 ** 2 || Math.max(width, height) > 8 * Math.min(width, height)) {
    throw Error('Gemini custom dimensions and mask edits require 262144–4194304 pixels and an aspect ratio from 1:8 to 8:1.');
  }
}

async function checkMask(base, mask) {
  const {default:sharp} = await import('sharp');
  const [source, overlay] = await Promise.all([sharp(base.data).metadata(), sharp(mask.data).metadata()]);
  const {width,height} = source.autoOrient;
  checkDimensions(width,height);
  if (overlay.format !== 'png' || overlay.autoOrient.width !== width || overlay.autoOrient.height !== height) throw Error('A Gemini mask must be a PNG matching the base image dimensions.');
  if (source.hasAlpha && !(await sharp(base.data).stats()).isOpaque) throw Error('The base image for a Gemini mask must be opaque.');
  const data = await sharp(mask.data).toColourspace('srgb').ensureAlpha().raw().toBuffer();
  let white = false;
  for (let i = 0; i < data.length; i += 4) {
    const value = data[i];
    if ((value !== 0 && value !== 255) || value !== data[i+1] || value !== data[i+2] || data[i+3] !== 255) throw Error('A binary Gemini mask must contain only black and white pixels.');
    if (value === 255) white = true;
  }
  if (!white) throw Error('A Gemini mask needs white pixels to edit.');
  return `${width}x${height}`;
}

async function checkUpscale(image, tier) {
  const {default:sharp} = await import('sharp');
  const {width,height} = await sharp(image.data).metadata();
  const short = Math.min(width, height), long = Math.max(width, height);
  if (short < 16 || long > 16384 || long > short * 8 || width * height > 8192 ** 2) throw Error('Invalid input dimensions for Gemini upscaling.');
  if (tier === '8K' && width * height <= 2097152 && long < 4096) throw Error('Direct 8K upscaling needs a 2K-class input. Upscale to 2K first.');
}

function part(input, referenceType) {
  const inlineData = {mimeType:input.mediaType, data:input.data.toString('base64')};
  return referenceType ? {inlineData, imageMetadata:{referenceType}} : {inlineData};
}

export async function geminiRequest(s, a, read) {
  const upscale = a.task === 'upscale', layers = a.task === 'layers', svg = a.type === 'svg';
  const custom = typeof a.resolution === 'string' && /^[1-9]\d*x[1-9]\d*$/.test(a.resolution);
  if (a.task && !upscale && !layers) throw Error('Unsupported Gemini image task.');
  if (a.quality !== undefined) throw Error('Gemini image generation uses complexity, not quality.');
  if (a.count !== 1) throw Error('Gemini image generation does not support a batch count.');
  if ((upscale || layers) && (svg || a.mask || !a.images.length)) throw Error('Upscaling and layer decomposition need source images without a mask or SVG output.');
  if (svg && a.mask) throw Error('Cannot combine an SVG and a binary mask.');
  if (a.format && !['png','jpeg'].includes(a.format)) throw Error('Gemini requires PNG or JPEG output.');
  if (a.background === 'transparent' && a.format === 'jpeg') throw Error('A transparent Gemini image requires PNG.');
  if (layers && ((a.background && a.background !== 'auto') || (a.format && a.format !== 'png'))) throw Error('Layer decomposition requires PNG and auto background.');
  if (a.compression !== undefined && a.format !== 'jpeg') throw Error('Gemini compression requires JPEG.');
  if (custom) {
    if (a.aspect_ratio) throw Error('Gemini custom dimensions cannot be combined with an aspect ratio.');
    checkDimensions(...a.resolution.split('x').map(Number));
  } else if (a.resolution && !(s.capabilities?.resolutions ?? ['1K','2K','4K','8K']).includes(a.resolution)) throw Error('Invalid Gemini resolution tier.');
  if (upscale && (a.prompt?.trim() || a.aspect_ratio || custom || a.resolution === '1K')) throw Error('Upscaling requires image-only input, no aspect ratio and a target of 2K or higher.');
  if (a.mask && (a.resolution === '4K' || a.resolution === '8K')) throw Error('Gemini mask editing is limited to 2K.');
  const parts = [];
  let size = custom ? a.resolution : undefined;
  for (const [index,ref] of a.images.entries()) {
    const input = await read(ref);
    if (upscale) await checkUpscale(input, a.resolution);
    if (!index && a.mask) {
      const mask = await read(a.mask);
      size = await checkMask(input, mask);
      if (custom && a.resolution !== size) throw Error('Gemini mask edits preserve the original dimensions.');
      if (a.aspect_ratio) {
        const [x,y] = a.aspect_ratio.split(':').map(Number), [w,h] = size.split('x').map(Number);
        if (w * y !== h * x) throw Error('Gemini mask edits preserve the original aspect ratio.');
      }
      parts.push(part(input, 'BASE_IMAGE'), part(mask, 'MASK'));
    } else parts.push(part(input));
  }
  // Raster decomposition is a structured multi-part PNG response, not an ImageConfig.task value.
  if (layers) parts.push({text:'Decompose the first image into separate aligned PNG layers from back to front. Return the opaque inpainted background first, then each foreground on a transparent full-size canvas.'});
  if (a.prompt?.trim()) parts.push({text:a.prompt});
  if (!parts.length) throw Error('Gemini requires input text or images.');
  const imageConfig = {};
  if (upscale || svg) imageConfig.task = upscale ? 'UPSCALE' : 'SVG_LAYERING';
  if (a.resolution && !a.mask) imageConfig.imageSize = a.resolution;
  if (a.aspect_ratio && !a.mask) imageConfig.aspectRatio = a.aspect_ratio;
  if (layers || a.background) imageConfig.background = layers ? 'AUTO' : a.background.toUpperCase();
  const format = layers || a.background === 'transparent' ? 'png' : a.format;
  if (format) imageConfig.imageOutputOptions = {mimeType:`image/${format}`, compressionQuality:a.compression};
  const generationConfig = {responseModalities:['TEXT','IMAGE'], imageConfig};
  if (a.complexity) generationConfig.thinkingConfig = {thinkingLevel:a.complexity.toUpperCase()};
  const id = s.modelId.replace(/^models\//, '');
  const path = `/models/${encodeURIComponent(id)}:generateContent`;
  return {path, size, body:{contents:[{role:'user', parts}], generationConfig}};
}

export function geminiOutputs(payload, a, key) {
  const items = [], issues = [];
  if (payload?.error) issues.push(providerIssue(payload, key));
  const blocked = payload?.promptFeedback?.blockReason;
  if (blocked) throw Error(providerIssue({error:{code:blocked}}, key) || 'Gemini blocked this request.');
  for (const candidate of Array.isArray(payload?.candidates) ? payload.candidates : []) {
    const reason = candidate?.finishReason ?? candidate?.finish_reason;
    if (reason && reason !== 'STOP') {
      issues.push(providerIssue({error:{code:reason}}, key));
      continue;
    }
    const parts = candidate?.content?.parts;
    if (!Array.isArray(parts)) continue;
    let svg, preview;
    for (const part of parts) {
      if (!part || part.thought) continue;
      const media = part.inlineData ?? part.inline_data ?? part.fileData ?? part.file_data;
      if (!media) continue;
      const mime = media.mimeType ?? media.mime_type;
      const item = {b64_json:media.data, url:media.fileUri ?? media.file_uri};
      if (a.type === 'svg') {
        if (mime === 'image/svg+xml') svg = item;
        if (mime === 'image/png') preview = item;
      } else if (!mime || ['image/png','image/jpeg','image/webp'].includes(mime)) items.push(item);
    }
    if (svg) items.push({...svg, preview});
  }
  const issue = issues.filter(Boolean).join(' ');
  if (!items.length) throw Error(issue || `Gemini returned no ${a.type === 'svg' ? 'SVG' : 'image'} data.`);
  return {items, issue};
}
