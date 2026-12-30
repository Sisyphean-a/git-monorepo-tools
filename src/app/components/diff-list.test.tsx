import test from 'node:test';
import assert from 'node:assert/strict';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { FileChange } from '../domain/types.js';
import { DiffList } from './diff-list.js';

test('长变更列表滚动时保持展开差异和键盘焦点，搜索覆盖未挂载的文件', t => {
  const files = Array.from({ length: 4000 }, (_, index): FileChange => ({
    id: String(index), path: `src/file-${index}.ts`, status: 'M', size: '1 KB',
    additions: 1, deletions: 0, staged: index < 2000,
  }));
  const scroll = Object.assign(new EventTarget(), { scrollTop: 0, clientHeight: 600 });
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'ResizeObserver');
  let panelHeight = 0;
  const observers = new Set<() => void>();
  Object.defineProperty(globalThis, 'ResizeObserver', { configurable: true, value: class {
    constructor(private measure: () => void) {}
    observe() { observers.add(this.measure); }
    disconnect() { observers.delete(this.measure); }
  } });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'ResizeObserver', previous);
    else Reflect.deleteProperty(globalThis, 'ResizeObserver');
  });
  const reads: string[] = [];
  let ui!: ReactTestRenderer;
  act(() => {
    ui = create(<DiffList files={files} diffLoader={{ load: file => {
      reads.push(file.id);
      return new Promise(() => {});
    } }} />, {
      createNodeMock: ({ props }) => props.role === 'list' ? {
        offsetParent: scroll, parentElement: {},
        get offsetTop() { return props['aria-label'] === '更改' ? 68080 + panelHeight : 40; },
        get offsetHeight() { return props['aria-label'] === '更改' ? 68000 : 68000 + panelHeight; },
      } : null,
    });
  });
  t.after(() => act(() => ui.unmount()));
  const rows = (title: string) => ui.root.findByProps({ role: 'list', 'aria-label': title }).findAllByProps({ role: 'listitem' });
  const row = (position: number) => rows('暂存的更改').find(item => item.props['aria-posinset'] === position)!;
  const move = (top: number) => act(() => { scroll.scrollTop = top; scroll.dispatchEvent(new Event('scroll')); });
  assert.ok(rows('暂存的更改').length < 100);
  act(() => row(3).findByType('button').props.onClick());
  act(() => row(5).props.onFocus());
  move(34040);
  assert.ok(row(1001));
  // 差异加载后多出十行高度，同一滚动位置应显示更靠前的文件。
  act(() => { panelHeight = 340; observers.forEach(measure => measure()); });
  assert.ok(row(991));
  assert.ok(row(4) && row(5) && row(6));
  assert.equal(row(3).findByType('button').props['aria-expanded'], true);
  move(102080);
  assert.ok(rows('更改').some(item => item.props['aria-posinset'] === 991));
  act(() => { panelHeight = 0; observers.forEach(measure => measure()); });
  assert.ok(rows('更改').some(item => item.props['aria-posinset'] === 1001));
  move(0);
  assert.deepEqual(reads, ['2']);
  act(() => ui.root.findByType('input').props.onChange({ target: { value: 'FILE-3333.TS' } }));
  assert.equal(rows('更改').length, 1);
  act(() => rows('更改')[0]!.findByType('button').props.onClick());
  assert.deepEqual(reads, ['2', '3333']);
});
