import assert from 'node:assert/strict';
import test from 'node:test';
import { openCheckpoints } from './checkpoints.mjs';
import { PROFILES } from '../providers/capabilities.mjs';
import { imageProtocol } from '../providers/image-protocols.mjs';

// Match the Host boundary: writes are queued without parsing; each open reads
// JSON and validates the stored records against the declared table schema.
function fixture() {
  const disk = new Map();
  let opened = false;
  const storageDomain = {
    async open({name, tables}) {
      assert.match(name, /^[a-z][a-z0-9_]*$/);
      assert.equal(opened, false);
      const rows = new Map([...disk].map(([id, json]) => [id, tables.jobs.valueSchema.parse(JSON.parse(json))]));
      opened = true;
      let chain = Promise.resolve();
      function enqueue(work) {
        const result = chain.then(work);
        chain = result.catch(() => {});
        return result;
      }
      function save(id, row) {
        disk.set(id, JSON.stringify(row));
        rows.set(id, row);
      }
      const table = {
        entries: () => [...rows].values(), get: id => rows.get(id),
        put: (id, row) => enqueue(() => save(id, row)),
        delete: id => enqueue(() => { disk.delete(id); return rows.delete(id); }),
        update: (id, fn) => enqueue(() => {
          if (!rows.has(id)) throw Object.assign(Error('Missing key'), {code:'missing-key'});
          save(id, fn(rows.get(id)));
        }),
      };
      return {
        table: name => { assert.equal(name, 'jobs'); return table; },
        async close() { await chain; opened = false; },
      };
    },
  };
  return {disk, open: () => openCheckpoints({storageDomain})};
}

const video = {kind:'api', modelId:'custom-video', connectionId:'gateway', url:'https://gateway.test/v1',
  protocol:'grok-video', capabilities:{outputTypes:['video']}};
const image = {...video, modelId:'custom-image', protocol:'grok-image',
  capabilities:{async:true, outputTypes:['image'], maxCount:10}};
const clip = {type:'video', count:1};
const pictures = {type:'image', count:3};

test('a session can release a live job for recovery without restarting the plugin', async () => {
  const jobs=await fixture().open();
  await jobs.begin('a','clip',video,clip);
  await jobs.submitted('clip','upstream');
  await jobs.resume('a',()=>assert.fail('still running'));
  jobs.release('clip');
  const resumed=[];
  await jobs.resume('a',(...args)=>{resumed.push(args[3]);});
  await jobs.resume('a',()=>assert.fail('duplicate claim'));
  assert.deepEqual(resumed,['upstream']);
  await jobs.finish('clip');
  await jobs.close();
});

test('only the lookup snapshot is persisted and resumed, once per owning session', async () => {
  const {disk, open} = fixture();
  const jobs = await open();
  const privateData = {apiKey:'secret', auth:'google', headers:{Authorization:'secret'}, prompt:'prompt', images:['image data'],
    first_frame:'local.jpg', voices:['voice.wav'], defaults:{prompt:'other'}};
  await jobs.begin('a', 'one', {...video, ...privateData, capabilities:{...video.capabilities, ...privateData}}, {...clip, ...privateData});
  assert.deepEqual(JSON.parse(disk.get('one')), {sid:'a', selection:video, spec:clip});
  await jobs.submitted('one', 'request-a');
  await jobs.begin('b', 'two', image, pictures);
  await jobs.submitted('two', 'request-b');
  await jobs.resume('a', assert.fail);
  await jobs.close();

  const reopened = await open();
  const calls = [];
  await reopened.resume('other', assert.fail);
  await reopened.resume('b', (...args) => calls.push(args));
  await reopened.resume('b', assert.fail);
  assert.deepEqual(calls, [['two', {...image, name:image.modelId}, pictures, 'request-b']]);
  await reopened.resume('a', (...args) => calls.push(args));
  assert.deepEqual(calls[1], ['one', {...video, name:video.modelId}, clip, 'request-a']);
  await reopened.close();
});

test('custom image recovery keeps the original lookup but no upload grant or submission fields',async()=>{
  const {open,disk}=fixture(),jobs=await open();
  const poll={method:'POST',path:'/jobs/{task_id}'},response={...PROFILES.custom.videoProtocolConfig.response,url:'output.0'};
  const selection={...image,protocol:'custom-image',allowPublicUploads:true,imageProtocolConfig:{poll,response,submit:{method:'POST',path:'/private'},request:{prompt:'private'}}};
  await jobs.begin('s','edit',selection,pictures);
  await jobs.submitted('edit','upstream');
  await jobs.close();
  assert.doesNotMatch(disk.get('edit'),/private|allowPublicUploads|submit/);
  const next=await open(),seen=[];
  await next.resume('s',(id,s,spec,request)=>{
    const mapping=imageProtocol(s);
    assert.deepEqual(mapping.poll,poll);assert.deepEqual(mapping.response,response);
    seen.push([id,spec,request]);
  });
  assert.deepEqual(seen,[['edit',pictures,'upstream']]);
  await next.close();
});

test('interruption without an acknowledgement yields unknown status, never a request to resubmit', async () => {
  const {open} = fixture();
  const jobs = await open();
  await jobs.begin('s', 'one', video, clip);
  await assert.rejects(jobs.submitted('one', '..'));
  await jobs.close();
  const reopened = await open();
  const reports = [];
  await reopened.resume('s', async (id, selection, spec, requestId) => {
    assert.equal(requestId, undefined);
    assert.deepEqual(spec, clip);
    reports.push(id);
    await reopened.finish(id);
  });
  assert.deepEqual(reports, ['one']);
  await reopened.close();
  const after = await open();
  await after.resume('s', assert.fail);
  await after.close();
});

test('cancellation wins over a late acknowledgement, including one queued during close', async () => {
  const {open, disk} = fixture();
  const jobs = await open();
  await jobs.begin('s', 'a', image, pictures);
  await jobs.begin('s', 'b', video, clip);
  await Promise.all([jobs.finish('a'), jobs.submitted('a', 'late'), jobs.submitted('b', 'early'), jobs.finish('b'), jobs.close()]);
  assert.equal(disk.size, 0);
  const reopened = await open();
  await reopened.resume('s', assert.fail);
  await reopened.close();
});

test('retryable lookups release the claim without blocking other jobs or mutating saved state', async () => {
  const {open} = fixture();
  const jobs = await open();
  for (const id of ['one', 'two', 'three']) {
    await jobs.begin('s', id, video, clip);
    await jobs.submitted(id, `request-${id}`);
  }
  await jobs.close();
  const reopened = await open();
  const calls = [];
  await assert.rejects(reopened.resume('s', async (id, selection) => {
    calls.push(id);
    selection.capabilities.outputTypes.push('image');
    if (id === 'one') throw Error('Transient error');
    if (id === 'two') return false;
  }), /Transient error/);
  assert.deepEqual(calls, ['one', 'two', 'three']);
  const retry = async (id, selection) => {
    assert.deepEqual(selection.capabilities.outputTypes, ['video']);
    calls.push(id);
    await Promise.resolve();
  };
  await Promise.all([reopened.resume('s', retry), reopened.resume('s', retry)]);
  assert.deepEqual(calls, ['one', 'two', 'three', 'one', 'two']);
  await reopened.close();
});

test('closing a handle stops pending dispatch and does not erase interrupted jobs', async () => {
  const {open} = fixture();
  const jobs = await open();
  await jobs.begin('s', 'one', video, clip);
  await jobs.begin('s', 'two', video, clip);
  await jobs.close();
  const reopened = await open();
  const calls = [];
  await reopened.resume('s', async id => { calls.push(id); await reopened.close(); });
  assert.deepEqual(calls, ['one']);
  await reopened.finish('one');
  await reopened.resume('s', assert.fail);
  await assert.rejects(reopened.begin('s', 'three', video, clip), /closed/);
  const next = await open();
  await next.resume('s', id => calls.push(id));
  assert.deepEqual(calls, ['one', 'one', 'two']);
  await next.close();
});

test('invalid URLs and task or request ID collisions cannot replace a checkpoint', async () => {
  const {open, disk} = fixture();
  const jobs = await open();
  for (const url of ['https://u:pass@example.org', 'https://example.org?token=secret', 'https://example.org#secret']) {
    await assert.rejects(jobs.begin('s', 'task', {...video, url}, clip));
  }
  assert.equal(disk.size, 0);
  const first = jobs.begin('a', 'task', image, pictures);
  await assert.rejects(jobs.begin('b', 'task', video, clip), /in use/);
  await first;
  await jobs.submitted('task', 'first');
  await assert.rejects(jobs.submitted('task', 'second'), /changed/);
  assert.deepEqual(JSON.parse(disk.get('task')), {sid:'a', selection:image, spec:pictures, requestId:'first'});
  await jobs.close();
});
