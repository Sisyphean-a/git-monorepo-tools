import test from 'node:test';
import assert from 'node:assert/strict';
import { getDiffLine, indexDiffLines, inlineDiffContent, measureDiffWidth } from './diff-lines.js';

test('行内差异隐藏补丁头，保留类似文件头的代码并分隔不连续区块', () => {
  const patch = 'diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n---old\n+++new\n@@ -30,2 +30,2 @@ fn\n context\n-a\n+b';
  assert.equal(inlineDiffContent(patch), '---old\n+++new\n⋯\n context\n-a\n+b');
});

test('diff line index preserves CRLF and trailing empty lines without copying content', () => {
  const content = 'first\r\nsecond\n';
  const starts = indexDiffLines(content);

  assert.deepEqual(Array.from(starts), [0, 7, 14]);
  assert.deepEqual(Array.from({ length: starts.length }, (_, index) => getDiffLine(content, starts, index)), ['first', 'second', '']);
});

test('diff line index preserves bare carriage returns', () => {
  const content = 'bare\rreturn';
  const starts = indexDiffLines(content);

  assert.deepEqual(Array.from({ length: starts.length }, (_, index) => getDiffLine(content, starts, index)), ['bare\rreturn']);
});

test('diff line index measures tabs from the visible lines', () => {
  const content = '\twide\nshort';
  const starts = indexDiffLines(content);

  assert.equal(measureDiffWidth(content, starts), 8);
});
