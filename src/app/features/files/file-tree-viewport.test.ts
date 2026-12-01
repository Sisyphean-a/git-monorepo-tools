import test from 'node:test';
import assert from 'node:assert/strict';
import { fileTreeViewport, flattenFileTree } from './file-tree-viewport.js';
import type { DirectoryState } from './file-browser-session.js';

test('file tree preserves depth-first order, directory hints and stale entries during refresh', () => {
  const directories: Record<string, DirectoryState> = {
    '': { status: 'loaded', entries: [{ name: 'src', path: 'src', isDir: true }, { name: 'a.txt', path: 'a.txt', isDir: false }, { name: 'empty', path: 'empty', isDir: true }] },
    src: { status: 'error', entries: [{ name: 'a.ts', path: 'src/a.ts', isDir: false }, { name: 'nested', path: 'src/nested', isDir: true }], message: 'permission denied' },
    'src/nested': { status: 'loading', entries: [] },
    empty: { status: 'loaded', entries: [] },
  };
  const rows = flattenFileTree(directories, new Set(['', 'src', 'src/nested', 'empty']));
  assert.deepEqual(rows.map(row => row.kind === 'entry' ? [row.entry.path, row.depth] : [row.message, row.depth]), [
    ['src', 0], ['src/a.ts', 1], ['src/nested', 1], ['加载中…', 2], ['permission denied', 1], ['a.txt', 0], ['empty', 0], ['空目录', 1],
  ]);
  const collapsed = flattenFileTree(directories, new Set(['']));
  assert.deepEqual(collapsed.map(row => row.key), ['entry:src', 'entry:a.txt', 'entry:empty']);
  assert.deepEqual(flattenFileTree({}, new Set([''])), []);
});

test('virtual tree keeps the complete scroll extent and can reach the final file without mounting every row', () => {
  const first = fileTreeViewport(10000, 0, 600);
  assert.deepEqual(first, { start: 0, end: 32, totalHeight: 250000 });
  const last = fileTreeViewport(10000, 249400, 600);
  assert.equal(last.end, 10000);
  assert.ok(last.end - last.start <= 40);
  assert.deepEqual(fileTreeViewport(0, 100, 600), { start: 0, end: 0, totalHeight: 0 });
  assert.equal(fileTreeViewport(10, 100000, 600).start, 0);
});
