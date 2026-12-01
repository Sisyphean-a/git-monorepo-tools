import test from 'node:test';
import assert from 'node:assert/strict';
import { createFileDiffLoader, fileDiffKey } from './file-diff-loader.js';
import type { FileChange, FileDiff } from '../../domain/types.js';

const file: FileChange = {
  id: 'file-1',
  status: 'M',
  path: 'src/app.ts',
  additions: 1,
  deletions: 0,
  size: '1 KB',
  staged: false,
};

const diff: FileDiff = {
  repoId: 'repo-1',
  path: file.path,
  staged: false,
  content: '+change',
};

test('file diff loader deduplicates concurrent requests and refetches after resolution', async () => {
  let calls = 0;
  const load = createFileDiffLoader(async () => {
    calls += 1;
    return diff;
  });

  const first = load.load(file);
  const second = load.load(file);
  assert.equal(first, second);
  assert.equal(await first, diff);
  assert.equal(await load.load(file), diff);
  assert.equal(calls, 2);
});

test('file diff loader separates staged and unstaged requests', async () => {
  let calls = 0;
  const load = createFileDiffLoader(async current => {
    calls += 1;
    return { ...diff, staged: current.staged };
  });

  await Promise.all([load.load(file), load.load({ ...file, staged: true })]);
  assert.equal(calls, 2);
});

test('unchanged snapshot objects keep the same semantic diff revision', () => {
  assert.equal(fileDiffKey({ ...file }), fileDiffKey(file));
  assert.notEqual(fileDiffKey({ ...file, additions: file.additions + 1 }), fileDiffKey(file));
});

test('working file diff loader always validates again after resolution', async () => {
  let calls = 0;
  const load = createFileDiffLoader(async () => {
    calls += 1;
    return diff;
  });

  await load.load(file);
  await load.load({ ...file });
  assert.equal(calls, 2);
});

test('immutable diffs reuse cached results while working diffs still validate fresh content', async () => {
  let calls = 0;
  const immutable = createFileDiffLoader(async () => { calls++; return diff; }, { immutable: true });
  await immutable.load(file);
  await immutable.load({ ...file });
  assert.equal(calls, 1);
  const working = createFileDiffLoader(async () => ({ ...diff, content: `+version ${++calls}` }));
  const first = await working.load(file);
  assert.equal(working.peek?.(file), first);
  const next = await working.load(file);
  assert.notEqual(next.content, first.content);
  assert.equal(working.peek?.(file), next);
});

test('cached text is bounded, evicts the least recently used diff and is released on disposal', async () => {
  const loader = createFileDiffLoader(async current => ({ ...diff, path: current.path, content: '1234' }), { immutable: true, maxCacheBytes: 16 });
  const second = { ...file, path: 'second.ts' };
  const third = { ...file, path: 'third.ts' };
  await loader.load(file);
  await loader.load(second);
  loader.peek?.(file);
  await loader.load(third);
  assert.equal(loader.peek?.(second), undefined);
  assert.ok(loader.peek?.(file));
  loader.savePosition?.(file, { top: 120, left: 30, right: 40 });
  assert.deepEqual(loader.readPosition?.(file), { top: 120, left: 30, right: 40 });
  loader.dispose?.();
  assert.equal(loader.peek?.(file), undefined);
  assert.equal(loader.readPosition?.(file), undefined);
});

test('oversized diffs remain readable without retention and empty immutable diffs still reuse the result', async () => {
  let calls = 0;
  const large = createFileDiffLoader(async () => ({ ...diff, content: '123456789' }), { immutable: true, maxCacheBytes: 16 });
  assert.equal((await large.load(file)).content, '123456789');
  assert.equal(large.peek?.(file), undefined);
  const empty = createFileDiffLoader(async () => { calls++; return { ...diff, content: '' }; }, { immutable: true });
  await empty.load(file);
  await empty.load(file);
  assert.equal(calls, 1);
});

test('failed validation invalidates the cached body instead of presenting stale content as current', async () => {
  let fail = false;
  const loader = createFileDiffLoader(async () => { if (fail) throw new Error('file removed'); return diff; });
  await loader.load(file);
  fail = true;
  await assert.rejects(loader.load(file), /file removed/);
  assert.equal(loader.peek?.(file), undefined);
});

test('file diff loader retries after a failed request', async () => {
  let calls = 0;
  const load = createFileDiffLoader(async () => {
    calls += 1;
    if (calls === 1) throw new Error('failed');
    return diff;
  });

  await assert.rejects(load.load(file), /failed/);
  assert.equal(await load.load(file), diff);
  assert.equal(calls, 2);
});

test('file diff loader releases pending references when disposed', async () => {
  const resolvers: Array<(value: FileDiff) => void> = [];
  let calls = 0;
  const load = createFileDiffLoader(() => {
    calls += 1;
    return new Promise<FileDiff>(resolve => {
      resolvers.push(resolve);
    });
  });

  const first = load.load(file);
  load.dispose?.();
  const second = load.load(file);
  assert.notEqual(first, second);
  assert.equal(calls, 2);
  resolvers[0]?.(diff);
  await first;
  assert.equal(load.peek?.(file), undefined);
  const third = load.load(file);
  assert.equal(third, second);
  assert.equal(calls, 2);
  resolvers[1]?.(diff);
  await second;
});

test('separate loader generations isolate late results', async () => {
  let resolveOld: ((value: FileDiff) => void) | undefined;
  const oldLoader = createFileDiffLoader(() => new Promise(resolve => {
    resolveOld = resolve;
  }));
  const oldRequest = oldLoader.load(file);

  const currentDiff = { ...diff, content: '+current' };
  const currentLoader = createFileDiffLoader(async () => currentDiff);
  assert.equal(await currentLoader.load(file), currentDiff);

  resolveOld?.({ ...diff, content: '+old' });
  assert.equal((await oldRequest).content, '+old');
  assert.equal(await currentLoader.load(file), currentDiff);
});
