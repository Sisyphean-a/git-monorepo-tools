import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { BackendProvider } from '../application/backend-context.js';
import type { AppBackend } from '../application/ports.js';
import type { CommitDetail, CommitSummary, DiffViewerRequest, FileChange, RepoDetail } from '../domain/types.js';
import type { DockerProject } from '../domain/docker-project.js';
import { DEFAULT_SETTINGS } from '../infrastructure/settings-store.js';
import { RepoHistoryTab, type RepoHistoryPosition } from './repo-history-tab.js';
import { RepoDockerTab } from './repo-docker-tab.js';
import { DiffViewerModal } from './diff-viewer-modal.js';
import { FileDiffPanel } from './file-diff.js';
import { createFileDiffLoader } from '../features/diff/file-diff-loader.js';
import { TerminalWorkspaceProvider } from '../features/terminal/terminal-workspace.js';
import { wailsAppBackend } from '../infrastructure/wails-app-backend.js';
import { Workspace } from './workspace.js';

function host(t: TestContext) {
  const frames = new Map<number, FrameRequestCallback>();
  let sequence = 0;
  const events = new EventTarget();
  const values: Record<string, unknown> = {
    window: events,
    document: Object.assign(new EventTarget(), { visibilityState: 'visible', hasFocus: () => true, createElement: () => ({ getContext: () => ({ measureText: () => ({ width: 7 }) }) }) }),
    ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
    requestAnimationFrame: (callback: FrameRequestCallback) => { frames.set(++sequence, callback); return sequence; },
    cancelAnimationFrame: (id: number) => { frames.delete(id); },
  };
  const restorers: Array<() => void> = [];
  let cleanup = () => {};
  t.after(() => { try { cleanup(); } finally { restorers.reverse().forEach(restore => restore()); } });
  for (const [key, value] of Object.entries(values)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    restorers.push(() => { if (previous) Object.defineProperty(globalThis, key, previous); else Reflect.deleteProperty(globalThis, key); });
  }
  const nodes: Array<{ props: Record<string, any>; scrollTop: number; scrollLeft: number }> = [];
  return {
    nodes,
    events,
    onCleanup(callback: () => void) { cleanup = callback; },
    flushFrames() {
      const callbacks = [...frames.values()];
      frames.clear();
      callbacks.forEach(callback => callback(0));
    },
    createNodeMock(element: { props: Record<string, any> }) {
      const node = { props: element.props, scrollTop: 0, scrollLeft: 0, clientHeight: 360, clientWidth: 800, getBoundingClientRect: () => ({ height: 24 }), focus() {} };
      nodes.push(node);
      return node;
    },
  };
}

const file: FileChange = { id: 'a', path: 'a.ts', status: 'M', additions: 1, deletions: 0, size: '1 KB', staged: false };
const second: FileChange = { ...file, id: 'b', path: 'b.ts' };
const repo = { id: 'repo', name: 'repo', path: 'E:/repo', category: 'test', files: [file, second] } as RepoDetail;
const patch = (path: string) => `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1,81 +1,81 @@\n-before\n+after\n${Array.from({ length: 80 }, (_, index) => ` context line ${index}`).join('\n')}\n`;
const commit: CommitSummary = { hash: 'saved', shortHash: 'saved', message: 'Saved commit', author: 'Test', time: 'now', additions: 1, deletions: 0, parents: 1, parentHashes: ['parent'], refs: [], files: 1 };

function textOf(renderer: ReactTestRenderer) { return JSON.stringify(renderer.toJSON()); }

function button(renderer: ReactTestRenderer, label: string) {
  const found = renderer.root.findAllByType('button').find(node => node.children.includes(label));
  assert.ok(found, `button ${label} must exist`);
  return found;
}

test('history restores scope, loaded range, selected commit and both scroll positions after remount', async t => {
  const environment = host(t);
  let saved: RepoHistoryPosition = { scope: 'head', selectedRefs: [], selectedHash: commit.hash, scrollTop: 1200, detailScrollTop: 180, loadedCount: 100 };
  const requests: Array<{ scope?: string; limit?: number }> = [];
  const commits = Array.from({ length: 100 }, (_, index) => ({ ...commit, hash: index === 80 ? commit.hash : `commit-${index}` }));
  const details: string[] = [];
  const backend = {
    fetchRepoHistory: async (request: { scope?: string; limit?: number }) => { requests.push(request); return { commits, total: 100, hasMore: false, scope: 'head', refs: [] }; },
    fetchCommitDetail: async (request: { hash: string }) => { details.push(request.hash); return { ...commit, filesChanged: [], parentHashes: ['parent'] } as unknown as CommitDetail; },
  } as unknown as AppBackend;
  const view = () => <BackendProvider backend={backend}><RepoHistoryTab repoId="repo" historyRevision="v1" initialCommits={[]} initialTotal={0} initialHasMore={false} settings={DEFAULT_SETTINGS} active position={saved} onPositionChange={next => { saved = next; }} onOpenDiffViewer={() => {}} /></BackendProvider>;
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(view(), environment); });
  environment.onCleanup(() => act(() => renderer.unmount()));
  assert.equal(requests[0]?.scope, 'head');
  assert.equal(requests[0]?.limit, 100);
  assert.deepEqual(details, ['saved']);
  assert.equal(saved.selectedHash, 'saved');
  assert.ok(environment.nodes.some(node => node.scrollTop === 1200));
  assert.ok(environment.nodes.some(node => node.scrollTop === 180));
  const history = renderer.root.findAllByType('div').find(node => node.props.onScroll && node.props.style?.overflowY === 'auto' && !node.props.style.padding)!;
  await act(async () => history.props.onScroll());
  await act(async () => renderer.unmount());
  await act(async () => { renderer = create(view(), environment); });
  assert.equal(requests.at(-1)?.scope, 'head');
  assert.equal(saved.scrollTop, 1200);
  assert.equal(saved.selectedHash, 'saved');
});

test('Docker retains the open service log while hidden and resumes reading on activation', async t => {
  const environment = host(t);
  let inspections = 0, logs = 0;
  const project: DockerProject = { engine: 'ready', files: { compose: 'compose.yaml' }, services: [{ name: 'web', buildable: true, image: { name: 'web' }, containers: [{ name: 'web', state: 'running', localPorts: [] }] }] };
  const backend = {
    getDockerProject: async () => { inspections++; return project; },
    getDockerOperation: async () => null,
    readDockerLogs: async () => ({ text: `service log ${++logs}`, truncated: false }),
  } as unknown as AppBackend;
  const view = (active: boolean) => <BackendProvider backend={backend}><RepoDockerTab repoId="repo" repoPath="E:/repo" windowActive={active} /></BackendProvider>;
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(view(true), environment); });
  environment.onCleanup(() => act(() => renderer.unmount()));
  await act(async () => button(renderer, '查看日志').props.onClick());
  assert.match(textOf(renderer), /service log 1/);
  await act(async () => renderer.update(view(false)));
  assert.match(textOf(renderer), /service log 1/);
  assert.equal(inspections, 1);
  assert.equal(logs, 1);
  await act(async () => renderer.update(view(true)));
  assert.equal(inspections, 2);
  assert.equal(logs, 2);
  assert.match(textOf(renderer), /容器日志 · /);
});

test('Workspace keeps the Docker component mounted across actual main-tab switches', async t => {
  const environment = host(t);
  let logs = 0;
  const project: DockerProject = { engine: 'ready', files: { compose: 'compose.yaml' }, services: [{ name: 'web', buildable: true, image: { name: 'web' }, containers: [{ name: 'web', state: 'running', localPorts: [] }] }] };
  const backend: AppBackend = {
    ...wailsAppBackend,
    onEvent: () => () => {},
    recordTerminalDiagnostic: async () => {},
    setReadActivity: async () => {},
    getDockerProject: async () => project,
    getDockerOperation: async () => null,
    readDockerLogs: async () => ({ text: `workspace log ${++logs}`, truncated: false }),
  };
  const current: RepoDetail = { ...repo, branch: 'main', remote: 'origin', modified: 0, ahead: 0, behind: 0, conflicts: 0, status: 'clean', lastScan: 'now', stagedCount: 0, unstagedCount: 2, scannedAt: 'now', history: [], historyTotal: 0, historyHasMore: false, dockerFiles: project.files };
  const noop = () => {}, resolved = async () => {};
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(<BackendProvider backend={backend}><TerminalWorkspaceProvider runtime={backend}>
      <Workspace repoDetails={{ repo: current }} selectedRepoId="repo" settings={DEFAULT_SETTINGS}
        onRefresh={resolved} onMutateRepo={resolved} onInvokeLocalRepoAction={resolved} onRunCustomCommand={async () => { throw new Error('not used'); }}
        onOpenSettings={noop} onOpenCommands={noop} onOpenDiffViewer={noop} onOpenMonitor={noop} onOpenBackgroundTasks={noop}
        backgroundTaskCount={0} onViewLog={resolved} onFileTreeWidthChange={noop} onError={noop} />
    </TerminalWorkspaceProvider></BackendProvider>, environment);
  });
  environment.onCleanup(() => act(() => renderer.unmount()));
  await act(async () => button(renderer, 'Docker').props.onClick());
  await act(async () => button(renderer, '查看日志').props.onClick());
  const mounted = renderer.root.findByType(RepoDockerTab);
  await act(async () => button(renderer, '变更 (2)').props.onClick());
  assert.equal(renderer.root.findByType(RepoDockerTab), mounted);
  assert.equal(mounted.props.windowActive, false);
  assert.match(textOf(renderer), /workspace log 1/);
  await act(async () => button(renderer, 'Docker').props.onClick());
  assert.equal(renderer.root.findByType(RepoDockerTab), mounted);
  assert.match(textOf(renderer), /workspace log 2/);
});

test('diff viewer reads an untracked addition in one column', async t => {
  const environment = host(t);
  const added: FileChange = { ...file, status: 'A', untracked: true };
  const backend = {
    fetchWorkingDiffFiles: async () => [added],
    fetchFileDiff: async ({ untracked }: { untracked: boolean }) => {
      assert.equal(untracked, true);
      return { repoId: 'repo', path: added.path, staged: false, content: '@@ -0,0 +1 @@\n+新增正文\n' };
    },
  } as unknown as AppBackend;
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(<BackendProvider backend={backend}><DiffViewerModal request={{ kind: 'working', repoId: 'repo' }} repo={repo} settings={DEFAULT_SETTINGS} onClose={() => {}} /></BackendProvider>, environment);
  });
  environment.onCleanup(() => act(() => renderer.unmount()));
  assert.match(textOf(renderer), /新增正文/);
  assert.equal(renderer.root.findAllByProps({ 'aria-label': '旧版本代码差异' }).length, 0);
});

test('diff viewer preserves search, selection, review marks and per-file scroll on close and reopen', async t => {
  const environment = host(t);
  let reads = 0, refreshes = 0;
  let files = [file, second];
  const backend = {
    fetchWorkingDiffFiles: async () => { refreshes++; return files; },
    fetchFileDiff: async (request: { filePath: string }) => { reads++; return { repoId: 'repo', path: request.filePath, staged: false, content: patch(request.filePath) }; },
  } as unknown as AppBackend;
  const request: DiffViewerRequest = { kind: 'working', repoId: 'repo' };
  const view = (current: DiffViewerRequest | null) => <BackendProvider backend={backend}><DiffViewerModal request={current} repo={current ? repo : null} settings={DEFAULT_SETTINGS} onClose={() => {}} /></BackendProvider>;
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(view(request), environment); });
  environment.onCleanup(() => act(() => renderer.unmount()));
  await act(async () => {
    const row = renderer.root.findAllByType('button').find(node => node.findAllByType('span').some(span => span.props.title === 'b.ts'));
    assert.ok(row);
    row.props.onClick();
  });
  await act(async () => button(renderer, '标记已查看').props.onClick());
  const columns = renderer.root.findAllByType('div').filter(node => node.props.onScroll && node.props.style?.overflow === 'auto');
  assert.ok(columns.length >= 2);
  const body = environment.nodes.filter(node => node.props.onScroll && node.props.style?.overflow === 'auto').at(-1)!;
  body.scrollTop = 96;
  body.scrollLeft = 22;
  await act(async () => { columns.at(-1)!.props.onScroll({ currentTarget: body }); environment.flushFrames(); });
  await act(async () => renderer.root.findByType('input').props.onChange({ target: { value: 'b.ts' } }));
  await act(async () => renderer.update(view(null)));
  await act(async () => renderer.update(view(request)));
  assert.equal(renderer.root.findByType('input').props.value, 'b.ts');
  assert.ok(renderer.root.findAllByType('span').some(node => node.children.join('') === '1 个已查看'));
  const selected = renderer.root.findAllByType('button').find(node => node.props['aria-current'] === 'true');
  assert.ok(selected?.findAllByType('span').some(node => node.props.title === 'b.ts'));
  assert.ok(environment.nodes.some(node => node.scrollTop === 96));
  assert.equal(refreshes, 2);
  assert.ok(reads >= 3);
  files = [file];
  await act(async () => renderer.update(view(null)));
  await act(async () => renderer.update(view(request)));
  assert.match(textOf(renderer), /0 个已查看|0.*个已查看/);
});

test('collapsed inline diffs restore their scroll and show retained text during validation', async t => {
  const environment = host(t);
  let finish!: (value: { repoId: string; path: string; staged: boolean; content: string }) => void;
  let calls = 0;
  const loader = createFileDiffLoader(async () => {
    calls++;
    if (calls === 1) return { repoId: 'repo', path: file.path, staged: false, content: patch(file.path) };
    return new Promise(resolve => { finish = resolve; });
  });
  const view = (expanded: boolean) => <div>{expanded && <FileDiffPanel file={file} loader={loader} />}</div>;
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(view(true), environment); });
  environment.onCleanup(() => { act(() => renderer.unmount()); loader.dispose?.(); });
  const region = renderer.root.findByProps({ 'aria-label': '代码差异' });
  const body = environment.nodes.filter(node => node.props['aria-label'] === '代码差异').at(-1)!;
  body.scrollTop = 120;
  await act(async () => { region.props.onScroll({ currentTarget: body }); environment.flushFrames(); });
  await act(async () => renderer.update(view(false)));
  await act(async () => renderer.update(view(true)));
  assert.match(textOf(renderer), /正在更新差异/);
  assert.match(textOf(renderer), /context line/);
  assert.equal(environment.nodes.filter(node => node.props['aria-label'] === '代码差异').at(-1)?.scrollTop, 120);
  await act(async () => finish({ repoId: 'repo', path: file.path, staged: false, content: patch(file.path) }));
  assert.doesNotMatch(textOf(renderer), /正在更新差异/);
});

test('diff reading state is isolated by repository and staged source', async t => {
  const environment = host(t);
  const staged = { ...second, id: 'staged', staged: true };
  const backend = {
    fetchWorkingDiffFiles: async () => [file, staged],
    fetchFileDiff: async (request: { repoId: string; filePath: string; staged: boolean }) => ({ repoId: request.repoId, path: request.filePath, staged: request.staged, content: patch(request.filePath) }),
  } as unknown as AppBackend;
  const view = (repoId: string) => <BackendProvider backend={backend}><DiffViewerModal request={{ kind: 'working', repoId }} repo={{ ...repo, id: repoId, path: `E:/${repoId}` }} settings={DEFAULT_SETTINGS} onClose={() => {}} /></BackendProvider>;
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(view('repo'), environment); });
  environment.onCleanup(() => act(() => renderer.unmount()));
  await act(async () => button(renderer, '标记已查看').props.onClick());
  await act(async () => renderer.root.findByType('input').props.onChange({ target: { value: 'a.ts' } }));
  await act(async () => button(renderer, '暂存变更 ').props.onClick());
  assert.equal(renderer.root.findByType('input').props.value, '');
  await act(async () => renderer.root.findByType('input').props.onChange({ target: { value: 'b.ts' } }));
  await act(async () => button(renderer, '未暂存变更 ').props.onClick());
  assert.equal(renderer.root.findByType('input').props.value, 'a.ts');
  assert.ok(renderer.root.findAllByType('span').some(node => node.children.join('') === '1 个已查看'));
  await act(async () => renderer.update(view('other')));
  assert.equal(renderer.root.findByType('input').props.value, '');
  assert.ok(renderer.root.findAllByType('span').some(node => node.children.join('') === '0 个已查看'));
  await act(async () => renderer.update(view('repo')));
  assert.equal(renderer.root.findByType('input').props.value, 'a.ts');
});

test('working diff validation preserves content while pending, clears outdated review marks and exposes failures', async t => {
  const environment = host(t);
  let finish: ((value: { repoId: string; path: string; staged: boolean; content: string }) => void) | undefined;
  let fail = false;
  let initial = true;
  const backend = {
    fetchWorkingDiffFiles: async () => [file],
    fetchFileDiff: async () => {
      if (fail) throw new Error('file removed externally');
      if (initial) { initial = false; return { repoId: 'repo', path: file.path, staged: false, content: patch(file.path) }; }
      return new Promise(resolve => { finish = resolve; });
    },
  } as unknown as AppBackend;
  const request: DiffViewerRequest = { kind: 'working', repoId: 'repo' };
  const view = (current: DiffViewerRequest | null) => <BackendProvider backend={backend}><DiffViewerModal request={current} repo={current ? repo : null} settings={DEFAULT_SETTINGS} onClose={() => {}} /></BackendProvider>;
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(view(request), environment); });
  environment.onCleanup(() => act(() => renderer.unmount()));
  await act(async () => button(renderer, '标记已查看').props.onClick());
  await act(async () => renderer.update(view(null)));
  await act(async () => renderer.update(view(request)));
  assert.match(textOf(renderer), /after/);
  assert.match(textOf(renderer), /正在更新差异/);
  await act(async () => finish!({ repoId: 'repo', path: file.path, staged: false, content: patch(file.path).replace('+after', '+modified') }));
  const hasModifiedLine = () => renderer.root.findAll(node => node.children.some(child => typeof child === 'string' && child.includes('modified'))).length > 0;
  assert.equal(hasModifiedLine(), true);
  assert.ok(renderer.root.findAllByType('span').some(node => node.children.join('') === '0 个已查看'));
  fail = true;
  await act(async () => renderer.update(view(null)));
  await act(async () => renderer.update(view(request)));
  assert.match(textOf(renderer), /file removed externally/);
  assert.equal(hasModifiedLine(), false);
});

test('commit diffs reuse bounded cached content when switching files and reopening the same source', async t => {
  const environment = host(t);
  const calls: string[] = [];
  const detail = { ...commit, filesChanged: [file.path, second.path], changedFiles: [file, second], parentHashes: ['parent'] } as unknown as CommitDetail;
  const backend = {
    fetchCommitDetail: async () => detail,
    fetchFileDiff: async (request: { filePath: string }) => { calls.push(request.filePath); return { repoId: 'repo', path: request.filePath, staged: false, content: patch(request.filePath) }; },
  } as unknown as AppBackend;
  const request: DiffViewerRequest = { kind: 'commit', repoId: 'repo', commitHash: 'saved' };
  const view = (current: DiffViewerRequest | null) => <BackendProvider backend={backend}><DiffViewerModal request={current} repo={current ? repo : null} settings={DEFAULT_SETTINGS} onClose={() => {}} /></BackendProvider>;
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(view(request), environment); });
  environment.onCleanup(() => act(() => renderer.unmount()));
  for (const path of ['b.ts', 'a.ts']) await act(async () => renderer.root.findAllByType('button').find(node => node.findAllByType('span').some(span => span.props.title === path))!.props.onClick());
  assert.deepEqual(calls, ['a.ts', 'b.ts']);
  await act(async () => renderer.update(view(null)));
  await act(async () => renderer.update(view(request)));
  assert.deepEqual(calls, ['a.ts', 'b.ts']);
});
