import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { C } from '../theme';
import { AiCommitPanel } from './ai-commit-panel';
import { DiffList } from './diff-list';
import { ConflictBanner, RepoHeader, summarizeFiles } from './workspace-parts';
import { RepoHistoryTab, type RepoHistoryPosition } from './repo-history-tab';
import { useAppBackend } from '../application/backend-context';
import { useWindowActivity } from '../application/use-window-activity';
import { useRepoCommandPanel } from '../features/commands/use-repo-command-panel';
import {
  useTerminalWorkspaceTabs,
  type WorkspaceMainTab,
} from '../features/terminal/terminal-workspace';
import { createFileDiffLoader } from '../features/diff/file-diff-loader';
import { findWorktreeGroup, groupReposByWorktree } from '../domain/worktree-groups';
import type { RepoFilePosition } from './repo-files-tab';
import type {
  AppSettings,
  DiffViewerRequest,
  RepoCommandResult,
  RepoDetail,
  RepoMutationAction,
  SettingsTab,
} from '../domain/types';

type MainTab = WorkspaceMainTab;
const RepoDockerTab = lazy(async () => ({ default: (await import('./repo-docker-tab')).RepoDockerTab }));
const RepoFilesTab = lazy(async () => ({ default: (await import('./repo-files-tab')).RepoFilesTab }));
const RepoTerminalTab = lazy(async () => ({ default: (await import('./repo-terminal-tab')).RepoTerminalTab }));
const IndependentTerminalTab = lazy(async () => ({ default: (await import('./repo-terminal-tab')).IndependentTerminalTab }));

interface WorkspaceProps {
  repoDetails: Record<string, RepoDetail>;
  settings: AppSettings;
  selectedRepoId: string;
  onRefresh: (repoId: string) => Promise<void>;
  onMutateRepo: (repoId: string, action: RepoMutationAction, body?: Record<string, unknown>) => Promise<void>;
  onInvokeLocalRepoAction: (action: 'open-folder' | 'open-terminal' | 'open-conflicts', path: string) => Promise<void>;
  onRunCustomCommand: (repoPath: string, command: string, streamId?: string) => Promise<RepoCommandResult>;
  onOpenSettings: (tab?: SettingsTab) => void;
  onOpenCommands: () => void;
  onOpenDiffViewer: (request: DiffViewerRequest) => void;
  onOpenMonitor: () => void;
  onOpenBackgroundTasks: () => void;
  backgroundTaskCount: number;
  onViewLog: (repoId: string) => Promise<void>;
  onFileTreeWidthChange: (repoId: string, width: number) => void;
  onError: (error: unknown, fallback: string) => void;
}

function ScanningPlaceholderCard({
  title,
  lines,
}: {
  title: string;
  lines: string[];
}) {
  return (
    <div
      style={{
        flex: 1,
        minHeight: 0,
        background: C.panel1,
        border: `1px solid ${C.border}`,
        borderRadius: 12,
        padding: 14,
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
      }}
    >
      <div style={{ color: C.textSecondary, fontSize: 12, fontWeight: 600 }}>{title}</div>
      {lines.map((line, index) => (
        <div
          key={`${title}-${index}`}
          style={{
            height: 12,
            width: line,
            borderRadius: 999,
            background: C.panel3,
            border: `1px solid ${C.border}`,
          }}
        />
      ))}
    </div>
  );
}

function WorkspaceScanningState() {
  return (
    <div style={{ flex: 1, minHeight: 0, padding: 16, display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ flex: 1, minHeight: 0, display: 'flex', gap: 16 }}>
        <ScanningPlaceholderCard
          title="变更列表"
          lines={['62%', '88%', '76%', '70%', '92%', '64%', '80%']}
        />
        <div style={{ width: 420, flexShrink: 0, display: 'flex' }}>
          <ScanningPlaceholderCard
            title="提交面板"
            lines={['54%', '100%', '100%', '72%', '86%', '68%']}
          />
        </div>
      </div>
    </div>
  );
}

export function WorkspaceTerminalTab({
  active,
  closable,
  disabled,
  onSelect,
  onClose,
}: {
  active: boolean;
  closable: boolean;
  disabled: boolean;
  onSelect: () => void;
  onClose: () => void;
}) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', borderBottom: `2px solid ${active ? C.btnPrimary : 'transparent'}`, whiteSpace: 'nowrap' }}>
      <button
        type="button"
        disabled={disabled}
        onClick={onSelect}
        style={{ background: 'none', border: 'none', color: active ? C.textPrimary : C.textWeak, padding: closable ? '8px 4px 8px 14px' : '8px 14px', cursor: disabled ? 'default' : 'pointer', fontSize: 12, fontWeight: active ? 500 : 400, opacity: disabled ? 0.65 : 1 }}
      >
        终端
      </button>
      {closable && (
        <button
          type="button"
          aria-label="关闭终端"
          title="关闭终端"
          disabled={disabled}
          onClick={onClose}
          style={{ display: 'flex', alignItems: 'center', background: 'none', border: 'none', color: C.textWeak, cursor: disabled ? 'default' : 'pointer', padding: '5px 8px 5px 5px', opacity: disabled ? 0.65 : 1 }}
        >
          <X size={13} />
        </button>
      )}
    </div>
  );
}

export function Workspace({
  repoDetails,
  settings,
  selectedRepoId,
  onRefresh,
  onMutateRepo,
  onInvokeLocalRepoAction,
  onRunCustomCommand,
  onOpenSettings,
  onOpenCommands,
  onOpenDiffViewer,
  onOpenMonitor,
  onOpenBackgroundTasks,
  backgroundTaskCount,
  onViewLog,
  onFileTreeWidthChange,
  onError,
}: WorkspaceProps) {
  const backend = useAppBackend();
  const windowActive = useWindowActivity();
  const readActivityTail = useRef(Promise.resolve());
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const terminalTabs = useTerminalWorkspaceTabs(repoDetails, selectedRepoId);
  const repoIds = useMemo(() => Object.keys(repoDetails), [repoDetails]);
  const repo = repoDetails[terminalTabs.activeRepoId];
  const worktreeGroup = useMemo(
    () => (repo ? findWorktreeGroup(groupReposByWorktree(Object.values(repoDetails)), repo.id) : undefined),
    [repo, repoDetails],
  );
  const {
    mainTab: selectedMainTab,
    terminalEnabled,
    independentTerminals,
    repoIndependentTerminals,
    defaultTerminalVisible,
    terminalTabsClosable,
    autoReclaimIndependentIds,
    closedDefaultTerminalRepoIds,
    selectMainTab,
    openIndependentTerminal,
    closeDefaultTerminal,
    closeIndependentTerminal,
  } = terminalTabs;
  const mainTab = selectedMainTab === 'docker' && !repo?.dockerFiles ? 'changes' : selectedMainTab;
  const [filesEnabled, setFilesEnabled] = useState(false);
  const [dockerEnabled, setDockerEnabled] = useState(false);
  // Effect: 每仓库只保留轻量阅读位置，切换后释放正文和目录缓存。
  const filePositions = useRef(new Map<string, RepoFilePosition>());
  const historyPositions = useRef(new Map<string, RepoHistoryPosition>());
  const activityRepoId = repo?.id ?? '';

  useEffect(() => {
    const update = (repoId: string, fileBrowserActive: boolean) => {
      // Guarantee: 按事件顺序交付失焦/聚焦，防止慢到达的旧清理关闭新项目资源。
      readActivityTail.current = readActivityTail.current
        .then(() => backend.setReadActivity(repoId, fileBrowserActive))
        .catch(error => onErrorRef.current(error, '更新读取资源生命周期失败'));
    };
    update(windowActive ? activityRepoId : '', windowActive && Boolean(activityRepoId) && mainTab === 'files');
    return () => update('', false);
  }, [backend, activityRepoId, mainTab, windowActive]);

  useEffect(() => {
    if (mainTab === 'files') setFilesEnabled(true);
    if (mainTab === 'docker') setDockerEnabled(true);
  }, [mainTab]);
  useEffect(() => {
    for (const positions of [filePositions.current, historyPositions.current]) {
      for (const id of positions.keys()) {
        if (!repoDetails[id]) positions.delete(id);
      }
    }
  }, [repoDetails]);

  if (!repo) {
    return (
      <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: C.textWeak, fontSize: 12 }}>
        未发现可展示的仓库
      </div>
    );
  }

  const fileSummary = summarizeFiles(repo.files);
  const isChecking = repo.status === 'checking';

  const {
    commitMessage,
    aiError,
    topAction,
    actionGroups,
    commandSections,
    commandConsole,
    setCommitMessage,
    clearCommandConsole,
    terminateCommandConsole,
  } = useRepoCommandPanel({
    repo,
    repoIds,
    settings,
    onRefresh: () => onRefresh(repo.id),
    onMutateRepo,
    onRunCustomCommand,
    onOpenCommands: onOpenCommands,
    backend,
  });

  const handleOpenFolder = () => void onInvokeLocalRepoAction('open-folder', repo.path).catch(error => onError(error, '打开目录失败'));
  const handleOpenTerminal = () => void onInvokeLocalRepoAction('open-terminal', repo.path).catch(error => onError(error, '打开终端失败'));
  const handleOpenConflicts = () => void onInvokeLocalRepoAction('open-conflicts', repo.path).catch(error => onError(error, '打开冲突工具失败'));
  const handleViewLog = () => void onViewLog(repo.id).catch(error => onError(error, '查看日志失败'));
  const fileDiffLoader = useMemo(
    () => createFileDiffLoader(file => backend.fetchFileDiff({
      repoId: repo.id,
      filePath: file.path,
      status: file.status,
      staged: file.staged,
      untracked: Boolean(file.untracked),
      settings,
      target: { path: repo.path, category: repo.category },
    })),
    // Rule: 周期快照替换仓库对象时，只有稳定请求参数变化才重建差异读取器。
    [backend, repo.id, repo.path, repo.category, settings],
  );
  useEffect(() => () => fileDiffLoader.dispose?.(), [fileDiffLoader]);
  const isConflict = repo.conflicts > 0;

  const mainTabs: { key: MainTab; label: string }[] = [
    { key: 'changes', label: `变更 ${fileSummary.total > 0 ? `(${fileSummary.total})` : ''}` },
    { key: 'history', label: '历史' },
    { key: 'files', label: '文件' },
  ];
  if (repo.dockerFiles) mainTabs.push({ key: 'docker', label: 'Docker' });

  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden', background: C.appBg }}>
      <RepoHeader
        repo={repo}
        worktreeGroup={worktreeGroup}
        fileSummary={fileSummary}
        onOpenMonitor={onOpenMonitor}
        onOpenBackgroundTasks={onOpenBackgroundTasks}
        backgroundTaskCount={backgroundTaskCount}
        onOpenFolder={handleOpenFolder}
        onOpenTerminal={handleOpenTerminal}
        onOpenDiffViewer={() => onOpenDiffViewer({ kind: 'working', repoId: repo.id })}
        onOpenSettings={() => onOpenSettings('git-behavior')}
      />

      {isConflict && <ConflictBanner repo={repo} onOpenConflicts={handleOpenConflicts} onViewLog={handleViewLog} />}

      <div style={{ display: 'flex', gap: 0, borderBottom: `1px solid ${C.border}`, background: C.panel1, flexShrink: 0, padding: '0 14px', overflowX: 'auto' }}>
        {mainTabs.map(tab => (
          <button
            key={tab.key}
            aria-current={mainTab === tab.key ? 'page' : undefined}
            disabled={isChecking}
            onClick={() => {
              if (!isChecking) selectMainTab(tab.key);
            }}
            style={{
              background: 'none',
              border: 'none',
              borderBottom: `2px solid ${mainTab === tab.key ? C.btnPrimary : 'transparent'}`,
              color: mainTab === tab.key ? C.textPrimary : C.textWeak,
              padding: '8px 14px',
              cursor: isChecking ? 'default' : 'pointer',
              fontSize: 12,
              fontWeight: mainTab === tab.key ? 500 : 400,
              transition: 'all 0.1s',
              opacity: isChecking ? 0.65 : 1,
              whiteSpace: 'nowrap',
            }}
          >
            {tab.label}
          </button>
        ))}
        {defaultTerminalVisible && (
          <WorkspaceTerminalTab
            active={mainTab === 'terminal'}
            closable={terminalTabsClosable}
            disabled={isChecking}
            onSelect={() => selectMainTab('terminal')}
            onClose={closeDefaultTerminal}
          />
        )}
        {repoIndependentTerminals.map(tab => (
          <WorkspaceTerminalTab
            key={tab.id}
            active={mainTab === tab.id}
            closable={terminalTabsClosable}
            disabled={isChecking}
            onSelect={() => selectMainTab(tab.id)}
            onClose={() => closeIndependentTerminal(tab.id)}
          />
        ))}
        <button
          type="button"
          aria-label="新建终端"
          title="新建终端"
          disabled={isChecking}
          onClick={openIndependentTerminal}
          style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', alignSelf: 'center', background: 'none', border: 'none', color: C.textSecondary, cursor: isChecking ? 'default' : 'pointer', padding: '5px 7px', opacity: isChecking ? 0.65 : 1 }}
        >
          <Plus size={15} />
        </button>
      </div>

      <div style={{ flex: 1, position: 'relative', overflow: 'hidden' }}>
        {isChecking ? (
          <WorkspaceScanningState />
        ) : (
          <>
            <div
              style={{
                position: 'absolute',
                inset: 0,
                display: 'flex',
                visibility: mainTab === 'changes' ? 'visible' : 'hidden',
                pointerEvents: mainTab === 'changes' ? 'auto' : 'none',
              }}
            >
              <DiffList key={repo.id} files={repo.files} diffLoader={fileDiffLoader} />
              <div style={{ width: 420, flexShrink: 0, display: 'flex', borderLeft: `1px solid ${C.border}` }}>
                <AiCommitPanel
                  topAction={topAction}
                  message={commitMessage}
                  error={aiError}
                  actionGroups={actionGroups}
                  commandSections={commandSections}
                  commandConsole={commandConsole}
                  onMessageChange={setCommitMessage}
                  onClearConsole={clearCommandConsole}
                  onTerminateConsole={terminateCommandConsole}
                />
              </div>
            </div>
            <div
              style={{
                position: 'absolute',
                inset: 0,
                display: 'flex',
                visibility: mainTab === 'history' ? 'visible' : 'hidden',
                pointerEvents: mainTab === 'history' ? 'auto' : 'none',
              }}
            >
              <RepoHistoryTab
                key={repo.id}
                repoId={repo.id}
                historyRevision={repo.historyRevision || 'initial'}
                initialCommits={repo.history}
                initialTotal={repo.historyTotal}
                initialHasMore={repo.historyHasMore}
                settings={settings}
                active={mainTab === 'history'}
                position={historyPositions.current.get(repo.id)}
                onPositionChange={next => { historyPositions.current.set(repo.id, next); }}
                onOpenDiffViewer={detail => onOpenDiffViewer({ kind: 'commit', repoId: repo.id, commitHash: detail.hash, commitDetail: detail })}
              />
            </div>
            <div
              style={{
                position: 'absolute',
                inset: 0,
                display: 'flex',
                visibility: mainTab === 'files' ? 'visible' : 'hidden',
                pointerEvents: mainTab === 'files' ? 'auto' : 'none',
              }}
            >
              {filesEnabled && (
                <Suspense fallback={<div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: C.textWeak, fontSize: 12 }}>正在加载文件浏览器…</div>}>
                  <RepoFilesTab key={repo.id} repo={repo} settings={settings} active={mainTab === 'files'} position={filePositions.current.get(repo.id)} onPositionChange={next => { filePositions.current.set(repo.id, next); }} onFileTreeWidthChange={width => onFileTreeWidthChange(repo.id, width)} onError={onError} />
                </Suspense>
              )}
            </div>
            {dockerEnabled && repo.dockerFiles && (
              <div style={{ position: 'absolute', inset: 0, display: 'flex', visibility: mainTab === 'docker' ? 'visible' : 'hidden', pointerEvents: mainTab === 'docker' ? 'auto' : 'none' }}>
                <Suspense fallback={<p role="status" style={{ margin: 16, color: C.textSecondary, fontSize: 12 }}>正在加载 Docker…</p>}>
                  <RepoDockerTab key={repo.id} repoId={repo.id} repoPath={repo.path} windowActive={windowActive && mainTab === 'docker'} />
                </Suspense>
              </div>
            )}
          </>
        )}
        {terminalEnabled && (
          <Suspense fallback={null}>
            <RepoTerminalTab repoDetails={repoDetails} activeRepoId={repo.id} visible={!isChecking && mainTab === 'terminal'} closedDefaultTerminalRepoIds={closedDefaultTerminalRepoIds} rightClickCopyPaste={settings.terminalOperations.rightClickCopyPaste} onError={onError} />
            {independentTerminals.map(tab => {
              const terminalRepo = repoDetails[tab.repoId];
              return terminalRepo ? <IndependentTerminalTab key={tab.id} repo={terminalRepo} visible={!isChecking && tab.repoId === repo.id && mainTab === tab.id} autoReclaim={autoReclaimIndependentIds.has(tab.id)} rightClickCopyPaste={settings.terminalOperations.rightClickCopyPaste} onError={onError} /> : null;
            })}
          </Suspense>
        )}
      </div>
    </div>
  );
}
