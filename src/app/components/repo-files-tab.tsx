import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type UIEvent } from 'react';
import { ArrowDown, ArrowUp, File, FileText, LoaderCircle, Search, X } from 'lucide-react';
import { useAppBackend } from '../application/backend-context';
import type { AppSettings, RepoDetail, RepoTreeEntry } from '../domain/types';
import { detectPreviewKind } from '../features/files/file-preview-kind';
import { createFileBrowserSession, isPathWithin, type FileState, type RenderedFile } from '../features/files/file-browser-session';
import { RepoFileTree } from './repo-file-tree';
import { findFileMatches, type FileSearchMatch, type FileSearchOptions } from '../features/files/file-search';
import { clampTreeWidth, treeResizerWidth, treeWidthDefault, treeWidthMax, treeWidthMin, treeWidthStep } from '../features/files/tree-width';
import { resolveMarkdownLink } from '../features/files/markdown-links';
import { treeEntryCopyValues } from '../features/files/tree-context-actions';
import { C } from '../theme';
import type { FilePreviewRenderer } from '../features/files/file-renderer';
import { useWindowActivity } from '../application/use-window-activity';

export interface RepoFilePosition {
  selectedPath: string;
  expandedPaths: string[];
  treeScrollTop: number;
  previewScrollTop: number;
  markdownView: 'preview' | 'raw';
  wrapLines: boolean;
}

interface RepoFilesTabProps {
  repo: RepoDetail;
  settings: AppSettings;
  active: boolean;
  position?: RepoFilePosition;
  onPositionChange: (position: RepoFilePosition) => void;
  onFileTreeWidthChange: (width: number) => void;
  onError: (error: unknown, fallback: string) => void;
}

type MarkdownView = 'preview' | 'raw';

// Effect: 高亮与 Markdown 渲染器只在首次需要时加载，不打开代码/Markdown 文件的会话不付这份体积。
let rendererPromise: Promise<FilePreviewRenderer> | null = null;
function loadFilePreviewRenderer() {
  rendererPromise ??= import('../features/files/file-renderer');
  return rendererPromise;
}

export function RepoFilesTab({ repo, settings, active, position, onPositionChange, onFileTreeWidthChange, onError }: RepoFilesTabProps) {
  const backend = useAppBackend();
  const windowActive = useWindowActivity();
  const positionRef = useRef<RepoFilePosition>(position ?? { selectedPath: '', expandedPaths: [''], treeScrollTop: 0, previewScrollTop: 0, markdownView: 'preview', wrapLines: true });
  const [expandedPaths, setExpandedPaths] = useState<ReadonlySet<string>>(() => new Set(positionRef.current.expandedPaths));
  const [selectedPath, setSelectedPath] = useState(positionRef.current.selectedPath);
  const [markdownView, setMarkdownView] = useState<MarkdownView>(positionRef.current.markdownView);
  const [wrapLines, setWrapLines] = useState(positionRef.current.wrapLines);
  const [anchorTarget, setAnchorTarget] = useState<{ path: string; fragment: string; id: number } | null>(null);
  const anchorSequence = useRef(0);
  const treeRef = useRef<HTMLDivElement | null>(null);
  const restoringTree = useRef(positionRef.current.treeScrollTop > 0);
  const expandedPathsRef = useRef(expandedPaths);
  const selectedPathRef = useRef(selectedPath);
  // Rule: 后端读取始终取最新设置，但设置对象换新不得重建读取回调，否则每次保存设置都会重读已展开目录与当前文件。
  const settingsRef = useRef(settings);
  expandedPathsRef.current = expandedPaths;
  selectedPathRef.current = selectedPath;
  settingsRef.current = settings;
  const session = useMemo(() => createFileBrowserSession({
    repoId: repo.id,
    target: { path: repo.path, category: repo.category },
    backend,
    getSettings: () => settingsRef.current,
    onChange: next => setReading(next),
    loadRenderer: loadFilePreviewRenderer,
  }), [backend, repo.id, repo.path, repo.category]);
  const [reading, setReading] = useState(session.readState);
  const { directories, fileState, renderedFile, renderNotice } = reading;
  const { loadDirectory, loadFile } = session;
  const onPositionChangeRef = useRef(onPositionChange);
  onPositionChangeRef.current = onPositionChange;
  const readingActiveRef = useRef(active && windowActive);
  readingActiveRef.current = active && windowActive;
  const rememberPosition = useCallback((next: Partial<RepoFilePosition>) => {
    positionRef.current = { ...positionRef.current, ...next };
    onPositionChangeRef.current(positionRef.current);
  }, []);
  const handleMarkdownViewChange = useCallback((view: MarkdownView) => { setMarkdownView(view); rememberPosition({ markdownView: view }); }, [rememberPosition]);
  const handleWrapLinesChange = useCallback((value: boolean) => { setWrapLines(value); rememberPosition({ wrapLines: value }); }, [rememberPosition]);
  const getPreviewScrollTop = useCallback(() => positionRef.current.previewScrollTop, []);
  const handlePreviewScrollTopChange = useCallback((value: number) => { if (readingActiveRef.current) rememberPosition({ previewScrollTop: value }); }, [rememberPosition]);
  const handleAnchorHandled = useCallback(() => setAnchorTarget(null), []);

  const filesLayoutRef = useRef<HTMLDivElement | null>(null);
  const sidebarRef = useRef<HTMLDivElement | null>(null);
  const [treeWidth, setTreeWidth] = useState(settings.fileTreeWidths[repo.id] ?? treeWidthDefault);
  const [layoutWidth, setLayoutWidth] = useState(0);
  const [resizingTree, setResizingTree] = useState(false);
  const [contextMenu, setContextMenu] = useState<{ entry: RepoTreeEntry; x: number; y: number } | null>(null);
  const treeResize = useRef<{ pointerId: number; startX: number; startWidth: number; lastWidth: number } | null>(null);
  const effectiveTreeWidth = clampTreeWidth(treeWidth, layoutWidth);
  const treeWidthUpperBound = treeWidthMax(layoutWidth);

  useLayoutEffect(() => {
    const element = filesLayoutRef.current;
    if (!element) return;
    setLayoutWidth(element.clientWidth);
    const observer = new ResizeObserver(() => setLayoutWidth(element.clientWidth));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!resizingTree) return;
    // Flow: 拖动期间指针会离开分割条，游标与文本选择由 body 类统一压制。
    document.body.classList.add('repo-files-resizing');
    return () => document.body.classList.remove('repo-files-resizing');
  }, [resizingTree]);

  const handleTreeResizeStart = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    treeResize.current = { pointerId: event.pointerId, startX: event.clientX, startWidth: effectiveTreeWidth, lastWidth: effectiveTreeWidth };
    event.currentTarget.setPointerCapture(event.pointerId);
    setResizingTree(true);
  };

  const handleTreeResizeMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = treeResize.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    // Rule: 拖动中直接写侧栏 DOM 宽度，不让大文件树在每次指针移动时整体重渲染；React 只在 style 值变化时覆盖 DOM，其他重渲染不会把宽度打回。
    const width = clampTreeWidth(drag.startWidth + event.clientX - drag.startX, layoutWidth);
    drag.lastWidth = width;
    if (sidebarRef.current) sidebarRef.current.style.width = `${width}px`;
  };

  const handleTreeResizeEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = treeResize.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    treeResize.current = null;
    setResizingTree(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    setTreeWidth(drag.lastWidth);
    onFileTreeWidthChange(drag.lastWidth);
  };

  const handleTreeResizeKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = event.key === 'ArrowLeft' ? -treeWidthStep : event.key === 'ArrowRight' ? treeWidthStep : 0;
    if (!step) return;
    event.preventDefault();
    const next = clampTreeWidth(effectiveTreeWidth + step, layoutWidth);
    if (next === effectiveTreeWidth) return;
    setTreeWidth(next);
    onFileTreeWidthChange(next);
  };

  // Flow: 重新进入或重获焦点时更新已展开目录，并按版本检查当前文件；正文只在版本变化时重读。
  const refreshView = useCallback(() => {
    for (const path of expandedPathsRef.current) void loadDirectory(path);
    if (selectedPathRef.current) void loadFile(selectedPathRef.current, false, true);
  }, [loadDirectory, loadFile]);

  useEffect(() => {
    if (!active || !windowActive) {
      // Rule: 切换页签或失焦只暂停自动刷新；阅读数据保留到切换项目或卸载时释放。
      setContextMenu(null);
      return;
    }
    refreshView();
  }, [active, windowActive, refreshView]);

  useEffect(() => {
    if (!active || !windowActive || !selectedPath) return;
    // Rule: 只检查当前文件元数据；未变化时不传输正文、不重新渲染，后台或失焦时停止检查。
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && document.hasFocus()) void loadFile(selectedPath, false, true);
    }, 3000);
    return () => window.clearInterval(timer);
  }, [active, windowActive, selectedPath, loadFile]);

  useLayoutEffect(() => {
    if (!active || !windowActive || !restoringTree.current || !treeRef.current) return;
    treeRef.current.scrollTop = positionRef.current.treeScrollTop;
    if ([...expandedPaths].every(path => directories[path] && directories[path].status !== 'loading')) restoringTree.current = false;
  }, [directories, expandedPaths, active, windowActive]);

  useEffect(() => () => session.release(), [session]);

  const toggleDirectory = (path: string) => {
    if (expandedPaths.has(path)) {
      const next = new Set(expandedPaths);
      for (const expandedPath of expandedPaths) {
        if (isPathWithin(expandedPath, path)) next.delete(expandedPath);
      }
      setExpandedPaths(next);
      rememberPosition({ expandedPaths: [...next] });
      // Effect: 会话同时释放子树缓存并使对应在途请求失效。
      session.releaseDirectory(path);
      return;
    }
    const next = new Set(expandedPaths).add(path);
    setExpandedPaths(next);
    rememberPosition({ expandedPaths: [...next] });
    void loadDirectory(path);
  };

  const selectFile = (path: string) => {
    setSelectedPath(path);
    setAnchorTarget(null);
    setMarkdownView('preview');
    rememberPosition({ selectedPath: path, previewScrollTop: 0, markdownView: 'preview' });
    void loadFile(path, true);
  };

  // Flow: 打开 Markdown 内部链接时先展开目标的祖先目录，使文件树定位到同一文件。
  const openLinkedFile = useCallback((path: string, fragment?: string) => {
    if (fragment) setAnchorTarget({ path, fragment, id: ++anchorSequence.current });
    if (path === selectedPath && fileState.status === 'loaded') return;
    const ancestors = path.split('/').slice(0, -1).reduce<string[]>(
      (accumulator, segment) => [...accumulator, accumulator.length ? `${accumulator[accumulator.length - 1]}/${segment}` : segment],
      [],
    );
    if (ancestors.length > 0) {
      const next = new Set([...expandedPaths, ...ancestors]);
      setExpandedPaths(next);
      rememberPosition({ expandedPaths: [...next] });
      for (const ancestor of ancestors) void loadDirectory(ancestor);
    }
    setSelectedPath(path);
    setMarkdownView('preview');
    rememberPosition({ selectedPath: path, previewScrollTop: 0, markdownView: 'preview' });
    void loadFile(path, true);
  }, [selectedPath, fileState.status, expandedPaths, loadDirectory, loadFile, rememberPosition]);

  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    const handleKeyDown = (event: globalThis.KeyboardEvent) => { if (event.key === 'Escape') close(); };
    document.addEventListener('pointerdown', close);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('blur', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('blur', close);
    };
  }, [contextMenu]);

  useEffect(() => { if (!active) setContextMenu(null); }, [active]);

  const handleTreeContextMenu = (event: ReactMouseEvent<HTMLButtonElement>, entry: RepoTreeEntry) => {
    event.preventDefault();
    setContextMenu({ entry, x: Math.max(0, Math.min(event.clientX, window.innerWidth - 208)), y: Math.max(0, Math.min(event.clientY, window.innerHeight - 156)) });
  };

  const copyTreeEntry = (value: string) => {
    try {
      void navigator.clipboard.writeText(value).catch(error => onError(error, '复制失败'));
    } catch (error) {
      onError(error, '复制失败');
    }
  };

  // Rule: 右键菜单作用于被点击的条目，不重复仓库根目录的“文件夹”按钮。
  const revealTreeEntry = (entry: RepoTreeEntry) => {
    void backend.revealInExplorer(treeEntryCopyValues(repo.path, entry).absolutePath).catch(error => onError(error, '在资源管理器中打开失败'));
  };

  const contextValues = contextMenu ? treeEntryCopyValues(repo.path, contextMenu.entry) : null;

  const handlePreviewClick = useCallback((event: ReactMouseEvent<HTMLDivElement>) => {
    const anchor = (event.target as HTMLElement).closest('a');
    const href = anchor?.getAttribute('data-md-href');
    if (!href || !renderedFile) return;
    // Rule: 仓库内容不得让 WebView 自行导航；外链与安全的仓库内锚点在应用内分流。
    event.preventDefault();
    const link = resolveMarkdownLink(renderedFile.path, href);
    if (link.kind === 'external') void backend.openExternalURL(link.url);
    else if (link.kind === 'repo-file') openLinkedFile(link.path, link.fragment);
  }, [backend, renderedFile, openLinkedFile]);

  return (
    <div ref={filesLayoutRef} className="repo-files-workbench" style={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', background: 'var(--file-reader-bg)' }}>
      <div ref={sidebarRef} style={{ width: effectiveTreeWidth, flexShrink: 0, display: 'flex', flexDirection: 'column', borderRight: '1px solid var(--file-reader-border)', background: 'var(--file-reader-sidebar-bg)' }}>
        <div style={{ height: 34, padding: '0 12px', display: 'flex', alignItems: 'center', color: 'var(--file-reader-muted)', fontSize: 10, fontWeight: 600, letterSpacing: '0.08em', borderBottom: '1px solid var(--file-reader-border)' }}>
          资源管理器
        </div>
        <RepoFileTree
            scrollRef={treeRef}
            initialScrollTop={positionRef.current.treeScrollTop}
            onScrollTopChange={treeScrollTop => { if (active && windowActive && !restoringTree.current) rememberPosition({ treeScrollTop }); }}
            directories={directories}
            expandedPaths={expandedPaths}
            selectedPath={selectedPath}
            onToggleDirectory={toggleDirectory}
            onSelectFile={entry => void selectFile(entry.path)}
            onRetryDirectory={path => void loadDirectory(path)}
            onContextMenu={handleTreeContextMenu}
        />
        <div title={repo.path} style={{ padding: '7px 10px', borderTop: '1px solid var(--file-reader-border)', color: 'var(--file-reader-muted)', fontSize: 10, fontFamily: 'JetBrains Mono, monospace', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {repo.path}
        </div>
      </div>

      {contextMenu && contextValues && active && (
        <div role="menu" aria-label={`${contextMenu.entry.name} 操作`} onPointerDown={event => event.stopPropagation()} style={{ position: 'fixed', left: contextMenu.x, top: contextMenu.y, zIndex: 40, width: 208, padding: '4px 0', background: 'var(--file-reader-code-bg)', border: '1px solid var(--file-reader-border)', borderRadius: 8, boxShadow: '0 12px 30px rgba(0,0,0,0.4)' }}>
          {[
            { label: '在资源管理器中打开', action: () => revealTreeEntry(contextMenu.entry) },
            { label: '复制文件名称', action: () => copyTreeEntry(contextValues.name) },
            { label: '复制文件相对路径', action: () => copyTreeEntry(contextValues.relativePath) },
            { label: '复制文件绝对路径', action: () => copyTreeEntry(contextValues.absolutePath) },
          ].map(({ label, action }) => (
            <button key={label} className="repo-file-context-action" type="button" role="menuitem" onClick={() => { setContextMenu(null); action(); }} style={{ display: 'block', width: '100%', padding: '7px 12px', border: 0, background: 'transparent', color: 'var(--file-reader-text)', textAlign: 'left', fontSize: 12, cursor: 'pointer' }}>
              {label}
            </button>
          ))}
        </div>
      )}

      <div
        role="separator"
        tabIndex={0}
        aria-orientation="vertical"
        aria-label="调整文件树宽度"
        aria-valuemin={treeWidthMin}
        aria-valuemax={Number.isFinite(treeWidthUpperBound) ? Math.round(treeWidthUpperBound) : undefined}
        aria-valuenow={Math.round(effectiveTreeWidth)}
        data-dragging={resizingTree ? 'true' : 'false'}
        className="repo-files-resizer"
        onPointerDown={handleTreeResizeStart}
        onPointerMove={handleTreeResizeMove}
        onPointerUp={handleTreeResizeEnd}
        onPointerCancel={handleTreeResizeEnd}
        onKeyDown={handleTreeResizeKeyDown}
        style={{ width: treeResizerWidth, flexShrink: 0, cursor: 'col-resize', touchAction: 'none' }}
      />

      <div className="repo-file-reader" style={{ position: 'relative', flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', background: 'var(--file-reader-bg)' }}>
        <FilePreview
          active={active}
          state={fileState}
          renderedFile={renderedFile}
          notice={renderNotice}
          markdownView={markdownView}
          onMarkdownViewChange={handleMarkdownViewChange}
          wrapLines={wrapLines}
          onWrapLinesChange={handleWrapLinesChange}
          getScrollTop={getPreviewScrollTop}
          onScrollTopChange={handlePreviewScrollTopChange}
          anchorTarget={anchorTarget}
          onAnchorHandled={handleAnchorHandled}
          onPreviewClick={handlePreviewClick}
        />
      </div>
    </div>
  );
}

const FilePreview = memo(function FilePreview({
  active,
  state,
  renderedFile,
  notice,
  markdownView,
  onMarkdownViewChange,
  wrapLines,
  onWrapLinesChange,
  getScrollTop,
  onScrollTopChange,
  anchorTarget,
  onAnchorHandled,
  onPreviewClick,
}: {
  active: boolean;
  state: FileState;
  renderedFile: RenderedFile | null;
  notice: string | null;
  markdownView: MarkdownView;
  onMarkdownViewChange: (view: MarkdownView) => void;
  wrapLines: boolean;
  onWrapLinesChange: (value: boolean) => void;
  getScrollTop: () => number;
  onScrollTopChange: (value: number) => void;
  anchorTarget: { path: string; fragment: string; id: number } | null;
  onAnchorHandled: () => void;
  onPreviewClick: (event: ReactMouseEvent<HTMLDivElement>) => void;
}) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOptions, setSearchOptions] = useState<FileSearchOptions>({ caseSensitive: false, wholeWord: false, useRegex: false });
  const [activeMatchIndex, setActiveMatchIndex] = useState(-1);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const activeMatchRef = useRef<HTMLElement | null>(null);
  const bodyRef = useRef<HTMLElement | null>(null);
  const restoringPreview = useRef(getScrollTop() > 0);
  const [anchorNotice, setAnchorNotice] = useState('');
  const file = state.status === 'loaded' ? state.file : null;
  const searchResult = useMemo(
    () => findFileMatches(file?.content ?? '', searchQuery, searchOptions),
    [file?.content, searchOptions, searchQuery],
  );
  const normalizedMatchIndex = searchResult.matches.length === 0
    ? -1
    : Math.min(Math.max(activeMatchIndex, 0), searchResult.matches.length - 1);

  const openSearch = () => {
    if (!file) return;
    setSearchOpen(true);
    window.requestAnimationFrame(() => {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    });
  };

  const closeSearch = () => setSearchOpen(false);
  const navigateMatch = (offset: number) => {
    if (searchResult.matches.length === 0) return;
    setActiveMatchIndex(current => {
      const index = current < 0 ? 0 : current;
      return (index + offset + searchResult.matches.length) % searchResult.matches.length;
    });
  };

  useEffect(() => {
    setActiveMatchIndex(searchResult.matches.length > 0 ? 0 : -1);
  }, [file?.path, searchOptions, searchQuery, searchResult.matches.length]);

  useEffect(() => {
    if (!searchOpen || normalizedMatchIndex < 0) return;
    activeMatchRef.current?.scrollIntoView({ block: 'center', inline: 'nearest' });
  }, [normalizedMatchIndex, searchOpen, searchResult.matches]);

  useEffect(() => {
    if (!active) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        openSearch();
      } else if (event.key === 'Escape' && searchOpen) {
        event.preventDefault();
        closeSearch();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [active, file, searchOpen]);

  const path = state.status === 'loaded' ? state.file.path : state.status === 'idle' ? '' : state.path;
  const kind = file ? detectPreviewKind(file.path) : 'text';
  const activeHtml = file && renderedFile && renderedFile.path === file.path ? renderedFile.html : null;
  const showSearchText = Boolean(file && searchOpen && searchQuery && !searchResult.error);
  const showMarkdownPreview = !showSearchText && kind === 'markdown' && activeHtml !== null && markdownView === 'preview';
  const showHighlightedCode = !showSearchText && kind === 'code' && activeHtml !== null;

  useLayoutEffect(() => {
    if (!bodyRef.current) return;
    bodyRef.current.scrollTop = getScrollTop();
    if (file && (kind === 'text' || activeHtml !== null || notice)) restoringPreview.current = false;
  }, [file?.path, state.status, activeHtml, markdownView, showSearchText, wrapLines, notice]);

  useLayoutEffect(() => { setAnchorNotice(''); }, [file?.path]);

  useLayoutEffect(() => {
    if (!anchorTarget || file?.path !== anchorTarget.path || !showMarkdownPreview || !bodyRef.current) return;
    const body = bodyRef.current;
    const heading = Array.from(body.querySelectorAll('[id]')).find(element => element.id === anchorTarget.fragment);
    if (heading) {
      body.scrollTop += heading.getBoundingClientRect().top - body.getBoundingClientRect().top - 12;
      onScrollTopChange(body.scrollTop);
      setAnchorNotice('');
    } else {
      setAnchorNotice(`未找到章节：${anchorTarget.fragment}`);
    }
    onAnchorHandled();
  }, [anchorTarget, file?.path, showMarkdownPreview, activeHtml]);

  if (state.status === 'idle') {
    return (
      <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: 10, color: 'var(--file-reader-muted)' }}>
        <FileText size={30} strokeWidth={1.4} />
        <span style={{ fontSize: 12 }}>从左侧选择文件以查看内容</span>
      </div>
    );
  }

  const handleBodyScroll = (event: UIEvent<HTMLElement>) => {
    if (!restoringPreview.current) onScrollTopChange(event.currentTarget.scrollTop);
  };
  const setBodyRef = (element: HTMLElement | null) => { bodyRef.current = element; };
  const textStyle = { ...previewBodyStyle, whiteSpace: wrapLines ? 'pre-wrap' : 'pre', overflowWrap: wrapLines ? 'anywhere' : 'normal' } as const;

  return (
    <>
      <div style={{ height: 34, padding: '0 12px', display: 'flex', alignItems: 'center', gap: 8, borderBottom: '1px solid var(--file-reader-border)', background: 'var(--file-reader-bg)', color: 'var(--file-reader-muted)', flexShrink: 0 }}>
        <File size={13} color="var(--file-reader-muted)" />
        <span title={path} style={{ minWidth: 0, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 11, fontFamily: 'JetBrains Mono, monospace' }}>{path}</span>
        {(notice || anchorNotice) && <span title={notice || anchorNotice} style={{ color: 'var(--file-reader-muted)', fontSize: 10, flexShrink: 0, maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{notice || anchorNotice}</span>}
        {file && <div style={{ display: 'flex', gap: 2, flexShrink: 0 }}>
          {kind === 'markdown' && activeHtml !== null && <>
            <ViewModeButton active={markdownView === 'preview'} label="预览" onClick={() => onMarkdownViewChange('preview')} />
            <ViewModeButton active={markdownView === 'raw'} label="原文" onClick={() => onMarkdownViewChange('raw')} />
          </>}
          <ViewModeButton active={wrapLines} label="自动换行" onClick={() => onWrapLinesChange(!wrapLines)} />
        </div>}
        {file && <span style={{ color: 'var(--file-reader-muted)', fontSize: 10, flexShrink: 0 }}>{formatBytes(file.size)}</span>}
        <FindIconButton label="在当前文件中查找 (Ctrl+F)" disabled={!file} onClick={openSearch}>
          <Search size={13} />
        </FindIconButton>
      </div>
      {file && searchOpen && (
        <div
          role="search"
          aria-label="在当前文件中查找"
          style={{
            position: 'absolute',
            zIndex: 4,
            top: 41,
            right: 12,
            width: 'min(500px, calc(100% - 24px))',
            minHeight: 40,
            padding: '6px 7px',
            display: 'flex',
            alignItems: 'center',
            gap: 4,
            border: '1px solid var(--file-reader-border)',
            borderRadius: 8,
            background: 'var(--file-reader-code-bg)',
            boxShadow: '0 10px 28px rgba(0, 0, 0, 0.35)',
          }}
        >
          <input
            ref={searchInputRef}
            value={searchQuery}
            onChange={event => setSearchQuery(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter') {
                event.preventDefault();
                navigateMatch(event.shiftKey ? -1 : 1);
              } else if (event.key === 'Escape') {
                event.preventDefault();
                closeSearch();
              }
            }}
            aria-invalid={Boolean(searchResult.error)}
            aria-label="查找"
            placeholder="查找"
            spellCheck={false}
            style={{
              minWidth: 100,
              flex: 1,
              height: 27,
              padding: '0 8px',
              border: `1px solid ${searchResult.error ? C.conflict : 'var(--file-reader-border)'}`,
              borderRadius: 5,
              outline: 'none',
              background: 'var(--file-reader-bg)',
              color: 'var(--file-reader-text)',
              fontFamily: 'JetBrains Mono, Consolas, monospace',
              fontSize: 11,
            }}
          />
          <FindOptionButton label="Aa" title="区分大小写" active={searchOptions.caseSensitive} onClick={() => setSearchOptions(current => ({ ...current, caseSensitive: !current.caseSensitive }))} />
          <FindOptionButton label="ab" title="全字匹配" active={searchOptions.wholeWord} underlined onClick={() => setSearchOptions(current => ({ ...current, wholeWord: !current.wholeWord }))} />
          <FindOptionButton label=".*" title="使用正则表达式" active={searchOptions.useRegex} onClick={() => setSearchOptions(current => ({ ...current, useRegex: !current.useRegex }))} />
          <span
            title={searchResult.error ?? (searchResult.matches.length > maxSimultaneousHighlights ? '匹配较多，仅高亮当前结果' : undefined)}
            style={{ width: 58, flexShrink: 0, color: searchResult.error ? C.conflict : 'var(--file-reader-muted)', fontSize: 10, textAlign: 'center', whiteSpace: 'nowrap' }}
          >
            {searchResult.error ? '表达式无效' : searchQuery ? (searchResult.matches.length > 0 ? `${normalizedMatchIndex + 1}/${searchResult.matches.length}` : '无结果') : ''}
          </span>
          <FindIconButton label="上一个匹配项 (Shift+Enter)" disabled={searchResult.matches.length === 0} onClick={() => navigateMatch(-1)}>
            <ArrowUp size={14} />
          </FindIconButton>
          <FindIconButton label="下一个匹配项 (Enter)" disabled={searchResult.matches.length === 0} onClick={() => navigateMatch(1)}>
            <ArrowDown size={14} />
          </FindIconButton>
          <FindIconButton label="关闭 (Esc)" onClick={closeSearch}>
            <X size={14} />
          </FindIconButton>
        </div>
      )}
      {state.status === 'loading' && (
        <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, color: 'var(--file-reader-muted)', fontSize: 12 }}>
          <LoaderCircle size={14} /> 正在读取文件…
        </div>
      )}
      {state.status === 'error' && (
        <div style={{ margin: 16, padding: '10px 12px', border: `1px solid color-mix(in srgb, ${C.conflict} 27%, transparent)`, borderRadius: 7, background: `color-mix(in srgb, ${C.conflict} 6%, transparent)`, color: C.conflict, fontSize: 11, lineHeight: 1.6 }}>
          {state.message}
        </div>
      )}
      {file && showSearchText && (
        <SearchableFileText
          content={file.content}
          matches={searchResult.matches}
          activeIndex={normalizedMatchIndex}
          wrapLines={wrapLines}
          onScroll={handleBodyScroll}
          onBodyRef={setBodyRef}
          onActiveMatch={element => { activeMatchRef.current = element; }}
        />
      )}
      {file && showMarkdownPreview && (
        <div ref={setBodyRef} onScroll={handleBodyScroll} className="repo-file-preview-scroll" style={previewBodyStyle}>
          <div className="file-preview-markdown" data-wrap={wrapLines} onClick={onPreviewClick} dangerouslySetInnerHTML={{ __html: activeHtml ?? '' }} />
        </div>
      )}
      {file && !showMarkdownPreview && showHighlightedCode && (
        <pre ref={setBodyRef} onScroll={handleBodyScroll} className="repo-file-preview-scroll" style={textStyle}>
          <code className="hljs" style={{ ...codeTextStyle, whiteSpace: wrapLines ? 'pre-wrap' : 'pre', overflowWrap: wrapLines ? 'anywhere' : 'normal' }} dangerouslySetInnerHTML={{ __html: activeHtml ?? '' }} />
        </pre>
      )}
      {file && !showSearchText && !showMarkdownPreview && !showHighlightedCode && (
        <pre ref={setBodyRef} onScroll={handleBodyScroll} className="repo-file-preview-scroll" style={textStyle}>
          {file.content}
        </pre>
      )}
    </>
  );
});

const maxSimultaneousHighlights = 5000;

function SearchableFileText({
  content,
  matches,
  activeIndex,
  wrapLines,
  onScroll,
  onBodyRef,
  onActiveMatch,
}: {
  content: string;
  matches: FileSearchMatch[];
  activeIndex: number;
  wrapLines: boolean;
  onScroll: (event: UIEvent<HTMLElement>) => void;
  onBodyRef: (element: HTMLElement | null) => void;
  onActiveMatch: (element: HTMLElement | null) => void;
}) {
  const activeMatch = matches[activeIndex];
  const visibleMatches = matches.length > maxSimultaneousHighlights && activeMatch ? [activeMatch] : matches;
  const nodes: ReactNode[] = [];
  let cursor = 0;

  visibleMatches.forEach((match, index) => {
    if (match.start > cursor) nodes.push(content.slice(cursor, match.start));
    const current = match === activeMatch;
    const zeroWidth = match.start === match.end;
    nodes.push(
      <mark
        key={`${match.start}:${match.end}:${index}`}
        ref={current ? onActiveMatch : undefined}
        style={{
          display: zeroWidth ? 'inline-block' : undefined,
          width: zeroWidth ? 2 : undefined,
          minHeight: zeroWidth ? '1em' : undefined,
          padding: 0,
          borderRadius: 2,
          outline: current ? `1px solid ${C.modified}` : 'none',
          background: current ? C.modified : `color-mix(in srgb, ${C.btnPrimary} 40%, transparent)`,
          color: current ? C.appBg : C.textPrimary,
        }}
      >
        {zeroWidth ? '\u200b' : content.slice(match.start, match.end)}
      </mark>,
    );
    cursor = match.end;
  });
  if (cursor < content.length) nodes.push(content.slice(cursor));

  return <pre ref={onBodyRef} onScroll={onScroll} className="repo-file-preview-scroll" style={{ ...previewBodyStyle, ...codeTextStyle, whiteSpace: wrapLines ? 'pre-wrap' : 'pre', overflowWrap: wrapLines ? 'anywhere' : 'normal' }}>{nodes}</pre>;
}

function FindOptionButton({
  label,
  title,
  active,
  underlined = false,
  onClick,
}: {
  label: string;
  title: string;
  active: boolean;
  underlined?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={active}
      onClick={onClick}
      style={{
        width: 27,
        height: 27,
        flexShrink: 0,
        padding: 0,
        border: `1px solid ${active ? 'var(--file-reader-link)' : 'transparent'}`,
        borderRadius: 5,
        background: active ? 'var(--file-reader-border)' : 'transparent',
        color: active ? 'var(--file-reader-heading)' : 'var(--file-reader-muted)',
        cursor: 'pointer',
        fontFamily: 'JetBrains Mono, Consolas, monospace',
        fontSize: 11,
        textDecoration: underlined ? 'underline' : 'none',
        textUnderlineOffset: 2,
      }}
    >
      {label}
    </button>
  );
}

function FindIconButton({
  label,
  disabled = false,
  onClick,
  children,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      style={{
        width: 25,
        height: 25,
        flexShrink: 0,
        padding: 0,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        border: '1px solid transparent',
        borderRadius: 5,
        background: 'transparent',
        color: 'var(--file-reader-muted)',
        cursor: disabled ? 'default' : 'pointer',
        opacity: disabled ? 0.55 : 1,
      }}
    >
      {children}
    </button>
  );
}

function ViewModeButton({ active, label, onClick }: { active: boolean; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      style={{
        border: `1px solid ${active ? 'var(--file-reader-border)' : 'transparent'}`,
        borderRadius: 6,
        background: active ? 'var(--file-reader-code-bg)' : 'transparent',
        color: active ? 'var(--file-reader-heading)' : 'var(--file-reader-muted)',
        cursor: 'pointer',
        fontFamily: 'inherit',
        fontSize: 10,
        padding: '2px 8px',
      }}
    >
      {label}
    </button>
  );
}

const previewBodyStyle = {
  flex: 1,
  minWidth: 0,
  minHeight: 0,
  margin: 0,
  padding: '14px 16px 28px',
  overflow: 'auto',
  background: 'var(--file-reader-bg)',
  color: 'var(--file-reader-text)',
} as const;

const codeTextStyle = {
  color: 'var(--file-reader-code-text)',
  fontFamily: 'JetBrains Mono, Consolas, monospace',
  fontSize: 12,
  lineHeight: 1.65,
  tabSize: 2,
  whiteSpace: 'pre',
} as const;

function formatBytes(size: number) {
  if (size < 1024) return `${size} B`;
  return `${(size / 1024).toFixed(1)} KB`;
}
