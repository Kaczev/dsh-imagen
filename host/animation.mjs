export const MAX_GIF_BYTES = 32 * 1024 * 1024;
const MAX_FRAMES = 300;
const MAX_EDGE = 4096;
const MAX_PIXELS = 96_000_000;
const MAX_SAMPLE_EDGE = 1024;
const sharpOptions = { failOn: 'warning', limitInputPixels: MAX_PIXELS };
let sharpModule;
const loadSharp = () => sharpModule ??= import('sharp').then(module => module.default);

export async function readBoundedBytes(chunks, limit, signal) {
  signal?.throwIfAborted();
  const parts = [];
  let size = 0;
  for await (const chunk of chunks) {
    signal?.throwIfAborted();
    if (chunk.byteLength > limit - size) throw Error('GIF data exceeds the byte limit.');
    if (!chunk.byteLength) continue;
    parts.push(chunk);
    size += chunk.byteLength;
  }
  signal?.throwIfAborted();
  return Buffer.concat(parts, size);
}

function gifStructure(data) {
  if (data.length > MAX_GIF_BYTES) throw Error('GIF data exceeds the byte limit.');
  if (!['GIF87a', 'GIF89a'].includes(data.subarray(0, 6).toString('latin1'))) {
    throw Error('Expected GIF data.');
  }
  const invalid = () => Error('Invalid or truncated GIF data.');
  let offset = 0;
  const take = n => {
    const start = offset;
    offset += n;
    if (offset > data.length) throw invalid();
    return start;
  };
  const byte = () => data[take(1)];
  const subBlocks = () => {
    for (let size; (size = byte()) !== 0;) take(size);
  };
  const colorTable = flags => {
    if (flags & 0x80) take(3 * (2 ** ((flags & 7) + 1)));
  };

  take(13);
  const width = data.readUInt16LE(6), height = data.readUInt16LE(8);
  if (!width || !height) throw invalid();
  if (width > MAX_EDGE || height > MAX_EDGE) throw Error(`GIF dimensions exceed ${MAX_EDGE} pixels.`);
  colorTable(data[10]);
  let frameCount = 0;
  for (;;) {
    const block = byte();
    if (block === 0x3b) {
      if (offset !== data.length) throw invalid();
      break;
    }
    if (block === 0x21) {
      const label = byte();
      if (label === 0xf9) {
        if (byte() !== 4) throw invalid();
        take(4);
        if (byte() !== 0) throw invalid();
      } else {
        subBlocks();
      }
      continue;
    }
    if (block !== 0x2c) throw invalid();
    const frame = take(9);
    const x = data.readUInt16LE(frame), y = data.readUInt16LE(frame + 2);
    const w = data.readUInt16LE(frame + 4), h = data.readUInt16LE(frame + 6);
    if (!w || !h || x + w > width || y + h > height) throw invalid();
    if (++frameCount > MAX_FRAMES || width * height * frameCount > MAX_PIXELS) {
      throw Error('GIF exceeds the frame count or decoded pixel limit.');
    }
    colorTable(data[frame + 8]);
    const codeSize = byte();
    if (codeSize < 2 || codeSize > 8 || data[offset] === 0) throw invalid();
    subBlocks();
  }
  if (frameCount < 2) throw Error('Expected a GIF with at least two animation frames.');
  return { width, height, frameCount };
}

async function inspectGif(data, signal) {
  signal?.throwIfAborted();
  const {width, height, frameCount} = gifStructure(data);
  const sharp = await loadSharp();
  signal?.throwIfAborted();
  const source = sharp(data, { ...sharpOptions, animated: true });
  try {
    const meta = await source.metadata();
    if (meta.format !== 'gif' || meta.pages !== frameCount || meta.width !== width || meta.pageHeight !== height) {
      throw Error('GIF frame metadata does not match the file.');
    }
    const delays = meta.delay;
    if (delays?.length !== frameCount || !delays.every(ms => Number.isSafeInteger(ms) && ms >= 0)) {
      throw Error('Invalid GIF frame durations.');
    }
    signal?.throwIfAborted();
    // Force full decode, but do not allocate a full uncompressed animation in JS.
    const {info} = await source.resize({ width: 1, height: 1, fit: 'inside' }).raw().toBuffer({ resolveWithObject: true });
    if (info.pages !== frameCount || info.height !== frameCount || info.width !== 1) throw Error('Incomplete GIF decode.');
    let durationMs = 0;
    const times = delays.map(ms => {
      const start = durationMs;
      durationMs += ms;
      return start;
    });
    return { frameCount, durationMs, times };
  } catch (error) {
    signal?.throwIfAborted();
    throw Error('Could not decode GIF animation.', { cause: error });
  }
}

async function frameImage(data, frameIndex, name, signal, maxEdge) {
  signal?.throwIfAborted();
  const sharp = await loadSharp();
  signal?.throwIfAborted();
  const frame = sharp(data, { ...sharpOptions, page: frameIndex });
  if (maxEdge) frame.resize({ width: maxEdge, height: maxEdge, fit: 'inside', withoutEnlargement: true });
  const png = await frame.png().toBuffer();
  signal?.throwIfAborted();
  return { data: png, mediaType: 'image/png', name };
}

async function loadAnimation(attachments, file, signal) {
  signal?.throwIfAborted();
  if (!Number.isSafeInteger(file?.bytes) || file.bytes <= 0) throw Error('Invalid GIF file attachment.');
  if (file.bytes > MAX_GIF_BYTES) throw Error('GIF data exceeds the byte limit.');
  const data = await readBoundedBytes(attachments.readFileStream(file, signal), file.bytes, signal);
  if (data.length !== file.bytes) throw Error('GIF file byte length does not match its attachment.');
  return { data, ...await inspectGif(data, signal) };
}

export async function sampleAnimation(attachments, animation, signal) {
  const {data, frameCount, durationMs, times} = await loadAnimation(attachments, animation.file, signal);
  if (frameCount !== animation.frameCount || durationMs !== animation.durationMs) {
    throw Error('GIF metadata does not match the animation reference.');
  }
  const count = Math.min(frameCount, 6);
  const indices = [0];
  for (let i = 1; i < count - 1; i++) {
    // Draw evenly from the timeline while reserving distinct, ordered frames.
    const earliest = indices[i - 1] + 1;
    const latest = frameCount - (count - i);
    const target = times.at(-1) * i / (count - 1);
    let index = durationMs ? earliest : Math.round((frameCount - 1) * i / (count - 1));
    while (index < latest && times[index + 1] <= target) index++;
    indices.push(index);
  }
  indices.push(frameCount - 1);
  const name = animation.file.name.replace(/\.gif$/i, '');
  const inputs = [];
  for (const index of indices) {
    inputs.push(await frameImage(data, index, `${name}-frame-${index + 1}.png`, signal, MAX_SAMPLE_EDGE));
  }
  signal?.throwIfAborted();
  const refs = await attachments.saveImages(inputs);
  signal?.throwIfAborted();
  return indices.map((frameIndex, i) => ({ attachment: refs[i], timeMs: times[frameIndex], frameIndex }));
}

export async function saveAnimations(attachments, items, signal) {
  const previews = [], records = [];
  for (const [i, data] of items.entries()) {
    const {frameCount, durationMs} = await inspectGif(data, signal);
    const name = `imagen-${i + 1}`;
    previews.push(await frameImage(data, 0, `${name}.png`, signal));
    records.push({ name: `${name}.gif`, frameCount, durationMs });
  }
  signal?.throwIfAborted();
  const images = await attachments.saveImages(previews);
  const animations = [];
  for (const [i, {name, frameCount, durationMs}] of records.entries()) {
    signal?.throwIfAborted();
    const file = await attachments.saveFile({ data: items[i], name });
    animations.push({ file, frameCount, durationMs });
  }
  signal?.throwIfAborted();
  return { images, animations };
}
