import { createContext, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { RepoInteractionBackend, RuntimeBackend, TerminalSessionRequest, TerminalDiagnosticEvent } from '../../application/ports.js';
import type { RepoDetail, TerminalSessionInfo } from '../../domain/types.js';
import { retainExistingRepoIdSet } from './terminal-repo-state.js';

export type RepoTerminalState = 'idle' | 'starting' | 'running' | 'active' | 'exited' | 'failed';
export type WorkspaceMainTab = 'changes' | 'history' | 'files' | 'docker' | 'terminal' | IndependentTerminalTabId;
export type IndependentTerminalTabId = `terminal-${number}`;
export type WorkspaceMainTabsByRepo = Readonly<Record<string, WorkspaceMainTab>>;

export interface IndependentTerminalTab {
  id: IndependentTerminalTabId;
  repoId: string;
}

export type TerminalRuntime = Pick<
  RepoInteractionBackend,
  | 'ensureTerminalSession'
  | 'createTerminalSession'
  | 'restartTerminalSession'
  | 'closeTerminalSession'
  | 'writeTerminalInput'
  | 'resizeTerminal'
> & Pick<RuntimeBackend, 'onEvent' | 'readClipboardImagePath' | 'readClipboardText' | 'recordTerminalDiagnostic'>;

type TerminalStatusSnapshot = Readonly<Record<string, RepoTerminalState>>;
type TerminalOutputHandler = (chunk: string) => void;
type TerminalExitHandler = (exitCode: number) => void;
type TerminalDeliveryFailureHandler = (message: string) => void;

export interface TerminalWorkspaceOptions {
  maxPendingOutputBytes?: number;
}

const DEFAULT_MAX_PENDING_OUTPUT_BYTES = 1024 * 1024;
const textEncoder = new TextEncoder();

type TerminalSessionEntry = {
  repoId: string;
  sessionId: string | null;
  state: RepoTerminalState;
  lastOutputAt: number | null;
};

type TerminalSessionSubscriber = {
  sessionId: string | null;
  onOutput: TerminalOutputHandler;
  onExit: TerminalExitHandler;
  onDeliveryFailure: TerminalDeliveryFailureHandler;
};

export interface TerminalSessionSubscription {
  bindSession(sessionId: string): void;
  dispose(): void;
}

type TerminalSurfaceSessionHandlers = {
  onOutput: TerminalOutputHandler;
  onExit: TerminalExitHandler;
  onDeliveryFailure: TerminalDeliveryFailureHandler;
};

const ACTIVE_WINDOW_MS = 1400;
const TERMINAL_OUTPUT_EVENT = 'repo-terminal-output';
const TERMINAL_EXIT_EVENT = 'repo-terminal-exit';

/**
 * Flow: 拥有会话生命周期与事件分发，调用方只发起请求或订阅。
 * Guarantee: 启动或重启失败先标记所属仓库，再向调用方传播错误。
 */
export class TerminalWorkspace {
  private readonly listeners = new Set<() => void>();
  private readonly entries = new Map<string, TerminalSessionEntry>();
  private readonly pendingEntries = new Map<string, RepoTerminalState>();
  private readonly pendingOutputBySession = new Map<string, string[]>();
  private readonly pendingOutputBytesBySession = new Map<string, number>();
  private readonly pendingExitBySession = new Map<string, number>();
  private readonly pendingDeliveryFailures = new Map<string, string>();
  private readonly discardedSessionIDs = new Set<string>();
  private readonly subscribers = new Set<TerminalSessionSubscriber>();
  private readonly maxPendingOutputBytes: number;
  private snapshot: TerminalStatusSnapshot = {};
  private outputStop: (() => void) | null;
  private exitStop: (() => void) | null;
  private decayTimer: ReturnType<typeof setTimeout> | null = null;
  private diagnosticSequence = 0;

  constructor(
    private readonly runtime: TerminalRuntime,
    options: TerminalWorkspaceOptions = {},
  ) {
    this.maxPendingOutputBytes = Math.max(1024, options.maxPendingOutputBytes ?? DEFAULT_MAX_PENDING_OUTPUT_BYTES);
    this.outputStop = runtime.onEvent(TERMINAL_OUTPUT_EVENT, (payload: unknown) => this.handleOutput(payload));
    this.exitStop = runtime.onEvent(TERMINAL_EXIT_EVENT, (payload: unknown) => this.handleExit(payload));
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = () => this.snapshot;

  recordDiagnostic(event: Omit<TerminalDiagnosticEvent, 'observedAt' | 'sequence'>) {
    // Failure: 日志错误显式报告，但不得阻止实际终端关闭或覆盖原始错误。
    try {
      void this.runtime.recordTerminalDiagnostic({
        ...event,
        observedAt: Date.now(),
        sequence: ++this.diagnosticSequence,
      }).catch(error => console.error('写入终端诊断日志失败', error));
    } catch (error) {
      console.error('写入终端诊断日志失败', error);
    }
  }

  async ensureSession(request: TerminalSessionRequest) {
    return this.startSession(request, this.runtime.ensureTerminalSession);
  }

  async createSession(request: TerminalSessionRequest) {
    return this.startSession(request, this.runtime.createTerminalSession);
  }

  async restartSession(repoId: string, sessionId: string, cols: number, rows: number) {
    this.recordDiagnostic({ event: 'session.restart.request', repoId, sessionId });
    this.markStarting(repoId);
    try {
      const session = await this.runtime.restartTerminalSession(sessionId, cols, rows);
      this.registerSession(session);
      return session;
    } catch (error) {
      this.markFailed(repoId);
      this.recordDiagnostic({ event: 'session.restart.failure', repoId, sessionId });
      throw error;
    }
  }

  async sendToDefaultSession(request: TerminalSessionRequest, data: string) {
    this.markStarting(request.repoId);
    try {
      const session = await this.runtime.ensureTerminalSession(request);
      this.registerSession(session);
      await this.runtime.writeTerminalInput(session.sessionId, data);
      return session;
    } catch (error) {
      this.markFailed(request.repoId);
      throw error;
    }
  }

  async closeSession(sessionId: string) {
    const repoId = this.entries.get(sessionId)?.repoId;
    this.recordDiagnostic({ event: 'session.close.request', repoId, sessionId });
    try {
      await this.runtime.closeTerminalSession(sessionId);
      this.recordDiagnostic({ event: 'session.close.complete', repoId, sessionId });
    } catch (error) {
      this.recordDiagnostic({ event: 'session.close.failure', repoId, sessionId });
      throw error;
    }
  }

  writeInput(sessionId: string, data: string) {
    return this.runtime.writeTerminalInput(sessionId, data);
  }

  resize(sessionId: string, cols: number, rows: number) {
    return this.runtime.resizeTerminal(sessionId, cols, rows);
  }

  readClipboardImagePath = () => this.runtime.readClipboardImagePath();

  readClipboardText = () => this.runtime.readClipboardText();

  createSurfaceSession(
    createIndependentSession: boolean,
    handlers: TerminalSurfaceSessionHandlers,
  ) {
    return new TerminalSurfaceSession(this, createIndependentSession, handlers);
  }

  discardSessionDelivery(sessionId: string) {
    this.discardDeliveryIfUnobserved(sessionId);
  }

  subscribeSession(
    onOutput: TerminalOutputHandler,
    onExit: TerminalExitHandler,
    onDeliveryFailure: TerminalDeliveryFailureHandler = () => {},
  ): TerminalSessionSubscription {
    const subscriber: TerminalSessionSubscriber = { sessionId: null, onOutput, onExit, onDeliveryFailure };
    this.subscribers.add(subscriber);
    return {
      bindSession: sessionId => {
        if (subscriber.sessionId && subscriber.sessionId !== sessionId) {
          this.discardDeliveryIfUnobserved(subscriber.sessionId, subscriber);
        }
        subscriber.sessionId = sessionId || null;
        if (!sessionId) {
          return;
        }

        this.discardedSessionIDs.delete(sessionId);
        const deliveryFailure = this.pendingDeliveryFailures.get(sessionId);
        this.pendingDeliveryFailures.delete(sessionId);
        const pendingOutput = this.pendingOutputBySession.get(sessionId);
        this.pendingOutputBySession.delete(sessionId);
        this.pendingOutputBytesBySession.delete(sessionId);
        const pendingExit = this.pendingExitBySession.get(sessionId);
        this.pendingExitBySession.delete(sessionId);

        if (deliveryFailure) {
          subscriber.onDeliveryFailure(deliveryFailure);
        }
        for (const chunk of pendingOutput ?? []) {
          subscriber.onOutput(chunk);
        }
        if (pendingExit !== undefined) {
          subscriber.onExit(pendingExit);
        }
      },
      dispose: () => {
        this.subscribers.delete(subscriber);
        this.discardDeliveryIfUnobserved(subscriber.sessionId);
      },
    };
  }

  dispose() {
    this.recordDiagnostic({ event: 'workspace.dispose' });
    this.outputStop?.();
    this.exitStop?.();
    this.outputStop = null;
    this.exitStop = null;
    if (this.decayTimer !== null) {
      clearTimeout(this.decayTimer);
      this.decayTimer = null;
    }
    this.listeners.clear();
    this.pendingOutputBySession.clear();
    this.pendingOutputBytesBySession.clear();
    this.pendingExitBySession.clear();
    this.pendingDeliveryFailures.clear();
    this.discardedSessionIDs.clear();
    this.subscribers.clear();
  }

  private async startSession(
    request: TerminalSessionRequest,
    start: (request: TerminalSessionRequest) => Promise<TerminalSessionInfo>,
  ) {
    this.recordDiagnostic({ event: 'session.start.request', repoId: request.repoId });
    this.markStarting(request.repoId);
    try {
      const session = await start(request);
      this.registerSession(session);
      return session;
    } catch (error) {
      this.markFailed(request.repoId);
      this.recordDiagnostic({ event: 'session.start.failure', repoId: request.repoId });
      throw error;
    }
  }

  private registerSession(session: TerminalSessionInfo) {
    if (!session.repoId || !session.sessionId) {
      return;
    }
    this.pendingEntries.delete(session.repoId);
    const current = this.entries.get(session.sessionId);
    this.entries.set(session.sessionId, {
      repoId: session.repoId,
      sessionId: session.sessionId,
      state: current?.state === 'active' ? 'active' : 'running',
      lastOutputAt: current?.lastOutputAt ?? null,
    });
    this.recordDiagnostic({ event: 'session.register', repoId: session.repoId, sessionId: session.sessionId, state: this.entries.get(session.sessionId)?.state });
    this.publishSnapshot();
  }

  private markStarting(repoId: string) {
    this.pendingEntries.set(repoId, 'starting');
    this.publishSnapshot();
  }

  private markFailed(repoId: string) {
    this.pendingEntries.set(repoId, 'failed');
    this.publishSnapshot();
  }

  private handleOutput(payload: unknown) {
    const event = readTerminalEvent(payload);
    if (!event?.sessionId || !event.chunk) {
      return;
    }

    const current = this.entries.get(event.sessionId);
    if (current) {
      const wasActive = current.state === 'active';
      this.entries.set(event.sessionId, {
        repoId: current.repoId,
        sessionId: event.sessionId,
        state: 'active',
        lastOutputAt: Date.now(),
      });
      if (wasActive) {
        this.scheduleDecay();
      } else {
        this.publishSnapshot();
      }
    }

    let delivered = false;
    for (const subscriber of this.subscribers) {
      if (subscriber.sessionId === event.sessionId) {
        delivered = true;
        subscriber.onOutput(event.chunk);
      }
    }
    if (!delivered && !this.discardedSessionIDs.has(event.sessionId)) {
      this.queuePendingOutput(event.sessionId, event.chunk);
    }
  }

  private handleExit(payload: unknown) {
    const event = readTerminalEvent(payload);
    if (!event?.sessionId) {
      return;
    }

    const wasDiscarded = this.discardedSessionIDs.has(event.sessionId);
    const current = this.entries.get(event.sessionId);
    this.recordDiagnostic({ event: 'session.exit', repoId: current?.repoId, sessionId: event.sessionId, state: current?.state });
    if (current) {
      if (wasDiscarded) {
        this.entries.delete(event.sessionId);
      } else {
        this.entries.set(event.sessionId, {
          repoId: current.repoId,
          sessionId: null,
          state: 'exited',
          lastOutputAt: null,
        });
      }
      this.publishSnapshot();
    }

    let delivered = false;
    for (const subscriber of this.subscribers) {
      if (subscriber.sessionId === event.sessionId) {
        delivered = true;
        subscriber.onExit(event.exitCode ?? -1);
      }
    }
    if (!delivered && !wasDiscarded) {
      this.pendingExitBySession.set(event.sessionId, event.exitCode ?? -1);
    }
    this.discardedSessionIDs.delete(event.sessionId);
  }

  /**
   * Failure: 未绑定会话的启动缓存溢出后显式失败，不回放残缺输出。
   */
  private queuePendingOutput(sessionId: string, chunk: string) {
    if (this.pendingDeliveryFailures.has(sessionId)) {
      return;
    }

    const chunkBytes = textEncoder.encode(chunk).byteLength;
    const pendingBytes = this.pendingOutputBytesBySession.get(sessionId) ?? 0;
    if (pendingBytes + chunkBytes > this.maxPendingOutputBytes) {
      this.pendingOutputBySession.delete(sessionId);
      this.pendingOutputBytesBySession.delete(sessionId);
      this.pendingDeliveryFailures.set(
        sessionId,
        `终端在界面绑定前输出超过 ${this.maxPendingOutputBytes} 字节，已停止缓存；请重新打开终端`,
      );
      return;
    }

    const pendingOutput = this.pendingOutputBySession.get(sessionId) ?? [];
    pendingOutput.push(chunk);
    this.pendingOutputBySession.set(sessionId, pendingOutput);
    this.pendingOutputBytesBySession.set(sessionId, pendingBytes + chunkBytes);
  }

  /**
   * Effect: 最后一个表面释放后丢弃未交付数据，并移除已结束的会话记录。
   */
  private discardDeliveryIfUnobserved(sessionId: string | null, except?: TerminalSessionSubscriber) {
    if (!sessionId || [...this.subscribers].some(subscriber => subscriber !== except && subscriber.sessionId === sessionId)) {
      return;
    }
    this.pendingOutputBySession.delete(sessionId);
    this.pendingOutputBytesBySession.delete(sessionId);
    this.pendingExitBySession.delete(sessionId);
    this.pendingDeliveryFailures.delete(sessionId);
    if (this.entries.get(sessionId)?.sessionId === null) {
      this.entries.delete(sessionId);
      this.publishSnapshot();
      return;
    }
    if (this.entries.get(sessionId)?.sessionId === sessionId) {
      this.discardedSessionIDs.add(sessionId);
    }
  }

  private publishSnapshot() {
    const states = new Map<string, RepoTerminalState>();
    for (const entry of this.entries.values()) {
      setRepoState(states, entry.repoId, entry.state);
    }
    for (const [repoId, state] of this.pendingEntries) {
      setRepoState(states, repoId, state);
    }
    this.snapshot = Object.freeze(Object.fromEntries(states));
    this.scheduleDecay();
    this.listeners.forEach(listener => listener());
  }

  private scheduleDecay() {
    if (this.decayTimer !== null) {
      clearTimeout(this.decayTimer);
      this.decayTimer = null;
    }

    const now = Date.now();
    let nextDelay: number | null = null;
    for (const entry of this.entries.values()) {
      if (entry.state !== 'active' || entry.lastOutputAt === null) {
        continue;
      }
      const remaining = ACTIVE_WINDOW_MS - (now - entry.lastOutputAt);
      nextDelay = nextDelay === null ? remaining : Math.min(nextDelay, remaining);
    }
    if (nextDelay === null) {
      return;
    }
    this.decayTimer = setTimeout(() => this.settleActiveStates(), Math.max(nextDelay, 40));
  }

  private settleActiveStates() {
    const now = Date.now();
    let changed = false;
    for (const [sessionId, entry] of this.entries) {
      if (entry.state !== 'active' || entry.lastOutputAt === null || now - entry.lastOutputAt < ACTIVE_WINDOW_MS) {
        continue;
      }
      this.entries.set(sessionId, {
        repoId: entry.repoId,
        sessionId: entry.sessionId,
        state: 'running',
        lastOutputAt: null,
      });
      changed = true;
    }
    if (changed) {
      this.publishSnapshot();
      return;
    }
    this.scheduleDecay();
  }
}

export class TerminalSurfaceSession {
  private session: TerminalSessionInfo | null = null;
  private subscription: TerminalSessionSubscription | null = null;
  private released = false;
  private closeSessionAfterRelease = false;
  private readonly pendingSessionOperations = new Set<Promise<TerminalSessionInfo | null>>();

  constructor(
    private readonly workspace: TerminalWorkspace,
    private readonly independent: boolean,
    private readonly handlers: TerminalSurfaceSessionHandlers,
  ) {}

  getSession() {
    return this.session;
  }

  /**
   * Flow: 重新打开优先重启已知会话；重启失败恢复旧事件交付，下次用户操作再创建新会话。
   */
  async reopen(request: TerminalSessionRequest) {
    const current = this.session;
    if (!current) {
      return this.start(request);
    }
    if (request.cols === undefined || request.rows === undefined) {
      throw new Error('重新打开终端需要尺寸');
    }
    try {
      return await this.restart(request.repoId, request.cols, request.rows);
    } catch (error) {
      this.session = null;
      throw error;
    }
  }

  /**
   * Flow: 表面会话拥有事件绑定，启动期间的输出仍按工作区规则回放。
   */
  async start(request: TerminalSessionRequest) {
    return this.trackSessionOperation(async () => {
      this.ensureSubscription();
      const session = await (this.independent
        ? this.workspace.createSession(request)
        : this.workspace.ensureSession(request));
      return this.acceptSession(session);
    });
  }

  async restart(repoId: string, cols: number, rows: number) {
    const current = this.session;
    if (!current) {
      return null;
    }

    return this.trackSessionOperation(async () => {
      this.ensureSubscription();
      this.subscription?.bindSession('');
      // Rule: 重启请求拥有旧会话的替换；释放时只等待替换收尾，不重复关闭旧会话。
      this.session = null;
      let session: TerminalSessionInfo;
      try {
        session = await this.workspace.restartSession(repoId, current.sessionId, cols, rows);
      } catch (error) {
        if (!this.released) {
          this.session = current;
          this.subscription?.bindSession(current.sessionId);
        } else if (this.independent || this.closeSessionAfterRelease) {
          try {
            await this.workspace.closeSession(current.sessionId);
          } catch (closeError) {
            const reasons = [error, closeError].map(reason => reason instanceof Error ? reason.message : typeof reason === 'string' ? reason : JSON.stringify(reason));
            throw new Error(`${reasons[0]}；回收旧终端失败：${reasons[1]}`);
          }
        }
        throw error;
      }
      return this.acceptSession(session);
    });
  }

  private async trackSessionOperation(operation: () => Promise<TerminalSessionInfo | null>) {
    const pending = operation();
    this.pendingSessionOperations.add(pending);
    try {
      return await pending;
    } finally {
      this.pendingSessionOperations.delete(pending);
    }
  }

  async release(closeSession = false) {
    const diagnostic = { repoId: this.session?.repoId, sessionId: this.session?.sessionId, closeSession, independent: this.independent };
    this.workspace.recordDiagnostic({ event: 'session.release.request', ...diagnostic });
    this.released = true;
    this.closeSessionAfterRelease ||= closeSession;
    const session = this.session;
    this.session = null;
    this.subscription?.dispose();
    this.subscription = null;
    const pending: Promise<unknown>[] = [...this.pendingSessionOperations];
    if (session && (this.independent || closeSession)) {
      pending.push(this.workspace.closeSession(session.sessionId));
    }
    // Guarantee: 等待迟到的创建或重启完成回收，快速返回不得复用即将被关闭的会话。
    const results = await Promise.allSettled(pending);
    const failure = results.find(result => result.status === 'rejected');
    if (failure?.status === 'rejected') {
      this.workspace.recordDiagnostic({ event: 'session.release.failure', ...diagnostic });
      throw failure.reason;
    }
    this.workspace.recordDiagnostic({ event: 'session.release.complete', ...diagnostic });
  }

  private ensureSubscription() {
    if (this.subscription) {
      return;
    }
    this.subscription = this.workspace.subscribeSession(
      chunk => this.handlers.onOutput(chunk),
      exitCode => {
        this.session = null;
        this.handlers.onExit(exitCode);
      },
      message => this.handlers.onDeliveryFailure(message),
    );
  }

  private async acceptSession(session: TerminalSessionInfo) {
    if (this.released) {
      this.subscription?.dispose();
      this.subscription = null;
      this.workspace.discardSessionDelivery(session.sessionId);
      if (this.independent || this.closeSessionAfterRelease) {
        await this.workspace.closeSession(session.sessionId);
      }
      return null;
    }
    this.session = session;
    this.subscription?.bindSession(session.sessionId);
    return session;
  }
}

const TerminalWorkspaceContext = createContext<TerminalWorkspace | null>(null);

export function TerminalWorkspaceProvider({ runtime, children }: { runtime: TerminalRuntime; children: ReactNode }) {
  const workspace = useMemo(() => new TerminalWorkspace(runtime), [runtime]);
  useEffect(() => () => workspace.dispose(), [workspace]);
  return <TerminalWorkspaceContext.Provider value={workspace}>{children}</TerminalWorkspaceContext.Provider>;
}

export function useTerminalWorkspace() {
  const workspace = useContext(TerminalWorkspaceContext);
  if (!workspace) {
    throw new Error('TerminalWorkspaceProvider 缺失');
  }
  return workspace;
}

export function useRepoTerminalStatuses() {
  const workspace = useTerminalWorkspace();
  return useSyncExternalStore(workspace.subscribe, workspace.getSnapshot, workspace.getSnapshot);
}

export function useTerminalWorkspaceTabs(repoDetails: Record<string, RepoDetail>, selectedRepoId: string) {
  const repoIds = Object.keys(repoDetails);
  const activeRepoId = repoDetails[selectedRepoId] ? selectedRepoId : (repoIds[0] ?? '');
  const [mainTabsByRepo, setMainTabsByRepo] = useState<WorkspaceMainTabsByRepo>({});
  const [terminalEnabled, setTerminalEnabled] = useState(false);
  const [independentTerminals, setIndependentTerminals] = useState<IndependentTerminalTab[]>([]);
  const [closedDefaultTerminalRepoIds, setClosedDefaultTerminalRepoIds] = useState<ReadonlySet<string>>(() => new Set());
  const terminalSequence = useRef(1);
  const mainTab = resolveMainTabForRepo(mainTabsByRepo, activeRepoId, independentTerminals);
  const defaultTerminalVisible = !closedDefaultTerminalRepoIds.has(activeRepoId);
  const repoIndependentTerminals = getIndependentTerminalsForRepo(independentTerminals, activeRepoId);
  const terminalTabIds = getTerminalTabIds(defaultTerminalVisible, repoIndependentTerminals);
  const autoReclaimIndependentIds = useMemo(() => {
    const byRepo = new Map<string, IndependentTerminalTabId | null>();
    for (const tab of independentTerminals) {
      if (closedDefaultTerminalRepoIds.has(tab.repoId)) {
        byRepo.set(tab.repoId, byRepo.has(tab.repoId) ? null : tab.id);
      }
    }
    return new Set([...byRepo.values()].filter(id => id !== null));
  }, [closedDefaultTerminalRepoIds, independentTerminals]);

  useEffect(() => {
    if (mainTab === 'terminal' || independentTerminals.some(tab => tab.id === mainTab)) {
      setTerminalEnabled(true);
    }
  }, [mainTab, independentTerminals]);

  useEffect(() => {
    setIndependentTerminals(current => {
      const next = current.filter(tab => Boolean(repoDetails[tab.repoId]));
      return next.length === current.length ? current : next;
    });
    // Rule: 仓库消失时不保留“默认终端已关闭”，仓库重新出现后从默认终端恢复，避免该仓库没有终端 tab。
    setClosedDefaultTerminalRepoIds(current => retainExistingRepoIdSet(current, repoDetails));
  }, [repoDetails]);

  const selectMainTab = (tab: WorkspaceMainTab) => {
    setMainTabsByRepo(current => selectMainTabForRepo(current, activeRepoId, tab));
  };

  const openIndependentTerminal = () => {
    const id = `terminal-${++terminalSequence.current}` as IndependentTerminalTabId;
    setIndependentTerminals(current => [...current, { id, repoId: activeRepoId }]);
    setMainTabsByRepo(current => selectMainTabForRepo(current, activeRepoId, id));
  };

  /**
   * Guarantee: 每个仓库至少保留一个终端 tab，唯一剩余的终端不提供关闭入口，也不接受关闭请求。
   */
  const closeDefaultTerminal = () => {
    if (terminalTabIds.length <= 1) {
      return;
    }
    setClosedDefaultTerminalRepoIds(current => new Set(current).add(activeRepoId));
    setMainTabsByRepo(current => resolveTerminalSelectionAfterClose(current, activeRepoId, 'terminal', terminalTabIds));
  };

  /**
   * Guarantee: 独立终端与固定终端共用“每个仓库至少保留一个终端 tab”的约束，唯一剩余的终端不接受关闭请求。
   */
  const closeIndependentTerminal = (id: IndependentTerminalTabId) => {
    const terminal = independentTerminals.find(tab => tab.id === id);
    if (!terminal) {
      return;
    }
    const visibleTerminalTabs = getTerminalTabIds(
      !closedDefaultTerminalRepoIds.has(terminal.repoId),
      getIndependentTerminalsForRepo(independentTerminals, terminal.repoId),
    );
    if (visibleTerminalTabs.length <= 1) {
      return;
    }
    setIndependentTerminals(current => current.filter(tab => tab.id !== id));
    setMainTabsByRepo(current => resolveTerminalSelectionAfterClose(current, terminal.repoId, id, visibleTerminalTabs));
  };

  return {
    activeRepoId,
    mainTab,
    terminalEnabled,
    independentTerminals,
    repoIndependentTerminals,
    defaultTerminalVisible,
    terminalTabsClosable: terminalTabIds.length > 1,
    autoReclaimIndependentIds,
    closedDefaultTerminalRepoIds,
    selectMainTab,
    openIndependentTerminal,
    closeDefaultTerminal,
    closeIndependentTerminal,
  };
}

export function useIndependentTerminalSurface(visible: boolean, autoReclaim: boolean) {
  const [phase, setPhase] = useState<'idle' | 'open' | 'closing'>(visible ? 'open' : 'idle');
  const [hasContent, setHasContent] = useState(false);

  useEffect(() => {
    if (phase === 'idle' && visible) setPhase('open');
    if (phase === 'open' && !visible && autoReclaim && !hasContent) setPhase('closing');
  }, [phase, visible, autoReclaim, hasContent]);

  // Guarantee: 回收期间保留旧表面直至真正关闭；快速切回时也不提前启动新会话。
  const onClosed = () => {
    setHasContent(false);
    setPhase('idle');
  };
  return { mounted: phase !== 'idle', closeRequested: phase === 'closing', hasContent, setHasContent, onClosed };
}

export function getIndependentTerminalsForRepo(
  terminals: readonly IndependentTerminalTab[],
  repoId: string,
): IndependentTerminalTab[] {
  return terminals.filter(terminal => terminal.repoId === repoId);
}

/**
 * Flow: 终端 tab 栏按“固定终端在前、独立终端按创建顺序在后”排列，关闭入口只取决于可见终端数量。
 */
export function getTerminalTabIds(
  defaultTerminalVisible: boolean,
  terminals: readonly IndependentTerminalTab[],
): WorkspaceMainTab[] {
  const independentIds: WorkspaceMainTab[] = terminals.map(terminal => terminal.id);
  return defaultTerminalVisible ? ['terminal', ...independentIds] : independentIds;
}

/**
 * Rule: 关闭活动终端后激活左侧最近的终端，最左侧时改取右侧；与 VS Code 关闭页签一致。
 */
export function resolveNeighborTerminalTab(
  terminalTabIds: readonly WorkspaceMainTab[],
  closedTabId: WorkspaceMainTab,
): WorkspaceMainTab | null {
  const index = terminalTabIds.indexOf(closedTabId);
  if (index < 0) {
    return null;
  }
  return terminalTabIds[index - 1] ?? terminalTabIds[index + 1] ?? null;
}

/**
 * Rule: 只有被关闭的 tab 正在显示时才切换选择，未显示的 tab 关闭不改变当前页签。
 */
export function resolveTerminalSelectionAfterClose(
  mainTabsByRepo: WorkspaceMainTabsByRepo,
  repoId: string,
  closedTabId: WorkspaceMainTab,
  terminalTabIds: readonly WorkspaceMainTab[],
): WorkspaceMainTabsByRepo {
  if (mainTabsByRepo[repoId] !== closedTabId) {
    return mainTabsByRepo;
  }
  const neighbor = resolveNeighborTerminalTab(terminalTabIds, closedTabId);
  return neighbor ? selectMainTabForRepo(mainTabsByRepo, repoId, neighbor) : mainTabsByRepo;
}

export function resolveMainTabForRepo(
  mainTabsByRepo: WorkspaceMainTabsByRepo,
  repoId: string,
  terminals: readonly IndependentTerminalTab[],
): WorkspaceMainTab {
  const mainTab = mainTabsByRepo[repoId] ?? 'changes';
  if (!mainTab.startsWith('terminal-')) {
    return mainTab;
  }
  const terminal = terminals.find(item => item.id === mainTab);
  if (!terminal) {
    return 'changes';
  }
  return terminal.repoId === repoId ? mainTab : 'terminal';
}

export function selectMainTabForRepo(
  mainTabsByRepo: WorkspaceMainTabsByRepo,
  repoId: string,
  mainTab: WorkspaceMainTab,
): WorkspaceMainTabsByRepo {
  if (mainTabsByRepo[repoId] === mainTab) {
    return mainTabsByRepo;
  }
  return { ...mainTabsByRepo, [repoId]: mainTab };
}

function readTerminalEvent(payload: unknown) {
  if (!payload || typeof payload !== 'object') {
    return null;
  }
  const value = payload as Record<string, unknown>;
  const sessionId = typeof value.sessionId === 'string' ? value.sessionId : null;
  if (!sessionId) {
    return null;
  }
  return {
    sessionId,
    chunk: typeof value.chunk === 'string' ? value.chunk : '',
    exitCode: typeof value.exitCode === 'number' ? value.exitCode : undefined,
  };
}

function setRepoState(states: Map<string, RepoTerminalState>, repoId: string, next: RepoTerminalState) {
  const current = states.get(repoId);
  if (!current || terminalStatePriority(next) > terminalStatePriority(current)) {
    states.set(repoId, next);
  }
}

function terminalStatePriority(state: RepoTerminalState) {
  switch (state) {
    case 'active': return 6;
    case 'starting': return 5;
    case 'running': return 4;
    case 'failed': return 3;
    case 'exited': return 2;
    case 'idle': return 1;
  }
}
