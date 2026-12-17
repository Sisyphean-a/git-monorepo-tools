import { useState } from 'react';
import { BackgroundTasksModal } from './components/background-tasks-modal';
import { useBackgroundTasks, type BackgroundTaskController } from './features/background-tasks/use-background-tasks';
import { taskActive } from './domain/background-task';
import { AddRepoMenu } from './components/add-repo-menu';
import { AppFrame } from './components/common';
import { CommandModal } from './components/command-modal';
import { DiffViewerModal } from './components/diff-viewer-modal';
import { ResourceMonitorModal } from './components/resource-monitor-modal';
import { LogViewerModal } from './components/log-viewer-modal';
import { PullAllDrawer } from './components/pull-all-drawer';
import { SettingsModal } from './components/settings-modal';
import { Sidebar } from './components/sidebar';
import { Workspace } from './components/workspace';
import { BackendProvider } from './application/backend-context';
import { TerminalWorkspaceProvider } from './features/terminal/terminal-workspace';
import { useBatchController } from './application/use-batch-controller';
import { useWorkspaceController } from './application/use-workspace-controller';
import type { DiffViewerRequest, SettingsTab } from './domain/types';
import { settingsStore } from './infrastructure/settings-store';
import { testGitConnection } from './infrastructure/wails-client';
import { wailsAppBackend } from './infrastructure/wails-app-backend';
import { C } from './theme';

type WorkspaceController = ReturnType<typeof useWorkspaceController>;
type BatchController = ReturnType<typeof useBatchController>;
type DialogController = ReturnType<typeof useDialogs>;

export default function App() {
  const dialogs = useDialogs();
  const tasks = useBackgroundTasks(wailsAppBackend);
  const workspace = useWorkspaceController({ backend: wailsAppBackend, settingsStore });
  const batch = useBatchController({
    backend: wailsAppBackend,
    settings: workspace.settings,
    runQueuedTask: workspace.runQueuedTask,
    applyRepoUpdate: workspace.applyRepoUpdate,
    mutateRepo: workspace.mutateRepo,
    openRepo: path => workspace.invokeLocalRepoAction('open-folder', path),
    openRepoLog: workspace.openRepoLog,
    reportError: workspace.reportActionError,
  });

  if (!workspace.snapshot) {
    return <LoadingState error={workspace.visibleError} onRetry={workspace.retryStartupScan} />;
  }

  return (
    <BackendProvider backend={wailsAppBackend}>
      <TerminalWorkspaceProvider runtime={wailsAppBackend}>
        <AppFrame>
          <WorkspaceLayout workspace={workspace} batch={batch} dialogs={dialogs} tasks={tasks} />
          <AppDialogs workspace={workspace} batch={batch} dialogs={dialogs} tasks={tasks} />
        </AppFrame>
      </TerminalWorkspaceProvider>
    </BackendProvider>
  );
}

function WorkspaceLayout({
  workspace,
  batch,
  dialogs,
  tasks,
}: {
  workspace: WorkspaceController;
  batch: BatchController;
  dialogs: DialogController;
  tasks: BackgroundTaskController;
}) {
  const snapshot = workspace.snapshot!;
  const sidebar = workspace.sidebar.sidebarSnapshot ?? {
    categories: snapshot.categories,
    repos: snapshot.repos,
  };

  return (
    <div style={{ flex: 1, display: 'flex', overflow: 'hidden' }}>
      <Sidebar
        repos={sidebar.repos}
        categories={mergeCategories(sidebar.categories, workspace.settings.customCategories)}
        settings={workspace.settings}
        batchAction={batch.activeAction}
        isRefreshing={workspace.refreshing}
        recentError={workspace.visibleError}
        selectedRepoId={workspace.selectedRepoId}
        onSelectRepo={workspace.setSelectedRepoId}
        onPullAll={() => void batch.runBatch('pull')}
        onPushAll={() => void batch.runBatch('push')}
        onRefresh={() => void workspace.sidebar.refreshSidebar()}
        onOpenAddMenu={dialogs.openAddMenu}
      />
      <Workspace
        repoDetails={snapshot.repoDetails}
        settings={workspace.settings}
        selectedRepoId={workspace.selectedRepoId}
        onRefresh={async repoId => { await workspace.refreshWorkspace(repoId); }}
        onMutateRepo={async (repoId, action, body) => { await workspace.mutateRepo(repoId, action, body); }}
        onInvokeLocalRepoAction={workspace.invokeLocalRepoAction}
        onRunCustomCommand={workspace.runRepoCommand}
        onOpenSettings={dialogs.openSettings}
        onOpenCommands={dialogs.openCommands}
        onOpenMonitor={dialogs.openMonitor}
        onOpenBackgroundTasks={dialogs.openTasks}
        backgroundTaskCount={Object.values(tasks.states).filter(state => state.repoId === workspace.selectedRepoId && taskActive(state)).length}
        onOpenDiffViewer={dialogs.openDiffViewer}
        onViewLog={workspace.openRepoLog}
        onFileTreeWidthChange={workspace.setFileTreeWidth}
        onError={workspace.reportActionError}
      />
    </div>
  );
}

function AppDialogs({
  workspace,
  batch,
  dialogs,
  tasks,
}: {
  workspace: WorkspaceController;
  batch: BatchController;
  dialogs: DialogController;
  tasks: BackgroundTaskController;
}) {
  const snapshot = workspace.snapshot!;
  const addFolder = () => {
    // Rule: 目录确认后立刻关闭入口弹窗，仓库发现刷新在后台继续（见 ADR-001）。
    void workspace.addScanRoot(() => dialogs.closeAddMenu());
  };
  const addCategory = () => {
    const name = window.prompt('输入新分类名称');
    if (!name) return null;
    const next = workspace.addCategory(name);
    if (next) dialogs.closeAddMenu();
    return next;
  };

  return (
    <>
      <AddRepoMenu open={dialogs.addMenuOpen} onClose={dialogs.closeAddMenu} onAddFolder={addFolder} onAddCategory={addCategory} />
      <PullAllDrawer
        open={batch.open}
        operation={batch.operation}
        results={batch.results}
        scannedAt={batch.scannedAt || snapshot.scannedAt}
        onClose={batch.close}
        onOpenRepo={path => void batch.openRepo(path).catch(error => workspace.reportActionError(error, '打开目录失败'))}
        onViewLog={repoId => void batch.openRepoLog(repoId).catch(error => workspace.reportActionError(error, '查看日志失败'))}
        onRetry={(repoId, operation) => void batch.retryRepo(repoId, operation)}
      />
      <SettingsModal
        repos={snapshot.repos}
        settings={workspace.settings}
        open={dialogs.settingsOpen}
        initialTab={dialogs.settingsTab}
        testGitConnection={testGitConnection}
        onClose={dialogs.closeSettings}
        onSave={settings => {
          workspace.saveSettings(settings);
          dialogs.closeSettings();
        }}
        onAddScanRoot={workspace.addScanRoot}
        onAddCategory={addCategory}
        onRemoveScanRoot={workspace.removeScanRoot}
        onIgnoreRepo={workspace.ignoreRepo}
        onUnignoreRepo={workspace.unignoreRepo}
      />
      <CommandModal
        repo={snapshot.repos.find(repo => repo.id === workspace.selectedRepoId) ?? null}
        settings={workspace.settings}
        open={dialogs.commandsOpen}
        onClose={dialogs.closeCommands}
        onSave={settings => {
          workspace.saveSettings(settings);
          dialogs.closeCommands();
        }}
      />
      {dialogs.monitorOpen && <ResourceMonitorModal onClose={dialogs.closeMonitor} />}
      {dialogs.tasksOpen && <BackgroundTasksModal
        repo={snapshot.repos.find(repo => repo.id === workspace.selectedRepoId) ?? null}
        repos={snapshot.repos}
        settings={workspace.settings}
        controller={tasks}
        onSave={workspace.setBackgroundTasks}
        onClose={dialogs.closeTasks}
      />}
      <LogViewerModal log={workspace.repoLog} onClose={workspace.closeRepoLog} />
      <DiffViewerModal
        request={dialogs.diffViewerRequest}
        repo={dialogs.diffViewerRequest ? snapshot.repoDetails[dialogs.diffViewerRequest.repoId] ?? null : null}
        settings={workspace.settings}
        onClose={dialogs.closeDiffViewer}
      />
    </>
  );
}

function LoadingState({ error, onRetry }: { error: string | null; onRetry: () => void }) {
  return (
    <AppFrame>
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', color: C.textWeak, fontSize: 12, gap: 10 }}>
        <div>{error ? `扫描失败：${error}` : '正在扫描仓库...'}</div>
        {error && (
          <button onClick={onRetry} style={{ background: C.panel2, color: C.textSecondary, border: `1px solid ${C.border}`, borderRadius: 6, padding: '6px 12px', cursor: 'pointer', fontSize: 12 }}>
            重试扫描
          </button>
        )}
      </div>
    </AppFrame>
  );
}

function useDialogs() {
  const [monitorOpen, setMonitorOpen] = useState(false);
  const [tasksOpen, setTasksOpen] = useState(false);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>();
  const [commandsOpen, setCommandsOpen] = useState(false);
  const [diffViewerRequest, setDiffViewerRequest] = useState<DiffViewerRequest | null>(null);
  return {
    tasksOpen,
    openTasks: () => setTasksOpen(true),
    closeTasks: () => setTasksOpen(false),
    monitorOpen,
    openMonitor: () => setMonitorOpen(true),
    closeMonitor: () => setMonitorOpen(false),
    addMenuOpen,
    openAddMenu: () => setAddMenuOpen(true),
    closeAddMenu: () => setAddMenuOpen(false),
    settingsOpen,
    settingsTab,
    openSettings: (tab?: SettingsTab) => {
      setSettingsTab(tab);
      setSettingsOpen(true);
    },
    closeSettings: () => setSettingsOpen(false),
    commandsOpen,
    openCommands: () => setCommandsOpen(true),
    closeCommands: () => setCommandsOpen(false),
    diffViewerRequest,
    openDiffViewer: (request: DiffViewerRequest) => setDiffViewerRequest(request),
    closeDiffViewer: () => setDiffViewerRequest(null),
  };
}

function mergeCategories(base: string[], custom: string[]) {
  return [...base, ...custom.filter(category => !base.includes(category))];
}
