import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { Archive, Bot, ChevronDown, ChevronRight, File, FileImage, FileText, Folder, FolderOpen, GitBranch, LoaderCircle } from 'lucide-react';
import type { RepoTreeEntry } from '../domain/types';
import type { DirectoryState } from '../features/files/file-browser-session';
import { fileIconKind, folderIconColor } from '../features/files/file-icon-kind';
import { FILE_TREE_ROW_HEIGHT, fileTreeViewport, flattenFileTree } from '../features/files/file-tree-viewport';
import { C } from '../theme';

export function RepoFileTree({ directories, expandedPaths, selectedPath, scrollRef, initialScrollTop, onScrollTopChange, onToggleDirectory, onSelectFile, onRetryDirectory, onContextMenu }: {
  directories: Record<string, DirectoryState>;
  expandedPaths: ReadonlySet<string>;
  selectedPath: string;
  scrollRef: RefObject<HTMLDivElement>;
  initialScrollTop: number;
  onScrollTopChange: (top: number) => void;
  onToggleDirectory: (path: string) => void;
  onSelectFile: (entry: RepoTreeEntry) => void;
  onRetryDirectory: (path: string) => void;
  onContextMenu: (event: MouseEvent<HTMLButtonElement>, entry: RepoTreeEntry) => void;
}) {
  const rows = useMemo(() => flattenFileTree(directories, expandedPaths), [directories, expandedPaths]);
  const [scrollTop, setScrollTop] = useState(initialScrollTop);
  const [height, setHeight] = useState(600);
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const pendingFocus = useRef<string | null>(null);
  const frame = useRef<number | null>(null);
  const latestTop = useRef(initialScrollTop);
  const viewport = fileTreeViewport(rows.length, scrollTop, height);
  const indexes = Array.from({ length: viewport.end - viewport.start }, (_, index) => viewport.start + index);
  const focusedIndex = focusedKey === null ? -1 : rows.findIndex(row => row.key === focusedKey);
  // Guarantee: 滚出视口的焦点行继续挂载，键盘焦点不会因窗口裁剪丢失。
  if (focusedIndex >= 0 && (focusedIndex < viewport.start || focusedIndex >= viewport.end)) {
    indexes.push(focusedIndex);
    indexes.sort((left, right) => left - right);
  }

  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const updateSize = () => { if (element.clientHeight > 0) setHeight(element.clientHeight); };
    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(element);
    return () => {
      observer.disconnect();
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      frame.current = null;
    };
  }, [scrollRef]);

  useLayoutEffect(() => {
    if (!pendingFocus.current) return;
    const button = scrollRef.current?.querySelector<HTMLButtonElement>(`[data-tree-index="${rows.findIndex(row => row.key === pendingFocus.current)}"] button`);
    if (button) { button.focus({ preventScroll: true }); pendingFocus.current = null; }
  });

  const focusRow = (index: number) => {
    const row = rows[index], element = scrollRef.current;
    if (!row || !element) return;
    const top = 5 + index * FILE_TREE_ROW_HEIGHT;
    if (top < element.scrollTop) element.scrollTop = top;
    else if (top + FILE_TREE_ROW_HEIGHT > element.scrollTop + height) element.scrollTop = top + FILE_TREE_ROW_HEIGHT - height;
    latestTop.current = element.scrollTop;
    setScrollTop(element.scrollTop);
    onScrollTopChange(element.scrollTop);
    pendingFocus.current = row.key;
    setFocusedKey(row.key);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>, index: number) => {
    const direction = event.key === 'Tab' ? (event.shiftKey ? -1 : 1) : event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (!direction) return;
    let next = index + direction;
    while (next >= 0 && next < rows.length) {
      const row = rows[next]!;
      if (row.kind === 'entry' || row.status === 'error') break;
      next += direction;
    }
    if (next >= 0 && next < rows.length) { event.preventDefault(); focusRow(next); }
  };

  return <div ref={scrollRef} aria-label="仓库文件树" onScroll={event => {
    latestTop.current = event.currentTarget.scrollTop;
    onScrollTopChange(latestTop.current);
    if (frame.current === null) frame.current = requestAnimationFrame(() => { frame.current = null; setScrollTop(latestTop.current); });
  }} style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: '5px 0 10px' }}>
    <div role="list" aria-label="已展开目录中的文件" style={{ position: 'relative', height: viewport.totalHeight }}>
      {indexes.map(index => {
        const row = rows[index]!;
        return <div key={row.key} role="listitem" aria-posinset={index + 1} aria-setsize={rows.length} data-tree-index={index} onFocus={() => setFocusedKey(row.key)} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocusedKey(current => current === row.key ? null : current); }} onKeyDown={event => handleKeyDown(event, index)} style={{ position: 'absolute', top: index * FILE_TREE_ROW_HEIGHT, left: 0, right: 0, height: FILE_TREE_ROW_HEIGHT }}>
          {row.kind === 'entry' ? <TreeRow name={row.entry.name} path={row.entry.path} depth={row.depth} directory={row.entry.isDir} expanded={row.expanded} selected={!row.entry.isDir && selectedPath === row.entry.path}
            onClick={() => row.entry.isDir ? onToggleDirectory(row.entry.path) : onSelectFile(row.entry)}
            onContextMenu={event => onContextMenu(event, row.entry)} />
            : <TreeHint depth={row.depth} text={row.message} icon={row.status === 'loading' ? <LoaderCircle size={12} /> : undefined} error={row.status === 'error'} action={row.status === 'error' ? '重试' : undefined} onClick={() => onRetryDirectory(row.path)} />}
        </div>;
      })}
    </div>
  </div>;
}

function TreeRow({ name, path, depth, directory, expanded, selected, onClick, onContextMenu }: {
  name: string; path: string; depth: number; directory: boolean; expanded: boolean; selected: boolean;
  onClick: () => void; onContextMenu: (event: MouseEvent<HTMLButtonElement>) => void;
}) {
  const icon = directory ? null : fileIconKind(name);
  const iconColor = directory ? folderIconColor(name) : icon!.color;
  return <button type="button" className="repo-file-tree-row" data-selected={selected} title={path || name} onClick={onClick} onContextMenu={onContextMenu}
    style={{ width: '100%', height: FILE_TREE_ROW_HEIGHT, padding: `0 8px 0 ${8 + depth * 16}px`, display: 'flex', alignItems: 'center', gap: 5, border: 'none', background: selected ? 'var(--file-reader-selection)' : 'transparent', color: selected ? 'var(--file-reader-heading)' : 'var(--file-reader-text)', cursor: 'pointer', fontSize: 12, textAlign: 'left' }}>
    <span style={{ width: 14, height: 14, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: 'var(--file-reader-muted)', flexShrink: 0 }}>
      {directory ? (expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />) : null}
    </span>
    <span style={{ width: 17, height: 17, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: iconColor, flexShrink: 0 }}>
      {directory ? (expanded ? <FolderOpen size={16} fill={iconColor} fillOpacity={0.12} /> : <Folder size={16} fill={iconColor} fillOpacity={0.12} />)
        : icon?.kind === 'badge' ? <span style={{ width: 16, height: 16, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', borderRadius: 2, background: icon.background, color: icon.color, fontSize: icon.label.length > 2 ? 8 : 9, fontWeight: 800, lineHeight: 1 }}>{icon.label}</span>
          : icon?.kind === 'git' ? <GitBranch size={16} /> : icon?.kind === 'markdown' ? <FileText size={16} /> : icon?.kind === 'robot' ? <Bot size={16} /> : icon?.kind === 'image' ? <FileImage size={16} /> : icon?.kind === 'archive' ? <Archive size={16} /> : <File size={15} />}
    </span>
    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{name}</span>
  </button>;
}

function TreeHint({ depth, text, icon, action, error, onClick }: { depth: number; text: string; icon?: ReactNode; action?: string; error?: boolean; onClick?: () => void }) {
  return <div style={{ minHeight: FILE_TREE_ROW_HEIGHT, paddingLeft: 28 + depth * 16, paddingRight: 8, display: 'flex', alignItems: 'center', gap: 6, color: error ? C.conflict : 'var(--file-reader-muted)', fontSize: 11 }}>
    {icon}<span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{text}</span>
    {action && <button type="button" onClick={onClick} style={{ border: 'none', background: 'none', color: 'var(--file-reader-link)', padding: 0, cursor: 'pointer', fontSize: 11 }}>{action}</button>}
  </div>;
}
