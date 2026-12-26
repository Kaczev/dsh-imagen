import { recoverTasks } from './tasks.mjs';

const fullId = /^sha256:[0-9a-f]{64}$/;
const legacyId = /^I[1-9]\d*$/;
const legend = /^<system-reminder>Image IDs in message order: (.+)<\/system-reminder>$/;

// Read only labels actually issued by Focus. An unlabelled occurrence never
// consumes an index, even if it comes before a restored group of references.
function observeLegacy(message, refs, messages, labels) {
  const source = message.source;
  if (source?.kind !== 'dsh-lpipe-focus') {
    if (message.id && refs.length) messages.set(message.id, refs);
    return;
  }
  function bind(ids, images) {
    if (!Array.isArray(ids) || ids.length !== images?.length || !ids.every(id => typeof id === 'string' && legacyId.test(id))) return;
    ids.forEach((id, index) => {
      const image = images[index];
      if (!labels.has(id)) labels.set(id, image);
      else if (labels.get(id)?.attachmentId !== image.attachmentId) labels.set(id, null);
    });
  }
  if (source.layer === 'references') return bind(source.images, refs);
  if (source.layer !== 'image-ids' || source.form !== 'notice' || !Array.isArray(source.messageIds)) return;
  const groups = legend.exec(message.content[0]?.text)?.[1].split(' | ');
  if (groups?.length !== source.messageIds.length) return;
  groups.forEach((group, index) => bind(group.replaceAll(' (offloaded)', '').split(' '), messages.get(source.messageIds[index])));
}

/** Create one request-local index from actual images and owned Imagen receipts. */
export async function imageReferences(session, liveTasks = []) {
  const events = session.readEvents ? await session.readEvents()
    : session.deriveMessages().filter(m => m.role === 'user' || m.role === 'tool').map(data => ({ type: 'user/message', data }));
  const images = new Map(), messages = new Map(), labels = new Map();
  const originals = new Map();
  function addFile(file) {
    if (fullId.test(file?.attachmentId) && Number.isSafeInteger(file.bytes) && file.bytes > 0 &&
        typeof file.name === 'string' && /\.(?:png|jpe?g|gif|webp)$/i.test(file.name)) originals.set(file.attachmentId, file);
  }
  const add = ref => {
    if (ref?.attachmentId && !images.has(ref.attachmentId)) images.set(ref.attachmentId, ref);
  };
  for (const { type, data } of events) {
    const message = type === 'user/message' ? data : type === 'tool/result' ? data.message : undefined;
    if (!Array.isArray(message?.content)) continue;
    const refs = message.content.filter(block => block?.type === 'image' && block.attachment?.attachmentId).map(block => block.attachment);
    refs.forEach(add);
    for (const block of message.content) if (block?.type === 'file') addFile(block.attachment);
    observeLegacy(message, refs, messages, labels);
  }
  // Forked image blocks are part of the inherited conversation. Task metadata
  // without blocks, however, belongs only to the session that ran the task.
  const own = session.isOwnSeq ? events.filter(event => session.isOwnSeq(event.seq)) : events.slice(session.inheritedEventCount ?? 0);
  for (const task of recoverTasks(own, session.id).values()) task.images.forEach(add);
  for (const task of liveTasks) {
    if (task.session_id === session.id && task.status === 'completed') {
      task.images?.forEach(add);
      task.media?.forEach(item => addFile(item.file));
    }
  }

  // A file and an admitted image can have identical bytes. Prefer the image
  // when both stores contain the same digest; otherwise admit the file on use.
  for (const file of originals.values()) add(file);
  const digests = [...images.keys()].filter(id => fullId.test(id)).map(id => id.slice(7));
  function shorten(id) {
    if (!fullId.test(id)) return id;
    const digest = id.slice(7);
    let length = 8;
    for (const other of digests) {
      if (other === digest) continue;
      while (other.startsWith(digest.slice(0, length))) length++;
    }
    return digest.slice(0, length);
  }
  function resolve(value) {
    if (/^I\d+$/.test(value)) {
      const ref = labels.get(value);
      if (!ref) throw Error(`Unknown Focus image ${value} in this conversation.`);
      return ref;
    }
    if (images.has(value)) return images.get(value);
    if (!/^sha256:/i.test(value) && !/^[a-f\d]+$/i.test(value)) return undefined;
    const digest = value.replace(/^sha256:/i, '').toLowerCase();
    if (!/^[a-f\d]{8,64}$/.test(digest)) throw Error('Expected a SHA-256 prefix of 8 to 64 hex digits. Use a directory for a local path.');
    const matches = digests.filter(candidate => candidate.startsWith(digest)).map(candidate => `sha256:${candidate}`);
    if (!matches.length) throw Error(`Image attachment ${value} is not present in this conversation.`);
    if (matches.length > 1) throw Error(`Ambiguous image ${value}. Use one of: ${matches.map(shorten).join(', ')}.`);
    return images.get(matches[0]);
  }
  return { resolve, shorten, isOriginal: ref => originals.get(ref.attachmentId) === ref };
}
