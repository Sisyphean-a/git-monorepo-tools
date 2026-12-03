import assert from 'node:assert/strict';
import test from 'node:test';
import { fileIconKind } from './file-icon-kind.js';

test('file icons distinguish common source, document, asset and git files', () => {
  for (const [path, label] of [['app.tsx', 'TS'], ['data.json', '{}'], ['package.json', 'JS']] as const) {
    const icon = fileIconKind(path);
    assert.equal(icon.kind, 'badge');
    if (icon.kind === 'badge') assert.equal(icon.label, label);
  }
  assert.equal(fileIconKind('tsconfig.base.json').kind, 'badge');
  assert.equal(fileIconKind('AGENTS.md').kind, 'robot');
  assert.equal(fileIconKind('README.md').kind, 'markdown');
  assert.equal(fileIconKind('.gitignore').kind, 'git');
  assert.equal(fileIconKind('logo.svg').kind, 'image');
  assert.equal(fileIconKind('LICENSE').kind, 'file');
});
