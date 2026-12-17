import * as App from '../../../frontend/bindings/git-monorepo-tools/app';
import type { Request as SnapshotRequest } from '../../../frontend/bindings/git-monorepo-tools/snapshot/models';
import type { AppSettings, AppSnapshot, CommitDetail, FileChange, RepoHistoryPage, RepoMutationAction, RepoSnapshotUpdate, RepoTreeEntry, WorkspaceBootstrap } from '../domain/types.js';
import type {
  BatchResponse,
  BackgroundTaskBackend,
  CommitDetailRequest,
  DockerBackend,
  FileDiffRequest,
  LocalRepoAction,
  RepoCommandRequest,
  RepoFileRequest,
  RepoHistoryRequest,
  RepoInteractionBackend,
  ResourceMonitorBackend,
  RepoRefreshTarget,
  WorkingDiffFilesRequest,
  SnapshotFetchOptions,
  TerminalSessionRequest,
  TerminalDiagnosticEvent,
  WorkspaceBackend,
} from '../application/ports.js';

import type { ResourceMonitorState } from '../domain/resource-monitor.js';
import type { BackgroundTaskState } from '../domain/background-task.js';
import type { DockerOperation, DockerProject } from '../domain/docker-project.js';

const WAILS_REPO_ACTIONS = new Set<RepoMutationAction>([
  'stage-all',
  'unstage-all',
  'stage-file',
  'unstage-file',
  'commit',
  'pull',
  'push',
  'discard-all',
]);

function buildSnapshotRequest(
  settings?: AppSettings,
  options?: SnapshotFetchOptions,
  target?: RepoRefreshTarget,
): SnapshotRequest {
  return {
    scanRoots: settings?.scanRoots ?? [],
    ignoredRepoPaths: settings?.ignoredRepoPaths ?? [],
    concurrency: settings?.gitBehavior.concurrency ?? 5,
    pullStrategy: settings?.gitBehavior.pullStrategy ?? 'ff-only',
    pushStrategy: settings?.gitBehavior.pushStrategy ?? 'upstream-only',
    timeoutSeconds: settings?.gitBehavior.timeoutSeconds ?? 60,
    refreshRemotes: options?.refreshRemotes ?? false,
    proxy: settings?.gitBehavior.proxy ?? {
      enabled: false,
      host: '127.0.0.1',
      port: 7897,
    },
    repoPath: target?.path,
    repoCategory: target?.category,
  };
}

// Go 绑定将枚举生成为 string、切片生成为可空数组；仅在桥接边界收窄到业务契约。
export async function fetchResourceMonitorState() {
  return await App.GetResourceMonitorState() as ResourceMonitorState;
}

export async function setReadActivity(repoId: string, fileBrowserActive: boolean) {
  return App.SetReadActivity(repoId, fileBrowserActive);
}

export async function fetchWorkspaceBootstrap(settings?: AppSettings) {
  return await App.GetWorkspaceBootstrap(buildSnapshotRequest(settings)) as WorkspaceBootstrap;
}

export async function fetchSnapshot(settings?: AppSettings, options?: SnapshotFetchOptions) {
  return await App.GetSnapshot(buildSnapshotRequest(settings, options)) as AppSnapshot;
}

export async function refreshRepo(
  repoId: string,
  settings?: AppSettings,
  options?: SnapshotFetchOptions,
  target?: RepoRefreshTarget,
) {
  return await App.RefreshRepo(repoId, buildSnapshotRequest(settings, options, target)) as RepoSnapshotUpdate;
}

export async function testGitConnection(repo: RepoRefreshTarget & { id: string }, settings: AppSettings) {
  return App.TestGitConnection(repo.id, buildSnapshotRequest(settings, undefined, repo));
}

export async function mutateRepo(repoId: string, action: RepoMutationAction, settings?: AppSettings, body?: Record<string, unknown>) {
  if (!WAILS_REPO_ACTIONS.has(action)) {
    throw new Error(`未迁移的仓库动作：${action}`);
  }
  return await App.MutateRepo(repoId, action, buildSnapshotRequest(settings), {
    fileId: '', filePath: '', message: '', repoPath: '', repoCategory: '', ...body,
  }) as RepoSnapshotUpdate;
}

export async function runBatch(operation: 'pull' | 'push', settings?: AppSettings) {
  return await App.RunBatch(operation, buildSnapshotRequest(settings)) as BatchResponse;
}

export async function fetchRepoLog(repoId: string, settings: AppSettings) {
  return App.GetRepoLog(repoId, buildSnapshotRequest(settings));
}

export async function fetchRepoHistory({ repoId, offset, limit, settings, scope, refs }: RepoHistoryRequest) {
  const request: SnapshotRequest = {
    ...buildSnapshotRequest(settings),
    historyScope: scope,
    historyRefs: refs,
  };
  return await App.GetRepoHistory(repoId, request, offset, limit) as RepoHistoryPage;
}

export async function fetchCommitDetail({ repoId, hash, settings }: CommitDetailRequest) {
  return await App.GetCommitDetail(repoId, buildSnapshotRequest(settings), hash) as CommitDetail;
}

export async function listRepoDirectory({ repoId, path, settings, target }: RepoFileRequest) {
  return await App.ListRepoDirectory(repoId, buildSnapshotRequest(settings, undefined, target), path) as RepoTreeEntry[];
}

export async function readRepoFile({ repoId, path, settings, target }: RepoFileRequest) {
  return App.ReadRepoFile(repoId, buildSnapshotRequest(settings, undefined, target), path);
}

export async function readRepoFileIfChanged({ repoId, path, settings, target }: RepoFileRequest, revision: string) {
  return App.ReadRepoFileIfChanged(repoId, buildSnapshotRequest(settings, undefined, target), path, revision);
}

export async function fetchWorkingDiffFiles({ repoId, settings, target }: WorkingDiffFilesRequest) {
  return await App.GetWorkingDiffFiles(repoId, buildSnapshotRequest(settings, undefined, target)) as FileChange[];
}

export async function fetchFileDiff({ repoId, filePath, previousPath, status, staged, untracked, commitHash, parentHash, settings, target }: FileDiffRequest) {
  return App.GetFileDiff({
    repoId,
    snapshot: buildSnapshotRequest(settings, undefined, target),
    filePath,
    previousPath,
    status,
    staged,
    untracked,
    commitHash,
    parentHash,
  });
}

export async function runRepoCommand({ repoPath, command, streamId, settings }: RepoCommandRequest) {
  return App.RunRepoCommand({
    repoPath,
    command,
    streamId,
    proxy: settings?.gitBehavior.proxy ?? buildSnapshotRequest().proxy,
  });
}

// Failure: 命令已结束或 streamId 未知时后端显式报错，界面据此提示而不是假装终止成功。
export async function stopRepoCommand(streamId: string) {
  return App.StopRepoCommand(streamId);
}

export async function ensureTerminalSession({ repoId, repoPath, cols, rows }: TerminalSessionRequest) {
  return App.EnsureTerminalSession({ repoId, repoPath, cols, rows });
}

export async function createTerminalSession({ repoId, repoPath, cols, rows }: TerminalSessionRequest) {
  return App.CreateTerminalSession({ repoId, repoPath, cols, rows });
}

export async function restartTerminalSession(sessionId: string, cols: number, rows: number) {
  return App.RestartTerminalSession(sessionId, cols, rows);
}

export async function closeTerminalSession(sessionId: string) {
  return App.CloseTerminalSession(sessionId);
}

export async function recordTerminalDiagnostic(event: TerminalDiagnosticEvent) {
  return App.RecordTerminalDiagnostic(event);
}

export async function writeTerminalInput(sessionId: string, data: string) {
  return App.WriteTerminalInput(sessionId, data);
}

export async function resizeTerminal(sessionId: string, cols: number, rows: number) {
  return App.ResizeTerminal(sessionId, cols, rows);
}

export async function openLocalPath(path: string) {
  return App.OpenLocalPath(path);
}

export async function revealInExplorer(path: string) {
  return App.RevealInExplorer(path);
}

export async function invokeLocalRepoAction(action: LocalRepoAction, path: string) {
  if (action === 'open-folder') {
    return App.OpenFolder(path);
  }
  if (action === 'open-terminal') {
    return App.OpenTerminal(path);
  }
  return App.OpenConflicts(path);
}

export async function generateCommitMessage(repoId: string, settings: AppSettings) {
  return App.GenerateCommitMessage(repoId, buildSnapshotRequest(settings), settings.aiCommit);
}

export async function pickFolder() {
  const path = await App.PickFolder();
  return path || null;
}

export async function readClipboardImagePath() {
  const path = await App.ReadClipboardImagePath();
  return path || null;
}

export async function readClipboardText() {
  return App.ReadClipboardText();
}

export async function listBackgroundTasks() {
  return await App.ListBackgroundTasks() as BackgroundTaskState[];
}

export async function startBackgroundTask(request: import('../domain/background-task.js').BackgroundTaskRequest) {
  return await App.StartBackgroundTask(request) as BackgroundTaskState;
}

export async function stopBackgroundTask(repoId: string, taskId: string) {
  return App.StopBackgroundTask(repoId, taskId);
}

export async function readBackgroundTaskLog(repoId: string, taskId: string, runId: number, cursor: number) {
  return App.ReadBackgroundTaskLog(repoId, taskId, runId, cursor);
}

export async function forgetBackgroundTask(repoId: string, taskId: string) {
  return App.ForgetBackgroundTask(repoId, taskId);
}

export const wailsClient: WorkspaceBackend & RepoInteractionBackend & ResourceMonitorBackend & BackgroundTaskBackend & DockerBackend = {
  getDockerProject: async (...args) => await App.GetDockerProject(...args) as DockerProject,
  startDockerOperation: async (...args) => await App.StartDockerOperation(...args) as DockerOperation,
  getDockerOperation: async (...args) => await App.GetDockerOperation(...args) as DockerOperation | null,
  readDockerLogs: async (...args) => App.ReadDockerLogs(...args),
  listBackgroundTasks,
  startBackgroundTask,
  stopBackgroundTask,
  readBackgroundTaskLog,
  forgetBackgroundTask,
  fetchResourceMonitorState,
  setReadActivity,
  fetchWorkspaceBootstrap,
  fetchSnapshot,
  refreshRepo,
  mutateRepo,
  runBatch,
  fetchRepoLog,
  fetchRepoHistory,
  fetchCommitDetail,
  listRepoDirectory,
  readRepoFile,
  readRepoFileIfChanged,
  fetchWorkingDiffFiles,
  fetchFileDiff,
  runRepoCommand,
  stopRepoCommand,
  generateCommitMessage,
  ensureTerminalSession,
  createTerminalSession,
  restartTerminalSession,
  closeTerminalSession,
  writeTerminalInput,
  resizeTerminal,
  invokeLocalRepoAction,
  openLocalPath,
  revealInExplorer,
  pickFolder,
};
