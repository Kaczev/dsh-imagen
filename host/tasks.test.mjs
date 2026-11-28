import test from 'node:test';
import assert from 'node:assert/strict';
import { createTaskStore, projectTask } from './tasks.mjs';

test('task store scopes lookup and cancellation-compatible updates by session', () => {
  const store = createTaskStore();
  store.create('s1', { task_id: 't1', status: 'queued', images: [] });
  assert.equal(store.get('s2', 't1'), undefined);
  assert.equal(store.update('s2', 't1', { status: 'cancelled' }), undefined);
  assert.equal(store.get('s1', 't1').status, 'queued');
  store.update('s1', 't1', { status: 'cancelled' });
  assert.equal(store.update('s1', 't1', { status: 'completed' }).status, 'cancelled');
});

test('task store publishes snapshots and list stays session-local', () => {
  const store = createTaskStore();
  const seen = [];
  store.subscribe(task => seen.push(task));
  store.create('s1', { task_id: 'a', status: 'running', images: [] });
  store.create('s2', { task_id: 'b', status: 'completed', images: [] });
  store.update('s1', 'a', { status: 'completed', progress: 1 });
  assert.deepEqual(store.list('s1').map(task => task.task_id), ['a']);
  assert.deepEqual(store.list('s2').map(task => task.task_id), ['b']);
  assert.equal(seen.length, 3);
  assert.equal(seen[2].progress, 1);
});

test('public projection includes task-card fields and excludes internal control fields', () => {
  const projected = projectTask({
    task_id: 'id', session_id: 'secret-session', status: 'completed', created_at: 1, updated_at: 2,
    model: 'm', prompt: 'p', count: 2, images: [{ attachmentId: 'att' }], error: undefined,
    progress: 1, background: true, wakeSent: true,
  });
  assert.deepEqual(projected, {
    task_id: 'id', status: 'completed', created_at: 1, updated_at: 2,
    model: 'm', prompt: 'p', count: 2, images: [{ attachmentId: 'att' }], progress: 1,
  });
});
