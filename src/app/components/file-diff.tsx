import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type UIEvent } from 'react';
import { C } from '../theme';
import type { FileChange } from '../domain/types';
import { fileDiffKey, type DiffScrollPosition, type FileDiffLoader } from '../features/diff/file-diff-loader';
import {
  buildDiffRowOffsets,
  calculateVariableDiffViewport,
  DIFF_LINE_HEIGHT,
  DIFF_VIEWPORT_HEIGHT,
} from '../features/diff/diff-viewport';
import { getDiffLine, indexDiffLines, inlineDiffContent } from '../features/diff/diff-lines';
import { countWrappedLineRows } from '../features/diff/side-by-side';
import { readErrorMessage } from '../application/repo-action-error';

interface FileDiffPanelProps {
  file: FileChange;
  loader: FileDiffLoader;
}

type DiffState =
  | { status: 'loading' }
  | { status: 'ready'; content: string }
  | { status: 'error'; message: string };

function diffLineStyle(line: string) {
  if (line === '⋯') {
    return { color: C.needPull, background: `color-mix(in srgb, ${C.needPull} 7%, transparent)` };
  }
  if (line.startsWith('+')) {
    return { color: C.added, background: C.diffAdd };
  }
  if (line.startsWith('-')) {
    return { color: C.deleted, background: C.diffDelete };
  }
  return { color: C.textSecondary, background: 'transparent' };
}

function useVirtualScrollTop(position: DiffScrollPosition | undefined, onPositionChange: (position: DiffScrollPosition) => void) {
  const [scrollTop, setScrollTop] = useState(position?.top ?? 0);
  const animationFrame = useRef<number | null>(null);
  const handleScroll = useCallback((event: UIEvent<HTMLDivElement>) => {
    const nextScrollTop = event.currentTarget.scrollTop;
    onPositionChange({ top: nextScrollTop, left: event.currentTarget.scrollLeft, right: 0 });
    if (animationFrame.current !== null) cancelAnimationFrame(animationFrame.current);
    animationFrame.current = requestAnimationFrame(() => {
      animationFrame.current = null;
      setScrollTop(nextScrollTop);
    });
  }, [onPositionChange]);

  useEffect(() => () => {
    if (animationFrame.current !== null) cancelAnimationFrame(animationFrame.current);
  }, []);
  return { scrollTop, handleScroll };
}

function DiffContent({ content: patch, position, onPositionChange }: { content: string; position: DiffScrollPosition | undefined; onPositionChange: (position: DiffScrollPosition) => void }) {
  const body = useRef<HTMLDivElement>(null);
  const initialPosition = useRef(position);
  const rows = useRef<HTMLDivElement>(null);
  const probe = useRef<HTMLSpanElement>(null);
  const [columns, setColumns] = useState(0);
  const content = useMemo(() => inlineDiffContent(patch), [patch]);
  const lineStarts = useMemo(() => indexDiffLines(content), [content]);
  useLayoutEffect(() => {
    const panel = body.current;
    const sample = probe.current;
    if (!panel || !sample) return;
    const measure = () => {
      const charWidth = sample.getBoundingClientRect().width;
      if (charWidth > 0) setColumns(Math.max(1, Math.floor((panel.clientWidth - 24) / charWidth)));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(panel);
    observer.observe(sample);
    return () => observer.disconnect();
  }, [Boolean(content)]);

  const estimates = useMemo(() => Array.from(lineStarts, (_, index) => columns
    ? countWrappedLineRows(getDiffLine(content, lineStarts, index), columns) * DIFF_LINE_HEIGHT
    : DIFF_LINE_HEIGHT), [content, lineStarts, columns]);
  const [measured, setMeasured] = useState({ estimates, heights: estimates });
  const heights = measured.estimates === estimates ? measured.heights : estimates;
  const rowOffsets = useMemo(() => buildDiffRowOffsets(heights), [heights]);
  const { scrollTop, handleScroll } = useVirtualScrollTop(position, onPositionChange);
  const viewport = calculateVariableDiffViewport({ rowOffsets, scrollTop });

  useLayoutEffect(() => {
    if (!body.current) return;
    if (initialPosition.current) {
      body.current.scrollTop = initialPosition.current.top;
      if (columns) initialPosition.current = undefined;
    }
    if (!columns || !rows.current) return;
    // 浏览器按单词断行，实际高度可能与字符列数估算不同。
    let next: number[] | undefined;
    Array.from(rows.current.children).forEach((row, index) => {
      const height = row.clientHeight;
      const line = viewport.start + index;
      if (height && height !== heights[line]) {
        next ??= heights.slice();
        next[line] = height;
      }
    });
    if (next) setMeasured({ estimates, heights: next });
  }, [columns, estimates, heights, viewport.start, viewport.end]);

  if (!content) {
    return <div style={{ padding: 14, color: C.textWeak, fontSize: 11 }}>Git 将此文件标记为变更，但没有可显示的文本差异。可能涉及空文件、换行符规范化、文件模式、索引状态或子模块；文本 diff 为空不代表工作树干净。</div>;
  }
  const visibleLines = Array.from(
    { length: viewport.end - viewport.start },
    (_, index) => getDiffLine(content, lineStarts, viewport.start + index),
  );

  return (
    <div
      ref={body}
      role="region"
      aria-label="代码差异"
      onScroll={handleScroll}
      style={{ maxHeight: DIFF_VIEWPORT_HEIGHT, overflow: 'auto', overscrollBehavior: 'contain' }}
    >
      <div style={{ position: 'relative', height: viewport.totalHeight, fontFamily: 'JetBrains Mono, monospace', fontSize: 11 }}>
        <span ref={probe} aria-hidden style={{ position: 'absolute', width: '1ch' }} />
        <div ref={rows} style={{ position: 'absolute', top: viewport.offsetTop, left: 0, right: 0 }}>
          {visibleLines.map((line, index) => (
            <div key={viewport.start + index} style={{ ...diffLineStyle(line), lineHeight: `${DIFF_LINE_HEIGHT}px`, padding: '0 12px', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', tabSize: 4, boxSizing: 'border-box' }}>
              {line || ' '}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function FileDiffPanel({ file, loader }: FileDiffPanelProps) {
  const revision = fileDiffKey(file);
  const [state, setState] = useState<DiffState>(() => {
    const cached = loader.peek?.(file);
    return cached ? { status: 'ready', content: cached.content } : { status: 'loading' };
  });
  const [refreshing, setRefreshing] = useState(false);
  const savePosition = useCallback((position: DiffScrollPosition) => loader.savePosition?.(file, position), [loader, revision]);

  useEffect(() => {
    let active = true;
    const cached = loader.peek?.(file);
    setState(cached ? { status: 'ready', content: cached.content } : { status: 'loading' });
    setRefreshing(Boolean(cached));
    void loader.load(file).then(
      diff => {
        if (active) { setState({ status: 'ready', content: diff.content }); setRefreshing(false); }
      },
      error => {
        if (active) { setState({ status: 'error', message: readErrorMessage(error) }); setRefreshing(false); }
      },
    );
    return () => {
      active = false;
    };
  }, [revision, loader]);

  return (
    <div style={{ margin: '0 10px 8px', border: `1px solid ${C.border}`, borderRadius: 6, background: C.appBg, overflow: 'hidden' }}>
      {state.status === 'loading' && <div style={{ padding: 14, color: C.textWeak, fontSize: 11 }}>正在读取代码差异…</div>}
      {state.status === 'error' && <div style={{ padding: 14, color: C.deleted, fontSize: 11 }}>{state.message}</div>}
      {refreshing && <div role="status" style={{ padding: '4px 14px', color: C.textWeak, fontSize: 10 }}>正在更新差异…</div>}
      {state.status === 'ready' && <DiffContent key={revision} content={state.content} position={loader.readPosition?.(file)} onPositionChange={savePosition} />}
    </div>
  );
}
