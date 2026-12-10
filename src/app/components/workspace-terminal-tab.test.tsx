import test from 'node:test';
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, create } from 'react-test-renderer';
import { useIndependentTerminalSurface, useTerminalWorkspaceTabs } from '../features/terminal/terminal-workspace.js';
import type { RepoDetail } from '../domain/types.js';
import { WorkspaceTerminalTab } from './workspace.js';

test('only exposes the terminal close control while another terminal exists', () => {
  const single = renderToStaticMarkup(
    <WorkspaceTerminalTab active closable={false} disabled={false} onSelect={() => {}} onClose={() => {}} />,
  );
  assert.doesNotMatch(single, /关闭终端/);

  const multiple = renderToStaticMarkup(
    <WorkspaceTerminalTab active closable disabled={false} onSelect={() => {}} onClose={() => {}} />,
  );
  assert.match(multiple, /aria-label="关闭终端"/);
});

test('disables both select and close while the repository is checking', () => {
  const html = renderToStaticMarkup(
    <WorkspaceTerminalTab active closable disabled onSelect={() => {}} onClose={() => {}} />,
  );
  assert.equal(html.match(/disabled=""/g)?.length, 2);
});

test('clears an empty last independent shell without removing its tab or reusing a closing surface', () => {
  const repoDetails = { a: { id: 'a' } as RepoDetail, b: { id: 'b' } as RepoDetail };
  let tabs!: ReturnType<typeof useTerminalWorkspaceTabs>;
  let surface!: ReturnType<typeof useIndependentTerminalSurface>;
  function Harness({ selected }: { selected: string }) {
    tabs = useTerminalWorkspaceTabs(repoDetails, selected);
    const tracked = tabs.independentTerminals[0];
    surface = useIndependentTerminalSurface(
      tracked !== undefined && tracked.repoId === tabs.activeRepoId && tracked.id === tabs.mainTab,
      tracked !== undefined && tabs.autoReclaimIndependentIds.has(tracked.id),
    );
    return null;
  }
  let renderer!: ReturnType<typeof create>;
  act(() => { renderer = create(<Harness selected="a" />); });
  try {
    act(() => tabs.openIndependentTerminal());
    const tab = tabs.repoIndependentTerminals[0]!;
    act(() => renderer.update(<Harness selected="b" />));
    assert.equal(surface.closeRequested, false, '固定终端仍在时，不回收后台的独立终端');
    act(() => renderer.update(<Harness selected="a" />));
    act(() => tabs.closeDefaultTerminal());
    assert.equal(tabs.mainTab, tab.id);
    act(() => tabs.openIndependentTerminal());
    assert.equal(surface.closeRequested, false, '还有其他独立终端时，不回收后台的独立终端');
    const second = tabs.repoIndependentTerminals[1]!;
    act(() => tabs.closeIndependentTerminal(second.id));
    act(() => surface.setHasContent(true));
    act(() => renderer.update(<Harness selected="b" />));
    assert.equal(surface.closeRequested, false, '唯一终端仍有内容时继续保留');
    act(() => renderer.update(<Harness selected="a" />));
    act(() => surface.setHasContent(false));
    act(() => tabs.selectMainTab('changes'));
    assert.equal(surface.closeRequested, true, '清空唯一终端后，切到变更会回收会话');
    act(() => tabs.selectMainTab(tab.id));
    assert.equal(surface.closeRequested, true, '快速返回仍须等待正在回收的旧会话');
    act(() => renderer.update(<Harness selected="b" />));
    act(() => surface.onClosed());
    assert.equal(surface.mounted, false);
    act(() => renderer.update(<Harness selected="a" />));
    assert.equal(tabs.mainTab, tab.id, '回收会话不删除页签');
    assert.equal(surface.mounted, true);
    assert.equal(surface.closeRequested, false);
    act(() => renderer.update(<Harness selected="b" />));
    assert.equal(surface.closeRequested, true, '直接切换项目同样会回收空会话');
  } finally {
    act(() => renderer.unmount());
  }
});
