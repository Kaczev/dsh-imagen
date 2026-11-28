import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { generate, listModels, pixels, prepareWorkflow } from './generate.mjs';

test('short-edge sizing rounds both axes to 16 and guards unsafe dimensions', () => {
  assert.deepEqual(pixels(777, '5:3'), [1296, 784]);
  assert.deepEqual(pixels(777, '3:5'), [784, 1296]);
  assert.deepEqual(pixels(1), [16, 16]);
  for (const edge of [undefined, null, '768', 0, -1, 1.5, Infinity, 2 ** 53]) assert.throws(() => pixels(edge));
  for (const ratio of ['', null, 1, '1', '01:2', '0:1', '1:1.5', '1:2:3', ' 1:2', '9007199254740992:1']) assert.throws(() => pixels(768, ratio));
  assert.throws(() => pixels(Number.MAX_SAFE_INTEGER), /safe integer range/);
  assert.throws(() => pixels(1024, `${Number.MAX_SAFE_INTEGER}:1`), /safe integer range/);
});

test('inline graph keeps its saved ratio and accepts unlisted sizes and ratios', async () => {
  const s = {graph:{1:{inputs:{prompt:'old',width:600,height:900}}}, bindings:{prompt:'1.prompt',width:'1.width',height:'1.height'}, resolution:768};
  const defaults = await prepareWorkflow(s, {prompt:'a'});
  assert.deepEqual(defaults.graph[1].inputs, {prompt:'a',width:768,height:1152});
  const override = await prepareWorkflow(s, {prompt:'b',resolution:640,aspect_ratio:'7:4'});
  assert.deepEqual(override.graph[1].inputs, {prompt:'b',width:1120,height:640});
  assert.deepEqual(s.graph[1].inputs, {prompt:'old',width:600,height:900});
});

test('OpenAI discovery, generation and multipart edits round-trip through HTTP', async t => {
  const png = await readFile(new URL('../assets/icon.png', import.meta.url));
  const requests = [];
  const server = createServer(async (req, res) => {
    let body = ''; for await (const chunk of req) body += chunk;
    requests.push({ path: req.url, auth: req.headers.authorization, body });
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ data: req.url === '/models' ? [{ id: 'example' }] : [{ b64_json: png.toString('base64') }] }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}`;
  assert.deepEqual(await listModels(url, 'local-test'), ['example']);
  const attachments = { readImage: async () => ({ data: png }), saveImages: async images => images };
  for (const images of [[], [{ mediaType: 'image/png', name: 'source.png' }]]) {
    const result = await generate({ kind: 'api', url, apiKey: 'local-test', modelId: 'example' }, { images, count: 1, prompt: 'Test', aspect_ratio: '3:2', resolution: 1024 }, {}, attachments);
    assert.deepEqual(result[0].data, png);
  }
  assert.deepEqual(requests.map(r => r.path), ['/models', '/images/generations', '/images/edits']);
  assert.ok(requests.every(r => r.auth === 'Bearer local-test'));
  assert.equal(JSON.parse(requests[1].body).size, '1536x1024');
  assert.match(requests[2].body, /filename="source.png"/);
});
