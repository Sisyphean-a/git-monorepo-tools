import test from 'node:test';
import assert from 'node:assert/strict';
import type { FileChange } from '../../domain/types.js';
import { fileDiffKey } from './file-diff-loader.js';
import { chooseDefaultWorkingDiffMode, filterWorkingDiffFiles, restoreDiffReadingPosition } from './diff-viewer-state.js';

const staged: FileChange = { id: 'staged', status: 'M', path: 'staged.ts', additions: 1, deletions: 0, size: '1 KB', staged: true };
const unstaged: FileChange = { id: 'unstaged', status: 'M', path: 'unstaged.ts', additions: 1, deletions: 0, size: '1 KB', staged: false };
const untracked: FileChange = { id: 'untracked', status: 'A', path: 'new.ts', additions: 1, deletions: 0, size: '1 KB', staged: false, untracked: true };

test('working diff mode includes untracked files only in unstaged changes', () => {
  assert.deepEqual(filterWorkingDiffFiles([staged, unstaged, untracked], 'staged'), [staged]);
  assert.deepEqual(filterWorkingDiffFiles([staged, unstaged, untracked], 'unstaged'), [unstaged, untracked]);
});

test('restoring review state retains unchanged files and removes changed or missing entries', () => {
  const original = restoreDiffReadingPosition(undefined, [staged, unstaged]);
  original.selectedFileId = unstaged.id;
  original.search = 'src';
  original.listScrollTop = 144;
  original.reviewedVersions.set(staged.id, fileDiffKey(staged));
  original.reviewedVersions.set(unstaged.id, fileDiffKey(unstaged));
  const restored = restoreDiffReadingPosition(original, [staged, { ...unstaged, additions: 2 }]);
  assert.equal(restored.selectedFileId, unstaged.id);
  assert.equal(restored.search, 'src');
  assert.equal(restored.listScrollTop, 144);
  assert.deepEqual([...restored.reviewedVersions.keys()], [staged.id]);
  const removed = restoreDiffReadingPosition(original, [staged]);
  assert.equal(removed.selectedFileId, staged.id);
  assert.deepEqual([...removed.reviewedVersions.keys()], [staged.id]);
});

test('working diff mode defaults to the only populated source and unstaged when both exist', () => {
  assert.equal(chooseDefaultWorkingDiffMode([staged]), 'staged');
  assert.equal(chooseDefaultWorkingDiffMode([unstaged]), 'unstaged');
  assert.equal(chooseDefaultWorkingDiffMode([staged, unstaged]), 'unstaged');
  assert.equal(chooseDefaultWorkingDiffMode([staged, untracked]), 'unstaged');
});
