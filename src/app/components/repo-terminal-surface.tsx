import { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, RotateCcw } from 'lucide-react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { getTerminalContextMenuAction } from './repo-terminal-shortcuts';
import { useTerminalWorkspace } from '../features/terminal/terminal-workspace';
import { useAppBackend } from '../application/backend-context';
import { TerminalOutputWriter } from '../features/terminal/terminal-output-writer';
import { TerminalCommandTracker } from '../features/terminal/terminal-command-tracker';
import { C, subscribeTheme, terminalTheme } from '../theme';
import type { RepoDetail } from '../domain/types';
import type { TerminalDiagnosticEvent } from '../application/ports';
import {
  handleWindowsTerminalShortcutEvent,
  pasteTerminalClipboard,
  queueTerminalInput,
  type TerminalClipboardPasteSource,
} from './repo-terminal-shortcuts';
import { TerminalInputInspectorModal } from './terminal-input-inspector-modal';
import {
  extractTerminalProtocolCommands,
  TerminalProtocolStateMachine,
  type TerminalProtocolSnapshot,
} from './terminal-protocol-observer';
import { createTerminalLinkProvider } from './terminal-link-provider';
import { scheduleTerminalImeFocusReset } from './terminal-ime-focus';
import { bindTerminalImeInput } from './terminal-ime-input';
import {
  describeTerminalKeyboardEvent,
  describeTerminalInputError,
  describeTerminalShortcutAction,
  appendTraceEntry,
  clipTraceData,
  type TerminalInputTraceEntry,
  type TerminalInputTraceStage,
} from './terminal-input-trace';

type TerminalStatus = 'idle' | 'connecting' | 'running' | 'failed' | 'exited';
type TerminalToast = { id: number; text: string } | null;

interface RepoTerminalSurfaceProps {
  repo: RepoDetail;
  active: boolean;
  rightClickCopyPaste: boolean;
  createIndependentSession?: boolean;
  closeRequested?: boolean;
  retainedByWorkspace?: boolean;
  onContentChange?: (hasContent: boolean) => void;
  onClosed?: (error?: unknown) => void;
}

export function RepoTerminalSurface({
  repo,
  active,
  rightClickCopyPaste,
  createIndependentSession = false,
  closeRequested = false,
  retainedByWorkspace,
  onContentChange,
  onClosed,
}: RepoTerminalSurfaceProps) {
  const backend = useAppBackend();
  const terminalWorkspace = useTerminalWorkspace();
  const frameRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const outputWriterRef = useRef<TerminalOutputWriter | null>(null);
  const terminalPasteDataRef = useRef<((data: string) => void) | null>(null);
  const inputQueueRef = useRef(Promise.resolve());
  const resizeFrameRef = useRef<number | null>(null);
  const imeFocusFrameRef = useRef<number | null>(null);
  const imeInputRef = useRef<ReturnType<typeof bindTerminalImeInput> | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const toastIdRef = useRef(0);
  const inputTraceSequenceRef = useRef(0);
  const inputInspectorOpenRef = useRef(false);
  const protocolStateMachineRef = useRef(new TerminalProtocolStateMachine());
  const commandTrackerRef = useRef(new TerminalCommandTracker());
  const hasContentRef = useRef(false);
  const closeRequestedRef = useRef(false);
  const retentionViewRef = useRef({ active, independent: createIndependentSession, closeRequested, retainedByWorkspace });
  retentionViewRef.current = { active, independent: createIndependentSession, closeRequested, retainedByWorkspace };
  const rightClickCopyPasteRef = useRef(rightClickCopyPaste);

  useEffect(() => {
    rightClickCopyPasteRef.current = rightClickCopyPaste;
  }, [rightClickCopyPaste]);

  const [status, setStatus] = useState<TerminalStatus>('idle');
  const [shellLabel, setShellLabel] = useState('终端');
  const [error, setError] = useState<string | null>(null);
  const [exitCode, setExitCode] = useState<number | null>(null);
  const [toast, setToast] = useState<TerminalToast>(null);
  const [inputTrace, setInputTrace] = useState<readonly TerminalInputTraceEntry[]>([]);
  const [inputInspectorOpen, setInputInspectorOpen] = useState(false);
  const [protocolSnapshot, setProtocolSnapshot] = useState<TerminalProtocolSnapshot>(() => protocolStateMachineRef.current.getSnapshot());

  /**
   * Rule: 只有输入观测弹窗打开时才记录输入正文。
   * Effect: 弹窗关闭时直接丢弃输入记录，不向正式版生命周期日志转发正文。
   */
  const recordInputTrace = useCallback((stage: TerminalInputTraceStage, detail: string, data?: string) => {
    if (!inputInspectorOpenRef.current) return;
    inputTraceSequenceRef.current += 1;
    const entry: TerminalInputTraceEntry = {
      sequence: inputTraceSequenceRef.current,
      time: Date.now(),
      stage,
      detail,
      data: clipTraceData(data),
    };
    setInputTrace(current => appendTraceEntry(current, entry));
  }, []);

  const publishProtocolSnapshotChange = useCallback((changed: boolean) => {
    // 粘贴逻辑始终读取状态机，只有观测弹窗需要同步 React 快照。
    if (changed && inputInspectorOpenRef.current) {
      setProtocolSnapshot(protocolStateMachineRef.current.getSnapshot());
    }
  }, []);

  const resetProtocolStateMachine = useCallback(() => {
    publishProtocolSnapshotChange(protocolStateMachineRef.current.reset());
  }, [publishProtocolSnapshotChange]);

  const observeProtocolOutput = useCallback((chunk: string) => {
    publishProtocolSnapshotChange(protocolStateMachineRef.current.observeOutput(chunk));
  }, [publishProtocolSnapshotChange]);

  const clearInputTrace = useCallback(() => {
    setInputTrace([]);
  }, []);

  const writeTerminalInput = useCallback(async (targetSessionId: string, data: string, source: string) => {
    recordInputTrace('写入终端', source, data);
    try {
      await terminalWorkspace.writeInput(targetSessionId, data);
      recordInputTrace('后端写入完成', `${source}；Wails 写入调用已成功返回`, data);
    } catch (inputError) {
      recordInputTrace('终端写入失败', `${source}；${describeTerminalInputError(inputError)}`, data);
      throw inputError;
    }
  }, [recordInputTrace, terminalWorkspace]);

  const handleTerminalOutput = useCallback((chunk: string) => {
    observeProtocolOutput(chunk);
    if (inputInspectorOpenRef.current) {
      const protocolCommands = extractTerminalProtocolCommands(chunk);
      if (protocolCommands) {
        recordInputTrace('xterm 输出', 'Pi 终端协议输出', protocolCommands);
      }
    }
    outputWriterRef.current?.enqueue(chunk);
  }, [observeProtocolOutput, recordInputTrace]);

  const handleTerminalExit = useCallback((nextExitCode: number) => {
    setStatus(current => current === 'failed' ? 'failed' : 'exited');
    setExitCode(nextExitCode);
    outputWriterRef.current?.enqueue(`\r\n\x1b[90m[process exited ${nextExitCode}]\x1b[0m\r\n`);
  }, []);

  const handleTerminalDeliveryFailure = useCallback((message: string) => {
    setStatus('failed');
    setError(message);
  }, []);

  const [surfaceSession] = useState(() => terminalWorkspace.createSurfaceSession(createIndependentSession, {
    onOutput: handleTerminalOutput,
    onExit: handleTerminalExit,
    onDeliveryFailure: handleTerminalDeliveryFailure,
  }));

  const readRetentionState = useCallback(() => ({
    ...retentionViewRef.current,
    retainedByWorkspace: retentionViewRef.current.retainedByWorkspace ?? null,
    closeStarted: closeRequestedRef.current,
    publishedHasContent: hasContentRef.current,
    ...commandTrackerRef.current.getRetentionState(),
  }), []);

  const reportRetention = useCallback((event: TerminalDiagnosticEvent['event']) => {
    terminalWorkspace.recordDiagnostic({
      event,
      repoId: repo.id,
      sessionId: surfaceSession.getSession()?.sessionId,
      state: terminalWorkspace.getSnapshot()[repo.id] ?? 'idle',
      retention: readRetentionState(),
    });
  }, [readRetentionState, repo.id, surfaceSession, terminalWorkspace]);

  const publishTerminalContent = useCallback(() => {
    const hasContent = commandTrackerRef.current.hasContent;
    if (hasContentRef.current !== hasContent) {
      hasContentRef.current = hasContent;
      onContentChange?.(hasContent);
      reportRetention('content.changed');
    }
  }, [onContentChange, reportRetention]);

  const recordTerminalContent = useCallback((data: string) => {
    // Guarantee: 先记录排队中的输入，避免离开页签时误关尚未写入后端的草稿。
    commandTrackerRef.current.recordWrittenInput(data);
    publishTerminalContent();
  }, [publishTerminalContent]);

  useEffect(() => {
    reportRetention(active ? 'view.enter' : 'view.leave');
  }, [active, reportRetention]);

  useEffect(() => {
    if (!closeRequested || closeRequestedRef.current) {
      return;
    }
    closeRequestedRef.current = true;
    terminalRef.current?.blur();
    if (resizeFrameRef.current !== null) cancelAnimationFrame(resizeFrameRef.current);
    if (imeFocusFrameRef.current !== null) cancelAnimationFrame(imeFocusFrameRef.current);
    resizeFrameRef.current = null;
    imeFocusFrameRef.current = null;
    reportRetention('surface.close.request');
    void surfaceSession.release(true).then(() => {
      reportRetention('surface.close.complete');
      onClosed?.();
    }, closeError => {
      reportRetention('surface.close.failure');
      onClosed?.(closeError);
    });
  }, [closeRequested, onClosed, reportRetention, surfaceSession]);

  const showToast = (text: string) => {
    toastIdRef.current += 1;
    const id = toastIdRef.current;
    setToast({ id, text });
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(current => current?.id === id ? null : current);
      toastTimerRef.current = null;
    }, 1000);
  };

  const resetViewportScroll = () => {
    const viewport = viewportRef.current?.querySelector('.xterm-viewport');
    if (viewport instanceof HTMLDivElement && viewport.scrollLeft !== 0) {
      viewport.scrollLeft = 0;
    }
  };

  const measureTerminalSize = () => {
    const terminal = terminalRef.current;
    const fitAddon = fitAddonRef.current;
    if (!terminal || !fitAddon) {
      return null;
    }
    fitAddon.fit();
    const nextSize = fitAddon.proposeDimensions();
    return {
      cols: nextSize?.cols ?? terminal.cols,
      rows: nextSize?.rows ?? terminal.rows,
    };
  };

  const resetImeFocus = () => {
    const terminal = terminalRef.current;
    if (!terminal) return;
    const initialFocus = document.activeElement;
    imeFocusFrameRef.current = scheduleTerminalImeFocusReset(terminal, {
      request: callback => requestAnimationFrame(callback),
      cancel: handle => cancelAnimationFrame(handle),
    }, imeFocusFrameRef.current, () => {
      return retentionViewRef.current.active && !closeRequestedRef.current &&
        !imeInputRef.current?.pending() &&
        (document.activeElement === initialFocus || document.activeElement === document.body);
    });
  };

  const scheduleResize = () => {
    if (!retentionViewRef.current.active || closeRequestedRef.current) return;
    if (resizeFrameRef.current !== null) {
      cancelAnimationFrame(resizeFrameRef.current);
    }
    resizeFrameRef.current = requestAnimationFrame(() => {
      resizeFrameRef.current = null;
      if (!retentionViewRef.current.active || closeRequestedRef.current) return;
      const fitAddon = fitAddonRef.current;
      const session = surfaceSession.getSession();
      if (!fitAddon) return;
      fitAddon.fit();
      resetViewportScroll();
      const nextSize = fitAddon.proposeDimensions();
      if (session && nextSize) {
        void terminalWorkspace.resize(session.sessionId, nextSize.cols, nextSize.rows)
          .catch(resizeError => setError(resizeError instanceof Error ? resizeError.message : '终端尺寸同步失败'));
      }
      resetImeFocus();
    });
  };

  const openInputInspector = () => {
    inputInspectorOpenRef.current = true;
    setProtocolSnapshot(protocolStateMachineRef.current.getSnapshot());
    setInputInspectorOpen(true);
    recordInputTrace('浏览器事件', '协议与输入观测已开始；接下来按键会由窗口捕获阶段记录');
  };

  const enqueueTerminalInput = (data: string, source: string) => {
    const session = surfaceSession.getSession();
    if (!session) {
      const error = new Error('终端会话尚未就绪');
      recordInputTrace('终端写入失败', `${source}；${error.message}`, data);
      return Promise.reject(error);
    }
    recordTerminalContent(data);
    const write = queueTerminalInput(
      inputQueueRef.current,
      input => writeTerminalInput(session.sessionId, input, source),
      data,
    );
    inputQueueRef.current = write.catch(inputError => {
      setError(inputError instanceof Error ? inputError.message : '终端输入失败');
    });
    return write;
  };

  const startSession = async (resetTerminal: boolean) => {
    const terminal = terminalRef.current;
    const fitAddon = fitAddonRef.current;
    if (!terminal || !fitAddon) return;

    if (resetTerminal) {
      outputWriterRef.current?.reset();
      terminal.reset();
      resetProtocolStateMachine();
    }

    setStatus('connecting');
    setError(null);
    setExitCode(null);
    const nextSize = measureTerminalSize();
    if (!nextSize) return;

    try {
      const session = resetTerminal
        ? await surfaceSession.reopen({
          repoId: repo.id,
          repoPath: repo.path,
          cols: nextSize.cols,
          rows: nextSize.rows,
        })
        : await surfaceSession.start({
          repoId: repo.id,
          repoPath: repo.path,
          cols: nextSize.cols,
          rows: nextSize.rows,
        });
      if (!session) {
        return;
      }
      if (resetTerminal) {
        commandTrackerRef.current.reset();
        publishTerminalContent();
      }
      setShellLabel(session.shell);
      setStatus('running');
      scheduleResize();
    } catch (sessionError) {
      setStatus('failed');
      setError(sessionError instanceof Error ? sessionError.message : '终端启动失败');
    }
  };

  const clearSession = async () => {
    const terminal = terminalRef.current;
    const session = surfaceSession.getSession();
    if (!terminal || !session) return;

    const nextSize = measureTerminalSize();
    if (!nextSize) return;

    reportRetention('clear.request');
    outputWriterRef.current?.reset();
    terminal.reset();
    resetProtocolStateMachine();
    setStatus('connecting');
    setError(null);
    setExitCode(null);

    try {
      const replacement = await surfaceSession.restart(repo.id, nextSize.cols, nextSize.rows);
      if (!replacement) {
        return;
      }
      commandTrackerRef.current.reset();
      publishTerminalContent();
      setShellLabel(replacement.shell);
      setStatus('running');
      reportRetention('clear.complete');
      scheduleResize();
    } catch (sessionError) {
      reportRetention('clear.failure');
      setStatus('failed');
      setError(sessionError instanceof Error ? sessionError.message : '终端重启失败');
    }
  };

  useEffect(() => {
    if (!viewportRef.current || terminalRef.current) return;

    const shortcutPlatform = window.navigator.platform ?? '';

    const copySelection = async (terminal: Terminal) => {
      const selection = terminal.getSelection();
      if (!selection) {
        return false;
      }
      await navigator.clipboard.writeText(selection);
      terminal.clearSelection();
      terminal.focus();
      return true;
    };

    const transformClipboardText = (terminal: Terminal, text: string, usePiLineFeedPaste: boolean) => {
      if (usePiLineFeedPaste) {
        return text.replace(/\r\n?|\n/g, '\n');
      }
      let pasteData = '';
      terminalPasteDataRef.current = data => {
        pasteData += data;
        recordInputTrace('xterm 输出', 'xterm 对剪贴板文本的编码结果', data);
      };
      try {
        terminal.paste(text);
      } finally {
        terminalPasteDataRef.current = null;
      }
      return pasteData;
    };

    const pasteClipboard = (terminal: Terminal, source: TerminalClipboardPasteSource) => {
      const session = surfaceSession.getSession();
      if (!session) {
        return Promise.resolve(false);
      }

      const finishPendingInput = commandTrackerRef.current.retainPendingInput();
      publishTerminalContent();
      const paste = inputQueueRef.current.then(async () => {
        const usePiLineFeedPaste = shortcutPlatform.toLowerCase().startsWith('win')
          && protocolStateMachineRef.current.usesPiLineFeedPaste();
        const pasted = await pasteTerminalClipboard({
          source,
          usePiLineFeedPaste,
          getClipboardImagePath: terminalWorkspace.readClipboardImagePath,
          getClipboardText: terminalWorkspace.readClipboardText,
          transformPastedText: text => transformClipboardText(terminal, text, usePiLineFeedPaste),
          writeInput: data => {
            recordTerminalContent(data);
            return writeTerminalInput(
              session.sessionId,
              data,
              usePiLineFeedPaste
                ? `Pi 换行兼容剪贴板${source === 'keyboard' ? '快捷键' : '右键菜单'}`
                : `剪贴板${source === 'keyboard' ? '快捷键' : '右键菜单'}`,
            );
          },
        });
        if (pasted) {
          terminal.focus();
        }
        return pasted;
      }).finally(() => {
        finishPendingInput();
        publishTerminalContent();
      });
      inputQueueRef.current = paste.then(
        () => undefined,
        pasteError => {
          recordInputTrace(
            '剪贴板读取失败',
            `${source === 'keyboard' ? '快捷键' : '右键菜单'}；${describeTerminalInputError(pasteError)}`,
          );
          console.error('终端粘贴失败', pasteError);
        },
      );
      return paste;
    };

    const pasteAndNotify = (terminal: Terminal, source: TerminalClipboardPasteSource) => {
      void pasteClipboard(terminal, source)
        .then(pasted => {
          if (pasted) {
            showToast('已粘贴');
            return;
          }
          recordInputTrace('剪贴板读取失败', '剪贴板中没有可粘贴的文本或图片');
          showToast('剪贴板为空');
        })
        .catch(() => {
          showToast('粘贴失败');
        });
    };

    const terminal = new Terminal({
      allowTransparency: true,
      cursorBlink: true,
      fontFamily: 'JetBrains Mono, Consolas, monospace',
      fontSize: 12,
      scrollback: 2000,
      scrollOnEraseInDisplay: true,
      theme: terminalTheme(),
    });
    const fitAddon = new FitAddon();
    terminal.loadAddon(fitAddon);
    terminal.open(viewportRef.current);
    resetViewportScroll();
    terminalRef.current = terminal;
    const unsubscribeTheme = subscribeTheme(() => { terminal.options.theme = terminalTheme(); });
    fitAddonRef.current = fitAddon;
    outputWriterRef.current = new TerminalOutputWriter(terminal);
    const linkProviderDisposable = terminal.registerLinkProvider(createTerminalLinkProvider(terminal, {
      openExternalURL: backend.openExternalURL,
      openLocalPath: backend.openLocalPath,
    }, showToast));
    terminal.attachCustomKeyEventHandler(event => {
      const imeOwnsKey = imeInputRef.current?.ownsKeyEvent(event);
      if (inputInspectorOpenRef.current) {
        const detail = `${describeTerminalKeyboardEvent(event)} keyCode=${event.keyCode} charCode=${event.charCode}`;
        recordInputTrace('xterm 键盘事件', imeOwnsKey ? detail + ' 交由组合输入发送' : detail);
      }
      if (imeOwnsKey) return false;
      return handleWindowsTerminalShortcutEvent(event, {
        hasSelection: () => terminal.hasSelection(),
      copySelection: () => {
        void copySelection(terminal)
          .then(copied => {
            if (copied) {
              showToast('已复制');
            }
          })
          .catch(copyError => setError(copyError instanceof Error ? copyError.message : '复制失败'));
      },
        pasteClipboard: () => pasteAndNotify(terminal, 'keyboard'),
        writeInput: data => {
          void enqueueTerminalInput(data, '快捷键规则').catch(() => undefined);
        },
        onShortcutAction: action => recordInputTrace(
          '快捷键处理',
          describeTerminalShortcutAction(action),
          action.type === 'send-input' ? action.input : undefined,
        ),
      }, shortcutPlatform);
    });
    const xtermViewport = viewportRef.current.querySelector('.xterm-viewport');

    const contextMenuHandler = (event: MouseEvent) => {
      const action = getTerminalContextMenuAction(rightClickCopyPasteRef.current, terminal.hasSelection());
      if (action === 'pass-through') return;
      event.preventDefault();
      if (action === 'copy-selection') {
        void copySelection(terminal)
          .then(copied => {
            if (copied) {
              showToast('已复制');
            }
          })
          .catch(copyError => setError(copyError instanceof Error ? copyError.message : '复制失败'));
        return;
      }
      pasteAndNotify(terminal, 'context-menu');
    };
    const scrollGuard = () => resetViewportScroll();
    viewportRef.current.addEventListener('contextmenu', contextMenuHandler);
    xtermViewport?.addEventListener('scroll', scrollGuard, { passive: true });

    const textarea = terminal.textarea;
    if (textarea) imeInputRef.current = bindTerminalImeInput(textarea);
    const handleCompositionStart = () => {
      commandTrackerRef.current.beginComposition();
      publishTerminalContent();
    };
    const handleCompositionEnd = (event: CompositionEvent) => {
      commandTrackerRef.current.endComposition(event.data);
      publishTerminalContent();
    };
    textarea?.addEventListener('compositionstart', handleCompositionStart);
    textarea?.addEventListener('compositionend', handleCompositionEnd);

    const inputDisposable = terminal.onData(data => {
      publishProtocolSnapshotChange(protocolStateMachineRef.current.observeTerminalInput(data));
      const capturePasteData = terminalPasteDataRef.current;
      if (capturePasteData) {
        capturePasteData(data);
        return;
      }
      recordInputTrace('xterm 输出', 'xterm 编码后的输入字符', data);
      void enqueueTerminalInput(data, 'xterm 输出').catch(() => undefined);
    });
    const parsedDisposable = terminal.onWriteParsed(() => {
      publishProtocolSnapshotChange(protocolStateMachineRef.current.observeXtermParsed(terminal.modes));
    });

    return () => {
      void surfaceSession.release(!hasContentRef.current).catch(closeError => onClosed?.(closeError));
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
      if (resizeFrameRef.current !== null) {
        cancelAnimationFrame(resizeFrameRef.current);
        resizeFrameRef.current = null;
      }
      if (imeFocusFrameRef.current !== null) {
        cancelAnimationFrame(imeFocusFrameRef.current);
        imeFocusFrameRef.current = null;
      }
      viewportRef.current?.removeEventListener('contextmenu', contextMenuHandler);
      xtermViewport?.removeEventListener('scroll', scrollGuard);
      imeInputRef.current?.dispose();
      imeInputRef.current = null;
      textarea?.removeEventListener('compositionstart', handleCompositionStart);
      textarea?.removeEventListener('compositionend', handleCompositionEnd);
      inputDisposable.dispose();
      parsedDisposable.dispose();
      linkProviderDisposable.dispose();
      outputWriterRef.current?.dispose();
      outputWriterRef.current = null;
      terminalPasteDataRef.current = null;
      unsubscribeTheme();
      terminal.dispose();
      terminalRef.current = null;
      fitAddonRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!active) return;
    if (!surfaceSession.getSession() && status === 'idle') {
      void startSession(false);
      return;
    }
    if (surfaceSession.getSession()) {
      scheduleResize();
    }
  }, [active, status, repo.id, repo.path]);

  useEffect(() => {
    if (!active || !frameRef.current) return;
    const observer = new ResizeObserver(() => scheduleResize());
    observer.observe(frameRef.current);
    return () => observer.disconnect();
  }, [active]);

  return (
    <div
      ref={frameRef}
      style={{
        position: 'absolute',
        inset: 0,
        display: 'flex',
        flexDirection: 'column',
        visibility: active ? 'visible' : 'hidden',
        pointerEvents: active ? 'auto' : 'none',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '10px 14px', borderBottom: `1px solid ${C.border}`, background: C.panel1, flexShrink: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
          <span style={{ color: C.textPrimary, fontSize: 12, fontWeight: 600 }}>{shellLabel}</span>
          <span style={{ color: C.textWeak, fontSize: 10, fontFamily: 'JetBrains Mono, monospace', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{repo.path}</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
          <button
            type="button"
            onClick={openInputInspector}
            title="查看终端协议与输入观测"
            aria-label="查看终端协议与输入观测"
            style={{ width: 28, height: 28, display: 'grid', placeItems: 'center', background: C.panel2, border: `1px solid ${C.border}`, borderRadius: 4, color: C.textSecondary, cursor: 'pointer' }}
          >
            <Keyboard size={15} />
          </button>
          {status === 'running' && (
            <button
              onClick={() => void clearSession()}
              style={{ display: 'flex', alignItems: 'center', gap: 6, background: C.panel2, border: `1px solid ${C.border}`, color: C.textSecondary, borderRadius: 6, padding: '4px 9px', cursor: 'pointer', fontSize: 11 }}
            >
              <RotateCcw size={12} />
              清空
            </button>
          )}
          {status !== 'running' && (
            <button
              onClick={() => void startSession(true)}
              style={{ background: C.panel2, border: `1px solid ${C.border}`, color: C.textSecondary, borderRadius: 6, padding: '4px 10px', cursor: 'pointer', fontSize: 11 }}
            >
              重新打开
            </button>
          )}
        </div>
      </div>

      <div style={{ flex: 1, minHeight: 0, position: 'relative', background: C.appBg }}>
        <div
          ref={viewportRef}
          className="repo-terminal-viewport"
          style={{ position: 'absolute', top: 10, right: 12, bottom: 10, left: 12, overflow: 'hidden' }}
        />
        {status === 'connecting' && (
          <StatusOverlay text="正在启动终端..." />
        )}
        {status === 'failed' && (
          <StatusOverlay
            text={error ?? '终端启动失败'}
            tone={C.conflict}
          />
        )}
        {status === 'exited' && (
          <StatusOverlay
            text={`终端已退出${exitCode === null ? '' : `（exit ${exitCode}）`}`}
            tone={C.modified}
          />
        )}
        {toast && (
          <StatusOverlay
            text={toast.text}
            tone={C.needPull}
            bottom={14}
          />
        )}
      </div>
      <TerminalInputInspectorModal
        open={inputInspectorOpen}
        terminal={terminalRef.current}
        entries={inputTrace}
        protocol={protocolSnapshot}
        retention={inputInspectorOpen ? JSON.stringify({
          sessionId: surfaceSession.getSession()?.sessionId ?? null,
          workspaceState: terminalWorkspace.getSnapshot()[repo.id] ?? 'idle',
          ...readRetentionState(),
        }, null, 2) : ''}
        onClear={clearInputTrace}
        onClose={() => {
          inputInspectorOpenRef.current = false;
          clearInputTrace();
          setInputInspectorOpen(false);
        }}
        onTrace={recordInputTrace}
        onTerminalViewportChanged={scheduleResize}
      />
    </div>
  );
}

function StatusOverlay({ text, tone, bottom }: { text: string; tone?: string; bottom?: number }) {
  return (
    <div style={{ position: 'absolute', top: bottom === undefined ? 14 : 'auto', bottom: bottom ?? 'auto', right: 14, background: C.panel1, border: `1px solid ${tone ?? C.border}`, color: tone ?? C.textPrimary, borderRadius: 8, padding: '6px 10px', fontSize: 11, backdropFilter: 'blur(8px)' }}>
      {text}
    </div>
  );
}
