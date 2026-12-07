import type { IBufferLine, ILink, ILinkProvider, Terminal } from '@xterm/xterm';

export type TerminalLinkTarget =
  | { type: 'url'; value: string }
  | { type: 'local-path'; value: string };

type TerminalLinkCandidate = {
  start: number;
  end: number;
  text: string;
  target: TerminalLinkTarget;
};

export interface TerminalLinkOpener {
  openExternalURL(url: string): void | Promise<void>;
  openLocalPath(path: string): void | Promise<void>;
}

const urlPattern = /https?:\/\/[^\s<>"'`]+/gi;
const fileURLPattern = /file:\/\/(?:localhost)?\/[^\s<>"'`]+/gi;
const windowsPathPattern = /(?<![A-Za-z0-9])[A-Za-z]:[\\/][^\s\\/:*?"<>|]*(?:[\\/][^\s\\/:*?"<>|]*)*/g;
const trailingPunctuationPattern = /[.,;:!?]+$/;
const quotePairs = new Map([
  ['"', '"'], ["'", "'"], ['`', '`'], ['“', '”'], ['‘', '’'],
]);

export function findTerminalLinkCandidates(text: string): readonly TerminalLinkCandidate[] {
  const candidates = [
    ...findPatternMatches(text, urlPattern, targetFromURL),
    ...findPatternMatches(text, fileURLPattern, targetFromFileURL),
    ...findPatternMatches(text, windowsPathPattern, targetFromWindowsPath),
  ].sort((left, right) => left.start - right.start || right.end - left.end);

  const links: TerminalLinkCandidate[] = [];
  for (const candidate of candidates) {
    if (links.some(link => candidate.start < link.end && link.start < candidate.end)) {
      continue;
    }
    links.push(candidate);
  }
  return links;
}

function findPatternMatches(
  text: string,
  pattern: RegExp,
  targetFromText: (value: string) => TerminalLinkTarget | null,
): TerminalLinkCandidate[] {
  const matches: TerminalLinkCandidate[] = [];
  const scanner = new RegExp(pattern);
  let match: RegExpExecArray | null;
  while ((match = scanner.exec(text)) !== null) {
    const linkText = readLinkText(text, match.index, match[0], pattern === windowsPathPattern);
    // Rule：边界缩短或引号扩展后，从实际文本末端继续，避免吞掉相邻链接。
    scanner.lastIndex = match.index + Math.max(linkText.length, 1);
    const target = targetFromText(linkText);
    if (
      !target
      || linkText.length === 0
      || (target.type === 'local-path' && isEmbeddedInFileURL(text, match.index))
    ) {
      continue;
    }
    matches.push({
      start: match.index,
      end: match.index + linkText.length,
      text: linkText,
      target,
    });
  }
  return matches;
}

function readLinkText(text: string, start: number, matchedText: string, isWindowsPath: boolean) {
  const closingQuote = quotePairs.get(text.charAt(start - 1));
  if (closingQuote) {
    const end = text.indexOf(closingQuote, start);
    // Rule：完整引号明确路径边界，内部空格、括号和标点均按字面保留。
    if (end !== -1) return text.slice(start, end);
  }
  if (isWindowsPath) {
    // Rule：仅识别文件扩展名后的编译器“(行,列):”语法，普通数字括号仍是文件名。
    const position = matchedText.lastIndexOf('(');
    if (position !== -1) {
      const path = matchedText.slice(0, position);
      if (/\.[^\\/().\s]+$/.test(path)
        && /^\(\d+(?:,[ \t]*\d+)?\):(?=\s|$)/.test(text.slice(start + position))) {
        matchedText = path;
      }
    }
  }
  return trimTerminalPunctuation(matchedText);
}

function trimTerminalPunctuation(value: string) {
  const expectedClosings: string[] = [];
  let end = value.length;
  for (let index = 0; index < value.length; index += 1) {
    const character = value.charAt(index);
    const openingIndex = '([{（【「『'.indexOf(character);
    if ('，。；：！？、'.includes(character)) {
      end = index;
      break;
    }
    if (openingIndex !== -1) {
      expectedClosings.push(')]}）】」』'.charAt(openingIndex));
    } else if (')]}）】」』'.includes(character) && expectedClosings.pop() !== character) {
      // Rule：未配对的右括号属于外层文本，后续说明也不属于链接。
      end = index;
      break;
    }
  }
  return value.slice(0, end).replace(trailingPunctuationPattern, '');
}

function isEmbeddedInFileURL(text: string, start: number) {
  return /file:\/\/(?:localhost)?\/$/i.test(text.slice(Math.max(0, start - 24), start));
}

function targetFromURL(value: string): TerminalLinkTarget | null {
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return null;
    }
    return { type: 'url', value: url.toString() };
  } catch {
    return null;
  }
}

function targetFromFileURL(value: string): TerminalLinkTarget | null {
  try {
    const url = new URL(value);
    if (
      url.protocol !== 'file:'
      || (url.hostname !== '' && url.hostname !== 'localhost')
      || url.username !== ''
      || url.password !== ''
      || url.port !== ''
      || url.search !== ''
      || url.hash !== ''
    ) {
      return null;
    }
    const path = decodeURIComponent(url.pathname);
    const windowsPath = /^\/[A-Za-z]:\//.test(path) ? path.slice(1) : path;
    return /^[A-Za-z]:\//.test(windowsPath)
      ? { type: 'local-path', value: windowsPath }
      : null;
  } catch {
    return null;
  }
}

function targetFromWindowsPath(value: string): TerminalLinkTarget | null {
  return /^[A-Za-z]:[\\/][^:*?"<>|\r\n]*$/.test(value) ? { type: 'local-path', value } : null;
}

export function createTerminalLinkProvider(
  terminal: Terminal,
  opener: TerminalLinkOpener,
  notify: (message: string) => void,
): ILinkProvider {
  return {
    provideLinks(bufferLineNumber, callback) {
      const bufferLine = terminal.buffer.active.getLine(bufferLineNumber - 1);
      if (!bufferLine) {
        callback(undefined);
        return;
      }
      const line = readLogicalBufferLine(terminal, bufferLineNumber);
      const links = findTerminalLinkCandidates(line.text)
        .map(candidate => toTerminalLink(candidate, line.lines, opener, notify))
        .filter(link => link.range.start.y <= bufferLineNumber && link.range.end.y >= bufferLineNumber);
      callback(links.length > 0 ? links : undefined);
    },
  };
}

type BufferLineText = {
  text: string;
  columns: readonly number[];
};

type LogicalLinePart = BufferLineText & { offset: number; number: number };

function readLogicalBufferLine(terminal: Terminal, bufferLineNumber: number) {
  const buffer = terminal.buffer.active;
  let first = bufferLineNumber - 1;
  while (first > 0 && buffer.getLine(first)?.isWrapped) first -= 1;

  let text = '';
  const lines: LogicalLinePart[] = [];
  for (let index = first; ; index += 1) {
    const line = buffer.getLine(index);
    if (!line) break;
    const hasWrappedNext = buffer.getLine(index + 1)?.isWrapped === true;
    const part = readBufferLine(line, hasWrappedNext);
    lines.push({ ...part, offset: text.length, number: index + 1 });
    text += part.text;
    if (!hasWrappedNext) break;
  }
  return { text, lines };
}

function readBufferLine(line: IBufferLine, preserveTrailingSpaces: boolean): BufferLineText {
  let text = '';
  let contentEnd = 0;
  const columns: number[] = [];
  for (let column = 0; column < line.length; column += 1) {
    const cell = line.getCell(column);
    if (!cell || cell.getWidth() === 0) continue;
    const content = cell.getChars();
    const chars = content || ' ';
    for (let index = 0; index < chars.length; index += 1) {
      columns[text.length + index] = column;
    }
    text += chars;
    columns[text.length] = column + cell.getWidth();
    if (content) contentEnd = text.length;
  }

  // Rule：软折行保留实际空格；空单元格尾部只是填充，不拼进下一行。
  const content = text.slice(0, contentEnd);
  const trimmedText = preserveTrailingSpaces ? content : content.trimEnd();
  return {
    text: trimmedText,
    columns: columns.slice(0, trimmedText.length + 1),
  };
}

function toTerminalLink(
  candidate: TerminalLinkCandidate,
  lines: readonly LogicalLinePart[],
  opener: TerminalLinkOpener,
  notify: (message: string) => void,
): ILink {
  const first = lines.find(line => candidate.start >= line.offset && candidate.start < line.offset + line.text.length)!;
  const last = lines.find(line => candidate.end > line.offset && candidate.end <= line.offset + line.text.length)!;
  return {
    text: candidate.text,
    range: {
      start: { x: first.columns[candidate.start - first.offset]! + 1, y: first.number },
      end: { x: last.columns[candidate.end - last.offset]!, y: last.number },
    },
    decorations: {
      pointerCursor: true,
      underline: true,
    },
    activate: event => {
      if (!event.ctrlKey) {
        notify('按住 Ctrl 并单击以打开链接');
        return;
      }
      try {
        const opening = candidate.target.type === 'url'
          ? opener.openExternalURL(candidate.target.value)
          : opener.openLocalPath(candidate.target.value);
        void Promise.resolve(opening).catch(error => {
          notify(error instanceof Error ? error.message : '打开链接失败');
        });
      } catch (error) {
        notify(error instanceof Error ? error.message : '打开链接失败');
      }
    },
  };
}
