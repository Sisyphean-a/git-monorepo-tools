import type { RepoTreeEntry } from '../../domain/types.js';
import type { DirectoryState } from './file-browser-session.js';

export type FileTreeRow =
  | { kind: 'entry'; key: string; entry: RepoTreeEntry; depth: number; expanded: boolean }
  | { kind: 'hint'; key: string; path: string; depth: number; status: DirectoryState['status']; message: string };

export const FILE_TREE_ROW_HEIGHT = 25;

export function flattenFileTree(directories: Record<string, DirectoryState>, expandedPaths: ReadonlySet<string>): FileTreeRow[] {
  const rows: FileTreeRow[] = [];
  const visit = (path: string, depth: number) => {
    const directory = directories[path];
    if (!directory) return;
    for (const entry of directory.entries) {
      const expanded = entry.isDir && expandedPaths.has(entry.path);
      rows.push({ kind: 'entry', key: `entry:${entry.path}`, entry, depth, expanded });
      if (expanded) visit(entry.path, depth + 1);
    }
    if (directory.status === 'error' || directory.entries.length === 0) {
      rows.push({ kind: 'hint', key: `hint:${path}`, path, depth, status: directory.status, message: directory.status === 'error' ? directory.message : directory.status === 'loading' ? '加载中…' : '空目录' });
    }
  };
  visit('', 0);
  return rows;
}

export function fileTreeViewport(rowCount: number, scrollTop: number, height: number) {
  const totalHeight = rowCount * FILE_TREE_ROW_HEIGHT;
  const top = Math.min(Math.max(0, scrollTop), Math.max(0, totalHeight - height));
  const start = Math.max(0, Math.floor(top / FILE_TREE_ROW_HEIGHT) - 8);
  const end = Math.min(rowCount, Math.ceil((top + height) / FILE_TREE_ROW_HEIGHT) + 8);
  return { start, end, totalHeight };
}
