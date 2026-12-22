import {execFile} from 'node:child_process';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';

export const MAX_IMAGE_BYTES = 192 * 1024 * 1024;
export const MAX_SVG_BYTES = 64 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 256 * 1024 * 1024;
const rasterOptions = {limitInputPixels: 100_000_000, failOn:'warning'};
const extensions = {png:'png', jpeg:'jpg', webp:'webp', gif:'gif', heif:'avif', svg:'svg'};
const sharp = async () => (await import('sharp')).default;
const result = (media, images, issues) => ({media, images, ...(issues.length && {warning:{issues}})});

function previewEdge({imageLimits:limits}) {
  return Math.min(2048, limits?.maxImageDimension ?? Infinity, Math.floor(Math.sqrt(limits?.maxImagePixels ?? Infinity)));
}

async function savePreview(input, attachments, signal, remaining = Infinity) {
  signal?.throwIfAborted();
  const limits = attachments.imageLimits;
  if (input.data.length > Math.min(remaining, limits?.maxImageBytes ?? Infinity, limits?.maxMessageImageBytes ?? Infinity)) {
    throw Error('Image exceeds the remaining message byte limit.');
  }
  const [ref] = await attachments.saveImages([input]);
  signal?.throwIfAborted();
  if (!ref) throw Error('Image attachment was not saved.');
  return ref;
}

// Render bytes with librsvg, never a browser or a filename with a base URI.
// Refuse active content, external resources and unbounded embedded subdocuments.
function checkSvg(data) {
  if (data.length>4*1024*1024) throw Error('Large SVG previews require a companion raster.');
  const xml = new TextDecoder('utf-8',{fatal:true}).decode(data);
  if (/<!\s*(?:doctype|entity)|<\?xml-stylesheet|<\s*(?:[\w-]+:)?(?:script|foreignObject|image|feImage|iframe|object|embed)\b|\son\w+\s*=|@import|\b(?:href|src)\s*=\s*["'](?!#)|url\s*\(\s*(?!["']?#)|\bxml:base\s*=|&#|\\/i.test(xml)) {
    throw Error('Unsafe or externally referenced SVG.');
  }
}

function imageFormat(data) {
  const head = data.subarray(0, 16).toString('latin1');
  if (head.startsWith('\x89PNG\r\n\x1a\n')) return 'png';
  if (head.startsWith('\xff\xd8\xff')) return 'jpeg';
  if (head.startsWith('RIFF') && head.slice(8,12) === 'WEBP') return 'webp';
  if (/^GIF8[79]a/.test(head)) return 'gif';
  if (/^ftypavi[fs]/.test(head.slice(4))) return 'heif';
  if (data.length > MAX_SVG_BYTES) throw Error('Unknown image format or SVG exceeds the byte limit.');
  const start = data.subarray(0,65536).toString('utf8').replace(/<!--[^]*?-->/g,'');
  if (/^\s*(?:<\?xml\s[^>]*>\s*)?(?:<!DOCTYPE\s+svg\b[^]*?>\s*)?<svg(?:\s|\/?>)/i.test(start)) return 'svg';
  throw Error('Unsupported or invalid image data.');
}

async function original(input, attachments, signal, layer = false) {
  signal?.throwIfAborted();
  if (!input.data?.length || input.data.length > MAX_IMAGE_BYTES) throw Error('Invalid image byte length.');
  const data = Buffer.isBuffer(input.data) ? input.data : Buffer.from(input.data);
  const format = imageFormat(data);
  const name = (input.name || 'imagen').replace(/\.[^.]*$/, '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0,100) + '.' + extensions[format];
  const item = {kind:layer ? 'layer' : format === 'svg' ? 'svg' : 'image'};
  if (format !== 'svg') {
    const meta = await (await sharp())(data,rasterOptions).metadata();
    if (meta.format !== format) throw Error('Unexpected image format.');
    const {width,height} = meta.autoOrient ?? meta;
    Object.assign(item,{width,height});
  }
  signal?.throwIfAborted();
  if (attachments.saveFile) {
    item.file = await attachments.saveFile({data,name});
    if (!item.file) throw Error('Original attachment was not saved.');
  }
  return {data,format,item,name};
}

async function raster({data,format,item}, edge) {
  if (format === 'svg') checkSvg(data);
  const source = (await sharp())(data,rasterOptions).autoOrient().timeout({seconds:15});
  if (format === 'svg') {
    const {width,height} = await source.metadata();
    Object.assign(item,{width,height});
  }
  return source.resize({width:edge,height:edge,fit:'inside',withoutEnlargement:true});
}

export async function saveImage(input, attachments, signal, {remaining, preview:companion} = {}) {
  // Some older backends only support direct raster admission.
  if (!attachments.saveFile && ['image/png','image/jpeg','image/webp','image/gif'].includes(input.mediaType)) {
    return result([], [await savePreview(input,attachments,signal,remaining)], []);
  }
  const source = await original(input,attachments,signal);
  const {item,name} = source;
  const media = item.file ? [item] : [];
  try {
    const edge = previewEdge(attachments);
    const render = companion && source.format === 'svg' ? await original(companion,{},signal) : source;
    const direct = ['png','jpeg','webp'].includes(render.format) && Math.max(render.item.width,render.item.height) <= edge &&
      render.data.length <= Math.min(remaining ?? Infinity, attachments.imageLimits?.maxImageBytes ?? Infinity);
    const preview = direct ? {name:render.name,data:render.data,mediaType:`image/${render.format}`} : {
      name:name.replace(/\.[^.]+$/,'.png'), mediaType:'image/png', data:await (await raster(render,edge)).png().toBuffer(),
    };
    item.preview = await savePreview(preview,attachments,signal,remaining);
    return result(media,[item.preview],[]);
  } catch (error) {
    signal?.throwIfAborted();
    if (!item.file) throw error;
    return result(media,[],['Preview unavailable. The original file was saved.']);
  }
}

// Layers arrive back-to-front on a shared canvas. Never flatten the originals.
export async function saveLayers(inputs, attachments, signal, {remaining} = {}) {
  const sources = [], issues = [];
  if (!inputs.length || inputs.length > 32) throw Error('Expected 1 to 32 layers.');
  for (const [index,input] of inputs.entries()) {
    try { sources.push(await original(input,attachments,signal,true)); }
    catch {
      signal?.throwIfAborted();
      issues.push(`Layer ${index+1} could not be saved.`);
    }
  }
  const media = sources.map(source => source.item).filter(item => item.file);
  if (!sources.length) throw Error('No usable layers.');
  try {
    if (issues.length) throw Error('Missing layer.');
    const engine = await sharp();
    const edge = previewEdge(attachments);
    let data;
    for (const source of sources) {
      signal?.throwIfAborted();
      const layer = await raster(source,edge);
      const base = sources[0].item;
      if (base.width !== source.item.width || base.height !== source.item.height) throw Error('Layer size mismatch.');
      const input = await layer.png().toBuffer();
      data = data ? await engine(data).composite([{input}]).png().toBuffer() : input;
    }
    const preview = await savePreview({data,mediaType:'image/png',name:'imagen-composite.png'},attachments,signal,remaining);
    if (media.length) media[0].preview = preview;
    return result(media,[preview],issues);
  } catch (error) {
    signal?.throwIfAborted();
    if (!media.length) throw error;
    return result(media,[],[...issues,'Composite preview unavailable. Saved layers can still be downloaded.']);
  }
}

const invalidVideo = () => Error('Invalid or truncated MP4 video.');

// Only parse container metadata. In particular, never buffer an mdat payload.
function* boxes(buffer) {
  for (let offset=0; offset<buffer.length;) {
    if (offset+8 > buffer.length) throw invalidVideo();
    let length = buffer.readUInt32BE(offset);
    const type = buffer.toString('latin1',offset+4,offset+8);
    const header = length === 1 ? 16 : 8;
    if (length === 1) length = Number(buffer.readBigUInt64BE(offset+8));
    else if (!length) length = buffer.length-offset;
    if (length < header || offset+length > buffer.length) throw invalidVideo();
    yield {type,body:buffer.subarray(offset+header,offset+length)};
    offset += length;
  }
}

function child(buffer, name) {
  if (buffer) for (const {type,body} of boxes(buffer)) if (type === name) return body;
}

function videoMetadata(moov) {
  for (const {type,body} of boxes(moov)) {
    if (type !== 'trak') continue;
    const mdia = child(body,'mdia');
    if (child(mdia,'hdlr')?.toString('latin1',8,12) !== 'vide') continue;
    const metadata = {};
    const mdhd = child(mdia,'mdhd');
    if (mdhd) {
      const extended = mdhd[0] === 1;
      const rate = mdhd.readUInt32BE(extended ? 20 : 12);
      const duration = extended ? Number(mdhd.readBigUInt64BE(24)) : mdhd.readUInt32BE(16);
      const ms = Math.round(duration * 1000 / rate);
      if (ms > 0 && ms < 86_400_000) metadata.durationMs = ms;
    }
    const tkhd = child(body,'tkhd');
    if (tkhd?.length >= 84) {
      const width = tkhd.readUInt16BE(tkhd.length-8), height = tkhd.readUInt16BE(tkhd.length-4);
      if (width && height) Object.assign(metadata,{width,height});
    }
    const stbl = child(child(mdia,'minf'),'stbl');
    const count = child(stbl,'stsz')?.readUInt32BE(8);
    if (count) metadata.frameCount = count;
    return metadata;
  }
  throw invalidVideo();
}

async function* checkedVideo(stream, expected, metadata, signal) {
  const header = Buffer.alloc(16);
  let total=0, filled=0, remaining=0, payload, kind, video=false, media=false, boxes=0;
  for await (const chunk of stream) {
    signal.throwIfAborted();
    total += chunk.byteLength;
    if (total > MAX_VIDEO_BYTES) throw Error('MP4 exceeds the byte limit.');
    for (let i=0; i<chunk.length;) {
      if (!remaining) {
        const needed = filled >= 8 ? 16 : 8;
        const take = Math.min(needed-filled, chunk.length-i);
        header.set(chunk.subarray(i,i+take),filled);
        i += take;
        filled += take;
        if (filled < needed) continue;
        let length = header.readUInt32BE();
        if (length === 1 && filled === 8) continue;
        if (length === 1) length = Number(header.readBigUInt64BE(8));
        kind = header.toString('latin1',4,8);
        if (++boxes > 65536 || (boxes===1 && kind!=='ftyp')) throw invalidVideo();
        remaining = length===0 && kind==='mdat' ? Infinity : length-filled;
        filled = 0;
        if (remaining < 0 || length > MAX_VIDEO_BYTES) throw invalidVideo();
        if (kind==='ftyp' && (boxes!==1 || remaining<8 || remaining>4096)) throw invalidVideo();
        if (kind==='moov') {
          if (video || !remaining || remaining>8*1024*1024) throw invalidVideo();
          payload = Buffer.alloc(remaining);
        }
        continue;
      }
      const take = Math.min(remaining,chunk.length-i);
      if (kind==='mdat') media=true;
      if (payload) payload.set(chunk.subarray(i,i+take),payload.length-remaining);
      i += take;
      remaining -= take;
      if (payload && !remaining) {
        Object.assign(metadata,videoMetadata(payload));
        video=true;
        payload=undefined;
      }
    }
    yield chunk;
  }
  signal.throwIfAborted();
  if (!video || !media || filled || (remaining && remaining!==Infinity) || (expected != null && total!==expected)) throw invalidVideo();
}

const run = promisify(execFile);
async function decodeFrames(attachments, file, count, parentSignal) {
  const timeout = AbortSignal.timeout(30_000);
  const signal = parentSignal ? AbortSignal.any([parentSignal,timeout]) : timeout;
  const dir = await mkdtemp(join(tmpdir(),'imagen-'));
  try {
    // A verified, seekable copy also handles files with a trailing moov box.
    const info = {};
    const stream = checkedVideo(attachments.readFileStream(file,signal),file.bytes,info,signal);
    await writeFile(join(dir,'input.mp4'),stream,{signal,flag:'wx',mode:0o600});
    if (info.width*info.height > 16_777_216) throw invalidVideo();
    const n = Math.min(info.frameCount || count,count);
    const indices = Array.from({length:n},(_,i) => n===1 ? 0 : Math.round(i*((info.frameCount || n)-1)/(n-1)));
    if (n>=4 && info.frameCount) { indices[1]=1; indices[n-2]=info.frameCount-2; }
    const select = indices.map(i=>`eq(n,${i})`).join('+');
    // Pin the demuxer and disallow external track references, playlists and network I/O.
    const args = ['-nostdin','-hide_banner','-nostats','-max_alloc','134217728','-max_pixels','16777216','-threads','1',
      '-protocol_whitelist','file','-f','mov','-enable_drefs','0','-use_absolute_path','0','-i','input.mp4',
      '-map','0:v:0','-an','-sn','-dn','-filter_threads','1','-vf',
      `select='${select}',scale='min(1024,iw)':'min(1024,ih)':force_original_aspect_ratio=decrease,showinfo`,
      '-frames:v',String(n),'-vsync','0','-threads','1','frame-%d.png'];
    const options = {cwd:dir,signal,windowsHide:true,maxBuffer:512*1024,killSignal:'SIGKILL'};
    let output;
    try { output = await run('ffmpeg',args,options); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      const installer = await import('@ffmpeg-installer/ffmpeg');
      output = await run(installer.default.path,args,options);
    }
    const times = [...output.stderr.matchAll(/\[Parsed_showinfo_\d+[^\n]*?\bpts_time:\s*([\d.eE+-]+)/g)].map(match=>Math.max(0,Math.round(Number(match[1])*1000)));
    const frames = [];
    for (const [i,frameIndex] of indices.entries()) {
      signal.throwIfAborted();
      const data = await readFile(join(dir,`frame-${i+1}.png`),{signal});
      const timeMs = times[i] ?? (frameIndex===0 ? 0 : Math.round(frameIndex*info.durationMs/info.frameCount));
      if (!Number.isSafeInteger(timeMs)) throw invalidVideo();
      frames.push({frameIndex,timeMs,input:{data,mediaType:'image/png',name:`imagen-frame-${frameIndex+1}.png`}});
    }
    return frames;
  } finally { await rm(dir,{recursive:true,force:true,maxRetries:3}); }
}

async function frames(attachments, file, signal, count) {
  signal?.throwIfAborted();
  if (!Number.isSafeInteger(file?.bytes) || file.bytes<=0 || file.bytes>MAX_VIDEO_BYTES) throw invalidVideo();
  try {
    const sampled = await decodeFrames(attachments,file,count,signal);
    signal?.throwIfAborted();
    const refs = await attachments.saveImages(sampled.map(frame=>frame.input));
    signal?.throwIfAborted();
    if (refs.length!==sampled.length || refs.some(ref=>!ref)) throw invalidVideo();
    return sampled.map(({timeMs,frameIndex},i)=>({attachment:refs[i],timeMs,frameIndex}));
  } catch {
    signal?.throwIfAborted();
    throw Error('Video frames unavailable. Check that FFmpeg is installed and can decode this MP4.');
  }
}

export async function sampleVideo(attachments, item, signal) {
  return frames(attachments,item.file,signal,Math.min(6,attachments.imageLimits?.maxImagesPerMessage ?? 6));
}

export async function saveVideo(url, attachments, signal) {
  signal?.throwIfAborted();
  const target = URL.parse(url);
  if (!target || !['https:','http:'].includes(target.protocol) || target.username || target.password) throw Error('Invalid video URL.');
  const timeout = AbortSignal.timeout(120_000);
  const download = signal ? AbortSignal.any([signal,timeout]) : timeout;
  const item = {kind:'video'};
  let response;
  try {
    response = await fetch(target.href,{signal:download,credentials:'omit',redirect:'error'});
    if (!response.ok || !response.body) throw Error(`Video download failed (HTTP ${response.status}).`);
    const header = response.headers.get('content-length');
    const size = header===null || response.headers.get('content-encoding') ? undefined : Number(header);
    if (size!==undefined && (!Number.isSafeInteger(size) || size<=0 || size>MAX_VIDEO_BYTES)) throw Error('Invalid MP4 byte length.');
    const data = checkedVideo(response.body,size,item,download);
    item.file = await attachments.saveFileStream({data,signal:download,name:'imagen.mp4'});
    if (!item.file) throw Error('Video file was not saved.');
  } catch (error) {
    await response?.body?.cancel().catch(()=>{});
    signal?.throwIfAborted();
    if (timeout.aborted) throw Error('Video download timed out.');
    if (/^(?:Video download failed \(HTTP \d+\)|Invalid or truncated MP4 video|Invalid MP4 byte length|MP4 exceeds the byte limit)\.$/.test(error.message)) throw error;
    throw Error('Could not download or save MP4 video.');
  }
  try {
    const [frame] = await frames(attachments,item.file,signal,1);
    item.preview = frame.attachment;
    return result([item],[item.preview],[]);
  } catch {
    signal?.throwIfAborted();
    return result([item],[],['Video cover unavailable. The original MP4 was saved.']);
  }
}
