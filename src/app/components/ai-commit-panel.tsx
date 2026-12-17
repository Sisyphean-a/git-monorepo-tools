import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, ChevronDown, ChevronUp, Copy, Settings2 } from 'lucide-react';
import { C } from '../theme';
import type { CommandConsoleState } from '../features/commands/command-console-state';
import { formatCommandTime, resolveCommandConsoleAction } from '../features/commands/repo-command-console';
import { ToolbarBtn } from './workspace-parts';
import type { RepoActionFailure } from '../application/repo-action-error';

export interface PanelAction {
  key: string;
  label: string;
  icon?: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  primary?: boolean;
  accent?: boolean;
  warning?: boolean;
  dimmed?: boolean;
}

export interface PanelActionGroup {
  key: string;
  actions: PanelAction[];
}

export interface PanelCommandSection {
  key: string;
  label: string;
  actions: PanelAction[];
  onManage?: () => void;
}

interface AiCommitPanelProps {
  topAction?: PanelAction;
  message: string;
  error: RepoActionFailure | null;
  actionGroups: PanelActionGroup[];
  commandSections: PanelCommandSection[];
  commandConsole: CommandConsoleState | null;
  onMessageChange: (message: string) => void;
  onClearConsole: () => void;
  onTerminateConsole: () => Promise<void>;
}

function MessageEditor({ message, onMessageChange }: Pick<AiCommitPanelProps, 'message' | 'onMessageChange'>) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ color: C.textSecondary, fontSize: 11, fontWeight: 600 }}>
        提交信息
        {message && <span style={{ color: C.textWeak, fontWeight: 400, marginLeft: 6 }}>(可编辑)</span>}
      </div>
      <textarea
        rows={3}
        value={message}
        onChange={e => onMessageChange(e.target.value)}
        placeholder="输入提交信息…"
        style={{
          width: '100%',
          height: 84,
          background: C.panel2,
          border: `1px solid ${C.border}`,
          borderRadius: 7,
          padding: '10px 12px',
          color: message ? C.textPrimary : C.textWeak,
          fontSize: 12,
          fontFamily: 'JetBrains Mono, monospace',
          outline: 'none',
          resize: 'none',
          boxSizing: 'border-box',
          lineHeight: 1.6,
        }}
        onFocus={e => {
          e.target.style.borderColor = C.btnPrimary;
        }}
        onBlur={e => {
          e.target.style.borderColor = C.border;
        }}
      />
    </div>
  );
}

export function RepoActionError({ error }: { error: RepoActionFailure }) {
  return (
    <section role="alert" aria-label={error.title} style={{ border: `1px solid color-mix(in srgb, ${C.conflict} 38%, transparent)`, borderRadius: 8, padding: 10, background: C.panel2, fontSize: 11, lineHeight: 1.65, overflowWrap: 'anywhere' }}>
      <div style={{ color: C.conflict, fontWeight: 600 }}>{error.title}</div>
      <div style={{ color: C.textSecondary }}>{error.repoName}</div>
      <div style={{ color: C.textWeak, fontFamily: 'JetBrains Mono, monospace' }}>{error.repoPath}</div>
      <div style={{ color: C.textPrimary, marginTop: 6 }}>{error.reason}</div>
      <div style={{ color: C.textSecondary, marginTop: 6 }}>处理建议：{error.suggestion}</div>
      <details open style={{ marginTop: 8 }}>
        <summary style={{ color: C.textSecondary, cursor: 'pointer' }}>原始错误（可选中复制）</summary>
        <pre style={{ color: C.textSecondary, fontFamily: 'JetBrains Mono, monospace', fontSize: 10, whiteSpace: 'pre-wrap', wordBreak: 'break-word', userSelect: 'text', maxHeight: 200, overflow: 'auto', margin: '6px 0 0' }}>{error.detail}</pre>
      </details>
    </section>
  );
}

function ActionCluster({ actionGroups }: Pick<AiCommitPanelProps, 'actionGroups'>) {
  return (
    <div style={{ background: C.panel2, border: `1px solid ${C.border}`, borderRadius: 10, padding: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
      {actionGroups.map(group => (
        <div key={group.key} style={{ display: 'grid', gridTemplateColumns: `repeat(${group.actions.length}, minmax(0, 1fr))`, gap: 8 }}>
          {group.actions.map(action => (
            <ToolbarBtn
              key={action.key}
              label={action.label}
              icon={action.icon}
              onClick={action.onClick}
              disabled={action.disabled}
              primary={action.primary}
              accent={action.accent}
              warning={action.warning}
              dimmed={action.dimmed}
              style={{ width: '100%', justifyContent: 'center', padding: '7px 10px', minWidth: 0 }}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

function CommandSection({ section }: { section: PanelCommandSection }) {
  if (section.actions.length === 0 && !section.onManage) return null;
  return (
    <div style={{ background: C.panel2, border: `1px solid ${C.border}`, borderRadius: 10, padding: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
        <span style={{ color: C.textSecondary, fontSize: 11, fontWeight: 600 }}>{section.label}</span>
        {section.onManage && (
          <button onClick={section.onManage} style={{ background: 'none', border: 'none', color: C.textWeak, cursor: 'pointer', padding: 2, display: 'flex', alignItems: 'center' }}>
            <Settings2 size={12} />
          </button>
        )}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
        {section.actions.map(action => (
          <ToolbarBtn
            key={action.key}
            label={action.label}
            icon={action.icon}
            onClick={action.onClick}
            disabled={action.disabled}
            primary={action.primary}
            accent={action.accent}
            warning={action.warning}
            dimmed={action.dimmed}
            style={{ width: '100%', justifyContent: 'center', padding: '7px 10px', minWidth: 0 }}
          />
        ))}
      </div>
    </div>
  );
}

function CommandConsole({
  commandConsole,
  onClear,
  onTerminate,
}: {
  commandConsole: CommandConsoleState | null;
  onClear: () => void;
  onTerminate: () => Promise<void>;
}) {
  const [expanded, setExpanded] = useState(Boolean(commandConsole));
  const [copied, setCopied] = useState(false);
  const [terminateRequested, setTerminateRequested] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const outputRef = useRef<HTMLPreElement | null>(null);

  useEffect(() => {
    // 切换项目或清空输出后，跟随当前仓库的输出状态：有会话则展开，无会话则收起。
    setExpanded(Boolean(commandConsole));
  }, [commandConsole?.sessionId]);

  useEffect(() => {
    // 切换项目后复位复制反馈，避免新项目的按钮短暂显示对勾。
    setCopied(false);
  }, [commandConsole?.sessionId]);

  useEffect(() => {
    // 命令结束或换会话后复位终止请求，避免下一次运行直接显示“终止中…”。
    setTerminateRequested(false);
  }, [commandConsole?.sessionId, commandConsole?.status]);

  useEffect(() => () => {
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
  }, []);

  useEffect(() => {
    if (!expanded) return;
    const frame = requestAnimationFrame(() => {
      const element = outputRef.current;
      if (element) {
        element.scrollTop = element.scrollHeight;
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [expanded, commandConsole?.sessionId, commandConsole?.output]);

  const handleCopy = () => {
    if (!commandConsole) return;
    const text = [`$ ${commandConsole.command}`, commandConsole.output].filter(Boolean).join('\n')
      + (commandConsole.truncated ? '\n\n[输出过长，仅显示末尾内容]' : '');
    navigator.clipboard.writeText(text)
      .then(() => {
        setCopied(true);
        if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = window.setTimeout(() => setCopied(false), 1500);
      })
      .catch(error => console.error('复制提交信息失败', error));
  };

  const consoleAction = resolveCommandConsoleAction(commandConsole?.status ?? 'success', terminateRequested);
  const handleConsoleAction = () => {
    if (consoleAction.kind !== 'terminate') {
      onClear();
      return;
    }
    setTerminateRequested(true);
    // Failure: 终止失败（例如命令刚好结束）时恢复可重试状态，避免按钮停在“终止中…”。
    void onTerminate().catch(() => setTerminateRequested(false));
  };

  const statusColor = commandConsole?.status === 'failed'
    ? C.deleted
    : commandConsole?.status === 'success'
      ? C.added
      : C.needPull;

  return (
    <div style={{ background: C.panel2, borderTop: `1px solid ${C.border}`, flexShrink: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 12px' }}>
        <button onClick={() => setExpanded(value => !value)} style={{ background: 'none', border: 'none', color: C.textSecondary, cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center', gap: 6 }}>
          {expanded ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
          <span style={{ fontSize: 11, fontWeight: 600 }}>输出</span>
        </button>
        {commandConsole && (
          <>
            <span style={{ width: 7, height: 7, borderRadius: 999, background: statusColor, display: 'inline-block' }} />
            <span style={{ color: C.textWeak, fontSize: 10, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>
              {commandConsole.title}
            </span>
            <span style={{ color: C.textWeak, fontSize: 10, fontVariantNumeric: 'tabular-nums', flexShrink: 0 }}>
              {formatCommandTime(commandConsole.startedAt)}
            </span>
          </>
        )}
        {commandConsole && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginLeft: 'auto' }}>
            <button
              onClick={handleCopy}
              title={copied ? '已复制' : '复制输出'}
              style={{ background: 'none', border: 'none', color: copied ? C.added : C.textWeak, cursor: 'pointer', padding: 2, display: 'flex', alignItems: 'center', transition: 'color 0.15s' }}
            >
              {copied ? <Check size={12} strokeWidth={2.5} /> : <Copy size={12} />}
            </button>
            <button
              onClick={handleConsoleAction}
              disabled={consoleAction.disabled}
              style={{ background: 'none', border: 'none', color: consoleAction.kind === 'terminate' ? C.needPull : C.textWeak, cursor: consoleAction.disabled ? 'default' : 'pointer', padding: 2, display: 'flex', alignItems: 'center', fontSize: 10 }}
            >
              {consoleAction.label}
            </button>
          </div>
        )}
      </div>
      {expanded && (
        <pre
          ref={outputRef}
          style={{
            margin: 0,
            minHeight: 120,
            maxHeight: 220,
            padding: '0 12px 12px',
            overflow: 'auto',
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word',
            color: commandConsole ? C.textSecondary : C.textWeak,
            fontSize: 11,
            lineHeight: 1.65,
            fontFamily: 'JetBrains Mono, monospace',
          }}
        >
          {commandConsole ? `$ ${commandConsole.command}${commandConsole.output ? `\n${commandConsole.output}` : ''}${commandConsole.truncated ? '\n\n[输出过长，仅显示末尾内容]' : ''}` : ''}
        </pre>
      )}
    </div>
  );
}

export function AiCommitPanel({
  topAction,
  message,
  error,
  actionGroups,
  commandSections,
  commandConsole,
  onMessageChange,
  onClearConsole,
  onTerminateConsole,
}: AiCommitPanelProps) {
  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', background: C.appBg, overflow: 'hidden' }}>
      <div style={{ flex: 1, overflowY: 'auto', padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 12 }}>
        {topAction && (
          <ToolbarBtn
            label={topAction.label}
            icon={topAction.icon}
            onClick={topAction.onClick}
            disabled={topAction.disabled}
            primary={topAction.primary}
            accent={topAction.accent}
            warning={topAction.warning}
            dimmed={topAction.dimmed}
            style={{ width: '100%', justifyContent: 'center', padding: '8px 10px' }}
          />
        )}
        <MessageEditor message={message} onMessageChange={onMessageChange} />
        <ActionCluster actionGroups={actionGroups} />
        {error && <RepoActionError error={error} />}
        {commandSections.map(section => <CommandSection key={section.key} section={section} />)}
        <div style={{ flex: 1, minHeight: 0 }} />
      </div>
      <CommandConsole commandConsole={commandConsole} onClear={onClearConsole} onTerminate={onTerminateConsole} />
    </div>
  );
}
