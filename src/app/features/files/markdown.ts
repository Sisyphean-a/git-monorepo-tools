import { Marked, type RendererObject, type Tokens } from 'marked';
import { parseDocument, stringify } from 'yaml';
import { classifyMarkdownHref } from './markdown-links.js';

export interface MarkdownRenderOptions {
  /** 代码块高亮器；返回 null 时按纯文本输出。 */
  highlight?: (code: string, language: string | null) => string | null;
}

// Guarantee: 渲染结果只由本模块产出的标签构成，仓库内容里的 HTML 与不安全协议不会进入输出。
export function renderMarkdown(content: string, options: MarkdownRenderOptions = {}): string {
  const headingCounts = new Map<string, number>();
  const renderer: RendererObject = {
    heading({ text, depth, tokens }) {
      const label = this.parser.parseInline(tokens);
      const slug = text.toLowerCase().trim().replace(/<[^>]*>/g, '').replace(/[^\p{L}\p{N} _-]/gu, '').replace(/ /g, '-');
      const count = headingCounts.get(slug) ?? 0;
      headingCounts.set(slug, count + 1);
      const id = count ? `${slug}-${count}` : slug;
      return `<h${depth} id="${escapeHtml(id)}">${label}</h${depth}>`;
    },
    html({ text }: Tokens.HTML | Tokens.Tag) {
      return escapeHtml(text);
    },
    link({ href, title, tokens }) {
      const label = this.parser.parseInline(tokens);
      if (classifyMarkdownHref(href) === 'ignored') return label;
      // Rule: 仓库内链接不带可用 href，点击后由组件按当前文件路径重新解析，避免渲染层猜测仓库上下文。
      const resolved = classifyMarkdownHref(href) === 'external' ? href : '#';
      return `<a href="${escapeHtml(resolved)}" data-md-href="${escapeHtml(href)}"${titleAttribute(title)} rel="noreferrer noopener">${label}</a>`;
    },
    image({ href, text }) {
      if (classifyMarkdownHref(href) === 'external') {
        return `<img src="${escapeHtml(href)}" alt="${escapeHtml(text)}" loading="lazy">`;
      }
      return `<span class="file-preview-image-note" title="仓库内图片暂不预览">${escapeHtml(text)}</span>`;
    },
    code({ text, lang }) {
      const language = normalizeFenceLanguage(lang);
      const source = text.replace(/\n$/, '');
      const highlighted = options.highlight?.(source, language) ?? escapeHtml(source);
      return `<pre class="file-preview-code-block"><code class="hljs${language ? ` language-${escapeHtml(language)}` : ''}">${highlighted}</code></pre>\n`;
    },
  };

  // Rule: 单换行按硬换行渲染，与 VS Code/Typora 预览一致；CommonMark 默认会把段内软换行折叠成空格，
  // 而 .codestable 等仓库文档按“一行一个字段”书写，折叠后会丢失行结构。
  const instance = new Marked<string, string>({ gfm: true, breaks: true });
  instance.use({ renderer });
  const frontmatter = renderFrontmatter(content);
  return frontmatter.html + instance.parse(frontmatter.body, { async: false });
}

function renderFrontmatter(content: string): { html: string; body: string } {
  const opening = /^\uFEFF?---[ \t]*\r?\n/.exec(content);
  if (!opening) return { html: '', body: content };
  const rest = content.slice(opening[0].length);
  const closing = /^(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/m.exec(rest);
  if (!closing) return { html: '', body: content };

  const source = rest.slice(0, closing.index);
  const body = rest.slice(closing.index + closing[0].length);
  let fields: Map<string, unknown>;
  try {
    const document = parseDocument(source, { intAsBigInt: true });
    const issue = document.errors[0] ?? document.warnings[0];
    if (issue) throw issue;
    // Rule: 保留字段名与整数原值；Map 避免把仓库字段当成对象原型属性。
    if (document.contents === null) return { html: '', body };
    const value = document.toJS({ mapAsMap: true });
    if (!(value instanceof Map) || [...value.keys()].some(key => typeof key !== 'string')) {
      throw new Error('元数据必须是字段名为字符串的 YAML 键值映射。');
    }
    fields = value;
  } catch (error) {
    // Failure: 错误显式展示，并保留元数据原文；正文仍可正常阅读。
    const message = error instanceof Error ? error.message : String(error);
    return {
      html: `<section class="file-preview-frontmatter" aria-label="文档元数据"><div class="file-preview-frontmatter-header"><span class="file-preview-frontmatter-error">元数据解析失败</span><p class="file-preview-frontmatter-description">${escapeHtml(message)}</p></div><pre class="file-preview-code-block"><code>${escapeHtml(source)}</code></pre></section>`,
      body,
    };
  }
  if (fields.size === 0) return { html: '', body };

  const titleKey = ['name', 'title'].find(key => typeof fields.get(key) === 'string' && (fields.get(key) as string).trim());
  const description = fields.get('description');
  const hasDescription = typeof description === 'string' && description.trim().length > 0;
  const rows = [...fields].filter(([key]) => key !== titleKey && !(key === 'description' && hasDescription));
  const header = titleKey || hasDescription
    ? `<div class="file-preview-frontmatter-header">${titleKey ? `<div class="file-preview-frontmatter-name">${escapeHtml(fields.get(titleKey) as string)}</div>` : ''}${hasDescription ? `<p class="file-preview-frontmatter-description">${escapeHtml(description)}</p>` : ''}</div>`
    : '';
  const properties = rows.map(([key, value]) => `<div class="file-preview-frontmatter-row"><dt>${escapeHtml(key)}</dt><dd>${renderFrontmatterValue(value)}</dd></div>`).join('');
  return {
    html: `<section class="file-preview-frontmatter" aria-label="文档元数据">${header}${properties ? `<dl class="file-preview-frontmatter-fields">${properties}</dl>` : ''}</section>`,
    body,
  };
}

function renderFrontmatterValue(value: unknown): string {
  if (value instanceof Map || Array.isArray(value)) {
    const size = value instanceof Map ? value.size : value.length;
    return `<details class="file-preview-frontmatter-details"><summary>${size} 项</summary><pre class="file-preview-code-block"><code>${escapeHtml(stringify(value, { lineWidth: 0 }).trimEnd())}</code></pre></details>`;
  }
  if (typeof value === 'string') return escapeHtml(value);
  return `<span class="file-preview-frontmatter-literal">${escapeHtml(String(value))}</span>`;
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function titleAttribute(title: string | null | undefined): string {
  return title ? ` title="${escapeHtml(title)}"` : '';
}

/** 代码块 info string 只取第一段，例如 "ts title=app.ts" 取 "ts"。 */
function normalizeFenceLanguage(lang: string | undefined): string | null {
  const name = lang?.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
  return name && name !== 'plaintext' ? name : null;
}
