import type { FileChange, FileDiff } from '../../domain/types.js';

export type FetchFileDiff = (file: FileChange) => Promise<FileDiff>;

export interface DiffScrollPosition {
  top: number;
  left: number;
  right: number;
}

export interface FileDiffLoader {
  load(file: FileChange): Promise<FileDiff>;
  peek?(file: FileChange): FileDiff | undefined;
  readPosition?(file: FileChange): DiffScrollPosition | undefined;
  savePosition?(file: FileChange, position: DiffScrollPosition): void;
  dispose?(): void;
}

export function fileDiffKey(file: FileChange) {
  return [
    file.staged ? 'staged' : 'unstaged',
    file.untracked ? 'untracked' : 'tracked',
    file.path,
    file.status,
    file.additions,
    file.deletions,
    file.size,
  ].join('\0');
}

export function createFileDiffLoader(fetchDiff: FetchFileDiff, options: { immutable?: boolean; maxCacheBytes?: number } = {}): FileDiffLoader {
  const pendingRequests = new Map<string, Promise<FileDiff>>();
  const cached = new Map<string, FileDiff>();
  const positions = new Map<string, DiffScrollPosition>();
  const maxBytes = options.maxCacheBytes ?? 1024 * 1024;
  let cachedBytes = 0;
  const forget = (key: string) => {
    const previous = cached.get(key);
    if (previous) cachedBytes -= previous.content.length * 2;
    cached.delete(key);
  };
  const peek = (file: FileChange) => {
    const key = fileDiffKey(file);
    const value = cached.get(key);
    if (value) {
      cached.delete(key);
      cached.set(key, value);
    }
    return value;
  };

  const load = (file: FileChange) => {
    const key = fileDiffKey(file);
    const existing = pendingRequests.get(key);
    if (existing) return existing;
    const retained = options.immutable ? peek(file) : undefined;
    if (retained) return Promise.resolve(retained);

    let pending: Promise<FileDiff>;
    pending = fetchDiff(file).then(diff => {
      if (pendingRequests.get(key) === pending) {
        pendingRequests.delete(key);
        forget(key);
        // Rule: 以 UTF-16 字符串占用计量正文；超大差异正常展示，但不加入缓存。
        const bytes = diff.content.length * 2;
        if (maxBytes > 0 && bytes <= maxBytes) {
          while (cachedBytes + bytes > maxBytes) forget(cached.keys().next().value!);
          cached.set(key, diff);
          cachedBytes += bytes;
        }
      }
      return diff;
    }, error => {
      if (pendingRequests.get(key) === pending) {
        pendingRequests.delete(key);
        forget(key);
      }
      throw error;
    });
    pendingRequests.set(key, pending);
    return pending;
  };

  const dispose = () => {
    // Guarantee: 旧请求不能在释放后把正文重新挂回缓存。
    pendingRequests.clear();
    cached.clear();
    positions.clear();
    cachedBytes = 0;
  };

  return {
    load, peek, dispose,
    readPosition: file => positions.get(`${file.staged}\0${file.path}`),
    savePosition: (file, position) => { positions.set(`${file.staged}\0${file.path}`, position); },
  };
}
