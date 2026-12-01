import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createRef, type ReactElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { RepoFileTree } from './repo-file-tree.js';
import { RepoFilesTab } from './repo-files-tab.js';
import { BackendProvider } from '../application/backend-context.js';
import type { AppBackend } from '../application/ports.js';
import type { RepoDetail, RepoTreeEntry } from '../domain/types.js';
import type { DirectoryState } from '../features/files/file-browser-session.js';
import { DEFAULT_SETTINGS } from '../infrastructure/settings-store.js';

function host(t: TestContext) {
  let cleanup = () => {};
  const restorers: Array<() => void> = [];
  const frames = new Map<number, FrameRequestCallback>();
  let sequence = 0, focusedIndex = -1, matchRefs = 0;
  const events = Object.assign(new EventTarget(), { setInterval, clearInterval, innerWidth: 1200, innerHeight: 800, requestAnimationFrame: (callback: FrameRequestCallback) => { frames.set(++sequence, callback); return sequence; } });
  const globals: Record<string, unknown> = {
    window: events,
    document: Object.assign(new EventTarget(), { visibilityState: 'visible', hasFocus: () => true }),
    ResizeObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: events.requestAnimationFrame,
    cancelAnimationFrame: (id: number) => frames.delete(id),
  };
  for (const [key, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    restorers.push(() => { if (previous) Object.defineProperty(globalThis, key, previous); else Reflect.deleteProperty(globalThis, key); });
  }
  t.after(() => { try { cleanup(); } finally { restorers.reverse().forEach(restore => restore()); } });
  const nodes: Array<{ props: Record<string, any>; scrollTop: number }> = [];
  return {
    nodes,
    cleanup(callback: () => void) { cleanup = callback; },
    flush() { const callbacks = [...frames.values()]; frames.clear(); callbacks.forEach(callback => callback(0)); },
    focused: () => focusedIndex,
    matchRefs: () => matchRefs,
    createNodeMock(element: ReactElement) {
      if (element.type === 'mark') matchRefs++;
      const node = {
        props: element.props, scrollTop: 0, scrollLeft: 0, clientHeight: 600, clientWidth: 1000, style: {}, contains: () => false,
        querySelector: (query: string) => ({ focus() { focusedIndex = Number(query.match(/data-tree-index="(\d+)"/)?.[1]); } }),
        focus() {}, select() {}, scrollIntoView() {},
      };
      nodes.push(node);
      return node;
    },
  };
}

const entries: RepoTreeEntry[] = Array.from({ length: 10000 }, (_, index) => ({ name: `file-${index}.txt`, path: `file-${index}.txt`, isDir: false }));

test('virtual file tree reaches every file, keeps a scrolled-out focus row and tabs across viewport boundaries', async t => {
  const environment = host(t);
  const scrollRef = createRef<HTMLDivElement>();
  let selected = '', context = '';
  let scrollTop = 0;
  const directories: Record<string, DirectoryState> = { '': { status: 'loaded', entries } };
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(<RepoFileTree directories={directories} expandedPaths={new Set([''])} selectedPath="" scrollRef={scrollRef} initialScrollTop={0} onScrollTopChange={top => { scrollTop = top; }} onSelectFile={entry => { selected = entry.path; }} onContextMenu={(_event, entry) => { context = entry.path; }} onToggleDirectory={() => {}} onRetryDirectory={() => {}} />, environment); });
  environment.cleanup(() => act(() => renderer.unmount()));
  assert.equal(renderer.root.findAllByProps({ className: 'repo-file-tree-row' }).length, 32);
  const boundary = renderer.root.findByProps({ 'data-tree-index': 31 });
  let prevented = false;
  await act(async () => boundary.props.onKeyDown({ key: 'Tab', shiftKey: false, preventDefault() { prevented = true; } }));
  assert.equal(prevented, true);
  assert.equal(environment.focused(), 32);
  assert.ok(scrollTop > 0);
  await act(async () => renderer.root.findByProps({ 'data-tree-index': 32 }).props.onFocus());
  const body = environment.nodes.find(node => node.props['aria-label'] === '仓库文件树')!;
  body.scrollTop = 249400;
  await act(async () => { renderer.root.findByProps({ 'aria-label': '仓库文件树' }).props.onScroll({ currentTarget: body }); environment.flush(); });
  const buttons = renderer.root.findAllByProps({ className: 'repo-file-tree-row' });
  assert.ok(buttons.length <= 41);
  assert.ok(buttons.some(button => button.props.title === 'file-32.txt'));
  const last = buttons.find(button => button.props.title === 'file-9999.txt')!;
  await act(async () => { last.props.onClick(); last.props.onContextMenu({}); });
  assert.equal(selected, 'file-9999.txt');
  assert.equal(context, selected);
  assert.equal(renderer.root.findByProps({ 'data-tree-index': 9999 }).props['aria-setsize'], 10000);
});

test('file tree preserves error retries and initial reading position', async t => {
  const environment = host(t);
  const scrollRef = createRef<HTMLDivElement>();
  let retried = '';
  const directories: Record<string, DirectoryState> = { '': { status: 'error', entries, message: 'directory refresh failed' } };
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(<RepoFileTree directories={directories} expandedPaths={new Set([''])} selectedPath="file-9999.txt" scrollRef={scrollRef} initialScrollTop={250000} onScrollTopChange={() => {}} onSelectFile={() => {}} onContextMenu={() => {}} onToggleDirectory={() => {}} onRetryDirectory={path => { retried = `retry:${path}`; }} />, environment); });
  environment.cleanup(() => act(() => renderer.unmount()));
  const retry = renderer.root.findAllByType('button').find(button => button.children.includes('重试'))!;
  assert.ok(retry);
  await act(async () => retry.props.onClick());
  assert.equal(retried, 'retry:');
  assert.equal(renderer.root.findByProps({ title: 'file-9999.txt' }).props['data-selected'], true);
});

test('file preview keeps full searchable text and reading controls during unrelated repository updates', async t => {
  const environment = host(t);
  const content = 'value example\n'.repeat(5000);
  const backend = { listRepoDirectory: async () => [entries[0]!], readRepoFile: async () => ({ path: entries[0]!.path, content, size: content.length, revision: 'v1' }), readRepoFileIfChanged: async () => null } as unknown as AppBackend;
  const repo = { id: 'repo', path: 'E:/repo', category: 'test' } as RepoDetail;
  let positionCalls = 0;
  const view = (version: string) => <BackendProvider backend={backend}><RepoFilesTab repo={{ ...repo, lastScan: version }} settings={DEFAULT_SETTINGS} active onPositionChange={() => { positionCalls++; }} onFileTreeWidthChange={() => {}} onError={() => {}} /></BackendProvider>;
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(view('initial'), environment); });
  environment.cleanup(() => act(() => renderer.unmount()));
  await act(async () => renderer.root.findByProps({ className: 'repo-file-tree-row' }).props.onClick());
  await act(async () => renderer.root.findByProps({ 'aria-label': '在当前文件中查找 (Ctrl+F)' }).props.onClick());
  await act(async () => renderer.root.findByProps({ 'aria-label': '查找' }).props.onChange({ target: { value: 'value' } }));
  assert.equal(renderer.root.findAllByType('mark').length, 5000);
  const rebound = environment.matchRefs();
  await act(async () => renderer.update(view('refreshed')));
  assert.equal(environment.matchRefs(), rebound);
  assert.equal(renderer.root.findByProps({ 'aria-label': '查找' }).props.value, 'value');
  const rawText = (node: any): string => typeof node === 'string' ? node : node.children.map(rawText).join('');
  assert.equal(rawText(renderer.root.findByType('pre')), content);
  await act(async () => renderer.root.findByProps({ 'aria-label': '下一个匹配项 (Enter)' }).props.onClick());
  assert.ok(renderer.root.findAllByType('span').some(node => node.children.includes('2/5000')));
  await act(async () => renderer.root.findByProps({ 'aria-label': '关闭 (Esc)' }).props.onClick());
  assert.equal(rawText(renderer.root.findByType('pre')), content);
  const wrap = renderer.root.findAllByType('button').find(button => button.children.includes('自动换行'))!;
  await act(async () => wrap.props.onClick());
  assert.equal(renderer.root.findByType('pre').props.style.whiteSpace, 'pre');
  const calls = positionCalls;
  await act(async () => renderer.root.findByType('pre').props.onScroll({ currentTarget: { scrollTop: 180 } }));
  assert.ok(positionCalls > calls);
});
