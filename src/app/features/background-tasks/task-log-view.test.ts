import test from 'node:test';
import assert from 'node:assert/strict';
import { createTaskLogView, type TaskLogView } from './task-log-view.js';
import { TASK_LOG_BYTES, type BackgroundTaskLog } from '../../domain/background-task.js';

function scheduler() {
  const callbacks = new Map<number, () => void>();
  const delays: number[] = [];
  let id = 0;
  return {
    callbacks, delays,
    schedule: ((callback: () => void, delay: number) => {
      callbacks.set(++id, callback); delays.push(delay);
      return id;
    }) as unknown as typeof setTimeout,
    cancel: ((timer: number) => { callbacks.delete(timer); }) as unknown as typeof clearTimeout,
    tick() {
      const next = callbacks.entries().next().value;
      if (next) { callbacks.delete(next[0]); next[1](); }
    },
  };
}

test('visible log reads only increments, bounds UTF-8 bytes and reports discarded history', async () => {
  const timers = scheduler();
  const cursors: number[] = [];
  const views: TaskLogView[] = [];
  const results: BackgroundTaskLog[] = [
    { text: 'start\n', cursor: 6, reset: true, truncated: false },
    { text: '中'.repeat(TASK_LOG_BYTES), cursor: TASK_LOG_BYTES * 3 + 6, reset: false, truncated: true },
    { text: 'fresh', cursor: 5, reset: true, truncated: false },
  ];
  const view = createTaskLogView({
    read: async cursor => { cursors.push(cursor); return results.shift()!; },
    onView: next => views.push(next), onError: () => {}, repeat: true, ...timers,
  });
  await view.refresh();
  await view.refresh();
  assert.deepEqual(cursors, [-1, 6]);
  assert.ok(new TextEncoder().encode(views.at(-1)!.text).length <= TASK_LOG_BYTES);
  assert.equal(views.at(-1)!.truncated, true);
  assert.ok(!views.at(-1)!.text.includes('�'));
  await view.refresh();
  assert.deepEqual(views.at(-1), { text: 'fresh', truncated: false });
  assert.ok(timers.delays.every(delay => delay === 250));
  view.dispose();
  assert.equal(timers.callbacks.size, 0);
});

test('closing or changing task cancels scheduling and ignores an in-flight response', async () => {
  const timers = scheduler();
  let resolve!: (value: BackgroundTaskLog) => void;
  let calls = 0;
  const views: TaskLogView[] = [];
  const view = createTaskLogView({
    read: () => { calls++; return new Promise(done => { resolve = done; }); },
    onView: next => views.push(next), onError: () => {}, repeat: true, ...timers,
  });
  const pending = view.refresh();
  await view.refresh();
  assert.equal(calls, 1);
  view.dispose();
  resolve({ text: 'late output', cursor: 11, reset: true, truncated: false });
  await pending;
  await view.refresh();
  assert.deepEqual(views, []);
  assert.equal(calls, 1);
  assert.equal(timers.callbacks.size, 0);
});

test('ended tasks read the final tail once and failures remain explicit', async () => {
  const timers = scheduler();
  const failures: (string | null)[] = [];
  const view = createTaskLogView({
    read: async () => { throw 'Wails log read failure'; },
    onView: () => {}, onError: error => failures.push(error), repeat: false, ...timers,
  });
  await view.refresh();
  assert.deepEqual(failures, ['Wails log read failure']);
  assert.equal(timers.callbacks.size, 0);
  view.dispose();
});

test('pausing retains the log cursor and resumes with increments without blanking the view', async () => {
  const timers = scheduler();
  const cursors: number[] = [];
  const views: TaskLogView[] = [];
  const view = createTaskLogView({
    read: async cursor => {
      cursors.push(cursor);
      return cursor === -1
        ? { text: 'before\n', cursor: 7, reset: true, truncated: false }
        : { text: 'after\n', cursor: 13, reset: false, truncated: false };
    },
    onView: next => views.push(next), onError: () => {}, repeat: true, ...timers,
  });
  await view.refresh();
  view.pause();
  await view.refresh();
  assert.equal(timers.callbacks.size, 0);
  assert.equal(views.at(-1)?.text, 'before\n');
  await view.resume(false);
  assert.deepEqual(cursors, [-1, 7]);
  assert.equal(views.at(-1)?.text, 'before\nafter\n');
  assert.equal(timers.callbacks.size, 0);
  view.dispose();
});

test('a response arriving during pause cannot overwrite retained output or advance its cursor', async () => {
  const timers = scheduler();
  const views: TaskLogView[] = [];
  let finish!: (result: BackgroundTaskLog) => void;
  const cursors: number[] = [];
  const view = createTaskLogView({
    read: cursor => { cursors.push(cursor); return new Promise(resolve => { finish = resolve; }); },
    onView: next => views.push(next), onError: () => {}, repeat: true, ...timers,
  });
  const pending = view.refresh();
  view.pause();
  finish({ text: 'late', cursor: 4, reset: true, truncated: false });
  await pending;
  assert.equal(views.length, 0);
  const resumed = view.resume(false);
  finish({ text: 'current', cursor: 7, reset: true, truncated: false });
  await resumed;
  assert.deepEqual(cursors, [-1, -1]);
  assert.equal(views.at(-1)?.text, 'current');
  view.dispose();
});

test('rapid reactivation waits for the previous request then schedules one fresh read', async () => {
  const timers = scheduler();
  const views: TaskLogView[] = [];
  let finish!: (result: BackgroundTaskLog) => void;
  let calls = 0;
  const view = createTaskLogView({
    read: async () => {
      calls++;
      if (calls === 1) return new Promise(resolve => { finish = resolve; });
      return { text: 'latest', cursor: 6, reset: true, truncated: false };
    },
    onView: next => views.push(next), onError: () => {}, repeat: true, ...timers,
  });
  const pending = view.refresh();
  view.pause();
  await view.resume(false);
  assert.equal(calls, 1);
  finish({ text: 'old', cursor: 3, reset: true, truncated: false });
  await pending;
  assert.equal(views.length, 0);
  assert.equal(timers.callbacks.size, 1);
  timers.tick();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(calls, 2);
  assert.equal(views.at(-1)?.text, 'latest');
  assert.equal(timers.callbacks.size, 0);
  view.dispose();
});

test('incremental UTF-8 tail matches the previous encoder behavior across Unicode and reset boundaries', async () => {
  const encoder = new TextEncoder(), decoder = new TextDecoder();
  const chunks = [
    { text: 'x'.repeat(TASK_LOG_BYTES - 4) + '\ud83d', reset: true },
    { text: '\ude00', reset: false },
    { text: '中😀\ud800\udc00\ud800z\udc00', reset: false },
    { text: '中'.repeat(TASK_LOG_BYTES), reset: true },
    { text: '😀'.repeat(TASK_LOG_BYTES), reset: false },
    { text: 'x\ufeff' + 'a'.repeat(TASK_LOG_BYTES - 3), reset: true },
    { text: 'suffix', reset: false },
    { text: '', reset: true },
  ];
  let expected = '', truncated = false;
  let displayed: TaskLogView = { text: '', truncated: false };
  let result = chunks[0]!;
  const reader = createTaskLogView({
    read: async () => ({ ...result, cursor: 0, truncated: false }),
    onView: next => { displayed = next; }, onError: () => {}, repeat: false,
  });
  for (const chunk of chunks) {
    result = chunk;
    expected = (chunk.reset ? '' : expected) + chunk.text;
    const bytes = encoder.encode(expected);
    const overflow = bytes.length > TASK_LOG_BYTES;
    if (overflow) {
      let start = bytes.length - TASK_LOG_BYTES;
      while (start < bytes.length && (bytes[start]! & 0xc0) === 0x80) start++;
      expected = decoder.decode(bytes.subarray(start));
    }
    truncated = overflow || (!chunk.reset && truncated);
    await reader.refresh();
    assert.deepEqual(displayed, { text: expected, truncated });
  }
  reader.dispose();
});

test('unchanged output does not rebuild the displayed log', async () => {
  let changes = 0;
  const view = createTaskLogView({
    read: async () => ({ text: '', cursor: 0, reset: false, truncated: false }),
    onView: () => { changes++; }, onError: () => {}, repeat: false,
  });
  await view.refresh();
  await view.refresh();
  assert.equal(changes, 1);
  view.dispose();
});
