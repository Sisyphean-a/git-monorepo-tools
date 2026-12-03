import test from 'node:test';
import assert from 'node:assert/strict';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { FileChange } from '../domain/types.js';
import { DiffFileList } from './diff-viewer-modal.js';

function file(id: string): FileChange {
  return { id, status: 'M', path: `src/${id}.ts`, additions: 1, deletions: 1, size: '1 KB', staged: false };
}

test('空列表加载后继续响应视口变化，并能滚到末项而不挂载全部文件', t => {
  const viewport = { clientHeight: 72, scrollTop: 0 };
  const frames = new Map<number, FrameRequestCallback>();
  let frameId = 0;
  let resize = () => {};
  const host = {
    ResizeObserver: class {
      constructor(private callback: () => void) {}
      observe() { resize = this.callback; }
      disconnect() { resize = () => {}; }
    },
    requestAnimationFrame: (callback: FrameRequestCallback) => { frames.set(++frameId, callback); return frameId; },
    cancelAnimationFrame: (id: number) => { frames.delete(id); },
  };
  const restorers: Array<() => void> = [];
  let renderer: ReactTestRenderer | undefined;
  t.after(() => {
    try { act(() => renderer?.unmount()); }
    finally { restorers.reverse().forEach(restore => restore()); }
  });
  for (const [key, value] of Object.entries(host)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    restorers.push(() => { if (previous) Object.defineProperty(globalThis, key, previous); else Reflect.deleteProperty(globalThis, key); });
  }
  const files = Array.from({ length: 105 }, (_, index) => file(`f${index}`));
  const paths = new Set(files.map(item => item.path));
  const selected: string[] = [];
  const render = (items: FileChange[]) => <DiffFileList files={items} loading={false} emptyMessage="当前来源没有可显示的变更" selectedFileId={null} reviewedIds={new Set()} onSelect={id => selected.push(id)} onToggleReviewed={() => {}} />;
  const visiblePaths = () => renderer!.root.findAllByType('span').flatMap(node => node.children.filter((child): child is string => typeof child === 'string' && paths.has(child)));
  // Geometry: 使用实际虚拟占位高度作为滚动边界，不固定行高或 CSS 序列化。
  const scrollExtent = () => Math.max(...renderer!.root.findAllByType('div').map(node => Number(node.props.style?.height) || 0));

  act(() => { renderer = create(render([]), { createNodeMock: element => element.props.onScroll ? viewport : null }); });
  assert.match(JSON.stringify(renderer!.toJSON()), /当前来源没有可显示的变更/);
  act(() => renderer!.update(render(files)));
  const initialRows = visiblePaths().length;
  const extent = scrollExtent();
  assert.ok(initialRows > 0 && initialRows < files.length);

  viewport.clientHeight = 720;
  act(() => resize());
  assert.ok(visiblePaths().length > initialRows, '空列表挂载时必须建立测量，后续视口扩大才能展示更多行');
  assert.equal(scrollExtent(), extent, '视口改变不得丢失文件清单的完整滚动范围');
  assert.ok(extent > viewport.clientHeight);

  viewport.scrollTop = extent - viewport.clientHeight;
  act(() => {
    const scroll = renderer!.root.find(node => typeof node.type === 'string' && typeof node.props.onScroll === 'function');
    scroll.props.onScroll({ currentTarget: viewport });
    const callbacks = [...frames.values()];
    frames.clear();
    callbacks.forEach(callback => callback(0));
  });
  const last = files.at(-1)!;
  assert.ok(visiblePaths().includes(last.path));
  assert.ok(!visiblePaths().includes(files[0]!.path));
  assert.ok(visiblePaths().length < files.length);
  const lastButton = renderer!.root.findAllByType('button').find(node => node.findAllByType('span').some(span => span.children.includes(last.path)));
  assert.ok(lastButton);
  act(() => lastButton.props.onClick());
  assert.deepEqual(selected, [last.id]);
});
