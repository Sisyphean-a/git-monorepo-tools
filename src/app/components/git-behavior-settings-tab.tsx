import { C } from '../theme';
import { useState, type Dispatch, type SetStateAction } from 'react';
import type { AppSettings, Repo } from '../domain/types';
import { FormRow, Input, Select, Toggle } from './settings-modal-shared';

interface GitBehaviorSettingsTabProps {
  repos?: Repo[];
  testGitConnection?: (repo: Repo, settings: AppSettings) => Promise<string>;
  draft: AppSettings;
  setDraft: Dispatch<SetStateAction<AppSettings>>;
}

export function GitBehaviorSettingsTab({ draft, setDraft, repos = [], testGitConnection }: GitBehaviorSettingsTabProps) {
  const gitBehavior = draft.gitBehavior;
  const { proxy } = gitBehavior;
  const [repoId, setRepoId] = useState('');
  const repo = repos.find(item => item.id === repoId) ?? repos[0];
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<{ key: string; message: string }>();
  const key = JSON.stringify([repo?.id, proxy, gitBehavior.timeoutSeconds]);
  async function checkConnection() {
    if (!repo || !testGitConnection) return;
    setTesting(true);
    setResult(undefined);
    try {
      setResult({ key, message: await testGitConnection(repo, draft) });
    } catch (error) {
      setResult({ key, message: error instanceof Error ? error.message : String(error) });
    } finally {
      setTesting(false);
    }
  }

  return (
    <div>
      <FormRow label="自动扫描">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <div>
            <div style={{ color: C.textSecondary, fontSize: 12, fontWeight: 500 }}>启用自动扫描</div>
            <div style={{ color: C.textWeak, fontSize: 11 }}>按间隔刷新真实仓库状态</div>
          </div>
          <Toggle checked={gitBehavior.autoScanEnabled} onChange={() => setDraft(current => ({ ...current, gitBehavior: { ...current.gitBehavior, autoScanEnabled: !current.gitBehavior.autoScanEnabled } }))} />
        </div>
      </FormRow>
      <FormRow label="自动扫描间隔">
        <Select
          value={String(gitBehavior.autoScanIntervalSeconds)}
          onChange={value => setDraft(current => ({ ...current, gitBehavior: { ...current.gitBehavior, autoScanIntervalSeconds: Number(value) } }))}
          options={[
            { value: '30', label: '30 秒' },
            { value: '60', label: '60 秒' },
            { value: '120', label: '120 秒' },
            { value: '300', label: '300 秒' },
          ]}
        />
      </FormRow>
      <FormRow label="Git HTTP / HTTPS 代理">
        <Select
          value={proxy.enabled ? 'manual' : proxy.direct ? 'direct' : 'inherit'}
          onChange={mode => setDraft(current => ({ ...current, gitBehavior: { ...current.gitBehavior, proxy: {
            ...current.gitBehavior.proxy, enabled: mode === 'manual', direct: mode === 'direct',
          } } }))}
          options={[
            { value: 'inherit', label: '跟随环境和 Git 配置' },
            { value: 'direct', label: '直接连接' },
            { value: 'manual', label: '手动 HTTP 代理' },
          ]}
        />
        <div style={{ color: C.textWeak, fontSize: 11, marginTop: 6 }}>
          SSH 使用独立的 SSH 配置。下方地址仅在手动模式生效，仍遵循 NO_PROXY 和远端专属代理规则。
        </div>
      </FormRow>
      <div style={{ display: 'flex', gap: 12 }}>
        <div style={{ flex: 1 }}>
          <FormRow label="代理主机">
            <Input
              value={gitBehavior.proxy.host}
              onChange={value => setDraft(current => ({ ...current, gitBehavior: { ...current.gitBehavior, proxy: { ...current.gitBehavior.proxy, host: value } } }))}
              placeholder="127.0.0.1"
              monospace
            />
          </FormRow>
        </div>
        <div style={{ width: 140 }}>
          <FormRow label="代理端口">
            <Input
              value={String(gitBehavior.proxy.port)}
              onChange={value => setDraft(current => ({ ...current, gitBehavior: { ...current.gitBehavior, proxy: { ...current.gitBehavior.proxy, port: Number(value) } } }))}
              placeholder="7897"
              type="number"
              monospace
            />
          </FormRow>
        </div>
      </div>
      <FormRow label="测试远端连接">
        {repo ? <>
          <Select value={repo.id} onChange={setRepoId} options={repos.map(item => ({ value: item.id, label: item.name + ' · ' + item.path }))} />
          <div style={{ display: 'flex', alignItems: 'center', marginTop: 8, gap: 10 }}>
            <button type="button" disabled={testing} onClick={checkConnection} style={{ flexShrink: 0, color: C.textPrimary, background: 'transparent', border: '1px solid ' + C.border, padding: '5px 10px', borderRadius: 5, cursor: testing ? 'wait' : 'pointer' }}>
              {testing ? '测试中…' : '测试连接'}
            </button>
            <span role="status" style={{ color: C.textSecondary, fontSize: 11 }}>
              {result?.key === key ? result.message : '用当前设置读取上游远端 HEAD，未设置上游时测试 origin。'}
            </span>
          </div>
        </> : <span style={{ color: C.textWeak, fontSize: 11 }}>添加仓库后可测试连接</span>}
      </FormRow>
      <FormRow label="批量 Pull 策略">
        <Select
          value={gitBehavior.pullStrategy}
          onChange={value => setDraft(current => ({ ...current, gitBehavior: { ...current.gitBehavior, pullStrategy: value as AppSettings['gitBehavior']['pullStrategy'] } }))}
          options={[
            { value: 'ff-only', label: '仅 Fast-forward' },
            { value: 'rebase', label: '变基' },
            { value: 'merge', label: '合并' },
          ]}
        />
      </FormRow>
      <FormRow label="批量 Push 策略">
        <Select
          value={gitBehavior.pushStrategy}
          onChange={value => setDraft(current => ({ ...current, gitBehavior: { ...current.gitBehavior, pushStrategy: value as AppSettings['gitBehavior']['pushStrategy'] } }))}
          options={[
            { value: 'upstream-only', label: '仅 upstream 分支' },
            { value: 'all', label: '推送所有领先分支' },
          ]}
        />
      </FormRow>
      <div style={{ display: 'flex', gap: 12 }}>
        <div style={{ flex: 1 }}>
          <FormRow label="并发数">
            <Select
              value={String(gitBehavior.concurrency)}
              onChange={value => setDraft(current => ({ ...current, gitBehavior: { ...current.gitBehavior, concurrency: Number(value) } }))}
              options={[
                { value: '1', label: '1' },
                { value: '2', label: '2' },
                { value: '3', label: '3' },
                { value: '5', label: '5' },
              ]}
            />
          </FormRow>
        </div>
        <div style={{ flex: 1 }}>
          <FormRow label="操作超时">
            <Select
              value={String(gitBehavior.timeoutSeconds)}
              onChange={value => setDraft(current => ({ ...current, gitBehavior: { ...current.gitBehavior, timeoutSeconds: Number(value) } }))}
              options={[
                { value: '30', label: '30 秒' },
                { value: '60', label: '60 秒' },
                { value: '120', label: '120 秒' },
              ]}
            />
          </FormRow>
        </div>
      </div>
    </div>
  );
}
