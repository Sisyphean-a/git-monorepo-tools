import test from 'node:test';
import assert from 'node:assert/strict';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { RepoHistoryTab } from './repo-history-tab.js';
import { BackendProvider } from '../application/backend-context.js';
import { DEFAULT_SETTINGS } from '../infrastructure/settings-store.js';
import type { AppBackend } from '../application/ports.js';
import type { CommitSummary } from '../domain/types.js';

const commit: CommitSummary = {
  hash: 'abc',
  shortHash: 'abc',
  author: 'Test User',
  time: '1 hour ago',
  message: 'feat: history scope',
  additions: 10,
  deletions: 2,
  parents: 1,
  parentHashes: ['parent'],
  refs: ['main'],
  files: 3,
};

function scopeButton(renderer: ReactTestRenderer, label: string) {
  const button = renderer.root.findAllByType('button').find(node => node.findAllByType('span').some(span => span.children.includes(label)));
  assert.ok(button, `缺少历史范围按钮：${label}`);
  return button;
}

test('history exposes a scope button and preserves initial commits while inactive', async t => {
  let renderer: ReactTestRenderer | undefined;
  t.after(() => { act(() => renderer?.unmount()); });
  const backend = {
    fetchCommitDetail: async () => ({ ...commit, body: '', authorEmail: 'test@example.com', committedAt: '', filesChanged: [], changedFiles: [] }),
  } as unknown as AppBackend;
  await act(async () => {
    renderer = create(<BackendProvider backend={backend}><RepoHistoryTab repoId="repo-1" historyRevision="rev-1" initialCommits={[commit]} initialTotal={1} initialHasMore={false} settings={DEFAULT_SETTINGS} active={false} onOpenDiffViewer={() => {}} /></BackendProvider>);
  });
  assert.equal(scopeButton(renderer!, '全部分支').props.disabled, false);
  assert.match(JSON.stringify(renderer!.toJSON()), /feat: history scope/);
});

test('empty history still lets the user apply another scope and reload it', async t => {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: new EventTarget() });
  let renderer: ReactTestRenderer | undefined;
  t.after(async () => {
    try { await act(async () => renderer?.unmount()); }
    finally {
      if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
      else Reflect.deleteProperty(globalThis, 'window');
    }
  });
  const requests: Parameters<AppBackend['fetchRepoHistory']>[0][] = [];
  const backend = {
    fetchRepoHistory: async (request: Parameters<AppBackend['fetchRepoHistory']>[0]) => {
      requests.push(request);
      return { repoId: request.repoId, repoName: 'repo', path: '/repo', offset: request.offset, limit: request.limit, commits: [], total: 0, hasMore: false, scope: request.scope, refs: [], selectedRefs: [] };
    },
  } as unknown as AppBackend;
  await act(async () => {
    renderer = create(<BackendProvider backend={backend}><RepoHistoryTab repoId="repo-1" historyRevision="rev-1" initialCommits={[]} initialTotal={0} initialHasMore={false} settings={DEFAULT_SETTINGS} active onOpenDiffViewer={() => {}} /></BackendProvider>);
  });
  assert.match(JSON.stringify(renderer!.toJSON()), /当前范围暂无提交历史/);
  const trigger = scopeButton(renderer!, '全部分支');
  assert.equal(trigger.props.disabled, false);
  await act(async () => trigger.props.onClick());
  const headOption = renderer!.root.findAllByType('label').find(node => node.findAllByType('span').some(span => span.children.includes('当前分支')));
  assert.ok(headOption);
  await act(async () => headOption.findByType('input').props.onChange());
  const apply = renderer!.root.findAllByType('button').find(node => node.children.includes('应用'));
  assert.ok(apply);
  await act(async () => apply.props.onClick());
  assert.equal(requests.at(-1)?.repoId, 'repo-1');
  assert.equal(requests.at(-1)?.scope, 'head');
  assert.equal(requests.at(-1)?.offset, 0);
});
