import test from 'node:test';
import assert from 'node:assert/strict';
import {
  closeTerminalSession,
  createTerminalSession,
  ensureTerminalSession,
  fetchCommitDetail,
  fetchResourceMonitorState,
  fetchFileDiff,
  fetchRepoHistory,
  fetchWorkingDiffFiles,
  fetchSnapshot,
  fetchWorkspaceBootstrap,
  generateCommitMessage,
  invokeLocalRepoAction,
  listRepoDirectory,
  openLocalPath,
  mutateRepo,
  readRepoFile,
  readRepoFileIfChanged,
  refreshRepo,
  readClipboardImagePath,
  readClipboardText,
  recordTerminalDiagnostic,
  resizeTerminal,
  restartTerminalSession,
  revealInExplorer,
  runRepoCommand,
  setReadActivity,
  stopRepoCommand,
  writeTerminalInput,
} from './wails-client.js';
import { DEFAULT_SETTINGS } from './settings-store.js';
import type { AppSettings } from '../domain/types.js';

test('terminal diagnostics use the production binding and preserve logging failures', async () => {
  const originalWindow = globalThis.window;
  const event = { event: 'view.leave' as const, sessionId: 'term-a', observedAt: 1, sequence: 1 };
  const received: unknown[] = [];
  let record: ((event: unknown) => Promise<void>) | undefined = async value => { received.push(value); };
  const bindings = new Proxy({}, { get: (_, key) => key === 'RecordTerminalDiagnostic' ? record : async () => undefined });
  globalThis.window = { go: { main: { App: bindings } } } as unknown as Window & typeof globalThis;
  try {
    await recordTerminalDiagnostic(event);
    assert.deepEqual(received, [event]);
    const failure = new Error('log is not writable');
    record = async () => { throw failure; };
    await assert.rejects(recordTerminalDiagnostic(event), error => error === failure);
    record = undefined;
    await assert.rejects(recordTerminalDiagnostic(event), /终端诊断日志绑定不可用/);
  } finally {
    globalThis.window = originalWindow;
  }
});

test('fetchSnapshot can opt into remote refresh after page load', async () => {
  const calls: Array<{ refreshRemotes: boolean; ignoredRepoPaths: string[]; proxyEnabled: boolean; proxyPort: number; timeoutSeconds: number }> = [];
  const originalWindow = globalThis.window;

  const bindings = {
    GetWorkspaceBootstrap: async () => {
      throw new Error('unused');
    },
    GetSnapshot: async (request: { refreshRemotes: boolean; ignoredRepoPaths: string[]; proxy: { enabled: boolean; port: number }; timeoutSeconds: number }) => {
      calls.push({
        refreshRemotes: request.refreshRemotes,
        ignoredRepoPaths: request.ignoredRepoPaths,
        proxyEnabled: request.proxy.enabled,
        proxyPort: request.proxy.port,
        timeoutSeconds: request.timeoutSeconds,
      });
      return {
        scannedAt: '',
        categories: [],
        repos: [],
        repoDetails: {},
        selectedRepoId: '',
        pullResults: [],
      };
    },
    MutateRepo: async () => {
      throw new Error('unused');
    },
    RefreshRepo: async () => {
      throw new Error('unused');
    },
    RunBatch: async () => {
      throw new Error('unused');
    },
    GetRepoLog: async () => {
      throw new Error('unused');
    },
    GetRepoHistory: async () => {
      throw new Error('unused');
    },
    GetCommitDetail: async () => {
      throw new Error('unused');
    },
    RunRepoCommand: async () => {
      throw new Error('unused');
    },
    StopRepoCommand: async () => {
      throw new Error('unused');
    },
    EnsureTerminalSession: async () => {
      throw new Error('unused');
    },
    RestartTerminalSession: async () => {
      throw new Error('unused');
    },
    WriteTerminalInput: async () => {
      throw new Error('unused');
    },
    ResizeTerminal: async () => {
      throw new Error('unused');
    },
    GenerateCommitMessage: async () => {
      throw new Error('unused');
    },
    OpenFolder: async () => {
      throw new Error('unused');
    },
    OpenTerminal: async () => {
      throw new Error('unused');
    },
    OpenConflicts: async () => {
      throw new Error('unused');
    },
    PickFolder: async () => '',
    ReadClipboardImagePath: async () => 'C:\\Users\\tester\\AppData\\Local\\Temp\\pi-clipboard-test.png',
    ReadClipboardText: async () => 'clipboard text',
  };

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { go: { main: { App: bindings } } },
  });

  try {
    await fetchSnapshot();
    await fetchSnapshot(undefined, { refreshRemotes: true });
    await fetchSnapshot({ ...DEFAULT_SETTINGS, ignoredRepoPaths: ['E:/repos/skip'] });
    assert.equal(await readClipboardImagePath(), 'C:\\Users\\tester\\AppData\\Local\\Temp\\pi-clipboard-test.png');
    assert.equal(await readClipboardText(), 'clipboard text');
  } finally {
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: originalWindow,
    });
  }

  assert.deepEqual(calls, [
    { refreshRemotes: false, ignoredRepoPaths: [], proxyEnabled: false, proxyPort: 7897, timeoutSeconds: 60 },
    { refreshRemotes: true, ignoredRepoPaths: [], proxyEnabled: false, proxyPort: 7897, timeoutSeconds: 60 },
    { refreshRemotes: false, ignoredRepoPaths: ['E:/repos/skip'], proxyEnabled: false, proxyPort: 7897, timeoutSeconds: 60 },
  ]);
});

test('fetchWorkspaceBootstrap uses dedicated binding', async () => {
  const calls: boolean[] = [];
  const originalWindow = globalThis.window;

  const bindings = {
    GetWorkspaceBootstrap: async (request: { refreshRemotes: boolean }) => {
      calls.push(request.refreshRemotes);
      return {
        repos: [],
        selectedRepoId: '',
        scannedAt: '',
        categories: [],
      };
    },
    GetSnapshot: async () => {
      throw new Error('unused');
    },
    MutateRepo: async () => {
      throw new Error('unused');
    },
    RefreshRepo: async () => {
      throw new Error('unused');
    },
    RunBatch: async () => {
      throw new Error('unused');
    },
    GetRepoLog: async () => {
      throw new Error('unused');
    },
    GetRepoHistory: async () => {
      throw new Error('unused');
    },
    GetCommitDetail: async () => {
      throw new Error('unused');
    },
    RunRepoCommand: async () => {
      throw new Error('unused');
    },
    StopRepoCommand: async () => {
      throw new Error('unused');
    },
    EnsureTerminalSession: async () => {
      throw new Error('unused');
    },
    RestartTerminalSession: async () => {
      throw new Error('unused');
    },
    WriteTerminalInput: async () => {
      throw new Error('unused');
    },
    ResizeTerminal: async () => {
      throw new Error('unused');
    },
    GenerateCommitMessage: async () => {
      throw new Error('unused');
    },
    OpenFolder: async () => {
      throw new Error('unused');
    },
    OpenTerminal: async () => {
      throw new Error('unused');
    },
    OpenConflicts: async () => {
      throw new Error('unused');
    },
    PickFolder: async () => '',
  };

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { go: { main: { App: bindings } } },
  });

  try {
    await fetchWorkspaceBootstrap();
  } finally {
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: originalWindow,
    });
  }

  assert.deepEqual(calls, [false]);
});

test('invokeLocalRepoAction does not trigger snapshot fetch', async () => {
  const calls: string[] = [];
  const originalWindow = globalThis.window;

  const bindings = {
    GetWorkspaceBootstrap: async () => {
      throw new Error('unused');
    },
    GetSnapshot: async () => {
      calls.push('GetSnapshot');
      throw new Error('should not fetch snapshot');
    },
    MutateRepo: async () => {
      throw new Error('unused');
    },
    RefreshRepo: async () => {
      throw new Error('unused');
    },
    RunBatch: async () => {
      throw new Error('unused');
    },
    GetRepoLog: async () => {
      throw new Error('unused');
    },
    GetRepoHistory: async () => {
      throw new Error('unused');
    },
    GetCommitDetail: async () => {
      throw new Error('unused');
    },
    RunRepoCommand: async () => {
      throw new Error('unused');
    },
    StopRepoCommand: async () => {
      throw new Error('unused');
    },
    EnsureTerminalSession: async () => {
      throw new Error('unused');
    },
    RestartTerminalSession: async () => {
      throw new Error('unused');
    },
    WriteTerminalInput: async () => {
      throw new Error('unused');
    },
    ResizeTerminal: async () => {
      throw new Error('unused');
    },
    GenerateCommitMessage: async () => {
      throw new Error('unused');
    },
    OpenFolder: async (path: string) => {
      calls.push(`OpenFolder:${path}`);
    },
    OpenLocalPath: async (path: string) => {
      calls.push(`OpenLocalPath:${path}`);
    },
    RevealInExplorer: async (path: string) => {
      calls.push(`RevealInExplorer:${path}`);
    },
    OpenTerminal: async (path: string) => {
      calls.push(`OpenTerminal:${path}`);
    },
    OpenConflicts: async (path: string) => {
      calls.push(`OpenConflicts:${path}`);
    },
    PickFolder: async () => '',
  };

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { go: { main: { App: bindings } } },
  });

  try {
    await invokeLocalRepoAction('open-folder', '/repo/a');
    await openLocalPath('C:/repo/report.txt');
    await revealInExplorer('C:/repo/src/main.ts');
    await invokeLocalRepoAction('open-terminal', '/repo/b');
    await invokeLocalRepoAction('open-conflicts', '/repo/c');
  } finally {
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: originalWindow,
    });
  }

  assert.deepEqual(calls, [
    'OpenFolder:/repo/a',
    'OpenLocalPath:C:/repo/report.txt',
    'RevealInExplorer:C:/repo/src/main.ts',
    'OpenTerminal:/repo/b',
    'OpenConflicts:/repo/c',
  ]);
});

test('generateCommitMessage uses dedicated binding', async () => {
  const calls: string[] = [];
  const originalWindow = globalThis.window;

  const bindings = {
    GetWorkspaceBootstrap: async () => {
      throw new Error('unused');
    },
    GetSnapshot: async () => {
      calls.push('GetSnapshot');
      throw new Error('should not fetch snapshot');
    },
    MutateRepo: async () => {
      throw new Error('unused');
    },
    RefreshRepo: async () => {
      throw new Error('unused');
    },
    RunBatch: async () => {
      throw new Error('unused');
    },
    GetRepoLog: async () => {
      throw new Error('unused');
    },
    GetRepoHistory: async () => {
      throw new Error('unused');
    },
    GetCommitDetail: async () => {
      throw new Error('unused');
    },
    RunRepoCommand: async () => {
      throw new Error('unused');
    },
    StopRepoCommand: async () => {
      throw new Error('unused');
    },
    EnsureTerminalSession: async () => {
      throw new Error('unused');
    },
    RestartTerminalSession: async () => {
      throw new Error('unused');
    },
    WriteTerminalInput: async () => {
      throw new Error('unused');
    },
    ResizeTerminal: async () => {
      throw new Error('unused');
    },
    GenerateCommitMessage: async (repoId: string, request: { proxy: AppSettings['gitBehavior']['proxy'] }, ai: AppSettings['aiCommit']) => {
      assert.deepEqual(request.proxy, { enabled: false, host: '127.0.0.1', port: 7897 });
      assert.deepEqual(ai.proxy, { enabled: true, host: 'ai-proxy', port: 8888 });
      calls.push(`GenerateCommitMessage:${repoId}`);
      return 'feat: 统一 AI 提交生成';
    },
    OpenFolder: async () => {
      throw new Error('unused');
    },
    OpenTerminal: async () => {
      throw new Error('unused');
    },
    OpenConflicts: async () => {
      throw new Error('unused');
    },
    PickFolder: async () => '',
  };

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { go: { main: { App: bindings } } },
  });

  try {
    const message = await generateCommitMessage('repo-1', {
      scanRoots: [],
      ignoredRepoPaths: [],
      customCategories: [],
      favoriteRepoIds: [],
      fileTreeWidths: {},
      backgroundTasks: {},
      aiCommit: {
        apiKey: 'sk-test',
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-chat',
        maxDiffChars: 8000,
        stagedOnly: true,
        proxy: { enabled: true, host: 'ai-proxy', port: 8888 },
      },
      gitBehavior: {
        autoScanEnabled: true,
        autoScanIntervalSeconds: 60,
        pullStrategy: 'ff-only',
        pushStrategy: 'upstream-only',
        concurrency: 5,
        timeoutSeconds: 60,
        proxy: {
          enabled: false,
          host: '127.0.0.1',
          port: 7897,
        },
      },
      terminalOperations: { rightClickCopyPaste: false },
      commandCenter: {
        combos: [],
        customCommands: [],
        projectCommands: {},
      },
    });
    assert.equal(message, 'feat: 统一 AI 提交生成');
  } finally {
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: originalWindow,
    });
  }

  assert.deepEqual(calls, ['GenerateCommitMessage:repo-1']);
});

test('mutateRepo accepts discard-all action', async () => {
  const calls: string[] = [];
  const originalWindow = globalThis.window;

  const bindings = {
    GetWorkspaceBootstrap: async () => {
      throw new Error('unused');
    },
    GetSnapshot: async () => {
      throw new Error('unused');
    },
    RefreshRepo: async () => {
      throw new Error('unused');
    },
    MutateRepo: async (_repoId: string, action: string) => {
      calls.push(`MutateRepo:${action}`);
      return {
        repo: {
          id: 'repo-1',
          name: 'repo-1',
          branch: 'main',
          path: '/repo/a',
          remote: 'origin',
          category: '测试',
          modified: 0,
          ahead: 0,
          behind: 0,
          conflicts: 0,
          status: 'clean',
          lastScan: '',
          files: [],
          stagedCount: 0,
          unstagedCount: 0,
          scannedAt: '',
          history: [],
          historyTotal: 0,
          historyHasMore: false,
        },
        scannedAt: '',
      };
    },
    RunBatch: async () => {
      throw new Error('unused');
    },
    GetRepoLog: async () => {
      throw new Error('unused');
    },
    GetRepoHistory: async () => {
      throw new Error('unused');
    },
    GetCommitDetail: async () => {
      throw new Error('unused');
    },
    RunRepoCommand: async () => {
      throw new Error('unused');
    },
    StopRepoCommand: async () => {
      throw new Error('unused');
    },
    EnsureTerminalSession: async () => {
      throw new Error('unused');
    },
    RestartTerminalSession: async () => {
      throw new Error('unused');
    },
    WriteTerminalInput: async () => {
      throw new Error('unused');
    },
    ResizeTerminal: async () => {
      throw new Error('unused');
    },
    GenerateCommitMessage: async () => {
      throw new Error('unused');
    },
    OpenFolder: async () => {
      throw new Error('unused');
    },
    OpenTerminal: async () => {
      throw new Error('unused');
    },
    OpenConflicts: async () => {
      throw new Error('unused');
    },
    PickFolder: async () => '',
  };

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { go: { main: { App: bindings } } },
  });

  try {
    await mutateRepo('repo-1', 'discard-all', undefined, { repoPath: '/repo/a' });
  } finally {
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: originalWindow,
    });
  }

  assert.deepEqual(calls, ['MutateRepo:discard-all']);
});

test('runRepoCommand and stopRepoCommand use dedicated bindings', async () => {
  const calls: Array<{ repoPath: string; command: string; proxyPort: number }> = [];
  const stopped: string[] = [];
  const originalWindow = globalThis.window;

  const bindings = {
    GetWorkspaceBootstrap: async () => {
      throw new Error('unused');
    },
    GetSnapshot: async () => {
      throw new Error('unused');
    },
    MutateRepo: async () => {
      throw new Error('unused');
    },
    RefreshRepo: async () => {
      throw new Error('unused');
    },
    RunBatch: async () => {
      throw new Error('unused');
    },
    GetRepoLog: async () => {
      throw new Error('unused');
    },
    GetRepoHistory: async () => {
      throw new Error('unused');
    },
    GetCommitDetail: async () => {
      throw new Error('unused');
    },
    RunRepoCommand: async ({ repoPath, command, proxy }: {
      repoPath: string;
      command: string;
      proxy: { port: number };
    }) => {
      calls.push({ repoPath, command, proxyPort: proxy.port });
      return {
        repoPath,
        command,
        output: 'build ok',
        exitCode: 0,
        startedAt: 1,
        endedAt: 2,
      };
    },
    StopRepoCommand: async (streamId: string) => {
      stopped.push(streamId);
    },
    EnsureTerminalSession: async () => {
      throw new Error('unused');
    },
    RestartTerminalSession: async () => {
      throw new Error('unused');
    },
    WriteTerminalInput: async () => {
      throw new Error('unused');
    },
    ResizeTerminal: async () => {
      throw new Error('unused');
    },
    GenerateCommitMessage: async () => {
      throw new Error('unused');
    },
    OpenFolder: async () => {
      throw new Error('unused');
    },
    OpenTerminal: async () => {
      throw new Error('unused');
    },
    OpenConflicts: async () => {
      throw new Error('unused');
    },
    PickFolder: async () => '',
  };

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { go: { main: { App: bindings } } },
  });

  try {
    const settings = {
      gitBehavior: {
        proxy: { enabled: true, host: 'proxy.test', port: 2080 },
      },
    } as AppSettings;
    const result = await runRepoCommand({ repoPath: '/repo/a', command: 'wails build', settings });
    assert.equal(result.output, 'build ok');
    assert.equal(result.exitCode, 0);
    await stopRepoCommand('cmd-1');
  } finally {
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: originalWindow,
    });
  }

  assert.deepEqual(calls, [{ repoPath: '/repo/a', command: 'wails build', proxyPort: 2080 }]);
  assert.deepEqual(stopped, ['cmd-1']);
});

test('terminal bindings use dedicated Wails bridge', async () => {
  const calls: string[] = [];
  const originalWindow = globalThis.window;

  const bindings = {
    GetWorkspaceBootstrap: async () => {
      throw new Error('unused');
    },
    GetSnapshot: async () => {
      throw new Error('unused');
    },
    MutateRepo: async () => {
      throw new Error('unused');
    },
    RefreshRepo: async () => {
      throw new Error('unused');
    },
    RunBatch: async () => {
      throw new Error('unused');
    },
    GetRepoLog: async () => {
      throw new Error('unused');
    },
    GetRepoHistory: async () => {
      throw new Error('unused');
    },
    GetCommitDetail: async () => {
      throw new Error('unused');
    },
    RunRepoCommand: async () => {
      throw new Error('unused');
    },
    StopRepoCommand: async () => {
      throw new Error('unused');
    },
    EnsureTerminalSession: async ({ repoId, repoPath, cols, rows }: { repoId: string; repoPath: string; cols?: number; rows?: number }) => {
      calls.push(`EnsureTerminalSession:${repoId}:${repoPath}:${cols}:${rows}`);
      return {
        sessionId: 'term-1',
        repoId,
        repoPath,
        shell: 'pwsh',
        startedAt: 1,
      };
    },
    CreateTerminalSession: async ({ repoId, repoPath, cols, rows }: { repoId: string; repoPath: string; cols?: number; rows?: number }) => {
      calls.push(`CreateTerminalSession:${repoId}:${repoPath}:${cols}:${rows}`);
      return {
        sessionId: 'term-2',
        repoId,
        repoPath,
        shell: 'pwsh',
        startedAt: 2,
      };
    },
    RestartTerminalSession: async (sessionId: string, cols: number, rows: number) => {
      calls.push(`RestartTerminalSession:${sessionId}:${cols}:${rows}`);
      return {
        sessionId: 'term-2',
        repoId: 'repo-1',
        repoPath: '/repo/a',
        shell: 'pwsh',
        startedAt: 2,
      };
    },
    WriteTerminalInput: async (sessionId: string, data: string) => {
      calls.push(`WriteTerminalInput:${sessionId}:${data}`);
    },
    ResizeTerminal: async (sessionId: string, cols: number, rows: number) => {
      calls.push(`ResizeTerminal:${sessionId}:${cols}:${rows}`);
    },
    CloseTerminalSession: async (sessionId: string) => {
      calls.push(`CloseTerminalSession:${sessionId}`);
    },
    GenerateCommitMessage: async () => {
      throw new Error('unused');
    },
    OpenFolder: async () => {
      throw new Error('unused');
    },
    OpenTerminal: async () => {
      throw new Error('unused');
    },
    OpenConflicts: async () => {
      throw new Error('unused');
    },
    PickFolder: async () => '',
  };

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { go: { main: { App: bindings } } },
  });

  try {
    const session = await ensureTerminalSession({ repoId: 'repo-1', repoPath: '/repo/a', cols: 120, rows: 40 });
    assert.equal(session.sessionId, 'term-1');
    const created = await createTerminalSession({ repoId: 'repo-1', repoPath: '/repo/a', cols: 121, rows: 41 });
    assert.equal(created.sessionId, 'term-2');
    const restarted = await restartTerminalSession('term-1', 132, 44);
    assert.equal(restarted.sessionId, 'term-2');
    await writeTerminalInput('term-2', 'git status\r');
    await resizeTerminal('term-2', 140, 50);
    await closeTerminalSession('term-2');
  } finally {
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: originalWindow,
    });
  }

  assert.deepEqual(calls, [
    'EnsureTerminalSession:repo-1:/repo/a:120:40',
    'CreateTerminalSession:repo-1:/repo/a:121:41',
    'RestartTerminalSession:term-1:132:44',
    'WriteTerminalInput:term-2:git status\r',
    'ResizeTerminal:term-2:140:50',
    'CloseTerminalSession:term-2',
  ]);
});

test('refreshRepo uses dedicated binding', async () => {
  const calls: Array<{ repoId: string; repoPath?: string; repoCategory?: string }> = [];
  const originalWindow = globalThis.window;

  const bindings = {
    GetWorkspaceBootstrap: async () => {
      throw new Error('unused');
    },
    GetSnapshot: async () => {
      throw new Error('unused');
    },
    RefreshRepo: async (
      repoId: string,
      request: { repoPath?: string; repoCategory?: string },
    ) => {
      calls.push({
        repoId,
        repoPath: request.repoPath,
        repoCategory: request.repoCategory,
      });
      return {
        repo: {
          id: repoId,
          name: 'repo-1',
          branch: 'main',
          path: '/repo/a',
          remote: 'origin',
          category: '测试',
          modified: 1,
          ahead: 0,
          behind: 0,
          conflicts: 0,
          status: 'changed',
          lastScan: '',
          files: [],
          stagedCount: 0,
          unstagedCount: 1,
          scannedAt: '',
          history: [],
          historyTotal: 0,
          historyHasMore: false,
        },
        scannedAt: 'now',
      };
    },
    MutateRepo: async () => {
      throw new Error('unused');
    },
    RunBatch: async () => {
      throw new Error('unused');
    },
    GetRepoLog: async () => {
      throw new Error('unused');
    },
    GetRepoHistory: async () => {
      throw new Error('unused');
    },
    GetCommitDetail: async () => {
      throw new Error('unused');
    },
    RunRepoCommand: async () => {
      throw new Error('unused');
    },
    StopRepoCommand: async () => {
      throw new Error('unused');
    },
    EnsureTerminalSession: async () => {
      throw new Error('unused');
    },
    RestartTerminalSession: async () => {
      throw new Error('unused');
    },
    WriteTerminalInput: async () => {
      throw new Error('unused');
    },
    ResizeTerminal: async () => {
      throw new Error('unused');
    },
    GenerateCommitMessage: async () => {
      throw new Error('unused');
    },
    OpenFolder: async () => {
      throw new Error('unused');
    },
    OpenTerminal: async () => {
      throw new Error('unused');
    },
    OpenConflicts: async () => {
      throw new Error('unused');
    },
    PickFolder: async () => '',
  };

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { go: { main: { App: bindings } } },
  });

  try {
    const result = await refreshRepo(
      'repo-1',
      undefined,
      undefined,
      { path: '/repo/a', category: '测试' },
    );
    assert.equal(result.repo.id, 'repo-1');
    assert.equal(result.scannedAt, 'now');
  } finally {
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: originalWindow,
    });
  }

  assert.deepEqual(calls, [
    {
      repoId: 'repo-1',
      repoPath: '/repo/a',
      repoCategory: '测试',
    },
  ]);
});

test('history and repository file bindings use dedicated Wails bridge', async () => {
  const calls: string[] = [];
  const originalWindow = globalThis.window;

  const bindings = {
    SetReadActivity: async (repoId: string, active: boolean) => { calls.push(`SetReadActivity:${repoId}:${active}`); },
    GetWorkspaceBootstrap: async () => {
      throw new Error('unused');
    },
    GetSnapshot: async () => {
      throw new Error('unused');
    },
    RefreshRepo: async () => {
      throw new Error('unused');
    },
    MutateRepo: async () => {
      throw new Error('unused');
    },
    RunBatch: async () => {
      throw new Error('unused');
    },
    GetRepoLog: async () => {
      throw new Error('unused');
    },
    GetRepoHistory: async (repoId: string, request: { historyScope?: string; historyRefs?: string[] }, offset: number, limit: number) => {
      calls.push(`GetRepoHistory:${repoId}:${offset}:${limit}:${request.historyScope ?? '-'}:${(request.historyRefs ?? []).join(',') || '-'}`);
      return {
        repoId,
        repoName: 'repo-1',
        path: '/repo/a',
        offset,
        limit,
        total: 51,
        hasMore: true,
        commits: [{
          hash: 'abc',
          shortHash: 'abc',
          author: 'Test User',
          time: '1 hour ago',
          message: 'feat: add history tab',
          additions: 10,
          deletions: 2,
          parents: 1,
          refs: ['main'],
          files: 3,
        }],
      };
    },
    GetCommitDetail: async (repoId: string, _request: unknown, hash: string) => {
      calls.push(`GetCommitDetail:${repoId}:${hash}`);
      return {
        hash,
        shortHash: 'abc',
        author: 'Test User',
        time: '1 hour ago',
        message: 'feat: add history tab',
        additions: 10,
        deletions: 2,
        parents: 1,
        refs: ['main'],
        files: 3,
        body: 'details',
        authorEmail: 'test@example.com',
        committedAt: '2026-07-06T10:00:00+08:00',
        filesChanged: ['src/app/components/repo-history-tab.tsx'],
        changedFiles: [{
          id: 'src/app/components/repo-history-tab.tsx::commit',
          status: 'M',
          path: 'src/app/components/repo-history-tab.tsx',
          additions: 10,
          deletions: 2,
          size: '',
          staged: false,
        }],
      };
    },
    ListRepoDirectory: async (repoId: string, request: { repoPath?: string; repoCategory?: string }, path: string) => {
      calls.push(`ListRepoDirectory:${repoId}:${request.repoPath}:${request.repoCategory}:${path || '.'}`);
      return [{ name: 'src', path: 'src', isDir: true }];
    },
    ReadRepoFile: async (repoId: string, request: { repoPath?: string; repoCategory?: string }, path: string) => {
      calls.push(`ReadRepoFile:${repoId}:${request.repoPath}:${request.repoCategory}:${path}`);
      return { path, content: 'export {};\n', size: 11, revision: '11:100' };
    },
    ReadRepoFileIfChanged: async (repoId: string, request: { repoPath?: string; repoCategory?: string }, path: string, revision: string) => {
      calls.push(`ReadRepoFileIfChanged:${repoId}:${request.repoPath}:${request.repoCategory}:${path}:${revision}`);
      return null;
    },
    GetWorkingDiffFiles: async (repoId: string, request: { repoPath?: string; repoCategory?: string }) => {
      calls.push(`GetWorkingDiffFiles:${repoId}:${request.repoPath}:${request.repoCategory}`);
      return [{
        id: 'src/app/api.ts::unstaged',
        status: 'M',
        path: 'src/app/api.ts',
        additions: 1,
        deletions: 0,
        size: '',
        staged: false,
      }];
    },
    GetFileDiff: async (request: { repoId: string; filePath: string; staged: boolean; previousPath?: string; commitHash?: string; parentHash?: string; snapshot: { repoPath?: string } }) => {
      calls.push(`GetFileDiff:${request.repoId}:${request.filePath}:${request.staged}:${request.snapshot.repoPath}:${request.previousPath ?? '-'}:${request.commitHash ?? 'working'}:${request.parentHash ?? '-'}`);
      return {
        repoId: request.repoId,
        path: request.filePath,
        staged: request.staged,
        content: '@@ -1 +1 @@\n-old\n+new',
      };
    },
    RunRepoCommand: async () => {
      throw new Error('unused');
    },
    StopRepoCommand: async () => {
      throw new Error('unused');
    },
    EnsureTerminalSession: async () => {
      throw new Error('unused');
    },
    RestartTerminalSession: async () => {
      throw new Error('unused');
    },
    WriteTerminalInput: async () => {
      throw new Error('unused');
    },
    ResizeTerminal: async () => {
      throw new Error('unused');
    },
    GenerateCommitMessage: async () => {
      throw new Error('unused');
    },
    OpenFolder: async () => {
      throw new Error('unused');
    },
    OpenTerminal: async () => {
      throw new Error('unused');
    },
    OpenConflicts: async () => {
      throw new Error('unused');
    },
    PickFolder: async () => '',
  };

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { go: { main: { App: bindings } } },
  });

  try {
    Object.defineProperty(bindings, 'GetResourceMonitorState', { configurable: true, value: async () => ({ revision: 42 }) });
    assert.equal((await fetchResourceMonitorState()).revision, 42);
    Object.defineProperty(bindings, 'GetResourceMonitorState', { configurable: true, value: undefined });
    await assert.rejects(fetchResourceMonitorState(), /资源监控绑定不可用/);
    Object.defineProperty(bindings, 'GetResourceMonitorState', { value: async () => { throw new Error('resource query failed'); } });
    await assert.rejects(fetchResourceMonitorState(), /resource query failed/);
    await setReadActivity('repo-1', true);
    await setReadActivity('repo-1', false);
    await setReadActivity('', false);
    const history = await fetchRepoHistory({ repoId: 'repo-1', offset: 50, limit: 50, scope: 'selected', refs: ['refs/heads/main'] });
    assert.equal(history.total, 51);
    assert.equal(history.commits[0]?.hash, 'abc');
    const detail = await fetchCommitDetail({ repoId: 'repo-1', hash: 'abc' });
    assert.equal(detail.authorEmail, 'test@example.com');
    assert.equal(detail.filesChanged[0], 'src/app/components/repo-history-tab.tsx');
    assert.equal(detail.changedFiles[0]?.status, 'M');
    const rootEntries = await listRepoDirectory({
      repoId: 'repo-1',
      path: '',
      target: { path: '/repo/a', category: '测试' },
    });
    assert.deepEqual(rootEntries, [{ name: 'src', path: 'src', isDir: true }]);
    const file = await readRepoFile({
      repoId: 'repo-1',
      path: 'src/app.ts',
      target: { path: '/repo/a', category: '测试' },
    });
    assert.equal(file.content, 'export {};\n');
    assert.equal(await readRepoFileIfChanged({ repoId: 'repo-1', path: 'src/app.ts', target: { path: '/repo/a', category: '测试' } }, file.revision), null);
    const workingFiles = await fetchWorkingDiffFiles({
      repoId: 'repo-1',
      settings: undefined,
      target: { path: '/repo/a', category: '测试' },
    });
    assert.equal(workingFiles[0]?.path, 'src/app/api.ts');
    const diff = await fetchFileDiff({
      repoId: 'repo-1',
      filePath: 'src/app/api.ts',
      status: 'M',
      staged: false,
      untracked: false,
      target: { path: '/repo/a', category: '测试' },
    });
    assert.equal(diff.content, '@@ -1 +1 @@\n-old\n+new');
    const commitDiff = await fetchFileDiff({
      repoId: 'repo-1',
      filePath: 'src/app/api.ts',
      status: 'M',
      staged: false,
      untracked: false,
      previousPath: 'src/app/old-api.ts',
      commitHash: 'abc',
      parentHash: 'parent-commit',
      target: { path: '/repo/a', category: '测试' },
    });
    assert.equal(commitDiff.content, '@@ -1 +1 @@\n-old\n+new');
    Object.defineProperty(bindings, 'SetReadActivity', { configurable: true, value: undefined });
    await assert.rejects(setReadActivity('', false), /读取资源生命周期绑定不可用/);
    Object.defineProperty(bindings, 'SetReadActivity', { value: async () => { throw new Error('release failed'); } });
    await assert.rejects(setReadActivity('', false), /release failed/);
  } finally {
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: originalWindow,
    });
  }

  assert.deepEqual(calls, [
    'SetReadActivity:repo-1:true',
    'SetReadActivity:repo-1:false',
    'SetReadActivity::false',
    'GetRepoHistory:repo-1:50:50:selected:refs/heads/main',
    'GetCommitDetail:repo-1:abc',
    'ListRepoDirectory:repo-1:/repo/a:测试:.',
    'ReadRepoFile:repo-1:/repo/a:测试:src/app.ts',
    'ReadRepoFileIfChanged:repo-1:/repo/a:测试:src/app.ts:11:100',
    'GetWorkingDiffFiles:repo-1:/repo/a:测试',
    'GetFileDiff:repo-1:src/app/api.ts:false:/repo/a:-:working:-',
    'GetFileDiff:repo-1:src/app/api.ts:false:/repo/a:src/app/old-api.ts:abc:parent-commit',
  ]);
});
