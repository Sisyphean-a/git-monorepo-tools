import test from 'node:test';
import assert from 'node:assert/strict';
import { renderMarkdown } from './markdown.js';

test('raw HTML is escaped instead of injected', () => {
  const html = renderMarkdown('<img src=x onerror=alert(1)>\n\n<script>alert(1)</script>');
  assert.ok(!html.includes('<img'));
  assert.ok(!html.includes('<script'));
  assert.ok(html.includes('&lt;img'));
});

test('external links keep their target and repository links defer to the component', () => {
  const html = renderMarkdown('[外链](https://example.com/x) [文件](./docs/a.md) [危险](javascript:alert(1))');
  assert.ok(html.includes('href="https://example.com/x"'));
  assert.ok(html.includes('data-md-href="./docs/a.md"'));
  assert.ok(html.includes('href="#"'));
  assert.ok(!html.includes('javascript:'));
  assert.ok(html.includes('危险'));
});

test('document headings and safe fragment links support in-file and cross-file navigation', () => {
  const html = renderMarkdown('[跳转](#使用方法) [下一页](./next.md#install)\n\n## 使用方法\n\n## 使用方法');
  assert.ok(html.includes('data-md-href="#使用方法"'));
  assert.ok(html.includes('data-md-href="./next.md#install"'));
  assert.ok(html.includes('id="使用方法"'));
  assert.ok(html.includes('id="使用方法-1"'));
});

test('fenced code uses the injected highlighter and keeps the language', () => {
  const html = renderMarkdown('```ts title=app.ts\nconst a = 1;\n```', {
    highlight: (code, language) => `<i>${language}:${code}</i>`,
  });
  assert.ok(html.includes('<i>ts:const a = 1;</i>'));
  assert.ok(html.includes('class="hljs language-ts"'));
});

test('code fences fall back to escaped text when highlighting fails', () => {
  const html = renderMarkdown('```\n<b>raw</b>\n```', { highlight: () => null });
  assert.ok(html.includes('&lt;b&gt;raw&lt;/b&gt;'));
});

test('repository images are shown as text because binary preview is not available', () => {
  const repositoryImage = renderMarkdown('![截图](./shot.png)');
  assert.ok(repositoryImage.includes('截图'));
  assert.ok(!repositoryImage.includes('<img'));
  assert.ok(renderMarkdown('![badge](https://example.com/a.png)').includes('<img src="https://example.com/a.png"'));
});

test('single newlines inside a paragraph render as hard breaks', () => {
  const html = renderMarkdown('范围：workspace\n原因：空间不足\n\n下一段');
  assert.equal((html.match(/<br>/g) ?? []).length, 1);
  assert.ok(html.includes('范围：workspace<br>原因：空间不足'));
  assert.ok(html.includes('<p>下一段</p>'));
});

test('gfm tables and task lists render', () => {
  const html = renderMarkdown('| a | b |\n| - | - |\n| 1 | 2 |\n\n- [x] done\n- [ ] todo');
  assert.ok(html.includes('<table>'));
  assert.ok(html.includes('type="checkbox"'));
});

test('skill frontmatter preserves YAML values without turning metadata into document headings', () => {
  const source = [
    '---',
    'name: cs-checkpoint',
    'description: >-',
    '  保存任务进度，',
    '  下次继续。',
    'argument-hint: "save|resume|done [task-name]"',
    'disable-model-invocation: true',
    'user-invocable: false',
    'metadata:',
    '  version: "1.0"',
    '  sequence: 9007199254740993',
    'allowed-tools: [Read, "Bash(git:*)"]',
    '---',
    '',
    '# 使用方法',
    '',
    '[跳转](#使用方法)',
    '',
    '## 使用方法',
  ].join('\r\n');
  const html = renderMarkdown(`\uFEFF${source}`);
  assert.ok(html.includes('保存任务进度， 下次继续。'));
  assert.ok(html.includes('save|resume|done [task-name]'));
  assert.match(html, /disable-model-invocation[\s\S]*true/);
  assert.match(html, /user-invocable[\s\S]*false/);
  assert.ok(html.includes('version: &quot;1.0&quot;'));
  assert.ok(html.includes('9007199254740993'));
  assert.ok(html.includes('Bash(git:*)'));
  assert.doesNotMatch(html, /<h[1-6][^>]*>name:/);
  assert.ok(html.includes('<h1 id="使用方法">使用方法</h1>'));
  assert.ok(html.includes('<h2 id="使用方法-1">使用方法</h2>'));
  assert.ok(html.includes('data-md-href="#使用方法"'));
});

test('frontmatter escapes text in names, descriptions, keys and nested values', () => {
  const html = renderMarkdown([
    '---',
    'name: "<img src=x onerror=alert(1)>"',
    'description: "<script>alert(1)</script>"',
    '"<svg onload=alert(1)>": "<a href=javascript:alert(1)>"',
    '__proto__: {polluted: true}',
    'metadata: {html: "<iframe src=x>"}',
    '---',
    '# 正文',
  ].join('\n'));
  assert.doesNotMatch(html, /<(img|script|svg|a|iframe)\b/);
  assert.ok(html.includes('&lt;img'));
  assert.ok(html.includes('&lt;script'));
  assert.ok(html.includes('&lt;svg'));
  assert.ok(html.includes('&lt;a'));
  assert.ok(html.includes('&lt;iframe'));
  assert.ok(html.includes('__proto__'));
  assert.equal('polluted' in {}, false);
});

test('invalid YAML stays readable with an explicit error and does not consume the document body', () => {
  for (const source of ['name: [broken', 'name: a\nname: b', 'null', '- not-a-map', 'name: !unknown value']) {
    const html = renderMarkdown(`---\n${source}\n---\n\n# 正文`);
    assert.ok(html.includes('元数据解析失败'), source);
    assert.ok(html.includes(source), source);
    assert.ok(html.includes('<h1 id="正文">正文</h1>'), source);
  }
});

test('only a complete opening frontmatter block is extracted; other Markdown keeps its meaning', () => {
  for (const source of [
    '---\nname: incomplete',
    '# 正文\n\n---\nname: not-frontmatter\n---',
    '```yaml\n---\nname: example\n---\n```',
  ]) {
    assert.ok(!renderMarkdown(source).includes('aria-label="文档元数据"'), source);
  }
  assert.equal(renderMarkdown('---\n---\n# 正文'), renderMarkdown('# 正文'));
  assert.equal(renderMarkdown('---\n# 注释\n---\n# 正文'), renderMarkdown('# 正文'));
  assert.ok(renderMarkdown('---\ntitle: 通用文档\ndate: 2026-01-01\n...\n# 正文').includes('通用文档'));
  const literal = renderMarkdown('---\nname: example\ndescription: |\n  ---\n  保留换行\n---\n# 正文');
  assert.ok(literal.includes('---\n保留换行\n'));
  assert.ok(literal.includes('<h1 id="正文">正文</h1>'));
});

test('excessive YAML alias expansion reports an error instead of expanding repository data', () => {
  const html = renderMarkdown([
    '---',
    'a: &a [one, two]',
    'b: &b [*a, *a, *a, *a, *a, *a, *a, *a, *a, *a]',
    'c: [*b, *b, *b, *b, *b, *b, *b, *b, *b, *b]',
    '---',
    '# 正文',
  ].join('\n'));
  assert.ok(html.includes('元数据解析失败'));
  assert.ok(html.includes('&amp;a'));
  assert.ok(html.includes('<h1 id="正文">正文</h1>'));
});
