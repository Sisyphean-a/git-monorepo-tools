import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject, type UIEvent } from 'react';
import { Check, GitCompare, X } from 'lucide-react';
import { useAppBackend } from '../application/backend-context';
import { C } from '../theme';
import { INSPECTOR_BACKDROP_STYLE, INSPECTOR_DIALOG_STYLE } from './common';
import type { AppSettings, CommitDetail, DiffViewerRequest, FileChange, RepoDetail } from '../domain/types';
import { buildDiffRowOffsets, calculateVariableDiffViewport, DIFF_LINE_HEIGHT } from '../features/diff/diff-viewport';
import { chooseDefaultWorkingDiffMode, filterWorkingDiffFiles, restoreDiffReadingPosition, type DiffReadingPosition, type WorkingDiffMode } from '../features/diff/diff-viewer-state';
import { createFileDiffLoader, fileDiffKey, type DiffScrollPosition, type FileDiffLoader } from '../features/diff/file-diff-loader';
import { countWrappedLineRows, parseSideBySideDisplayRows, type SideBySideCell, type SideBySideDisplayRow, type SideBySideRow } from '../features/diff/side-by-side';

interface DiffViewerModalProps {
  request: DiffViewerRequest | null;
  repo: RepoDetail | null;
  settings: AppSettings;
  onClose: () => void;
}

type DiffLoadState =
  | { status: 'loading' }
  | { status: 'ready'; rows: SideBySideDisplayRow[] }
  | { status: 'error'; message: string };

const EMPTY_DIFF_ROWS: SideBySideDisplayRow[] = [];

export function DiffViewerModal({ request, repo, settings, onClose }: DiffViewerModalProps) {
  const backend = useAppBackend();
  const open = request !== null;
  const requestKey = request ? `${request.kind}:${request.repoId}:${request.kind === 'commit' ? request.commitHash : ''}` : '';
  const repoPath = repo?.path ?? '';
  const repoCategory = repo?.category ?? '';
  const repoAvailable = repo !== null;
  const [workingFiles, setWorkingFiles] = useState<FileChange[]>([]);
  const [commitDetail, setCommitDetail] = useState<CommitDetail | null>(null);
  const [workingMode, setWorkingMode] = useState<WorkingDiffMode>('unstaged');
  const [selectedFileId, setSelectedFileId] = useState<string | null>(null);
  const [reviewedVersions, setReviewedVersions] = useState<Map<string, string>>(() => new Map());
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const positions = useRef(new Map<string, DiffReadingPosition>());
  const workingModes = useRef(new Map<string, WorkingDiffMode>());
  const scrollPositions = useRef(new Map<string, DiffScrollPosition>());
  const listScrollTop = useRef(0);
  const loadedSourceKey = useRef('');
  const retainedLoader = useRef<{ key: string; settings: AppSettings; backend: typeof backend; loader: FileDiffLoader }>();

  useEffect(() => {
    if (!request) {
      loadedSourceKey.current = '';
      setWorkingFiles(current => current.length ? [] : current);
      setCommitDetail(null);
      return;
    }

    let active = true;
    const previousSourceKey = loadedSourceKey.current;
    loadedSourceKey.current = '';
    const currentRequest = request;
    const initialWorkingFiles = currentRequest.kind === 'working'
      ? (repo?.files ?? [])
      : [];
    const restore = (nextFiles: FileChange[]) => {
      const savedMode = workingModes.current.get(requestKey);
      const mode = currentRequest.kind === 'working' && savedMode && filterWorkingDiffFiles(nextFiles, savedMode).length > 0
        ? savedMode : chooseDefaultWorkingDiffMode(nextFiles);
      const restored = restoreDiffReadingPosition(positions.current.get(`${requestKey}:${mode}`), currentRequest.kind === 'working' ? filterWorkingDiffFiles(nextFiles, mode) : nextFiles);
      setWorkingMode(mode);
      setSelectedFileId(restored.selectedFileId);
      setReviewedVersions(restored.reviewedVersions);
      setSearch(restored.search);
      listScrollTop.current = restored.listScrollTop;
    };
    setWorkingFiles(initialWorkingFiles);
    setCommitDetail(current => currentRequest.kind === 'commit'
      ? currentRequest.commitDetail ?? (previousSourceKey === requestKey ? current : null) : null);
    setLoading(true);
    setLoadError(null);

    if (!repo) {
      setLoading(false);
      setLoadError('当前仓库不可用');
      return () => { active = false; };
    }

    const load = currentRequest.kind === 'working'
      ? backend.fetchWorkingDiffFiles({
        repoId: currentRequest.repoId,
        settings,
        target: { path: repoPath, category: repoCategory },
      }).then(nextFiles => {
        if (!active) return;
        setWorkingFiles(nextFiles);
        restore(nextFiles);
        loadedSourceKey.current = requestKey;
      })
      : Promise.resolve(currentRequest.commitDetail ?? backend.fetchCommitDetail({ repoId: currentRequest.repoId, hash: currentRequest.commitHash, settings }))
        .then(detail => {
          if (!active) return;
          setCommitDetail(detail);
          const nextFiles = detail.changedFiles?.length ? detail.changedFiles : detail.filesChanged.map(path => ({ id: `${path}::commit`, status: 'M' as const, path, additions: 0, deletions: 0, size: '', staged: false }));
          restore(nextFiles);
          loadedSourceKey.current = requestKey;
        });

    void load.catch(error => {
      if (active) setLoadError(error instanceof Error ? error.message : '差异来源加载失败');
    }).finally(() => {
      if (active) setLoading(false);
    });

    return () => { active = false; };
  }, [backend, open, requestKey, repoAvailable, repoCategory, repoPath, settings]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, open]);

  const commitFiles = useMemo(() => {
    if (!commitDetail) return [];
    if (commitDetail.changedFiles?.length) return commitDetail.changedFiles;
    return (commitDetail.filesChanged ?? []).map(path => ({
      id: `${path}::commit`,
      status: 'M' as const,
      path,
      additions: 0,
      deletions: 0,
      size: '',
      previousPath: undefined,
      staged: false,
    }));
  }, [commitDetail]);

  const files = useMemo(
    () => request?.kind === 'commit' ? commitFiles : filterWorkingDiffFiles(workingFiles, workingMode),
    [commitFiles, request?.kind, workingFiles, workingMode],
  );
  const normalizedFilePaths = useMemo(() => files.map(file => file.path.toLowerCase()), [files]);
  const visibleFiles = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return files;
    const result: FileChange[] = [];
    for (let index = 0; index < files.length; index += 1) {
      if (normalizedFilePaths[index]?.includes(query)) {
        const file = files[index];
        if (file) result.push(file);
      }
    }
    return result;
  }, [files, normalizedFilePaths, search]);

  useEffect(() => {
    if (!open || loading || loadedSourceKey.current !== requestKey) return;
    setSelectedFileId(current => files.some(file => file.id === current) ? current : files[0]?.id ?? null);
  }, [files, open, loading, requestKey]);

  useEffect(() => {
    if (!open || loading || loadError || loadedSourceKey.current !== requestKey) return;
    positions.current.set(`${requestKey}:${workingMode}`, { selectedFileId, search, reviewedVersions, listScrollTop: listScrollTop.current });
    workingModes.current.set(requestKey, workingMode);
  }, [open, loading, loadError, requestKey, workingMode, selectedFileId, search, reviewedVersions]);

  const sourceReady = !loading && !loadError && loadedSourceKey.current === requestKey;
  const selectedFile = useMemo(() => {
    if (!sourceReady) return null;
    return files.find(file => file.id === selectedFileId) ?? files[0] ?? null;
  }, [files, sourceReady, selectedFileId]);
  const commitParentHash = commitDetail?.parentHashes[0];
  const diffLoader = useMemo<FileDiffLoader | null>(() => {
    if (!sourceReady || !request || !repoAvailable) return null;
    const { kind, repoId } = request;
    const commitHash = request.kind === 'commit' ? request.commitHash : undefined;
    const key = `${requestKey}:${workingMode}:${repoPath}:${repoCategory}:${commitParentHash ?? ''}`;
    const retained = retainedLoader.current;
    if (retained?.key === key && retained.settings === settings && retained.backend === backend) return retained.loader;
    retained?.loader.dispose?.();
    const loader = createFileDiffLoader(file => backend.fetchFileDiff({
      repoId,
      filePath: file.path,
      previousPath: file.previousPath,
      status: file.status,
      staged: kind === 'working' && workingMode === 'staged',
      untracked: kind === 'working' && Boolean(file.untracked),
      commitHash,
      parentHash: kind === 'commit' ? commitParentHash : undefined,
      settings,
      target: { path: repoPath, category: repoCategory },
    }), { immutable: kind === 'commit' });
    retainedLoader.current = { key, settings, backend, loader };
    return loader;
  }, [backend, commitParentHash, repoAvailable, repoCategory, repoPath, requestKey, settings, sourceReady, workingMode]);
  useEffect(() => () => retainedLoader.current?.loader.dispose?.(), []);

  const workingCounts = useMemo(() => {
    let staged = 0;
    let unstaged = 0;
    for (const file of workingFiles) {
      if (file.staged) staged += 1;
      else unstaged += 1;
    }
    return { staged, unstaged };
  }, [workingFiles]);
  const stagedCount = workingCounts.staged;
  const unstagedCount = workingCounts.unstaged;
  const reviewedCount = sourceReady ? reviewedVersions.size : 0;
  const toggleReviewed = useCallback((fileId: string) => {
    const file = files.find(item => item.id === fileId);
    if (!file) return;
    setReviewedVersions(current => {
      const next = new Map(current);
      if (next.has(fileId)) next.delete(fileId);
      else next.set(fileId, fileDiffKey(file));
      return next;
    });
  }, [files]);

  if (!open || !request) return null;

  const isWorking = request.kind === 'working';
  const sourceLabel = isWorking
    ? workingMode === 'staged' ? '暂存变更' : '未暂存变更'
    : `历史提交 · ${commitDetail?.shortHash ?? request.commitHash.slice(0, 8)}`;

  const changeWorkingMode = (nextMode: WorkingDiffMode) => {
    if (!isWorking || nextMode === workingMode) return;
    const restored = restoreDiffReadingPosition(positions.current.get(`${requestKey}:${nextMode}`), filterWorkingDiffFiles(workingFiles, nextMode));
    setWorkingMode(nextMode);
    setSelectedFileId(restored.selectedFileId);
    setReviewedVersions(restored.reviewedVersions);
    setSearch(restored.search);
    listScrollTop.current = restored.listScrollTop;
  };

  return (
    <>
      <div
        onClick={onClose}
        style={INSPECTOR_BACKDROP_STYLE}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="代码差异查看器"
        style={INSPECTOR_DIALOG_STYLE}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 16px', borderBottom: `1px solid ${C.border}`, flexShrink: 0 }}>
          <GitCompare size={16} color={C.btnPrimary} />
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ color: C.textPrimary, fontSize: 14, fontWeight: 600 }}>代码差异</div>
            <div style={{ color: C.textWeak, fontSize: 10, marginTop: 3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {repo?.name ?? '当前仓库'} · {sourceLabel}
            </div>
          </div>
          {isWorking ? (
            <div style={{ display: 'flex', gap: 6 }}>
              <SourceButton active={workingMode === 'unstaged'} disabled={loading || unstagedCount === 0} onClick={() => changeWorkingMode('unstaged')}>
                未暂存变更 {unstagedCount}
              </SourceButton>
              <SourceButton active={workingMode === 'staged'} disabled={loading || stagedCount === 0} onClick={() => changeWorkingMode('staged')}>
                暂存变更 {stagedCount}
              </SourceButton>
            </div>
          ) : (
            <div style={{ color: C.textSecondary, fontSize: 11, background: C.panel2, border: `1px solid ${C.border}`, borderRadius: 6, padding: '6px 9px' }}>
              {commitDetail?.message ?? '正在加载提交…'}
            </div>
          )}
          <button onClick={onClose} aria-label="关闭代码差异" title="关闭" style={{ background: 'none', border: 'none', color: C.textWeak, cursor: 'pointer', padding: 4, display: 'flex' }}>
            <X size={17} />
          </button>
        </div>

        <div style={{ flex: 1, minHeight: 0, display: 'flex' }}>
          <aside style={{ width: 330, flexShrink: 0, minHeight: 0, display: 'flex', flexDirection: 'column', borderRight: `1px solid ${C.border}`, background: C.panel1 }}>
            <div style={{ padding: 10, borderBottom: `1px solid ${C.border}`, flexShrink: 0 }}>
              <input
                value={search}
                onChange={event => setSearch(event.target.value)}
                placeholder="搜索文件路径"
                aria-label="搜索文件路径"
                style={{ width: '100%', boxSizing: 'border-box', background: C.panel2, border: `1px solid ${C.border}`, borderRadius: 6, padding: '7px 9px', color: C.textPrimary, fontSize: 11, outline: 'none' }}
              />
              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8, color: C.textWeak, fontSize: 10 }}>
                <span>{files.length} 个文件</span>
                <span>{reviewedCount} 个已查看</span>
              </div>
            </div>
            <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
              {loading && <div style={{ padding: '8px 10px', color: C.textWeak, fontSize: 10, textAlign: 'center', borderBottom: `1px solid ${C.border}` }}>正在同步 Git 状态…</div>}
              {!loading && loadError && <div style={{ padding: 18, color: C.deleted, fontSize: 11, lineHeight: 1.5 }}>{loadError}</div>}
              {!loadError && (
                <DiffFileList
                  key={`${requestKey}:${workingMode}`}
                  initialScrollTop={listScrollTop.current}
                  onScrollTopChange={top => {
                    listScrollTop.current = top;
                    const saved = positions.current.get(`${requestKey}:${workingMode}`);
                    if (saved) saved.listScrollTop = top;
                  }}
                  files={visibleFiles}
                  loading={loading}
                  emptyMessage={files.length === 0 ? '当前来源没有可显示的变更' : '没有匹配的文件'}
                  selectedFileId={selectedFile?.id ?? null}
                  reviewedIds={reviewedVersions}
                  onSelect={setSelectedFileId}
                  onToggleReviewed={toggleReviewed}
                />
              )}
            </div>
          </aside>

          <section style={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', background: C.appBg }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 43, padding: '8px 14px', borderBottom: `1px solid ${C.border}`, background: C.panel1, flexShrink: 0 }}>
              {selectedFile ? (
                <>
                  <StatusTag status={selectedFile.status} />
                  <span title={selectedFile.previousPath ? `${selectedFile.previousPath} → ${selectedFile.path}` : selectedFile.path} style={{ flex: 1, minWidth: 0, color: C.textPrimary, fontSize: 12, fontFamily: 'JetBrains Mono, monospace', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{selectedFile.previousPath ? `${selectedFile.previousPath} → ${selectedFile.path}` : selectedFile.path}</span>
                  <span style={{ color: C.added, fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}>+{selectedFile.additions}</span>
                  <span style={{ color: C.deleted, fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}>-{selectedFile.deletions}</span>
                  <button onClick={() => toggleReviewed(selectedFile.id)} style={reviewButtonStyle(reviewedVersions.has(selectedFile.id))}>
                    <Check size={11} /> {reviewedVersions.has(selectedFile.id) ? '已查看' : '标记已查看'}
                  </button>
                </>
              ) : (
                <span style={{ color: C.textWeak, fontSize: 11 }}>{loading ? '正在读取…' : '从左侧选择文件查看差异'}</span>
              )}
            </div>
            <div style={{ flex: 1, minHeight: 0, display: 'flex' }}>
              {selectedFile && diffLoader ? (
                <SideBySideDiff key={`${requestKey}:${workingMode}:${selectedFile.id}`} file={selectedFile} loader={diffLoader}
                  position={scrollPositions.current.get(`${requestKey}:${workingMode}:${selectedFile.id}`)}
                  onPositionChange={position => { scrollPositions.current.set(`${requestKey}:${workingMode}:${selectedFile.id}`, position); }}
                  onContentChanged={() => setReviewedVersions(current => { const next = new Map(current); next.delete(selectedFile.id); return next; })}
                />
              ) : (
                <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: C.textWeak, fontSize: 11 }}>
                  {loadError ? '无法加载差异' : '选择一个文件开始查看'}
                </div>
              )}
            </div>
          </section>
        </div>
      </div>
    </>
  );
}

function SourceButton({ active, disabled, onClick, children }: { active: boolean; disabled: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      style={{
        background: active ? C.selectedBg : C.panel2,
        border: `1px solid ${active ? C.btnPrimary : C.border}`,
        color: disabled ? C.textWeak : active ? C.textPrimary : C.textSecondary,
        borderRadius: 6,
        padding: '6px 9px',
        cursor: disabled ? 'not-allowed' : 'pointer',
        fontSize: 10,
        opacity: disabled ? 0.55 : 1,
      }}
    >
      {children}
    </button>
  );
}

const DIFF_FILE_ROW_HEIGHT = 36;
const DIFF_FILE_OVERSCAN = 8;

export function DiffFileList({ files, loading, emptyMessage, selectedFileId, reviewedIds, initialScrollTop = 0, onScrollTopChange, onSelect, onToggleReviewed }: {
  files: FileChange[];
  loading: boolean;
  emptyMessage: string;
  selectedFileId: string | null;
  reviewedIds: Pick<ReadonlySet<string>, 'has'>;
  initialScrollTop?: number;
  onScrollTopChange?: (top: number) => void;
  onSelect: (fileId: string) => void;
  onToggleReviewed: (fileId: string) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const scrollFrame = useRef<number | null>(null);
  const pendingScrollTop = useRef(initialScrollTop);
  const currentScrollTop = useRef(initialScrollTop);
  const [scrollTop, setScrollTop] = useState(initialScrollTop);
  const onScrollTopChangeRef = useRef(onScrollTopChange);
  onScrollTopChangeRef.current = onScrollTopChange;
  const [viewportHeight, setViewportHeight] = useState(360);

  useLayoutEffect(() => {
    if (scrollFrame.current !== null) cancelAnimationFrame(scrollFrame.current);
    scrollFrame.current = null;
    pendingScrollTop.current = initialScrollTop;
    currentScrollTop.current = initialScrollTop;
    setScrollTop(initialScrollTop);
    if (scrollRef.current) scrollRef.current.scrollTop = initialScrollTop;
  }, [files]);

  useEffect(() => {
    const node = scrollRef.current;
    if (!node) return;
    const updateHeight = () => setViewportHeight(node.clientHeight || 360);
    updateHeight();
    const observer = new ResizeObserver(updateHeight);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => () => {
    if (scrollFrame.current !== null) cancelAnimationFrame(scrollFrame.current);
  }, []);

  const handleScroll = useCallback((event: UIEvent<HTMLDivElement>) => {
    const nextScrollTop = event.currentTarget.scrollTop;
    if (nextScrollTop === pendingScrollTop.current && scrollFrame.current !== null) return;
    if (nextScrollTop === currentScrollTop.current && scrollFrame.current === null) return;
    pendingScrollTop.current = nextScrollTop;
    if (scrollFrame.current !== null) cancelAnimationFrame(scrollFrame.current);
    scrollFrame.current = requestAnimationFrame(() => {
      scrollFrame.current = null;
      currentScrollTop.current = pendingScrollTop.current;
      setScrollTop(currentScrollTop.current);
    });
  }, []);
  const viewport = calculateFileListViewport(files.length, scrollTop, viewportHeight);

  // Rule: 滚动容器常驻。视口高度只在挂载时测量一次，空列表提前返回会让测量拿到空节点，虚拟窗口永久停留在初始高度。
  return (
    <div ref={scrollRef} onScroll={event => { onScrollTopChangeRef.current?.(event.currentTarget.scrollTop); handleScroll(event); }} style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '4px 0' }}>
      {files.length === 0 ? (
        <div style={{ padding: 24, color: C.textWeak, fontSize: 11, textAlign: 'center' }}>{loading ? ' ' : emptyMessage}</div>
      ) : (
        <div style={{ position: 'relative', height: viewport.totalHeight }}>
          <div style={{ position: 'absolute', top: viewport.offsetTop, left: 0, right: 0 }}>
            {files.slice(viewport.start, viewport.end).map(file => (
              <DiffFileRow
                key={file.id}
                file={file}
                selected={!loading && file.id === selectedFileId}
                reviewed={reviewedIds.has(file.id)}
                disabled={loading}
                onSelect={onSelect}
                onToggleReviewed={onToggleReviewed}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function calculateFileListViewport(lineCount: number, scrollTop: number, viewportHeight: number) {
  const count = Math.max(0, Math.floor(lineCount));
  const height = Math.max(0, viewportHeight);
  const maxScrollTop = Math.max(0, count * DIFF_FILE_ROW_HEIGHT - height);
  const boundedScrollTop = Math.min(Math.max(0, scrollTop), maxScrollTop);
  const firstVisible = Math.floor(boundedScrollTop / DIFF_FILE_ROW_HEIGHT);
  const visibleRows = Math.ceil(height / DIFF_FILE_ROW_HEIGHT);
  const start = Math.max(0, firstVisible - DIFF_FILE_OVERSCAN);
  const end = Math.min(count, firstVisible + visibleRows + DIFF_FILE_OVERSCAN);
  return {
    start,
    end,
    offsetTop: start * DIFF_FILE_ROW_HEIGHT,
    totalHeight: count * DIFF_FILE_ROW_HEIGHT,
  };
}

const DiffFileRow = memo(function DiffFileRow({ file, selected, reviewed, disabled, onSelect, onToggleReviewed }: { file: FileChange; selected: boolean; reviewed: boolean; disabled: boolean; onSelect: (fileId: string) => void; onToggleReviewed: (fileId: string) => void }) {
  return (
    <div style={{ display: 'flex', alignItems: 'stretch', gap: 4, height: DIFF_FILE_ROW_HEIGHT, boxSizing: 'border-box', padding: '2px 6px 2px 8px', background: selected ? C.selectedBg : 'transparent', borderLeft: `2px solid ${selected ? C.btnPrimary : 'transparent'}`, opacity: disabled ? 0.7 : 1 }}>
      <button type="button" disabled={disabled} onClick={() => onSelect(file.id)} aria-current={selected ? 'true' : undefined} style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 7, background: 'none', border: 'none', color: C.textSecondary, cursor: disabled ? 'wait' : 'pointer', padding: '8px 3px', textAlign: 'left' }}>
        <StatusTag status={file.status} />
        <span title={file.previousPath ? `${file.previousPath} → ${file.path}` : file.path} style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontFamily: 'JetBrains Mono, monospace', fontSize: 11, color: file.status === 'D' ? C.deleted : C.textPrimary, textDecoration: file.status === 'D' ? 'line-through' : 'none' }}>
          {file.previousPath ? `${file.previousPath} → ${file.path}` : file.path}
        </span>
        <span style={{ flexShrink: 0, display: 'flex', gap: 4, fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}>
          {file.additions > 0 && <span style={{ color: C.added }}>+{file.additions}</span>}
          {file.deletions > 0 && <span style={{ color: C.deleted }}>-{file.deletions}</span>}
        </span>
      </button>
      <button type="button" disabled={disabled} onClick={() => onToggleReviewed(file.id)} aria-label={reviewed ? '取消已查看' : '标记已查看'} title={reviewed ? '取消已查看' : '标记已查看'} style={{ alignSelf: 'center', background: 'none', border: 'none', color: reviewed ? C.added : C.textWeak, cursor: disabled ? 'wait' : 'pointer', padding: 5, display: 'flex' }}>
        <Check size={12} />
      </button>
    </div>
  );
});

const StatusTag = memo(function StatusTag({ status }: { status: FileChange['status'] }) {
  const color = status === 'A' ? C.added : status === 'D' ? C.deleted : status === 'R' ? C.needPull : C.modified;
  return <span style={{ flexShrink: 0, width: 18, color, background: `color-mix(in srgb, ${color} 13%, transparent)`, borderRadius: 3, padding: '2px 3px', textAlign: 'center', fontSize: 9, fontWeight: 700, fontFamily: 'JetBrains Mono, monospace' }}>{status}</span>;
});

function reviewButtonStyle(reviewed: boolean) {
  return {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 4,
    flexShrink: 0,
    background: reviewed ? `color-mix(in srgb, ${C.added} 9%, transparent)` : C.panel2,
    border: `1px solid ${reviewed ? `color-mix(in srgb, ${C.added} 33%, transparent)` : C.border}`,
    color: reviewed ? C.added : C.textSecondary,
    borderRadius: 5,
    padding: '4px 7px',
    cursor: 'pointer',
    fontSize: 10,
  } as const;
}

const DIFF_LINE_NUMBER_WIDTH = 42;
const DIFF_CELL_HORIZONTAL_PADDING = 20;
const DIFF_DEFAULT_CHARACTER_WIDTH = 7;

function measureDiffCharacterWidth() {
  if (typeof document === 'undefined') return DIFF_DEFAULT_CHARACTER_WIDTH;
  const context = document.createElement('canvas').getContext('2d');
  if (!context) return DIFF_DEFAULT_CHARACTER_WIDTH;
  context.font = '11px "JetBrains Mono", monospace';
  return context.measureText('0').width || DIFF_DEFAULT_CHARACTER_WIDTH;
}

const SideBySideDiff = memo(function SideBySideDiff({ file, loader, position, onPositionChange, onContentChanged }: {
  file: FileChange;
  loader: FileDiffLoader;
  position?: DiffScrollPosition;
  onPositionChange: (position: DiffScrollPosition) => void;
  onContentChanged: () => void;
}) {
  const single = file.status === 'A';
  const leftScrollRef = useRef<HTMLDivElement>(null);
  const rightScrollRef = useRef<HTMLDivElement>(null);
  const scrollFrame = useRef<number | null>(null);
  const positionRef = useRef(position ?? { top: 0, left: 0, right: 0 });
  const onPositionChangeRef = useRef(onPositionChange);
  const onContentChangedRef = useRef(onContentChanged);
  onPositionChangeRef.current = onPositionChange;
  onContentChangedRef.current = onContentChanged;
  const pendingScrollTop = useRef(positionRef.current.top);
  const currentScrollTop = useRef(positionRef.current.top);
  const [state, setState] = useState<DiffLoadState>(() => {
    const cached = loader.peek?.(file);
    return cached ? { status: 'ready', rows: parseSideBySideDisplayRows(cached.content) } : { status: 'loading' };
  });
  const [refreshing, setRefreshing] = useState(false);
  const revision = fileDiffKey(file);
  const [scrollTop, setScrollTop] = useState(positionRef.current.top);
  const [viewportHeight, setViewportHeight] = useState(560);
  const [wrapColumns, setWrapColumns] = useState({ left: 0, right: 0 });
  const [measuredRowHeights, setMeasuredRowHeights] = useState<Map<number, number>>(() => new Map());
  const measuredRowHeightsRef = useRef(new Map<number, number>());
  const pendingRowHeights = useRef(new Map<number, number>());
  const measurementFrame = useRef<number | null>(null);

  const clearMeasuredRowHeights = useCallback(() => {
    if (measurementFrame.current !== null) cancelAnimationFrame(measurementFrame.current);
    measurementFrame.current = null;
    pendingRowHeights.current.clear();
    measuredRowHeightsRef.current.clear();
    setMeasuredRowHeights(previous => previous.size === 0 ? previous : new Map());
  }, []);

  const flushMeasuredRowHeights = useCallback(() => {
    measurementFrame.current = null;
    const pending = pendingRowHeights.current;
    pendingRowHeights.current = new Map();
    if (pending.size === 0) return;
    setMeasuredRowHeights(previous => {
      let next = previous;
      for (const [rowIndex, height] of pending) {
        if (height <= (previous.get(rowIndex) ?? 0)) continue;
        if (next === previous) next = new Map(previous);
        next.set(rowIndex, height);
      }
      return next;
    });
  }, []);

  const reportRowHeight = useCallback((rowIndex: number, height: number, synchronous = false) => {
    const nextHeight = Math.max(DIFF_LINE_HEIGHT, Math.ceil(height));
    const knownHeight = Math.max(
      measuredRowHeightsRef.current.get(rowIndex) ?? 0,
      pendingRowHeights.current.get(rowIndex) ?? 0,
    );
    if (nextHeight <= knownHeight) return;
    measuredRowHeightsRef.current.set(rowIndex, nextHeight);
    pendingRowHeights.current.set(rowIndex, nextHeight);
    if (synchronous) {
      if (measurementFrame.current !== null) cancelAnimationFrame(measurementFrame.current);
      flushMeasuredRowHeights();
    } else if (measurementFrame.current === null) {
      measurementFrame.current = requestAnimationFrame(flushMeasuredRowHeights);
    }
  }, [flushMeasuredRowHeights]);

  useEffect(() => () => {
    if (measurementFrame.current !== null) cancelAnimationFrame(measurementFrame.current);
  }, []);

  useEffect(() => {
    let active = true;
    clearMeasuredRowHeights();
    const cached = loader.peek?.(file);
    if (!cached) setState({ status: 'loading' });
    setRefreshing(Boolean(cached));
    void loader.load(file).then(
      diff => {
        if (!active) return;
        if (cached && cached.content !== diff.content) onContentChangedRef.current();
        setState(current => cached && cached.content === diff.content && current.status === 'ready'
          ? current : { status: 'ready', rows: parseSideBySideDisplayRows(diff.content) });
        setRefreshing(false);
      },
      error => {
        if (active) { setState({ status: 'error', message: error instanceof Error ? error.message : '差异加载失败' }); setRefreshing(false); }
      },
    );
    return () => {
      active = false;
      if (scrollFrame.current !== null) cancelAnimationFrame(scrollFrame.current);
    };
  }, [clearMeasuredRowHeights, revision, loader]);

  useLayoutEffect(() => {
    if (state.status !== 'ready') return;
    const leftNode = leftScrollRef.current;
    const rightNode = rightScrollRef.current;
    if (!rightNode) return;
    const characterWidth = measureDiffCharacterWidth();
    const toColumns = (node: HTMLDivElement) => Math.max(1, Math.floor((node.clientWidth - DIFF_LINE_NUMBER_WIDTH - DIFF_CELL_HORIZONTAL_PADDING) / characterWidth));
    const updateSize = () => {
      const nextViewportHeight = leftNode ? Math.min(leftNode.clientHeight || 560, rightNode.clientHeight || 560) : rightNode.clientHeight || 560;
      setViewportHeight(previous => previous === nextViewportHeight ? previous : nextViewportHeight);
      const nextWrapColumns = { left: toColumns(leftNode ?? rightNode), right: toColumns(rightNode) };
      setWrapColumns(previous => previous.left === nextWrapColumns.left && previous.right === nextWrapColumns.right ? previous : nextWrapColumns);
    };
    updateSize();
    const observer = new ResizeObserver(updateSize);
    if (leftNode) observer.observe(leftNode);
    observer.observe(rightNode);
    return () => observer.disconnect();
  }, [state.status, single]);

  useEffect(() => {
    clearMeasuredRowHeights();
  }, [clearMeasuredRowHeights, wrapColumns.left, wrapColumns.right]);

  const handleScroll = useCallback((event: UIEvent<HTMLDivElement>) => {
    const nextScrollTop = event.currentTarget.scrollTop;
    positionRef.current = { top: nextScrollTop, left: leftScrollRef.current?.scrollLeft ?? 0, right: rightScrollRef.current?.scrollLeft ?? 0 };
    onPositionChangeRef.current(positionRef.current);
    if (nextScrollTop === pendingScrollTop.current && scrollFrame.current !== null) return;
    if (nextScrollTop === currentScrollTop.current && scrollFrame.current === null) return;
    pendingScrollTop.current = nextScrollTop;
    if (scrollFrame.current !== null) cancelAnimationFrame(scrollFrame.current);
    scrollFrame.current = requestAnimationFrame(() => {
      scrollFrame.current = null;
      const next = pendingScrollTop.current;
      currentScrollTop.current = next;
      setScrollTop(next);
      [leftScrollRef.current, rightScrollRef.current].forEach(node => {
        if (node && node.scrollTop !== next) node.scrollTop = next;
      });
    });
  }, []);
  const rows = state.status === 'ready' ? state.rows : EMPTY_DIFF_ROWS;
  const estimatedRowHeights = useMemo(() => {
    const heights = new Array<number>(rows.length);
    if (wrapColumns.left <= 0 || wrapColumns.right <= 0) {
      heights.fill(DIFF_LINE_HEIGHT);
      return heights;
    }
    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index];
      if (!row || row.kind !== 'lines') {
        heights[index] = DIFF_LINE_HEIGHT;
        continue;
      }
      const leftRows = countWrappedLineRows(row.left.text, wrapColumns.left);
      const rightRows = countWrappedLineRows(row.right.text, wrapColumns.right);
      heights[index] = Math.max(leftRows, rightRows) * DIFF_LINE_HEIGHT;
    }
    return heights;
  }, [rows, wrapColumns.left, wrapColumns.right]);
  const rowHeights = useMemo(() => {
    if (measuredRowHeights.size === 0) return estimatedRowHeights;
    const heights = estimatedRowHeights.slice();
    for (const [rowIndex, measuredHeight] of measuredRowHeights) {
      const estimatedHeight = heights[rowIndex] ?? DIFF_LINE_HEIGHT;
      heights[rowIndex] = Math.max(estimatedHeight, measuredHeight);
    }
    return heights;
  }, [estimatedRowHeights, measuredRowHeights]);
  const rowOffsets = useMemo(() => buildDiffRowOffsets(rowHeights), [rowHeights]);
  const viewport = calculateVariableDiffViewport({ rowOffsets, scrollTop, viewportHeight });
  useLayoutEffect(() => {
    if (state.status !== 'ready' || wrapColumns.left <= 0 || wrapColumns.right <= 0) return;
    const left = leftScrollRef.current, right = rightScrollRef.current;
    if (!right) return;
    if (left) {
      left.scrollTop = positionRef.current.top;
      left.scrollLeft = positionRef.current.left;
    }
    right.scrollTop = positionRef.current.top;
    right.scrollLeft = positionRef.current.right;
  }, [state.status, rowOffsets, wrapColumns.left, wrapColumns.right]);

  return (
    <div style={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      {!single && <div style={{ display: 'grid', gridTemplateColumns: '50% 50%', flexShrink: 0, height: 28, lineHeight: '28px', color: C.textWeak, background: C.panel1, borderBottom: `1px solid ${C.border}`, fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}>
        <div style={{ paddingLeft: 12, borderRight: `1px solid ${C.border}` }}>旧版本 / 左侧</div>
        <div style={{ paddingLeft: 12 }}>新版本 / 右侧</div>
      </div>}
      {refreshing && <div role="status" style={{ padding: '4px 12px', color: C.textWeak, fontSize: 10 }}>正在更新差异…</div>}
      {state.status === 'loading' && <div style={{ flex: 1, padding: 18, color: C.textWeak, fontSize: 11 }}>正在读取代码差异…</div>}
      {state.status === 'error' && <div style={{ flex: 1, padding: 18, color: C.deleted, fontSize: 11 }}>{state.message}</div>}
      {state.status === 'ready' && (
        <div style={{ flex: 1, minHeight: 0, display: 'grid', gridTemplateColumns: single ? '100%' : '50% 50%' }}>
          {!single && <DiffColumn
            side="left"
            rows={rows}
            viewport={viewport}
            rowOffsets={rowOffsets}
            scrollRef={leftScrollRef}
            onScroll={handleScroll}
            onRowResize={reportRowHeight}
          />}
          <DiffColumn
            side={single ? 'single' : 'right'}
            rows={rows}
            viewport={viewport}
            rowOffsets={rowOffsets}
            scrollRef={rightScrollRef}
            onScroll={handleScroll}
            onRowResize={reportRowHeight}
          />
        </div>
      )}
    </div>
  );
});

type DiffRowRegistration = (rowIndex: number, node: HTMLDivElement | null) => void;

function DiffColumn({ side, rows, viewport, rowOffsets, scrollRef, onScroll, onRowResize }: {
  side: 'left' | 'right' | 'single';
  rows: SideBySideRow[];
  viewport: ReturnType<typeof calculateVariableDiffViewport>;
  rowOffsets: number[];
  scrollRef: RefObject<HTMLDivElement>;
  onScroll: (event: UIEvent<HTMLDivElement>) => void;
  onRowResize: (rowIndex: number, height: number, synchronous?: boolean) => void;
}) {
  const rowElements = useRef(new Map<number, HTMLDivElement>());
  const resizeObserver = useRef<ResizeObserver | null>(null);
  const registerRow = useCallback<DiffRowRegistration>((rowIndex, node) => {
    const previous = rowElements.current.get(rowIndex);
    if (previous && previous !== node) resizeObserver.current?.unobserve(previous);
    if (!node) {
      rowElements.current.delete(rowIndex);
      return;
    }
    rowElements.current.set(rowIndex, node);
    resizeObserver.current?.observe(node);
  }, []);

  useEffect(() => {
    const observer = new ResizeObserver(entries => {
      for (const entry of entries) {
        const target = entry.target as HTMLElement;
        const rowIndex = Number(target.dataset.diffRowIndex);
        const expectedHeight = Number(target.dataset.diffRowHeight);
        if (Number.isInteger(rowIndex) && (!Number.isFinite(expectedHeight) || entry.contentRect.height > expectedHeight)) {
          onRowResize(rowIndex, entry.contentRect.height);
        }
      }
    });
    resizeObserver.current = observer;
    for (const node of rowElements.current.values()) observer.observe(node);
    return () => {
      observer.disconnect();
      if (resizeObserver.current === observer) resizeObserver.current = null;
    };
  }, [onRowResize]);

  return (
    <div
      ref={scrollRef}
      onScroll={onScroll}
      role="region"
      aria-label={side === 'left' ? '旧版本代码差异' : '新版本代码差异'}
      style={{ minWidth: 0, minHeight: 0, overflow: 'auto', overscrollBehavior: 'contain', scrollbarGutter: 'stable', overflowAnchor: 'none', borderRight: side === 'left' ? `1px solid ${C.border}` : undefined }}
    >
      <div style={{ position: 'relative', minWidth: '100%', width: '100%', height: viewport.totalHeight, contain: 'layout style' }}>
        <div style={{ position: 'absolute', top: viewport.offsetTop, left: 0, right: 0, fontFamily: 'JetBrains Mono, monospace', fontSize: 11 }}>
          {rows.slice(viewport.start, viewport.end).map((row, index) => {
            const rowIndex = viewport.start + index;
            const rowTop = rowOffsets[rowIndex] ?? 0;
            const rowHeight = (rowOffsets[rowIndex + 1] ?? rowTop + DIFF_LINE_HEIGHT) - rowTop;
            return <SideColumnRowView key={rowIndex} row={row} side={side} height={rowHeight} rowIndex={rowIndex} registerRow={registerRow} onResize={onRowResize} />;
          })}
        </div>
      </div>
    </div>
  );
}

const SideColumnRowView = memo(function SideColumnRowView({ row, side, height, rowIndex, registerRow, onResize }: { row: SideBySideRow; side: 'left' | 'right' | 'single'; height: number; rowIndex: number; registerRow: DiffRowRegistration; onResize: (rowIndex: number, height: number, synchronous?: boolean) => void }) {
  const rowRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const node = rowRef.current;
    if (!node) return;
    registerRow(rowIndex, node);
    return () => registerRow(rowIndex, null);
  }, [registerRow, rowIndex]);

  useLayoutEffect(() => {
    const node = rowRef.current;
    if (!node) return;
    const actualHeight = Math.ceil(node.getBoundingClientRect().height);
    if (actualHeight > height) onResize(rowIndex, actualHeight, true);
  }, [height, onResize, rowIndex]);

  return (
    <div ref={rowRef} data-diff-row-index={rowIndex} data-diff-row-height={height} style={{ minHeight: height }}>
      {row.kind === 'meta' && <DiffSpecialRow text={side === 'left' ? row.text : ''} color={C.textWeak} background={C.panel1} minHeight={height} />}
      {row.kind === 'hunk' && <DiffSpecialRow text={side === 'left' ? row.text : ''} color={C.needPull} background={`color-mix(in srgb, ${C.needPull} 7%, transparent)`} minHeight={height} />}
      {row.kind === 'lines' && <DiffCell single={side === 'single'} cell={side === 'left' ? row.left : row.right} minHeight={height} />}
    </div>
  );
});

const DiffSpecialRow = memo(function DiffSpecialRow({ text, color, background, minHeight }: { text: string; color: string; background: string; minHeight: number }) {
  return <div style={{ width: '100%', minWidth: '100%', minHeight, lineHeight: `${DIFF_LINE_HEIGHT}px`, padding: '0 12px', color, background, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', boxSizing: 'border-box' }}>{text || ' '}</div>;
});

const DiffCell = memo(function DiffCell({ cell, minHeight, single }: { single: boolean; cell: SideBySideCell; minHeight: number }) {
  const isAdded = cell.kind === 'added';
  const isDeleted = cell.kind === 'deleted';
  const background = single ? 'transparent' : isAdded ? C.diffAdd : isDeleted ? C.diffDelete : cell.kind === 'empty' ? `color-mix(in srgb, ${C.panel1} 50%, transparent)` : 'transparent';
  const color = single ? C.textPrimary : isAdded ? C.added : isDeleted ? C.deleted : cell.kind === 'empty' ? C.textWeak : C.textSecondary;
  return (
    <div style={{ display: 'flex', alignItems: 'flex-start', width: '100%', minWidth: '100%', minHeight, boxSizing: 'border-box', lineHeight: `${DIFF_LINE_HEIGHT}px`, background, color, borderBottom: single ? undefined : `1px solid color-mix(in srgb, ${C.border} 13%, transparent)` }}>
      <span style={{ position: 'sticky', left: 0, zIndex: 1, alignSelf: 'stretch', flexShrink: 0, width: DIFF_LINE_NUMBER_WIDTH, paddingRight: 8, boxSizing: 'border-box', textAlign: 'right', color: single ? C.added : cell.kind === 'empty' ? C.textWeak : `color-mix(in srgb, ${color} 60%, transparent)`, background: single ? C.diffAdd : background, userSelect: 'none' }}>{cell.lineNumber ?? ''}</span>
      <span style={{ display: 'block', flex: 1, minWidth: 0, padding: '0 10px', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', wordBreak: 'break-word', tabSize: 4 }}>{cell.text || ' '}</span>
    </div>
  );
});
