import { useEffect, useRef, useState } from 'react';
import { AppearanceTab } from './appearance-tab';
import { X } from 'lucide-react';
import { C } from '../theme';
import type { AppSettings, Repo, SettingsTab } from '../domain/types';
import { AICommitSettingsTab } from './ai-commit-settings-tab';
import { GitBehaviorSettingsTab } from './git-behavior-settings-tab';
import { RepositoriesSettingsTab } from './repositories-settings-tab';
import { withScanRoots } from '../application/settings-actions';
import { toggleFavoriteRepoIds } from '../domain/favorite-repos';
import { FormRow, Toggle } from './settings-modal-shared';

const tabs = [
  { key: 'repositories', label: '仓库' },
  { key: 'ai-commit', label: 'AI 提交' },
  { key: 'git-behavior', label: 'Git 行为' },
  { key: 'appearance', label: '外观' },
  { key: 'terminal-operations', label: '终端操作' },
] as const;

interface SettingsModalProps {
  repos: Repo[];
  testGitConnection: (repo: Repo, settings: AppSettings) => Promise<string>;
  settings: AppSettings;
  open: boolean;
  initialTab?: SettingsTab;
  onClose: () => void;
  onSave: (settings: AppSettings) => void;
  onAddScanRoot: () => Promise<AppSettings | null>;
  onAddCategory: () => AppSettings | null;
  onRemoveScanRoot: (path: string) => AppSettings;
  onIgnoreRepo: (path: string) => AppSettings;
  onUnignoreRepo: (path: string) => AppSettings;
}

export function SettingsModal({
  repos,
  testGitConnection,
  settings,
  open,
  initialTab = tabs[0].key,
  onClose,
  onSave,
  onAddScanRoot,
  onAddCategory,
  onRemoveScanRoot,
  onIgnoreRepo,
  onUnignoreRepo,
}: SettingsModalProps) {
  const [tab, setTab] = useState<SettingsTab | 'appearance'>(initialTab);
  const [draft, setDraft] = useState(settings);
  const openedRef = useRef(false);

  useEffect(() => {
    if (open && !openedRef.current) {
      setDraft(settings);
      setTab(initialTab);
    }
    openedRef.current = open;
  }, [settings, open, initialTab]);

  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
  }, [open, initialTab]);

  if (!open) return null;

  const removeScanRoot = (path: string) => {
    const next = onRemoveScanRoot(path);
    setDraft(current => withScanRoots(current, next.scanRoots));
  };

  const addScanRoot = async () => {
    const next = await onAddScanRoot();
    if (next) setDraft(current => withScanRoots(current, next.scanRoots));
  };

  const addCategory = () => {
    const next = onAddCategory();
    if (next) setDraft(current => ({ ...current, customCategories: next.customCategories }));
  };

  const ignoreRepo = (path: string) => {
    const next = onIgnoreRepo(path);
    setDraft(current => ({ ...current, ignoredRepoPaths: next.ignoredRepoPaths }));
  };

  const unignoreRepo = (path: string) => {
    const next = onUnignoreRepo(path);
    setDraft(current => ({ ...current, ignoredRepoPaths: next.ignoredRepoPaths }));
  };

  const toggleFavorite = (repoIds: string[]) => {
    setDraft(current => ({
      ...current,
      favoriteRepoIds: toggleFavoriteRepoIds(current.favoriteRepoIds, repoIds),
    }));
  };

  return (
    <>
      <div
        onClick={onClose}
        style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', zIndex: 60, backdropFilter: 'blur(3px)' }}
      />
      <div
        style={{
          position: 'fixed',
          top: '50%',
          left: '50%',
          transform: 'translate(-50%, -50%)',
          width: 760,
          maxWidth: '95vw',
          height: 'min(85vh, 620px)',
          background: C.panel1,
          border: `1px solid ${C.border}`,
          borderRadius: 14,
          zIndex: 70,
          display: 'flex',
          flexDirection: 'column',
          boxShadow: '0 25px 60px rgba(0,0,0,0.5)',
          overflow: 'hidden',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', padding: '16px 20px', borderBottom: `1px solid ${C.border}`, flexShrink: 0 }}>
          <h3 style={{ color: C.textPrimary, fontSize: 15, fontWeight: 600, margin: 0 }}>设置</h3>
          <button onClick={onClose} style={{ marginLeft: 'auto', background: 'none', border: 'none', color: C.textWeak, cursor: 'pointer', padding: 4, borderRadius: 4, display: 'flex', alignItems: 'center' }}>
            <X size={16} />
          </button>
        </div>

        <div style={{ display: 'flex', flex: 1, overflow: 'hidden' }}>
          <div style={{ width: 160, flexShrink: 0, background: C.appBg, borderRight: `1px solid ${C.border}`, padding: '10px 0' }}>
            {tabs.map(item => (
              <button
                key={item.key}
                onClick={() => setTab(item.key)}
                style={{
                  display: 'block',
                  width: '100%',
                  textAlign: 'left',
                  padding: '8px 16px',
                  background: tab === item.key ? C.selectedBg : 'none',
                  border: 'none',
                  borderLeft: `2px solid ${tab === item.key ? C.btnPrimary : 'transparent'}`,
                  color: tab === item.key ? C.textPrimary : C.textSecondary,
                  fontSize: 12,
                  cursor: 'pointer',
                  transition: 'all 0.1s',
                }}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div style={{ flex: 1, overflowY: 'auto', padding: '16px 20px' }}>
            {tab === 'repositories' && (
              <RepositoriesSettingsTab
                repos={repos}
                settings={draft}
                onAddScanRoot={addScanRoot}
                onAddCategory={addCategory}
                onRemoveScanRoot={removeScanRoot}
                onIgnoreRepo={ignoreRepo}
                onUnignoreRepo={unignoreRepo}
                onToggleFavorite={toggleFavorite}
              />
            )}
            {tab === 'appearance' && <AppearanceTab />}
            {tab === 'ai-commit' && <AICommitSettingsTab draft={draft} setDraft={setDraft} />}
            {tab === 'git-behavior' && <GitBehaviorSettingsTab draft={draft} setDraft={setDraft} repos={repos} testGitConnection={testGitConnection} />}
            {tab === 'terminal-operations' && (
              <FormRow label="终端右键操作">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                  <div>
                    <div style={{ color: C.textSecondary, fontSize: 12, fontWeight: 500 }}>右键复制/粘贴</div>
                    <div style={{ color: C.textWeak, fontSize: 11 }}>开启后，有选区时右键复制；无选区时右键粘贴。关闭后使用默认右键行为。</div>
                  </div>
                  <Toggle checked={draft.terminalOperations.rightClickCopyPaste} onChange={() => setDraft(current => ({ ...current, terminalOperations: { ...current.terminalOperations, rightClickCopyPaste: !current.terminalOperations.rightClickCopyPaste } }))} />
                </div>
              </FormRow>
            )}
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, padding: '12px 20px', borderTop: `1px solid ${C.border}`, flexShrink: 0 }}>
          <button
            onClick={onClose}
            style={{
              background: C.panel2,
              border: `1px solid ${C.border}`,
              color: C.textSecondary,
              borderRadius: 7,
              padding: '7px 18px',
              cursor: 'pointer',
              fontSize: 12,
            }}
          >
            关闭
          </button>
          <button
            onClick={() => onSave(draft)}
            style={{
              background: C.btnPrimary,
              border: 'none',
              color: 'white',
              borderRadius: 7,
              padding: '7px 18px',
              cursor: 'pointer',
              fontSize: 12,
              fontWeight: 500,
            }}
          >
            保存更改
          </button>
        </div>
      </div>
    </>
  );
}
