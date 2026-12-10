import type { AppSettings, AppSnapshot, CommitDetail, FileChange, FileDiff, HistoryScope, RepoCommandResult, RepoFileContent, RepoHistoryPage, RepoLog, RepoMutationAction, RepoSnapshotUpdate, RepoTreeEntry, TerminalSessionInfo, WorkspaceBootstrap } from '../domain/types.js';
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

interface SnapshotRequest {
  scanRoots: AppSettings['scanRoots'];
  ignoredRepoPaths: AppSettings['ignoredRepoPaths'];
  concurrency: AppSettings['gitBehavior']['concurrency'];
  pullStrategy: AppSettings['gitBehavior']['pullStrategy'];
  pushStrategy: AppSettings['gitBehavior']['pushStrategy'];
  timeoutSeconds: AppSettings['gitBehavior']['timeoutSeconds'];
  refreshRemotes: boolean;
  proxy: AppSettings['gitBehavior']['proxy'];
  repoPath?: string;
  repoCategory?: string;
  historyScope?: HistoryScope;
  historyRefs?: string[];
}

type WailsSnapshotBinding = (request: SnapshotRequest) => Promise<AppSnapshot>;
type WailsBootstrapBinding = (request: SnapshotRequest) => Promise<WorkspaceBootstrap>;
type WailsRepoActionRequest = {
  fileId?: string;
  filePath?: string;
  message?: string;
  repoPath?: string;
  repoCategory?: string;
};
type WailsRepoCommandRequest = {
  repoPath: string;
  command: string;
  streamId?: string;
  proxy: AppSettings['gitBehavior']['proxy'];
};
type WailsTerminalSessionRequest = {
  repoId: string;
  repoPath: string;
  cols?: number;
  rows?: number;
};
type WailsFileDiffRequest = {
  repoId: string;
  snapshot: SnapshotRequest;
  filePath: string;
  previousPath?: string;
  status: FileDiffRequest['status'];
  staged: boolean;
  untracked: boolean;
  commitHash?: string;
  parentHash?: string;
};

type WailsBindings = {
  GetDockerProject?: DockerBackend['getDockerProject'];
  StartDockerOperation?: DockerBackend['startDockerOperation'];
  GetDockerOperation?: DockerBackend['getDockerOperation'];
  ReadDockerLogs?: DockerBackend['readDockerLogs'];
  ListBackgroundTasks?: BackgroundTaskBackend['listBackgroundTasks'];
  StartBackgroundTask?: BackgroundTaskBackend['startBackgroundTask'];
  StopBackgroundTask?: BackgroundTaskBackend['stopBackgroundTask'];
  ReadBackgroundTaskLog?: BackgroundTaskBackend['readBackgroundTaskLog'];
  ForgetBackgroundTask?: BackgroundTaskBackend['forgetBackgroundTask'];
  GetResourceMonitorState?: () => Promise<import('../domain/resource-monitor.js').ResourceMonitorState>;
  SetReadActivity?: (repoId: string, fileBrowserActive: boolean) => Promise<void>;
  GetWorkspaceBootstrap: WailsBootstrapBinding;
  GetSnapshot: WailsSnapshotBinding;
  RefreshRepo: (repoId: string, request: SnapshotRequest) => Promise<RepoSnapshotUpdate>;
  MutateRepo: (repoId: string, action: string, request: SnapshotRequest, body: WailsRepoActionRequest) => Promise<RepoSnapshotUpdate>;
  RunBatch: (operation: 'pull' | 'push', request: SnapshotRequest) => Promise<BatchResponse>;
  GetRepoLog: (repoId: string, request: SnapshotRequest) => Promise<RepoLog>;
  GetRepoHistory: (repoId: string, request: SnapshotRequest, offset: number, limit: number) => Promise<RepoHistoryPage>;
  GetCommitDetail: (repoId: string, request: SnapshotRequest, hash: string) => Promise<CommitDetail>;
  ListRepoDirectory?: (repoId: string, request: SnapshotRequest, path: string) => Promise<RepoTreeEntry[]>;
  ReadRepoFile?: (repoId: string, request: SnapshotRequest, path: string) => Promise<RepoFileContent>;
  ReadRepoFileIfChanged?: (repoId: string, request: SnapshotRequest, path: string, revision: string) => Promise<RepoFileContent | null>;
  GetWorkingDiffFiles?: (repoId: string, request: SnapshotRequest) => Promise<FileChange[]>;
  GetFileDiff: (request: WailsFileDiffRequest) => Promise<FileDiff>;
  RunRepoCommand: (request: WailsRepoCommandRequest) => Promise<RepoCommandResult>;
  StopRepoCommand: (streamId: string) => Promise<void>;
  EnsureTerminalSession: (request: WailsTerminalSessionRequest) => Promise<TerminalSessionInfo>;
  CreateTerminalSession: (request: WailsTerminalSessionRequest) => Promise<TerminalSessionInfo>;
  RestartTerminalSession: (sessionId: string, cols: number, rows: number) => Promise<TerminalSessionInfo>;
  CloseTerminalSession: (sessionId: string) => Promise<void>;
  RecordTerminalDiagnostic: (event: TerminalDiagnosticEvent) => Promise<void>;
  WriteTerminalInput: (sessionId: string, data: string) => Promise<void>;
  ResizeTerminal: (sessionId: string, cols: number, rows: number) => Promise<void>;
  GenerateCommitMessage: (
    repoId: string,
    request: SnapshotRequest,
    aiCommit: AppSettings['aiCommit'],
  ) => Promise<string>;
  OpenFolder: (path: string) => Promise<void>;
  OpenLocalPath?: (path: string) => Promise<void>;
  RevealInExplorer?: (path: string) => Promise<void>;
  OpenTerminal: (path: string) => Promise<void>;
  OpenConflicts: (path: string) => Promise<void>;
  PickFolder: () => Promise<string>;
  ReadClipboardImagePath?: () => Promise<string>;
  ReadClipboardText?: () => Promise<string>;
};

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

function getWailsBindings(): WailsBindings {
  if (typeof window === 'undefined') {
    throw new Error('当前环境不支持 Wails 绑定');
  }
  const binding = window.go?.main?.App as Partial<WailsBindings> | undefined;
  if (!binding) {
    throw new Error('Wails 绑定不可用');
  }
  if (
    typeof binding.GetWorkspaceBootstrap !== 'function'
    || typeof binding.GetSnapshot !== 'function'
    || typeof binding.RefreshRepo !== 'function'
    || typeof binding.MutateRepo !== 'function'
    || typeof binding.RunBatch !== 'function'
    || typeof binding.GetRepoLog !== 'function'
    || typeof binding.GetRepoHistory !== 'function'
    || typeof binding.GetCommitDetail !== 'function'
    || typeof binding.RunRepoCommand !== 'function'
    || typeof binding.StopRepoCommand !== 'function'
    || typeof binding.EnsureTerminalSession !== 'function'
    || typeof binding.RestartTerminalSession !== 'function'
    || typeof binding.WriteTerminalInput !== 'function'
    || typeof binding.ResizeTerminal !== 'function'
    || typeof binding.GenerateCommitMessage !== 'function'
    || typeof binding.OpenFolder !== 'function'
    || typeof binding.OpenTerminal !== 'function'
    || typeof binding.OpenConflicts !== 'function'
    || typeof binding.PickFolder !== 'function'
  ) {
    throw new Error('Wails 绑定不完整');
  }
  return binding as WailsBindings;
}

export async function fetchResourceMonitorState() {
  const binding = getWailsBindings().GetResourceMonitorState;
  if (typeof binding !== 'function') throw new Error('Wails 资源监控绑定不可用');
  return binding();
}

export async function setReadActivity(repoId: string, fileBrowserActive: boolean) {
  const binding = getWailsBindings().SetReadActivity;
  if (typeof binding !== 'function') {
    throw new Error('Wails 读取资源生命周期绑定不可用');
  }
  return binding(repoId, fileBrowserActive);
}

export async function fetchWorkspaceBootstrap(settings?: AppSettings) {
  return getWailsBindings().GetWorkspaceBootstrap(buildSnapshotRequest(settings));
}

export async function fetchSnapshot(settings?: AppSettings, options?: SnapshotFetchOptions) {
  return getWailsBindings().GetSnapshot(buildSnapshotRequest(settings, options));
}

export async function refreshRepo(
  repoId: string,
  settings?: AppSettings,
  options?: SnapshotFetchOptions,
  target?: RepoRefreshTarget,
) {
  return getWailsBindings().RefreshRepo(repoId, buildSnapshotRequest(settings, options, target));
}

export async function mutateRepo(repoId: string, action: RepoMutationAction, settings?: AppSettings, body?: Record<string, unknown>) {
  const binding = getWailsBindings();
  if (!WAILS_REPO_ACTIONS.has(action)) {
    throw new Error(`未迁移的仓库动作：${action}`);
  }
  return binding.MutateRepo(repoId, action, buildSnapshotRequest(settings), (body ?? {}) as WailsRepoActionRequest);
}

export async function runBatch(operation: 'pull' | 'push', settings?: AppSettings) {
  return getWailsBindings().RunBatch(operation, buildSnapshotRequest(settings));
}

export async function fetchRepoLog(repoId: string, settings: AppSettings) {
  return getWailsBindings().GetRepoLog(repoId, buildSnapshotRequest(settings));
}

export async function fetchRepoHistory({ repoId, offset, limit, settings, scope, refs }: RepoHistoryRequest) {
  const request: SnapshotRequest = {
    ...buildSnapshotRequest(settings),
    historyScope: scope,
    historyRefs: refs,
  };
  return getWailsBindings().GetRepoHistory(repoId, request, offset, limit);
}

export async function fetchCommitDetail({ repoId, hash, settings }: CommitDetailRequest) {
  return getWailsBindings().GetCommitDetail(repoId, buildSnapshotRequest(settings), hash);
}

export async function listRepoDirectory({ repoId, path, settings, target }: RepoFileRequest) {
  const binding = getWailsBindings().ListRepoDirectory;
  if (typeof binding !== 'function') {
    throw new Error('Wails 仓库目录绑定不可用');
  }
  return binding(repoId, buildSnapshotRequest(settings, undefined, target), path);
}

export async function readRepoFile({ repoId, path, settings, target }: RepoFileRequest) {
  const binding = getWailsBindings().ReadRepoFile;
  if (typeof binding !== 'function') {
    throw new Error('Wails 仓库文件绑定不可用');
  }
  return binding(repoId, buildSnapshotRequest(settings, undefined, target), path);
}

export async function readRepoFileIfChanged({ repoId, path, settings, target }: RepoFileRequest, revision: string) {
  const binding = getWailsBindings().ReadRepoFileIfChanged;
  if (typeof binding !== 'function') {
    throw new Error('Wails 仓库文件版本绑定不可用');
  }
  return binding(repoId, buildSnapshotRequest(settings, undefined, target), path, revision);
}

export async function fetchWorkingDiffFiles({ repoId, settings, target }: WorkingDiffFilesRequest) {
  const binding = getWailsBindings().GetWorkingDiffFiles;
  if (typeof binding !== 'function') {
    throw new Error('Wails 工作区差异文件绑定不可用');
  }
  return binding(repoId, buildSnapshotRequest(settings, undefined, target));
}

export async function fetchFileDiff({ repoId, filePath, previousPath, status, staged, untracked, commitHash, parentHash, settings, target }: FileDiffRequest) {
  const binding = getWailsBindings().GetFileDiff;
  if (typeof binding !== 'function') {
    throw new Error('Wails 文件差异绑定不可用');
  }
  return binding({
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
  return getWailsBindings().RunRepoCommand({
    repoPath,
    command,
    streamId,
    proxy: settings?.gitBehavior.proxy ?? buildSnapshotRequest().proxy,
  });
}

// Failure: 命令已结束或 streamId 未知时后端显式报错，界面据此提示而不是假装终止成功。
export async function stopRepoCommand(streamId: string) {
  return getWailsBindings().StopRepoCommand(streamId);
}

export async function ensureTerminalSession({ repoId, repoPath, cols, rows }: TerminalSessionRequest) {
  return getWailsBindings().EnsureTerminalSession({ repoId, repoPath, cols, rows });
}

export async function createTerminalSession({ repoId, repoPath, cols, rows }: TerminalSessionRequest) {
  return getWailsBindings().CreateTerminalSession({ repoId, repoPath, cols, rows });
}

export async function restartTerminalSession(sessionId: string, cols: number, rows: number) {
  return getWailsBindings().RestartTerminalSession(sessionId, cols, rows);
}

export async function closeTerminalSession(sessionId: string) {
  return getWailsBindings().CloseTerminalSession(sessionId);
}

export async function recordTerminalDiagnostic(event: TerminalDiagnosticEvent) {
  const binding = getWailsBindings().RecordTerminalDiagnostic;
  if (typeof binding !== 'function') throw new Error('Wails 终端诊断日志绑定不可用');
  return binding(event);
}

export async function writeTerminalInput(sessionId: string, data: string) {
  return getWailsBindings().WriteTerminalInput(sessionId, data);
}

export async function resizeTerminal(sessionId: string, cols: number, rows: number) {
  return getWailsBindings().ResizeTerminal(sessionId, cols, rows);
}

export async function openLocalPath(path: string) {
  const binding = getWailsBindings().OpenLocalPath;
  if (typeof binding !== 'function') {
    throw new Error('Wails 本地路径打开绑定不可用');
  }
  return binding(path);
}

export async function revealInExplorer(path: string) {
  const binding = getWailsBindings().RevealInExplorer;
  if (typeof binding !== 'function') {
    throw new Error('Wails 资源管理器定位绑定不可用');
  }
  return binding(path);
}

export async function invokeLocalRepoAction(action: LocalRepoAction, path: string) {
  const binding = getWailsBindings();
  if (action === 'open-folder') {
    return binding.OpenFolder(path);
  }
  if (action === 'open-terminal') {
    return binding.OpenTerminal(path);
  }
  return binding.OpenConflicts(path);
}

export async function generateCommitMessage(repoId: string, settings: AppSettings) {
  return getWailsBindings().GenerateCommitMessage(repoId, buildSnapshotRequest(settings), settings.aiCommit);
}

export async function pickFolder() {
  const path = await getWailsBindings().PickFolder();
  return path || null;
}

export async function readClipboardImagePath() {
  const binding = getWailsBindings().ReadClipboardImagePath;
  if (typeof binding !== 'function') {
    throw new Error('Wails 图片剪贴板绑定不可用');
  }
  const path = await binding();
  return path || null;
}

export async function readClipboardText() {
  const binding = getWailsBindings().ReadClipboardText;
  if (typeof binding !== 'function') {
    throw new Error('Wails 文本剪贴板绑定不可用');
  }
  return binding();
}

export async function listBackgroundTasks() {
  const binding = getWailsBindings().ListBackgroundTasks;
  if (!binding) throw new Error('Wails 后台任务列表绑定不可用');
  return binding();
}

export async function startBackgroundTask(request: import('../domain/background-task.js').BackgroundTaskRequest) {
  const binding = getWailsBindings().StartBackgroundTask;
  if (!binding) throw new Error('Wails 后台任务启动绑定不可用');
  return binding(request);
}

export async function stopBackgroundTask(repoId: string, taskId: string) {
  const binding = getWailsBindings().StopBackgroundTask;
  if (!binding) throw new Error('Wails 后台任务停止绑定不可用');
  return binding(repoId, taskId);
}

export async function readBackgroundTaskLog(repoId: string, taskId: string, runId: number, cursor: number) {
  const binding = getWailsBindings().ReadBackgroundTaskLog;
  if (!binding) throw new Error('Wails 后台任务日志绑定不可用');
  return binding(repoId, taskId, runId, cursor);
}

export async function forgetBackgroundTask(repoId: string, taskId: string) {
  const binding = getWailsBindings().ForgetBackgroundTask;
  if (!binding) throw new Error('Wails 后台任务删除绑定不可用');
  return binding(repoId, taskId);
}

function dockerBinding<K extends 'GetDockerProject' | 'StartDockerOperation' | 'GetDockerOperation' | 'ReadDockerLogs'>(key: K): NonNullable<WailsBindings[K]> {
  const binding = getWailsBindings()[key];
  if (!binding) throw new Error('Wails Docker 绑定不可用');
  return binding;
}

export const wailsClient: WorkspaceBackend & RepoInteractionBackend & ResourceMonitorBackend & BackgroundTaskBackend & DockerBackend = {
  getDockerProject: async (...args) => dockerBinding('GetDockerProject')(...args),
  startDockerOperation: async (...args) => dockerBinding('StartDockerOperation')(...args),
  getDockerOperation: async (...args) => dockerBinding('GetDockerOperation')(...args),
  readDockerLogs: async (...args) => dockerBinding('ReadDockerLogs')(...args),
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
