import test from 'node:test';
import assert from 'node:assert/strict';
import xterm, { type ILink } from '@xterm/xterm';
import { createTerminalLinkProvider, findTerminalLinkCandidates } from './terminal-link-provider.js';

test('finds HTTP(S) links without terminal punctuation', () => {
  const links = findTerminalLinkCandidates('Open https://example.test/path?q=1).');

  assert.deepEqual(links, [{
    start: 5,
    end: 34,
    text: 'https://example.test/path?q=1',
    target: { type: 'url', value: 'https://example.test/path?q=1' },
  }]);
});

test('finds local file URLs and Windows absolute paths', () => {
  const links = findTerminalLinkCandidates('file://localhost/C:/work/hello%20world.txt C:\\work\\report.txt:18:4');

  assert.deepEqual(links.map(link => link.target), [
    { type: 'local-path', value: 'C:/work/hello world.txt' },
    { type: 'local-path', value: 'C:\\work\\report.txt' },
  ]);
  assert.deepEqual(links.map(link => link.text), [
    'file://localhost/C:/work/hello%20world.txt',
    'C:\\work\\report.txt',
  ]);
});


test('keeps balanced URL delimiters while trimming terminal punctuation', () => {
  const links = findTerminalLinkCandidates('Read https://example.test/Foo_(bar)).');

  assert.deepEqual(links.map(link => link.target), [
    { type: 'url', value: 'https://example.test/Foo_(bar)' },
  ]);
});

test('stops links at enclosing delimiters before adjacent text', () => {
  const path = 'C:\\Users\\xiakn\\AppData\\Local\\Temp\\pi-clipboard-3001436916.png';
  const cases = [
    { text: `图片(${path})点击打开`, linkText: path, target: { type: 'local-path', value: path } },
    { text: `[${path}]说明`, linkText: path, target: { type: 'local-path', value: path } },
    { text: `{${path}}说明`, linkText: path, target: { type: 'local-path', value: path } },
    { text: '(https://example.test/Foo_(bar))说明', linkText: 'https://example.test/Foo_(bar)', target: { type: 'url', value: 'https://example.test/Foo_(bar)' } },
    { text: '(file:///C:/work/report(1).png)说明', linkText: 'file:///C:/work/report(1).png', target: { type: 'local-path', value: 'C:/work/report(1).png' } },
    { text: '(C:\\work\\[draft]\\report((1)).png)说明', linkText: 'C:\\work\\[draft]\\report((1)).png', target: { type: 'local-path', value: 'C:\\work\\[draft]\\report((1)).png' } },
  ];

  for (const { text, linkText, target } of cases) {
    const start = text.indexOf(linkText);
    assert.deepEqual(findTerminalLinkCandidates(text), [{
      start,
      end: start + linkText.length,
      text: linkText,
      target,
    }], text);
  }
});

test('rejects unsupported and malformed file URL targets', () => {
  const links = findTerminalLinkCandidates('ftp://example.test file://server/share.txt file:///C:/work/file.txt?query=1');

  assert.deepEqual(links, []);
});

test('link provider only opens a link after Ctrl+click', async () => {
  const openedURLs: string[] = [];
  const notifications: string[] = [];
  const provider = createTerminalLinkProvider(terminalWithLine('https://example.test'), {
    openExternalURL: url => {
      openedURLs.push(url);
    },
    openLocalPath: () => {
      assert.fail('unexpected local path open');
    },
  }, message => {
    notifications.push(message);
  });

  let links: readonly ILink[] | undefined;
  provider.provideLinks(1, nextLinks => {
    links = nextLinks;
  });
  assert.equal(links?.length, 1);
  const link = links?.[0];
  assert.ok(link);

  link.activate({ ctrlKey: false } as MouseEvent, link.text);
  assert.deepEqual(openedURLs, []);
  assert.deepEqual(notifications, ['按住 Ctrl 并单击以打开链接']);

  link.activate({ ctrlKey: true } as MouseEvent, link.text);
  await Promise.resolve();
  assert.deepEqual(openedURLs, ['https://example.test/']);
  assert.equal(link.range.start.x, 1);
  assert.equal(link.range.end.x, 20);
});

test('link provider reports a synchronous opener failure', () => {
  const notifications: string[] = [];
  const provider = createTerminalLinkProvider(terminalWithLine('https://example.test'), {
    openExternalURL: () => {
      throw new Error('浏览器不可用');
    },
    openLocalPath: () => assert.fail('unexpected local path open'),
  }, message => {
    notifications.push(message);
  });

  let links: readonly ILink[] | undefined;
  provider.provideLinks(1, nextLinks => {
    links = nextLinks;
  });
  const link = links?.[0];
  assert.ok(link);

  link.activate({ ctrlKey: true } as MouseEvent, link.text);
  assert.deepEqual(notifications, ['浏览器不可用']);
});

test('link provider opens Windows paths with Ctrl+click and covers wide characters', async () => {
  const openedPaths: string[] = [];
  const text = 'C:\\目录\\报告.txt';
  const provider = createTerminalLinkProvider(terminalWithLine(text), {
    openExternalURL: () => assert.fail('unexpected URL open'),
    openLocalPath: path => {
      openedPaths.push(path);
    },
  }, () => {});

  let links: readonly ILink[] | undefined;
  provider.provideLinks(1, nextLinks => {
    links = nextLinks;
  });
  const link = links?.[0];
  assert.ok(link);

  link.activate({ ctrlKey: true } as MouseEvent, link.text);
  await Promise.resolve();
  assert.deepEqual(openedPaths, [text]);
  assert.equal(link.range.end.x, [...text].reduce((columns, character) => columns + (/[^\u0000-\u00ff]/.test(character) ? 2 : 1), 0));
});

test('link provider excludes enclosing parentheses from the clickable range and opened path', async () => {
  const path = 'C:\\Users\\xiakn\\AppData\\Local\\Temp\\pi-clipboard-3001436916.png';
  const openedPaths: string[] = [];
  const provider = createTerminalLinkProvider(terminalWithLine(`(${path})点击打开`), {
    openExternalURL: () => assert.fail('unexpected URL open'),
    openLocalPath: value => { openedPaths.push(value); },
  }, message => assert.fail(message));
  let links: readonly ILink[] | undefined;
  provider.provideLinks(1, value => { links = value; });
  assert.equal(links?.length, 1);
  const link = links?.[0];
  assert.ok(link);
  assert.equal(link.range.start.x, 2);
  assert.equal(link.range.end.x, path.length + 1);
  link.activate({ ctrlKey: true } as MouseEvent, link.text);
  await Promise.resolve();
  assert.deepEqual(openedPaths, [path]);
});

test('quoted links keep spaces and literal punctuation without including their quotes', () => {
  const path = 'C:\\Program Files\\My App\\report.png';
  const cases = [
    { input: `"${path}"`, text: path, target: { type: 'local-path', value: path } },
    { input: `'${path}'`, text: path, target: { type: 'local-path', value: path } },
    { input: `\`${path}\``, text: path, target: { type: 'local-path', value: path } },
    { input: `“${path}”`, text: path, target: { type: 'local-path', value: path } },
    { input: '"file:///C:/Program Files/report.png"', text: 'file:///C:/Program Files/report.png', target: { type: 'local-path', value: 'C:/Program Files/report.png' } },
    { input: '"C:\\work\\it\'s(1)，中文。png"。说明', text: 'C:\\work\\it\'s(1)，中文。png', target: { type: 'local-path', value: 'C:\\work\\it\'s(1)，中文。png' } },
  ];
  for (const { input, text, target } of cases) {
    const start = input.indexOf(text);
    assert.deepEqual(findTerminalLinkCandidates(input), [{ start, end: start + text.length, text, target }], input);
  }
  assert.deepEqual(findTerminalLinkCandidates('"C:\\work\\invalid?.png"'), []);
  assert.deepEqual(findTerminalLinkCandidates('"file:///C:/work/report.png?query=1"'), []);
});

test('Chinese prose delimiters do not become part of unquoted links', () => {
  const path = 'C:\\work\\报告.png';
  for (const input of [`（${path}）说明`, `【${path}】说明`, `${path}。`, `${path}，点击打开`, `${path}：图片`, `${path}；说明`, `${path}！`, `${path}？`, `${path}、说明`]) {
    const start = input.indexOf(path);
    assert.deepEqual(findTerminalLinkCandidates(input), [{
      start, end: start + path.length, text: path, target: { type: 'local-path', value: path },
    }], input);
  }
  assert.deepEqual(findTerminalLinkCandidates('https://example.test/页面，点击打开。').map(link => link.target), [
    { type: 'url', value: 'https://example.test/%E9%A1%B5%E9%9D%A2' },
  ]);
});

test('a trimmed delimiter does not hide the next adjacent link', () => {
  const path = 'C:\\work\\a.png';
  const nextPath = 'C:\\work\\b.png';
  for (const input of [`${path}，${nextPath}`, `'${path}',${nextPath}`, `(${path})(${nextPath})`]) {
    assert.deepEqual(findTerminalLinkCandidates(input).map(link => link.target), [
      { type: 'local-path', value: path }, { type: 'local-path', value: nextPath },
    ], input);
  }
  assert.deepEqual(findTerminalLinkCandidates('https://a.test，https://b.test。').map(link => link.target), [
    { type: 'url', value: 'https://a.test/' }, { type: 'url', value: 'https://b.test/' },
  ]);
});

test('compiler coordinates are removed only in unquoted diagnostic syntax', () => {
  for (const suffix of ['(12,3): error TS1234', '(12, 3): error TS1234', '(12): error']) {
    assert.deepEqual(findTerminalLinkCandidates(`C:\\work\\main.ts${suffix}`).map(link => link.target), [
      { type: 'local-path', value: 'C:\\work\\main.ts' },
    ]);
  }
  for (const path of ['C:\\work\\report(12,3).png', 'C:\\work\\main.ts(12,3)']) {
    assert.deepEqual(findTerminalLinkCandidates(path).map(link => link.target), [{ type: 'local-path', value: path }]);
  }
  const literal = 'C:\\work\\main.ts(12,3)';
  assert.deepEqual(findTerminalLinkCandidates(`"${literal}": 说明`).map(link => link.target), [{ type: 'local-path', value: literal }]);
});

test('wrapped paths map wide characters and supplementary Unicode to terminal cells', async () => {
  const opened: string[] = [];
  const provider = createTerminalLinkProvider(terminalWithLines([
    { text: '中(C:\\目录\\' },
    { text: '报告😀.png)说明', isWrapped: true },
  ]), { openExternalURL: () => assert.fail('unexpected URL'), openLocalPath: value => { opened.push(value); } }, message => assert.fail(message));
  let links: readonly ILink[] | undefined;
  provider.provideLinks(2, value => { links = value; });
  const link = links?.[0];
  assert.ok(link);
  assert.deepEqual(link.range, { start: { x: 4, y: 1 }, end: { x: 10, y: 2 } });
  link.activate({ ctrlKey: true } as MouseEvent, link.text);
  await Promise.resolve();
  assert.deepEqual(opened, ['C:\\目录\\报告😀.png']);
});

test('physical newlines are not joined and unrelated rows have no clickable range', () => {
  const provider = createTerminalLinkProvider(terminalWithLines([
    { text: 'https://example.test/' },
    { text: 'not-linked' },
    { text: 'prefix' },
    { text: 'https://example.test/next', isWrapped: true },
  ]), { openExternalURL: () => {}, openLocalPath: () => {} }, () => {});
  let first: readonly ILink[] | undefined;
  provider.provideLinks(1, value => { first = value; });
  assert.equal(first?.[0]?.text, 'https://example.test/');
  for (const row of [2, 3, 5]) {
    provider.provideLinks(row, links => assert.equal(links, undefined));
  }
});

test('real xterm buffers preserve wrapped targets, scrollback coordinates and resize reflow', async () => {
  const samples = [
    { text: 'Open https://example.test/Foo_(bar))说明', target: 'https://example.test/Foo_(bar)', range: { start: { x: 6, y: 4 }, end: { x: 11, y: 6 } } },
    { text: '"C:\\Program Files\\My App\\report.png"。', target: 'C:\\Program Files\\My App\\report.png', range: { start: { x: 2, y: 4 }, end: { x: 11, y: 6 } } },
    { text: '中(C:\\目录\\报告.png)说明', target: 'C:\\目录\\报告.png', range: { start: { x: 4, y: 4 }, end: { x: 8, y: 5 } } },
  ];
  for (const sample of samples) {
    const terminal = new xterm.Terminal({ cols: 12, rows: 3, scrollback: 30 });
    try {
      await new Promise<void>(resolve => terminal.write(`header\r\nheader\r\nheader\r\n${sample.text}\r\n`, resolve));
      const opened: string[] = [];
      const provider = createTerminalLinkProvider(terminal, {
        openExternalURL: value => { opened.push(value); },
        openLocalPath: value => { opened.push(value); },
      }, message => assert.fail(message));
      for (const cols of [12, 8, 20]) {
        terminal.resize(cols, 3);
        let count = 0;
        for (let row = 1; row <= terminal.buffer.active.length; row += 1) {
          provider.provideLinks(row, links => {
            if (cols === 12) {
              const onLink = row >= sample.range.start.y && row <= sample.range.end.y;
              assert.equal(links?.length ?? 0, onLink ? 1 : 0);
            }
            for (const link of links ?? []) {
              count += 1;
              if (cols === 12) assert.deepEqual(link.range, sample.range);
              link.activate({ ctrlKey: true } as MouseEvent, link.text);
            }
          });
        }
        assert.ok(count > 0, sample.text);
      }
      await Promise.resolve();
      assert.ok(opened.every(value => value === sample.target), JSON.stringify(opened));
    } finally {
      terminal.dispose();
    }
  }
});

function terminalWithLine(text: string) {
  return terminalWithLines([{ text }]);
}

function terminalWithLines(lines: readonly { text: string; isWrapped?: boolean }[]) {
  const rows = lines.map(line => {
    const cells: Array<{ chars: string; width: number }> = [];
    for (const character of [...line.text]) {
      const width = /[^\u0000-\u00ff]/.test(character) ? 2 : 1;
      cells.push({ chars: character, width });
      if (width === 2) cells.push({ chars: '', width: 0 });
    }
    return { cells, isWrapped: line.isWrapped ?? false };
  });
  const columns = Math.max(0, ...rows.map(row => row.cells.length));
  return {
    buffer: {
      active: {
        getLine: (index: number) => {
          const row = rows[index];
          return row ? {
            length: columns,
            isWrapped: row.isWrapped,
            getCell: (column: number) => ({
              getChars: () => row.cells[column]?.chars ?? '',
              getWidth: () => row.cells[column]?.width ?? 1,
            }),
          } : undefined;
        },
      },
    },
  } as never;
}
