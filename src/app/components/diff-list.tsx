import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Search } from 'lucide-react';
import { C } from '../theme';
import type { FileChange, FileStatus } from '../domain/types';
import type { FileDiffLoader } from '../features/diff/file-diff-loader';
import { FileDiffPanel } from './file-diff';

interface DiffListProps {
  files: FileChange[];
  diffLoader: FileDiffLoader;
}

function StatusTag({ status }: { status: FileStatus }) {
  const cfg: Record<FileStatus, { color: string; bg: string }> = {
    A: { color: C.added, bg: `color-mix(in srgb, ${C.added} 13%, transparent)` },
    M: { color: C.modified, bg: `color-mix(in srgb, ${C.modified} 9%, transparent)` },
    D: { color: C.deleted, bg: `color-mix(in srgb, ${C.deleted} 9%, transparent)` },
    R: { color: C.needPull, bg: `color-mix(in srgb, ${C.needPull} 9%, transparent)` },
  };
  const style = cfg[status];
  return (
    <span style={{ color: style.color, background: style.bg, fontSize: 10, fontWeight: 700, fontFamily: 'JetBrains Mono, monospace', padding: '1px 5px', borderRadius: 3, width: 20, textAlign: 'center', display: 'inline-block', flexShrink: 0 }}>
      {status}
    </span>
  );
}

function parseFormattedSize(value?: string) {
  const match = /^(\d+(?:\.\d+)?)\s*(B|KB|MB)$/i.exec(value?.trim() ?? '');
  if (!match) return 0;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount)) return 0;
  const unit = match[2]!.toUpperCase();
  if (unit === 'MB') return amount * 1024 * 1024;
  if (unit === 'KB') return amount * 1024;
  return amount;
}

function resolveSizeBytes(value: number | undefined, formatted?: string) {
  return typeof value === 'number' && Number.isFinite(value) ? value : parseFormattedSize(formatted);
}

function summarizeSection(files: FileChange[]) {
  const summary = { count: files.length, additions: 0, deletions: 0, sizeDelta: 0 };
  for (const file of files) {
    summary.additions += file.additions;
    summary.deletions += file.deletions;
    summary.sizeDelta += resolveSizeBytes(file.sizeBytes, file.size) - resolveSizeBytes(file.previousSizeBytes, file.previousSize);
  }
  return summary;
}

function formatSizeDelta(bytes: number) {
  if (Math.abs(bytes) < 1024) return '';
  const absolute = Math.abs(bytes);
  const inMegabytes = absolute >= 1024 * 1024;
  const value = inMegabytes ? absolute / (1024 * 1024) : absolute / 1024;
  const unit = inMegabytes ? 'MB' : 'KB';
  return `${bytes > 0 ? '+' : '-'}${value.toFixed(1)} ${unit}`;
}

function formatFileSize(file: FileChange) {
  if (file.status === 'D') return file.previousSize ?? file.size;
  return file.size;
}

const ROW_HEIGHT = 34;
const OVERSCAN = 5;

interface FileRowProps {
  file: FileChange;
  expanded: boolean;
  onToggle: (id: string) => void;
  diffLoader: FileDiffLoader;
}

const FileRow = memo(function FileRow({ file, expanded, onToggle, diffLoader }: FileRowProps) {
  const [hovered, setHovered] = useState(false);
  const pathParts = file.path.split('/');
  const fileName = pathParts.pop() ?? '';
  const dirPath = pathParts.join('/');
  const sizeLabel = formatFileSize(file);
  const sizeTitle = file.status === 'D' && file.previousSize
    ? `删除前：${file.previousSize}`
    : `当前大小：${file.size}`;
  const rowBackground = expanded ? C.panel2 : hovered ? C.hoverBg : 'transparent';

  return (
    <>
      <button
        type="button"
        title={expanded ? '收起代码差异' : '展开代码差异'}
        aria-expanded={expanded}
        onClick={() => onToggle(file.id)}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        style={{ width: '100%', height: ROW_HEIGHT, display: 'flex', alignItems: 'center', gap: 8, padding: '0 10px', background: rowBackground, border: 'none', cursor: 'pointer', borderRadius: 4, borderLeft: expanded ? `2px solid ${C.btnPrimary}` : '2px solid transparent', transition: 'background 0.08s', textAlign: 'left' }}
      >
        {expanded ? <ChevronDown size={13} color={C.btnPrimary} /> : <ChevronRight size={13} color={C.textWeak} />}
        <StatusTag status={file.status} />
        <div style={{ flex: 1, minWidth: 0, overflow: 'hidden' }}>
          <div style={{ fontFamily: 'JetBrains Mono, monospace', fontSize: 12, color: file.status === 'D' ? C.deleted : C.textSecondary, textDecoration: file.status === 'D' ? 'line-through' : 'none', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center' }}>
            {dirPath && <span style={{ color: C.textWeak }}>{dirPath}/</span>}
            <span style={{ color: file.status === 'D' ? C.deleted : C.textPrimary }}>{fileName}</span>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexShrink: 0 }}>
          {file.additions > 0 && <span style={{ color: C.added, fontSize: 11, fontFamily: 'JetBrains Mono, monospace' }}>+{file.additions}</span>}
          {file.deletions > 0 && <span style={{ color: C.deleted, fontSize: 11, fontFamily: 'JetBrains Mono, monospace' }}>-{file.deletions}</span>}
          <span
            title={sizeTitle}
            style={{ color: C.textWeak, fontSize: 10, minWidth: 44, textAlign: 'right' }}
          >
            {sizeLabel}
          </span>
        </div>
      </button>
      {expanded && <FileDiffPanel file={file} loader={diffLoader} />}
    </>
  );
});

interface ChangeSectionProps extends DiffListProps {
  title: string;
  expandedId: string | null;
  onToggle: (id: string) => void;
}

function ChangeSection({ title, files, expandedId, onToggle, diffLoader }: ChangeSectionProps) {
  const summary = useMemo(() => summarizeSection(files), [files]);
  const sizeDeltaLabel = formatSizeDelta(summary.sizeDelta);
  const listRef = useRef<HTMLDivElement>(null);
  const [range, setRange] = useState({ start: 0, end: 30 });
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const expanded = useMemo(() => expandedId === null ? -1 : files.findIndex(file => file.id === expandedId), [files, expandedId]);
  const focused = useMemo(() => focusedId === null ? -1 : files.findIndex(file => file.id === focusedId), [files, focusedId]);

  useLayoutEffect(() => {
    const list = listRef.current;
    // 两个分区共用定位滚动容器，offsetTop 始终相对该容器。
    const scroll = list?.offsetParent;
    if (!list || !scroll) return;
    const measure = () => {
      const top = scroll.scrollTop - list.offsetTop;
      // 除展开的差异面板外所有行等高。面板保留在文档流内，不估算加载后高度。
      const extra = expanded < 0 ? 0 : Math.max(0, list.offsetHeight - files.length * ROW_HEIGHT);
      const rowAt = (y: number) => (y - Math.min(extra, Math.max(0, y - (expanded + 1) * ROW_HEIGHT))) / ROW_HEIGHT;
      const start = Math.max(0, Math.floor(rowAt(top)) - OVERSCAN);
      const end = Math.min(files.length, Math.ceil(rowAt(top + scroll.clientHeight)) + OVERSCAN);
      setRange(current => current.start === start && current.end === end ? current : { start, end });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(scroll);
    // 上方暂存区的差异加载完成也会改变下方未暂存区的起点。
    observer.observe(list.parentElement!);
    scroll.addEventListener('scroll', measure);
    return () => {
      observer.disconnect();
      scroll.removeEventListener('scroll', measure);
    };
  }, [files, expandedId, expanded]);

  if (files.length === 0) return null;
  // 保留首尾及焦点两侧的按键目标，原生 Tab / Shift+Tab 可连续穿过窗口边界。
  const indexes = new Set([0, files.length - 1, expanded, focused - 1, focused, focused + 1]);
  for (let index = range.start; index < Math.min(range.end, files.length); index++) indexes.add(index);
  const visible = [...indexes].filter(index => index >= 0 && index < files.length).sort((a, b) => a - b);
  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px 6px', borderBottom: `1px solid ${C.border}` }}>
        <span style={{ color: C.textSecondary, fontSize: 11, fontWeight: 600 }}>{title}</span>
        <span style={{ color: C.textWeak, fontSize: 11 }}>{summary.count}</span>
        <span style={{ color: C.added, fontSize: 11, fontFamily: 'JetBrains Mono, monospace' }}>+{summary.additions}</span>
        <span style={{ color: C.deleted, fontSize: 11, fontFamily: 'JetBrains Mono, monospace' }}>-{summary.deletions}</span>
        {sizeDeltaLabel && (
          <span
            title="文件总大小变化"
            style={{ marginLeft: 8, color: summary.sizeDelta > 0 ? C.added : C.deleted, fontSize: 11, fontFamily: 'JetBrains Mono, monospace' }}
          >
            {sizeDeltaLabel}
          </span>
        )}
      </div>
      <div ref={listRef} role="list" aria-label={title} style={{ margin: '4px 0 8px' }}>
        {visible.map((index, offset) => {
          const file = files[index]!;
          const skipped = index - (visible[offset - 1] ?? -1) - 1;
          return (
            <div key={file.id} role="listitem" aria-posinset={index + 1} aria-setsize={files.length}
              style={{ display: 'flow-root', paddingTop: skipped * ROW_HEIGHT }}
              onFocus={() => setFocusedId(file.id)} onBlur={() => setFocusedId(null)}>
              <FileRow file={file} expanded={expandedId === file.id} onToggle={onToggle} diffLoader={diffLoader} />
            </div>
          );
        })}
      </div>
    </>
  );
}

export const DiffList = memo(function DiffList({ files, diffLoader }: DiffListProps) {
  const [search, setSearch] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [stagedFiles, unstagedFiles] = useMemo(() => {
    const query = search.toLowerCase();
    const staged: FileChange[] = [], unstaged: FileChange[] = [];
    for (const file of files) {
      if (query && !file.path.toLowerCase().includes(query)) continue;
      (file.staged ? staged : unstaged).push(file);
    }
    return [staged, unstaged] as const;
  }, [files, search]);
  const handleToggle = useCallback(
    (id: string) => setExpandedId(current => current === id ? null : id),
    [],
  );

  return (
    <div style={{ flex: 1, minWidth: 0, background: C.panel1, borderRight: `1px solid ${C.border}`, display: 'flex', flexDirection: 'column', position: 'relative', height: '100%', overflow: 'hidden' }}>
      <div style={{ padding: '10px', borderBottom: `1px solid ${C.border}`, flexShrink: 0 }}>
        <div style={{ position: 'relative' }}>
          <Search size={11} color={C.textWeak} style={{ position: 'absolute', left: 7, top: '50%', transform: 'translateY(-50%)' }} />
          <input value={search} onChange={event => setSearch(event.target.value)} placeholder="搜索路径" style={{ width: '100%', background: C.panel2, border: `1px solid ${C.border}`, borderRadius: 6, padding: '6px 8px 6px 22px', color: C.textSecondary, fontSize: 11, outline: 'none', fontFamily: 'Inter, sans-serif', boxSizing: 'border-box' }} />
        </div>
      </div>
      <div style={{ flex: 1, overflowY: 'auto', padding: '4px 0', position: 'relative', overflowAnchor: 'none' }}>
        <div>
          <ChangeSection title="暂存的更改" files={stagedFiles} expandedId={expandedId} onToggle={handleToggle} diffLoader={diffLoader} />
          <ChangeSection title="更改" files={unstagedFiles} expandedId={expandedId} onToggle={handleToggle} diffLoader={diffLoader} />
        </div>
        {stagedFiles.length === 0 && unstagedFiles.length === 0 && <div style={{ padding: 30, textAlign: 'center', color: C.textWeak, fontSize: 12 }}>没有匹配的文件</div>}
      </div>
    </div>
  );
});
