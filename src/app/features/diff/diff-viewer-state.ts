import type { FileChange } from '../../domain/types.js';
import { fileDiffKey } from './file-diff-loader.js';

export interface DiffReadingPosition {
  selectedFileId: string | null;
  search: string;
  reviewedVersions: Map<string, string>;
  listScrollTop: number;
}

export function restoreDiffReadingPosition(position: DiffReadingPosition | undefined, files: FileChange[]): DiffReadingPosition {
  // 只保留实际标记过的文件，避免每次查看提交都常驻整份文件清单。
  const reviewedVersions = new Map<string, string>();
  if (position?.reviewedVersions.size) {
    for (const file of files) {
      const version = position.reviewedVersions.get(file.id);
      if (version !== undefined && version === fileDiffKey(file)) reviewedVersions.set(file.id, version);
    }
  }
  return {
    selectedFileId: files.some(file => file.id === position?.selectedFileId) ? position!.selectedFileId : files[0]?.id ?? null,
    search: position?.search ?? '',
    reviewedVersions,
    listScrollTop: position?.listScrollTop ?? 0,
  };
}

export type WorkingDiffMode = 'staged' | 'unstaged';

export function filterWorkingDiffFiles(files: FileChange[], mode: WorkingDiffMode) {
  return files.filter(file => mode === 'staged' ? file.staged : !file.staged);
}

export function chooseDefaultWorkingDiffMode(files: FileChange[]): WorkingDiffMode {
  let hasStaged = false;
  let hasUnstaged = false;
  for (const file of files) {
    if (file.staged) hasStaged = true;
    else hasUnstaged = true;
  }
  return hasStaged && !hasUnstaged ? 'staged' : 'unstaged';
}
