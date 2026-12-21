import assert from 'node:assert/strict';
import test from 'node:test';
import sharp from 'sharp';
import { MAX_GIF_BYTES, sampleAnimation } from '../host/animation.mjs';
import { generate } from './generate.mjs';

const colors = [[255,0,0],[0,255,0],[0,0,255],[255,255,0],[255,0,255],[0,255,255],[255,255,255],[0,0,0]];
const delays = [20,20,300,20,20,20,20,20];
const gif = await sharp(Buffer.from(colors.flat()), {raw:{width:1,height:colors.length,channels:3,pageHeight:1}}).gif({delay:delays}).toBuffer();
const png = await sharp(Buffer.from(colors[0]), {raw:{width:1,height:1,channels:3}}).png().toBuffer();
const selection = { kind: 'api', url: 'https://provider.example', modelId: 'animation', resolution: 640 };
const encoded = data => ({ b64_json: data.toString('base64') });
const payload = (...items) => Response.json({ data: items });

function storage() {
  const files = new Map(), images = new Map(), reads = [];
  const attachments = {
    async saveFile({data, name}) {
      const attachmentId = `file-${files.size}`;
      files.set(attachmentId, data);
      return { attachmentId, name, bytes: data.length };
    },
    async *readFileStream(file, signal) {
      reads.push(signal);
      const data = files.get(file.attachmentId);
      yield data.subarray(0, 4);
      signal?.throwIfAborted();
      yield data.subarray(4);
    },
    async saveImages(inputs) {
      return inputs.map(({data, mediaType, name}) => {
        const attachmentId = `image-${images.size}`;
        images.set(attachmentId, data);
        return { attachmentId, mediaType, name, bytes: data.length, width: 1, height: 1 };
      });
    },
    async readImage(ref, signal) {
      reads.push(signal);
      return { data: images.get(ref.attachmentId) };
    },
  };
  return { attachments, files, images, reads };
}

async function pixel(bytes) {
  const {data} = await sharp(bytes).removeAlpha().raw().toBuffer({resolveWithObject:true});
  return [...data];
}

test('GIF generation requests opt-in auto size, keeps verbatim bytes and returns a first-frame PNG', async t => {
  const {attachments, files, images} = storage();
  const signal = new AbortController().signal;
  const fetch = t.mock.method(globalThis, 'fetch', async (url, req) => {
    assert.equal(url, `${selection.url}/images/generations`);
    assert.equal(req.signal, signal);
    assert.equal(req.headers['Content-Type'], 'application/json');
    assert.deepEqual(JSON.parse(req.body), { model: 'animation', prompt: 'Move', n: 1, size: 'auto', output_format: 'gif' });
    return payload(encoded(gif));
  });
  const result = await generate(selection, {type:'gif', prompt:'Move'}, {signal}, attachments);
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(result.images.length, 1);
  assert.equal(result.warning, undefined);
  assert.equal(result.images[0].mediaType, 'image/png');
  assert.deepEqual(await pixel(images.get(result.images[0].attachmentId)), colors[0]);
  const file = { attachmentId: 'file-0', name:'imagen-1.gif', bytes:gif.length };
  assert.deepEqual(result.animations, [{ file, frameCount:8, durationMs:440 }]);
  assert.deepEqual(files.get(file.attachmentId), gif);
});

test('GIF edits send still references and sample frame timing from stored GIFs returned by URL', async t => {
  const {attachments, images, reads} = storage();
  const [ref] = await attachments.saveImages([{data:png, mediaType:'image/png', name:'still.png'}]);
  const signal = new AbortController().signal;
  const asset = 'https://assets.example/animation.gif';
  const fetch = t.mock.method(globalThis, 'fetch', async (url, req) => {
    assert.equal(req.signal, signal);
    if (url === asset) return new Response(gif);
    assert.equal(url, `${selection.url}/images/edits`);
    assert.equal(req.body.get('output_format'), 'gif');
    assert.equal(req.body.get('n'), '2');
    assert.equal(req.body.get('size'), '960x640');
    const uploaded = req.body.get('image');
    assert.equal(uploaded.name, 'still.png');
    assert.equal(uploaded.type, 'image/png');
    assert.deepEqual(Buffer.from(await uploaded.arrayBuffer()), png);
    return payload({url:asset}, encoded(gif));
  });
  const result = await generate(selection, {type:'gif', count:2, prompt:'Move', aspect_ratio:'3:2', images:[ref]}, {signal}, attachments);
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(result.images.length, 2);
  assert.equal(result.animations.length, 2);
  const [animation] = result.animations;
  const samples = await sampleAnimation(attachments, animation, signal);
  assert.deepEqual(samples.map(s => [s.frameIndex, s.timeMs]), [[0,0],[2,40],[3,340],[4,360],[5,380],[7,420]]);
  for (const {attachment, frameIndex} of samples) {
    assert.equal(attachment.mediaType, 'image/png');
    assert.deepEqual(await pixel(images.get(attachment.attachmentId)), colors[frameIndex]);
  }
  assert.ok(reads.every(read => read === signal));
  await assert.rejects(sampleAnimation(attachments, {...animation,durationMs:0}, signal), /metadata does not match/);
});

test('GIF override sizes are honored and valid GIFs survive invalid or missing siblings', async t => {
  const {attachments, files, images} = storage();
  const replies = [payload(encoded(gif), encoded(png)), payload(encoded(gif), encoded(gif.subarray(0, -1))), payload(encoded(gif))];
  t.mock.method(globalThis, 'fetch', async (url, req) => {
    assert.equal(JSON.parse(req.body).size, '320x320');
    return replies.shift();
  });
  const run = () => generate(selection, {type:'gif', count:2, prompt:'Move', resolution:320}, {}, attachments);
  for (const error of [/Expected GIF/, /truncated GIF/, null]) {
    const result = await run();
    assert.equal(result.images.length, 1);
    assert.equal(result.animations.length, 1);
    assert.deepEqual(files.get(result.animations[0].file.attachmentId), gif);
    assert.equal(result.warning.expected_count, 2);
    assert.equal(result.warning.returned_count, error ? 2 : 1);
    assert.equal(result.warning.saved_count, 1);
    assert.deepEqual(result.warning.size_mismatches, [{image:1,expected:'320x320',actual:'1x1'}]);
    if (error) assert.match(result.warning.issues[0], error);
  }
  assert.equal(images.size, 3);
  assert.equal(files.size, 3);
});

test('attachment validation enforces byte, frame and decode limits and propagates cancellation', async () => {
  const {attachments, reads} = storage();
  const file = await attachments.saveFile({data:gif, name:'attached.gif'});
  const sample = (file, signal) => sampleAnimation(attachments, {file, frameCount:8, durationMs:440}, signal);
  await assert.rejects(sample({...file,bytes:MAX_GIF_BYTES+1}), /byte limit/);
  assert.equal(reads.length, 0);
  await assert.rejects(sample({...file,bytes:5}), /byte limit/);
  await assert.rejects(sample({...file,bytes:gif.length+1}), /length does not match/);
  const tooLarge = Buffer.from(gif);
  tooLarge.writeUInt16LE(4097, 6);
  await assert.rejects(sample(await attachments.saveFile({data:tooLarge,name:'large.gif'})), /dimensions exceed/);
  const brokenFrame = Buffer.from(gif);
  brokenFrame[brokenFrame.length - 4] = 255;
  await assert.rejects(sample(await attachments.saveFile({data:brokenFrame,name:'bad.gif'})), /Could not decode GIF/);
  await assert.rejects(sample(file, AbortSignal.abort(Error('cancelled GIF read'))), /cancelled GIF read/);
});

test('ComfyUI cannot silently return static images for a GIF request', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw Error('unexpected HTTP request'); });
  await assert.rejects(generate({kind:'comfy'}, {type:'gif'}, {}, {}), /GIF output is only supported by OpenAI-compatible/);
  assert.equal(fetch.mock.callCount(), 0);
});
