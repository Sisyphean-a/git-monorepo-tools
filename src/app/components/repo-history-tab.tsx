import type { ReactNode } from 'react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Clock3, Copy, GitBranch, GitCommit, GitCompare, GitMerge } from 'lucide-react';
import { useAppBackend } from '../application/backend-context';
import { buildCommitGraph, CommitGraphRow, MAX_GRAPH_LANES } from './commit-graph';
import { C } from '../theme';
import { groupRepoRefs, historyScopeLabel, HISTORY_MAX_COMMITS, pruneHistoryRefs } from '../domain/history-filter';
import { calculateHistoryViewport, HISTORY_LINE_HEIGHT, HISTORY_VIEWPORT_HEIGHT } from '../features/history/history-viewport';
import type { AppSettings, CommitDetail, CommitSummary, HistoryScope, RepoRef } from '../domain/types';

const HISTORY_PAGE_SIZE = 50;

export interface RepoHistoryPosition {
  scope: HistoryScope;
  selectedRefs: string[];
  selectedHash: string;
  scrollTop: number;
  detailScrollTop: number;
  loadedCount: number;
}

interface RepoHistoryTabProps {
  repoId: string;
  historyRevision: string;
  initialCommits: CommitSummary[];
  initialTotal: number;
  initialHasMore: boolean;
  settings: AppSettings;
  active: boolean;
  position?: RepoHistoryPosition;
  onPositionChange?: (position: RepoHistoryPosition) => void;
  onOpenDiffViewer: (detail: CommitDetail) => void;
}

export function RepoHistoryTab({ repoId, historyRevision, initialCommits, initialTotal, initialHasMore, settings, active, position, onPositionChange, onOpenDiffViewer }: RepoHistoryTabProps) {
  const backend = useAppBackend();
  const positionRef = useRef<RepoHistoryPosition>(position ?? { scope: 'all', selectedRefs: [], selectedHash: '', scrollTop: 0, detailScrollTop: 0, loadedCount: HISTORY_PAGE_SIZE });
  const onPositionChangeRef = useRef(onPositionChange);
  onPositionChangeRef.current = onPositionChange;
  const [commits, setCommits] = useState<CommitSummary[]>(initialCommits);
  const [total, setTotal] = useState(initialTotal);
  const [hasMore, setHasMore] = useState(initialHasMore);
  const [loadingMore, setLoadingMore] = useState(false);
  const [selectedHash, setSelectedHash] = useState<string>(positionRef.current.selectedHash || initialCommits[0]?.hash || '');
  const [detail, setDetail] = useState<CommitDetail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [copiedHash, setCopiedHash] = useState('');
  const [initialLoading, setInitialLoading] = useState(false);
  const [initialLoadError, setInitialLoadError] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [scope, setScope] = useState<HistoryScope>(positionRef.current.scope);
  const [selectedRefs, setSelectedRefs] = useState<string[]>(positionRef.current.selectedRefs);
  const [refs, setRefs] = useState<RepoRef[]>([]);
  const historyListRef = useRef<HTMLDivElement | null>(null);
  const detailListRef = useRef<HTMLDivElement | null>(null);
  const [historyScrollTop, setHistoryScrollTop] = useState(positionRef.current.scrollTop);
  const [historyViewportHeight, setHistoryViewportHeight] = useState(HISTORY_VIEWPORT_HEIGHT);
  const requestKey = `${repoId}|${historyRevision}|${scope}|${JSON.stringify(selectedRefs)}`;
  const loadedRequestKeyRef = useRef('');
  const activeRequestKeyRef = useRef(requestKey);
  activeRequestKeyRef.current = requestKey;
  // Rule: 设置对象换新（如文件树宽度落盘）不得重读提交详情；详情只在选中的提交变化时重新读取。
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  useEffect(() => {
    if (!active || loadedRequestKeyRef.current === requestKey) return;
    let cancelled = false;
    setInitialLoading(true);
    setInitialLoadError(null);
    setLoadMoreError(null);
    setLoadingMore(false);
    void backend.fetchRepoHistory({
      repoId,
      offset: 0,
      limit: Math.min(HISTORY_MAX_COMMITS, Math.max(HISTORY_PAGE_SIZE, positionRef.current.loadedCount)),
      settings: settingsRef.current,
      scope,
      refs: scope === 'selected' ? selectedRefs : undefined,
    })
      .then(next => {
        if (cancelled) return;
        const responseScope = next.scope ?? scope;
        const loadedRefs = Array.isArray(next.refs) ? next.refs : refs;
        const responseRefs = Array.isArray(next.selectedRefs)
          ? next.selectedRefs
          : scope === 'selected' ? pruneHistoryRefs(loadedRefs, selectedRefs) : [];
        const effectiveRefs = responseScope === 'selected' ? responseRefs : [];
        loadedRequestKeyRef.current = `${repoId}|${historyRevision}|${responseScope}|${JSON.stringify(effectiveRefs)}`;
        if (responseScope !== scope) setScope(responseScope);
        if (JSON.stringify(effectiveRefs) !== JSON.stringify(selectedRefs)) setSelectedRefs(effectiveRefs);
        if (Array.isArray(next.refs)) setRefs(next.refs);
        const nextCommits = Array.isArray(next.commits) ? next.commits : [];
        setCommits(nextCommits);
        setTotal(next.total);
        setHasMore(next.hasMore);
        setSelectedHash(current => {
          if (nextCommits.some(commit => commit.hash === current)) return current;
          positionRef.current = { ...positionRef.current, detailScrollTop: 0 };
          return nextCommits[0]?.hash ?? '';
        });
      })
      .catch(error => {
        if (!cancelled) setInitialLoadError(error instanceof Error ? error.message : '提交历史加载失败');
      })
      .finally(() => {
        if (!cancelled) setInitialLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [active, backend, historyRevision, repoId, requestKey, scope, selectedRefs]);

  useEffect(() => {
    if (!selectedHash) {
      setDetail(null);
      setDetailError(null);
      return;
    }
    let cancelled = false;
    setDetailLoading(true);
    setDetailError(null);
    void backend.fetchCommitDetail({ repoId, hash: selectedHash, settings: settingsRef.current })
      .then(next => {
        if (cancelled) return;
        setDetail(next);
      })
      .catch(error => {
        if (cancelled) return;
        setDetail(null);
        setDetailError(error instanceof Error ? error.message : '提交详情加载失败');
      })
      .finally(() => {
        if (cancelled) return;
        setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [backend, repoId, selectedHash]);

  useEffect(() => {
    if (initialLoading || commits.length === 0) return;
    const node = historyListRef.current;
    if (!node) return;
    const updateHeight = () => setHistoryViewportHeight(node.clientHeight || HISTORY_VIEWPORT_HEIGHT);
    updateHeight();
    const observer = new ResizeObserver(updateHeight);
    observer.observe(node);
    return () => observer.disconnect();
  }, [commits.length, initialLoading]);

  useLayoutEffect(() => {
    if (!initialLoading && historyListRef.current) historyListRef.current.scrollTop = positionRef.current.scrollTop;
  }, [initialLoading, commits]);

  useLayoutEffect(() => {
    if (!detailLoading && detailListRef.current) detailListRef.current.scrollTop = positionRef.current.detailScrollTop;
  }, [detailLoading, detail]);

  useEffect(() => {
    if (initialLoading || loadedRequestKeyRef.current !== requestKey) return;
    positionRef.current = { ...positionRef.current, scope, selectedRefs, selectedHash, scrollTop: historyScrollTop, loadedCount: commits.length };
    onPositionChangeRef.current?.(positionRef.current);
  }, [scope, selectedRefs, selectedHash, historyScrollTop, commits.length, initialLoading, requestKey]);

  const selectCommit = (hash: string) => {
    if (hash !== selectedHash) positionRef.current = { ...positionRef.current, detailScrollTop: 0 };
    setSelectedHash(hash);
  };

  const selectedSummary = useMemo(
    () => commits.find(commit => commit.hash === selectedHash) ?? null,
    [commits, selectedHash],
  );
  const historyViewport = useMemo(
    () => calculateHistoryViewport({ rowCount: commits.length, scrollTop: historyScrollTop, viewportHeight: historyViewportHeight }),
    [commits.length, historyScrollTop, historyViewportHeight],
  );
  const handleHistoryScroll = () => {
    setHistoryScrollTop(historyListRef.current?.scrollTop ?? 0);
  };
  const commitGraph = useMemo(() => {
    const rows = buildCommitGraph(commits);
    return { rows, laneCount: Math.max(1, ...rows.map(row => Math.max(row.lanesBefore, row.lanesAfter))) };
  }, [commits]);
  const detailRefs = detail?.refs ?? [];
  const detailFilesChanged = detail?.filesChanged ?? [];
  const historyLabel = total > 0
    ? `提交 ${commits.length}/${total}`
    : `提交 ${commits.length}${hasMore ? '+' : ''}`;
  const graphOverflow = commitGraph.laneCount > MAX_GRAPH_LANES;
  const atLoadLimit = commits.length >= HISTORY_MAX_COMMITS;

  const loadMore = async () => {
    if (loadingMore || !hasMore || atLoadLimit) return;
    const key = activeRequestKeyRef.current;
    setLoadingMore(true);
    setLoadMoreError(null);
    try {
      const next = await backend.fetchRepoHistory({
        repoId,
        offset: commits.length,
        limit: HISTORY_PAGE_SIZE,
        settings: settingsRef.current,
        scope,
        refs: scope === 'selected' ? selectedRefs : undefined,
      });
      // Rule: 范围切换后迟到的分页结果不得追加到新范围。
      if (key !== activeRequestKeyRef.current) return;
      const responseScope = next.scope ?? scope;
      const responseRefs = Array.isArray(next.selectedRefs)
        ? next.selectedRefs
        : scope === 'selected' ? selectedRefs : [];
      if (responseScope !== scope || (responseScope === 'selected' && JSON.stringify(responseRefs) !== JSON.stringify(selectedRefs))) {
        setScope(responseScope);
        setSelectedRefs(responseScope === 'selected' ? responseRefs : []);
        return;
      }
      const nextCommits = Array.isArray(next.commits) ? next.commits : [];
      setCommits(current => {
        const seen = new Set(current.map(commit => commit.hash));
        const merged = [...current];
        for (const commit of nextCommits) {
          if (seen.has(commit.hash)) continue;
          merged.push(commit);
        }
        return merged.slice(0, HISTORY_MAX_COMMITS);
      });
      setTotal(next.total);
      setHasMore(next.hasMore);
      if (nextCommits[0]) {
        const firstHash = nextCommits[0].hash;
        setSelectedHash(current => current || firstHash);
      }
    } catch (error) {
      if (key === activeRequestKeyRef.current) {
        setLoadMoreError(error instanceof Error ? error.message : '加载更多提交失败');
      }
    } finally {
      setLoadingMore(false);
    }
  };

  const copyHash = async (hash: string) => {
    try {
      await navigator.clipboard.writeText(hash);
      setCopiedHash(hash);
      window.setTimeout(() => {
        setCopiedHash(current => current === hash ? '' : current);
      }, 1200);
    } catch (error) {
      setDetailError(error instanceof Error ? error.message : '复制提交哈希失败');
    }
  };

  if (initialLoading) {
    return <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: C.textWeak, fontSize: 12 }}>正在加载提交历史…</div>;
  }

  if (initialLoadError) {
    return <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: C.conflict, fontSize: 12 }}>{initialLoadError}</div>;
  }

  return (
    <div style={{ flex: 1, display: 'flex', minHeight: 0, background: C.appBg }}>
      <div style={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', borderRight: `1px solid ${C.border}`, overflow: 'hidden' }}>
        <div style={{ position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '10px 14px', borderBottom: `1px solid ${C.border}`, background: C.panel1, flexShrink: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
            <HistoryScopePicker
              scope={scope}
              selectedRefs={selectedRefs}
              refs={refs}
              disabled={initialLoading}
              onApply={(nextScope, nextRefs) => {
                if (nextScope === scope && JSON.stringify(nextRefs) === JSON.stringify(selectedRefs)) return;
                positionRef.current = { scope: nextScope, selectedRefs: nextRefs, selectedHash: '', scrollTop: 0, detailScrollTop: 0, loadedCount: HISTORY_PAGE_SIZE };
                onPositionChangeRef.current?.(positionRef.current);
                setSelectedHash('');
                setDetail(null);
                setHistoryScrollTop(0);
                setScope(nextScope);
                setSelectedRefs(nextRefs);
              }}
            />
            <div style={{ color: C.textSecondary, fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{historyLabel}</div>
            {graphOverflow && (
              <span style={historyHintStyle} title={`提交图轨道超过 ${MAX_GRAPH_LANES} 条，已压缩显示；可用左侧范围筛选收敛`}>
                图已压缩
              </span>
            )}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
            {hasMore && !atLoadLimit && (
              <button
                onClick={() => void loadMore()}
                disabled={loadingMore}
                style={{ background: 'none', border: `1px solid ${C.border}`, color: loadingMore ? C.textWeak : C.textSecondary, borderRadius: 6, padding: '4px 10px', cursor: loadingMore ? 'default' : 'pointer', fontSize: 11 }}
              >
                {loadingMore ? '加载中…' : '加载更多'}
              </button>
            )}
            {hasMore && atLoadLimit && (
              <span style={historyHintStyle}>已达 {HISTORY_MAX_COMMITS} 条上限，请用范围筛选</span>
            )}
          </div>
        </div>
        {loadMoreError && <div style={loadMoreErrorStyle}>{loadMoreError}</div>}
        <div ref={historyListRef} onScroll={handleHistoryScroll} style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
          {commits.length === 0 && <div style={emptyHistoryStyle}>当前范围暂无提交历史</div>}
          <div style={{ position: 'relative', height: historyViewport.totalHeight }}>
            <div style={{ position: 'absolute', top: historyViewport.offsetTop, left: 0, right: 0 }}>
              {commits.slice(historyViewport.start, historyViewport.end).map((commit, index) => {
                const rowIndex = historyViewport.start + index;
                return (
            <div
              key={commit.hash}
              style={{
                display: 'grid',
                gridTemplateColumns: 'auto minmax(0, 1fr)',
                height: HISTORY_LINE_HEIGHT,
                minHeight: HISTORY_LINE_HEIGHT,
                boxSizing: 'border-box',
                background: commit.hash === selectedHash ? `color-mix(in srgb, ${C.btnPrimary} 7%, transparent)` : 'transparent',
                borderBottom: `1px solid color-mix(in srgb, ${C.border} 19%, transparent)`,
              }}
            >
              <CommitGraphRow row={commitGraph.rows[rowIndex]!} selected={commit.hash === selectedHash} laneCount={commitGraph.laneCount} />
              <button
                onClick={() => selectCommit(commit.hash)}
                style={{
                  width: '100%',
                  height: 56,
                  boxSizing: 'border-box',
                  overflow: 'hidden',
                  textAlign: 'left',
                  background: 'transparent',
                  border: 'none',
                  padding: '7px 14px 7px 4px',
                  cursor: 'pointer',
                  display: 'grid',
                  gridTemplateColumns: '1fr auto',
                  gap: 10,
                  alignItems: 'center',
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                    <span style={{ color: C.textPrimary, fontSize: 12, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{commit.message}</span>
                    {commit.parents > 1 && (
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: C.modified, fontSize: 10 }}>
                        <GitMerge size={10} /> merge
                      </span>
                    )}
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'nowrap', overflow: 'hidden', minWidth: 0, alignItems: 'center', gap: 8, marginTop: 4 }}>
                    <span style={{ flexShrink: 0, color: C.textWeak, fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}>{commit.shortHash}</span>
                    <span style={{ flexShrink: 0, color: C.textWeak, fontSize: 10 }}>{commit.author}</span>
                    <span style={{ flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: 4, color: C.textWeak, fontSize: 10 }}><Clock3 size={9} /> {commit.time}</span>
                    <span style={{ flexShrink: 0, color: C.textWeak, fontSize: 10 }}>{commit.files} 文件</span>
                    {(commit.refs ?? []).map(ref => (
                      <span key={`${commit.hash}-${ref}`} title={ref} style={{ maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', background: `color-mix(in srgb, ${C.aiAccent} 9%, transparent)`, border: `1px solid color-mix(in srgb, ${C.aiAccent} 21%, transparent)`, color: C.aiAccent, borderRadius: 999, padding: '1px 7px', fontSize: 10 }}>
                        {ref}
                      </span>
                    ))}
                  </div>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4, minWidth: 70 }}>
                  <span style={{ color: C.added, fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}>+{commit.additions}</span>
                  <span style={{ color: C.deleted, fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}>-{commit.deletions}</span>
                </div>
              </button>
            </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      <div style={{ width: 360, flexShrink: 0, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
        <div style={{ padding: '12px 14px', borderBottom: `1px solid ${C.border}`, background: C.panel1 }}>
          <div style={{ color: C.textWeak, fontSize: 10, textTransform: 'uppercase', letterSpacing: 0.6 }}>提交详情</div>
          <div style={{ color: C.textPrimary, fontSize: 13, fontWeight: 600, marginTop: 6, lineHeight: 1.4 }}>
            {selectedSummary?.message ?? '未选择提交'}
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
            <button
              onClick={() => selectedSummary && void copyHash(selectedSummary.hash)}
              disabled={!selectedSummary}
              style={detailActionBtn(Boolean(selectedSummary))}
            >
              <Copy size={11} /> {copiedHash === selectedSummary?.hash ? '已复制' : '复制 hash'}
            </button>
            <button
              onClick={() => detail && onOpenDiffViewer(detail)}
              disabled={!detail}
              style={detailActionBtn(Boolean(detail))}
            >
              <GitCompare size={11} /> 查看差异
            </button>
          </div>
        </div>

        <div ref={detailListRef} onScroll={event => {
          positionRef.current = { ...positionRef.current, detailScrollTop: event.currentTarget.scrollTop };
          onPositionChangeRef.current?.(positionRef.current);
        }} style={{ flex: 1, overflowY: 'auto', padding: '12px 14px' }}>
          {detailLoading && <div style={{ color: C.textWeak, fontSize: 12 }}>正在加载提交详情…</div>}
          {!detailLoading && detailError && <div style={{ color: C.conflict, fontSize: 12 }}>{detailError}</div>}
          {!detailLoading && !detailError && detail && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div>
                <div style={metaLabelStyle}>提交</div>
                <div style={{ color: C.textPrimary, fontSize: 12, fontFamily: 'JetBrains Mono, monospace', marginTop: 4 }}>{detail.hash}</div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <MetaBlock label="作者" value={detail.author} subValue={detail.authorEmail} />
                <MetaBlock label="时间" value={detail.committedAt} subValue={detail.time} />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
                <StatPill icon={<GitCommit size={11} />} label="文件" value={String(detail.files)} />
                <StatPill icon={<GitBranch size={11} />} label="引用" value={String(detailRefs.length)} />
                <StatPill icon={<GitMerge size={11} />} label="父提交" value={String(detail.parents)} />
              </div>
              <div style={{ display: 'flex', gap: 10 }}>
                <StatDelta color={C.added} label="新增" value={`+${detail.additions}`} />
                <StatDelta color={C.deleted} label="删除" value={`-${detail.deletions}`} />
              </div>
              {detail.body && (
                <div>
                  <div style={metaLabelStyle}>说明</div>
                  <pre style={{ margin: '6px 0 0', padding: 0, color: C.textSecondary, fontSize: 11, lineHeight: 1.6, fontFamily: 'inherit', whiteSpace: 'pre-wrap' }}>{detail.body}</pre>
                </div>
              )}
              <div>
                <div style={metaLabelStyle}>改动文件</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
                  {detailFilesChanged.map(file => (
                    <div key={file} style={{ color: C.textSecondary, fontSize: 11, fontFamily: 'JetBrains Mono, monospace', background: C.panel1, border: `1px solid color-mix(in srgb, ${C.border} 33%, transparent)`, borderRadius: 6, padding: '6px 8px' }}>
                      {file}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function HistoryScopePicker({
  scope,
  selectedRefs,
  refs,
  disabled,
  onApply,
}: {
  scope: HistoryScope;
  selectedRefs: string[];
  refs: RepoRef[];
  disabled: boolean;
  onApply: (scope: HistoryScope, refs: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draftScope, setDraftScope] = useState<HistoryScope>(scope);
  const [draftRefs, setDraftRefs] = useState<string[]>(selectedRefs);
  const groups = useMemo(() => groupRepoRefs(refs), [refs]);

  useEffect(() => {
    if (!open) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [open]);

  const openPicker = () => {
    setDraftScope(scope);
    setDraftRefs(selectedRefs);
    setOpen(true);
  };
  const toggleRef = (name: string) => {
    setDraftScope('selected');
    setDraftRefs(current => current.includes(name) ? current.filter(item => item !== name) : [...current, name]);
  };
  const apply = () => {
    if (draftScope === 'selected' && draftRefs.length === 0) return;
    onApply(draftScope, draftScope === 'selected' ? draftRefs : []);
    setOpen(false);
  };

  return (
    <div style={{ position: 'relative', flexShrink: 0 }}>
      <button
        type="button"
        className="history-scope-trigger"
        disabled={disabled}
        onClick={() => open ? setOpen(false) : openPicker()}
        style={scopeTriggerStyle(disabled)}
      >
        <span>{historyScopeLabel(scope, selectedRefs, refs)}</span>
        <ChevronDown size={11} />
      </button>
      {open && (
        <>
          <div style={pickerBackdropStyle} onClick={() => setOpen(false)} />
          <div style={pickerPanelStyle}>
            <div style={pickerTitleStyle}>提交历史范围</div>
            <label style={pickerOptionStyle}>
              <input type="radio" style={{ accentColor: C.btnPrimary }} checked={draftScope === 'all'} onChange={() => { setDraftScope('all'); setDraftRefs([]); }} />
              <span>全部分支</span>
            </label>
            <label style={pickerOptionStyle}>
              <input type="radio" style={{ accentColor: C.btnPrimary }} checked={draftScope === 'head'} onChange={() => { setDraftScope('head'); setDraftRefs([]); }} />
              <span>当前分支</span>
            </label>
            <div style={pickerDividerStyle} />
            <div style={pickerSectionLabelStyle}>或选择分支</div>
            <div style={pickerListStyle}>
              {groups.length === 0 && <div style={pickerEmptyStyle}>暂无可选分支</div>}
              {groups.map(group => (
                <div key={group.kind}>
                  <div style={pickerGroupLabelStyle}>{group.label}</div>
                  {group.refs.map(ref => (
                    <label key={ref.name} style={pickerRefRowStyle} title={ref.name}>
                      <input type="checkbox" style={{ accentColor: C.btnPrimary }} checked={draftRefs.includes(ref.name)} onChange={() => toggleRef(ref.name)} />
                      <span style={pickerRefNameStyle}>{ref.shortName}</span>
                      {ref.current && <span style={pickerCurrentTagStyle}>当前</span>}
                    </label>
                  ))}
                </div>
              ))}
            </div>
            <div style={pickerActionsStyle}>
              <button type="button" onClick={() => setOpen(false)} style={pickerCancelButtonStyle}>取消</button>
              <button type="button" onClick={apply} disabled={draftScope === 'selected' && draftRefs.length === 0} style={pickerApplyButtonStyle(draftScope === 'selected' && draftRefs.length === 0)}>应用</button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function MetaBlock({ label, value, subValue }: { label: string; value: string; subValue?: string }) {
  return (
    <div>
      <div style={metaLabelStyle}>{label}</div>
      <div style={{ color: C.textPrimary, fontSize: 12, marginTop: 4 }}>{value}</div>
      {subValue && <div style={{ color: C.textWeak, fontSize: 10, marginTop: 3 }}>{subValue}</div>}
    </div>
  );
}

function StatPill({ icon, label, value }: { icon: ReactNode; label: string; value: string }) {
  return (
    <div style={{ background: C.panel1, border: `1px solid ${C.border}`, borderRadius: 8, padding: '8px 10px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: C.textWeak, fontSize: 10 }}>
        {icon} {label}
      </div>
      <div style={{ color: C.textPrimary, fontSize: 13, fontWeight: 600, marginTop: 6 }}>{value}</div>
    </div>
  );
}

function StatDelta({ color, label, value }: { color: string; label: string; value: string }) {
  return (
    <div style={{ flex: 1, borderRadius: 8, padding: '8px 10px', background: `color-mix(in srgb, ${color} 8%, transparent)`, border: `1px solid color-mix(in srgb, ${color} 19%, transparent)` }}>
      <div style={{ color, fontSize: 10 }}>{label}</div>
      <div style={{ color, fontSize: 13, fontWeight: 600, marginTop: 4, fontFamily: 'JetBrains Mono, monospace' }}>{value}</div>
    </div>
  );
}

const metaLabelStyle = {
  color: C.textWeak,
  fontSize: 10,
  textTransform: 'uppercase' as const,
  letterSpacing: 0.5,
};

function detailActionBtn(enabled: boolean, accent = false) {
  return {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    borderRadius: 6,
    border: `1px solid ${accent ? `color-mix(in srgb, ${C.aiAccent} 33%, transparent)` : C.border}`,
    background: accent ? `color-mix(in srgb, ${C.aiAccent} 9%, transparent)` : C.panel2,
    color: enabled ? (accent ? C.aiAccent : C.textSecondary) : C.textWeak,
    padding: '5px 10px',
    cursor: enabled ? 'pointer' : 'default',
    fontSize: 11,
  };
}

const historyHintStyle = { color: C.textWeak, fontSize: 10, whiteSpace: 'nowrap' as const };
const emptyHistoryStyle = { padding: 20, textAlign: 'center' as const, color: C.textWeak, fontSize: 12 };
const loadMoreErrorStyle = { padding: '6px 14px', color: C.conflict, fontSize: 10, borderBottom: `1px solid ${C.border}` } as const;
const scopeTriggerStyle = (disabled: boolean) => ({
  display: 'flex',
  alignItems: 'center',
  gap: 5,
  background: C.panel2,
  border: `1px solid ${C.border}`,
  color: disabled ? C.textWeak : C.textSecondary,
  borderRadius: 6,
  padding: '4px 8px',
  cursor: disabled ? 'default' : 'pointer',
  fontSize: 11,
  flexShrink: 0,
});
const pickerBackdropStyle = { position: 'fixed' as const, inset: 0, zIndex: 30 };
const pickerPanelStyle = {
  position: 'absolute' as const,
  top: 'calc(100% + 6px)',
  left: 0,
  zIndex: 31,
  width: 320,
  maxHeight: 380,
  background: C.panel2,
  border: `1px solid ${C.border}`,
  borderRadius: 8,
  boxShadow: '0 12px 32px rgba(0,0,0,0.35)',
  display: 'flex',
  flexDirection: 'column' as const,
  overflow: 'hidden',
};
const pickerTitleStyle = { padding: '10px 10px 6px', color: C.textSecondary, fontSize: 11, fontWeight: 600 } as const;
const pickerOptionStyle = { display: 'flex', alignItems: 'center', gap: 8, padding: '5px 10px', color: C.textPrimary, fontSize: 12, cursor: 'pointer' } as const;
const pickerDividerStyle = { height: 1, background: C.border, margin: '6px 0' } as const;
const pickerSectionLabelStyle = { padding: '4px 10px', color: C.textWeak, fontSize: 10 } as const;
const pickerListStyle = { flex: 1, minHeight: 0, overflowY: 'auto' as const };
const pickerEmptyStyle = { padding: '8px 10px', color: C.textWeak, fontSize: 11 } as const;
const pickerGroupLabelStyle = { padding: '6px 10px 2px', color: C.textWeak, fontSize: 9, textTransform: 'uppercase' as const, letterSpacing: 0.5 } as const;
const pickerRefRowStyle = { display: 'flex', alignItems: 'center', gap: 7, padding: '4px 10px', color: C.textSecondary, fontSize: 11, cursor: 'pointer' } as const;
const pickerRefNameStyle = { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' as const, fontFamily: 'JetBrains Mono, monospace' } as const;
const pickerCurrentTagStyle = { color: C.modified, fontSize: 9, border: `1px solid color-mix(in srgb, ${C.modified} 33%, transparent)`, borderRadius: 3, padding: '0 4px', flexShrink: 0 } as const;
const pickerActionsStyle = { display: 'flex', justifyContent: 'flex-end', gap: 6, padding: '8px 10px', borderTop: `1px solid ${C.border}` } as const;
const pickerCancelButtonStyle = { background: 'none', border: `1px solid ${C.border}`, color: C.textSecondary, borderRadius: 5, padding: '4px 10px', cursor: 'pointer', fontSize: 11 } as const;
const pickerApplyButtonStyle = (disabled: boolean) => ({
  background: disabled ? C.panel3 : C.btnPrimary,
  border: `1px solid ${disabled ? C.border : C.btnPrimary}`,
  color: disabled ? C.textWeak : 'white',
  borderRadius: 5,
  padding: '4px 12px',
  cursor: disabled ? 'default' : 'pointer',
  fontSize: 11,
});
