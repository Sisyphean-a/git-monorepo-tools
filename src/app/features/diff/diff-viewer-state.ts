import type { FileChange } from '../../domain/types.js';
import { fileDiffKey } from './file-diff-loader.js';

export interface DiffReadingPosition {
  selectedFileId: string | null;
  search: string;
  reviewedIds: Set<string>;
  versions: Map<string, string>;
  listScrollTop: number;
}

export function restoreDiffReadingPosition(position: DiffReadingPosition | undefined, files: FileChange[]): DiffReadingPosition {
  const versions = new Map(files.map(file => [file.id, fileDiffKey(file)]));
  return {
    selectedFileId: files.some(file => file.id === position?.selectedFileId) ? position!.selectedFileId : files[0]?.id ?? null,
    search: position?.search ?? '',
    reviewedIds: new Set([...position?.reviewedIds ?? []].filter(id => versions.has(id) && versions.get(id) === position?.versions.get(id))),
    versions,
    listScrollTop: position?.listScrollTop ?? 0,
  };
}

export type WorkingDiffMode = 'staged' | 'unstaged';

export function filterWorkingDiffFiles(files: FileChange[], mode: WorkingDiffMode) {
  return files.filter(file => !file.untracked && (mode === 'staged' ? file.staged : !file.staged));
}

export function chooseDefaultWorkingDiffMode(files: FileChange[]): WorkingDiffMode {
  let hasStaged = false;
  let hasUnstaged = false;
  for (const file of files) {
    if (file.untracked) continue;
    if (file.staged) hasStaged = true;
    else hasUnstaged = true;
  }
  return hasStaged && !hasUnstaged ? 'staged' : 'unstaged';
}
