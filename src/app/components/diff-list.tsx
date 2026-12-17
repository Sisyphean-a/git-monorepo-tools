import { memo, useCallback, useMemo, useState } from 'react';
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
  return files.reduce((summary, file) => ({
    count: summary.count + 1,
    additions: summary.additions + file.additions,
    deletions: summary.deletions + file.deletions,
    sizeDelta: summary.sizeDelta
      + resolveSizeBytes(file.sizeBytes, file.size)
      - resolveSizeBytes(file.previousSizeBytes, file.previousSize),
  }), { count: 0, additions: 0, deletions: 0, sizeDelta: 0 });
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
    <div>
      <button
        type="button"
        title={expanded ? '收起代码差异' : '展开代码差异'}
        aria-expanded={expanded}
        onClick={() => onToggle(file.id)}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px', background: rowBackground, border: 'none', cursor: 'pointer', borderRadius: 4, borderLeft: expanded ? `2px solid ${C.btnPrimary}` : '2px solid transparent', transition: 'background 0.08s', textAlign: 'left' }}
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
    </div>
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
  if (files.length === 0) return null;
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
      <div style={{ padding: '4px 0 8px' }}>
        {files.map(file => (
          <FileRow key={file.id} file={file} expanded={expandedId === file.id} onToggle={onToggle} diffLoader={diffLoader} />
        ))}
      </div>
    </>
  );
}

export function DiffList({ files, diffLoader }: DiffListProps) {
  const [search, setSearch] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const filtered = useMemo(
    () => files.filter(file => !search || file.path.toLowerCase().includes(search.toLowerCase())),
    [files, search],
  );
  const [stagedFiles, unstagedFiles] = useMemo(() => [
    filtered.filter(file => file.staged),
    filtered.filter(file => !file.staged),
  ], [filtered]);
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
      <div style={{ flex: 1, overflowY: 'auto', padding: '4px 0' }}>
        <ChangeSection title="暂存的更改" files={stagedFiles} expandedId={expandedId} onToggle={handleToggle} diffLoader={diffLoader} />
        <ChangeSection title="更改" files={unstagedFiles} expandedId={expandedId} onToggle={handleToggle} diffLoader={diffLoader} />
        {filtered.length === 0 && <div style={{ padding: 30, textAlign: 'center', color: C.textWeak, fontSize: 12 }}>没有匹配的文件</div>}
      </div>
    </div>
  );
}
