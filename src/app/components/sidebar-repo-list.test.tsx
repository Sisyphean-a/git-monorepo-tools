import test from 'node:test';
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import { SidebarRepoList } from './sidebar-repo-list.js';
import type { Repo } from '../domain/types.js';

const main: Repo = {
  id: 'main',
  name: 'my-repo',
  branch: 'master',
  path: 'E:/repos/my-repo',
  remote: 'origin',
  category: '工作区',
  modified: 0,
  ahead: 0,
  behind: 0,
  conflicts: 0,
  status: 'clean',
  lastScan: '2026-03-31 10:00:00',
  worktreeGroupId: 'wt-1',
  worktreeGroupName: 'my-repo',
  isMainWorktree: true,
};

const linked: Repo = {
  ...main,
  id: 'feat-x',
  name: 'feat-x',
  branch: 'feat/x',
  path: 'E:/repos/feat-x',
  modified: 2,
  status: 'changed',
  isMainWorktree: false,
};

function render(repos: Repo[], selectedRepoId: string, overrides: { search?: string; favoriteRepoIds?: string[] } = {}) {
  return renderToStaticMarkup(
    <SidebarRepoList
      repos={repos}
      categories={['工作区']}
      favoriteRepoIds={overrides.favoriteRepoIds ?? []}
      search={overrides.search ?? ''}
      terminalStates={{}}
      selectedRepoId={selectedRepoId}
      onSelectRepo={() => {}}
    />,
  );
}

test('renders multiple worktrees under one expandable repository group', () => {
  const html = render([linked, main], 'main');

  const toggle = [...html.matchAll(/<button\b[^>]*>/g)].find(match => match[0].includes('aria-label="折叠 my-repo"'))?.[0];
  assert.ok(toggle);
  assert.match(toggle, /aria-expanded="true"/);
  assert.match(html, />my-repo</);
  assert.match(html, />feat-x</);
  assert.match(html, /feat\/x/);
  assert.match(html, />主</);
  assert.match(html, />2</);
});

test('keeps single-worktree repositories flat without group chrome', () => {
  const html = render([main], 'main');

  assert.doesNotMatch(html, /aria-label="(?:展开|折叠) my-repo"/);
  assert.match(html, /<button\b[^>]*title="E:\/repos\/my-repo"/);
  assert.match(html, />my-repo</);
});

test('search expands the matching group and hides non-matching worktrees', () => {
  const html = render([main, linked], 'main', { search: 'feat' });

  assert.match(html, /<button\b[^>]*title="E:\/repos\/feat-x"/);
  assert.match(html, />my-repo</);
  assert.match(html, />feat-x</);
  assert.doesNotMatch(html, /title="E:\/repos\/my-repo"/);
});

test('favoriting one worktree moves the whole group into favorites', () => {
  const html = render([main, linked], 'main', { favoriteRepoIds: ['feat-x'] });

  assert.match(html, />收藏</);
  const favoriteIndex = html.indexOf('>收藏<');
  const worktreeIndex = html.indexOf('aria-label="折叠 my-repo"');
  assert.ok(favoriteIndex >= 0 && favoriteIndex < worktreeIndex);
  assert.equal((html.match(/aria-label="折叠 my-repo"/g) ?? []).length, 1);
  for (const path of [main.path, linked.path]) {
    assert.equal([...html.matchAll(/<button\b[^>]*title="([^"]*)"/g)].filter(match => match[1] === path).length, 1);
  }
});
