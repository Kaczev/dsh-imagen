import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { generate, listModels } from './generate.mjs';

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
    const result = await generate({ kind: 'api', url, apiKey: 'local-test', modelId: 'example' }, { images, count: 1, prompt: 'Test', aspect_ratio: '3:2', resolution: '1K' }, {}, attachments);
    assert.deepEqual(result[0].data, png);
  }
  assert.deepEqual(requests.map(r => r.path), ['/models', '/images/generations', '/images/edits']);
  assert.ok(requests.every(r => r.auth === 'Bearer local-test'));
  assert.equal(JSON.parse(requests[1].body).size, '1536x1024');
  assert.match(requests[2].body, /filename="source.png"/);
});
