import {basename,extname,isAbsolute} from 'node:path';
import {MAX_VIDEO_BYTES} from './media.mjs';

const types=new Map(Object.entries({
  '.mp4':'video/mp4','.mov':'video/quicktime','.webm':'video/webm','.m4v':'video/mp4',
  '.mp3':'audio/mpeg','.wav':'audio/wav','.m4a':'audio/mp4','.ogg':'audio/ogg','.flac':'audio/flac','.aac':'audio/aac',
}));

// Only file blocks actually present in this conversation can supply handles.
// The attachment store itself is shared by sessions and is not an ownership index.
async function conversationFiles(session,tasks) {
  const files=new Map();
  const add=file=>{if (file?.attachmentId && file.name && file.bytes>0) files.set(file.attachmentId,file);};
  const messages=session.readEvents ? (await session.readEvents()).map(({type,data})=>
    type==='user/message'?data:type==='tool/result'?data.message:undefined)
    :session.deriveMessages().filter(m=>m.role==='user'||m.role==='tool');
  for (const message of messages) {
    if (Array.isArray(message?.content)) for (const block of message.content) if (block?.type==='file') add(block.attachment);
  }
  for (const t of tasks) if (t.session_id===session.id && t.status==='completed') t.media?.forEach(item=>add(item.file));
  return value=>{
    if (files.has(value)) return files.get(value);
    if (!/^sha256:/i.test(value)&&!/^\p{ASCII_Hex_Digit}+$/u.test(value)) return;
    const digest=value.replace(/^sha256:/i,'').toLowerCase();
    if (!/^[a-f\d]{8,64}$/.test(digest)) throw Error('Expected a SHA-256 prefix of 8 to 64 hex digits.');
    const matches=[...files.keys()].filter(id=>id.startsWith(`sha256:${digest}`));
    if (matches.length!==1) throw Error(matches.length?'Ambiguous media attachment.':'Media attachment is not present in this conversation.');
    return files.get(matches[0]);
  };
}

function checkType(name,kind,mediaType) {
  const type=types.get(extname(name).toLowerCase())??mediaType;
  if (!type?.startsWith(`${kind}/`) || (mediaType && /^(audio|video)\//.test(mediaType)&&!mediaType.startsWith(`${kind}/`))) throw Error(`Expected a ${kind} file.`);
  return type;
}

export async function resolveFileInputs(ctx,session,tasks,spec,signal) {
  const cache=new Map();
  let lookup,remaining=MAX_VIDEO_BYTES;
  async function resolve(value,kind) {
    signal.throwIfAborted();
    if (typeof value!=='string'||!value||value.trim()!==value) throw Error(`Expected a ${kind} reference.`);
    if (/^https:\/\//i.test(value)) {
      const url=URL.canParse(value)&&new URL(value);
      if (!url||url.username||url.password) throw Error('Expected an HTTPS media URL without credentials.');
      return value;
    }
    if (/^[a-z][\w+.-]*:/i.test(value)&&!/^sha256:/i.test(value)&&!(/^[a-z]:[\\/]/i.test(value)&&process.platform==='win32')||/^[\\/]{2}/.test(value)) throw Error('Expected an HTTPS media URL or local file.');
    const key=`${kind}:${value}`;
    if (cache.has(key)) return cache.get(key);
    lookup??=await conversationFiles(session,tasks);
    const ref=lookup(value);
    let result;
    if (ref) {
      if (!Number.isSafeInteger(ref.bytes)||ref.bytes>remaining) throw Error('Media inputs exceed the byte limit.');
      const {attachmentId,name,bytes}=ref;
      result={attachmentId,name,bytes,mediaType:checkType(name,kind,ref.mediaType)};
      remaining-=bytes;
    } else {
      const fs=ctx.get('fs'),cwd=ctx.get('workingDirectory')?.get(session)??session.header?.cwd;
      if (!fs?.readBytes||(!cwd&&!isAbsolute(value))) throw Error('Local media requires a filesystem and conversation working directory.');
      const target=await fs.resolve(value,{cwd,signal});
      const info=await fs.stat(target,signal);
      if (info?.type!=='file') throw Error('Expected a regular media file.');
      const name=basename(target.displayPath),mediaType=checkType(name,kind);
      if (remaining<=0) throw Error('Media inputs exceed the byte limit.');
      const bytes=await fs.readBytes(target,signal,remaining);
      if (!bytes?.byteLength||bytes.byteLength>remaining) throw Error('Invalid media byte length.');
      remaining-=bytes.byteLength;
      result={data:Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength),mediaType,name};
    }
    cache.set(key,result);
    return result;
  }
  for (const [field,kind] of [['videos','video'],['reference_audio','audio']]) {
    if (!spec[field]) continue;
    const refs=[];
    for (const value of spec[field]) refs.push(await resolve(value,kind));
    spec[field]=refs;
  }
  if (spec.source_video!==undefined) spec.source_video=await resolve(spec.source_video,'video');
}
