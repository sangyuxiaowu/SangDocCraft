// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { marked } from 'marked';
import { getPageBreakInsertion, splitExplicitPages } from './pageBreaks';
import { PRESET_THEMES } from '../data/presetThemes';
import { DEFAULT_DOCUMENT_META } from '../data/defaultDocumentMeta';
import {
  assignTocPageNumbers,
  extractManualTocHeadings,
  formatPageNumber,
  getFooterSlots,
  getHeadingText,
  getMarkdownBodyCss,
  getTocChunks,
  measureInlineCoverHeight,
  paginateContentByDom,
  paginateTocItemsByDom,
  parseTableOfContents,
  postProcessRenderedHtml,
  rememberImageDimensions,
  splitContentByPages,
  splitManualTocMarkdown,
} from './markdownParser';

const theme = PRESET_THEMES[0];

describe('manual TOC placement', () => {
  it('splits the document at a standalone TOC marker', () => {
    const segments = splitManualTocMarkdown('# 摘要\n\n[TOC]\n\n# 第一章\n\n正文');
    expect(segments.hasMarker).toBe(true);
    expect(segments.beforeMarkdown).toBe('# 摘要');
    expect(segments.afterMarkdown).toBe('# 第一章\n\n正文');
    expect(segments.bodyMarkdown).not.toContain('[TOC]');
  });

  it('normalizes CRLF before splitting at a standalone TOC marker', () => {
    const segments = splitManualTocMarkdown('# 摘要\r\n\r\n[TOC]\r\n\r\n# 第一章\r\n\r\n正文');
    expect(segments.hasMarker).toBe(true);
    expect(segments.beforeMarkdown).toBe('# 摘要');
    expect(segments.afterMarkdown).toBe('# 第一章\n\n正文');
    expect(segments.beforeMarkdown).not.toContain('[TOC]');
    expect(segments.afterMarkdown).not.toContain('[TOC]');
  });

  it('optionally includes and numbers headings before the TOC', () => {
    const beforePages = ['# 摘要'];
    const afterPages = ['# 第一章', '## 第一节'];

    const included = extractManualTocHeadings(beforePages, afterPages, 3, 'decimal', true, true);
    expect(included.map((item) => item.text)).toEqual(['1. 摘要', '2. 第一章', '2.1. 第一节']);

    const excluded = extractManualTocHeadings(beforePages, afterPages, 3, 'decimal', false, false);
    expect(excluded.map((item) => item.text)).toEqual(['1. 第一章', '1.1. 第一节']);
  });

  it('ignores TOC marker text inside code fences and blockquotes', () => {
    const source = '```markdown\n[TOC]\n```\n\n> [TOC]\n\n# 正文章节';
    expect(splitManualTocMarkdown(source).hasMarker).toBe(false);
  });

  it('recognizes a standalone top-level marker outside code and blockquotes', () => {
    const source = '```markdown\n[TOC]\n```\n\n[TOC]\n\n# 正文章节';
    const segments = splitManualTocMarkdown(source);
    expect(segments.hasMarker).toBe(true);
    expect(segments.beforeMarkdown).toBe('```markdown\n[TOC]\n```');
    expect(segments.afterMarkdown).toBe('# 正文章节');
  });

  it('falls back to the default mode when the marker is missing', () => {
    const segments = splitManualTocMarkdown('# 正文章节');
    expect(segments.hasMarker).toBe(false);
    expect(segments.bodyMarkdown).toBe('# 正文章节');
  });

  it('keeps excluded pre-TOC headings in the anchor sequence', () => {
    const excluded = extractManualTocHeadings(['# 摘要'], ['# 第一章'], 3, 'decimal', false, false);
    expect(excluded.map((item) => item.id)).toEqual(['heading-2']);
  });

  it('assigns manual TOC page numbers from the real physical pages', () => {
    const included = extractManualTocHeadings(['# 摘要'], ['# 第一章'], 3, 'decimal', true, false);
    const options = { beforeContentPageCount: 1, tocPageCount: 1 };

    expect(assignTocPageNumbers(included, 2, { ...options, resetPageNumberAfterToc: false })
      .map((item) => item.pageNumber)).toEqual([1, 3]);
    expect(assignTocPageNumbers(included, 2, { ...options, resetPageNumberAfterToc: true })
      .map((item) => item.pageNumber)).toEqual([1, 1]);
  });
});

describe('Markdown blockquotes', () => {
  it.each(['**加粗** 这样', '**加粗**这样', '前文**加粗**后文', '__加粗__这样'])(
    'renders adjacent strong markup in %j',
    (source) => {
      const container = document.createElement('div');
      container.innerHTML = postProcessRenderedHtml(marked.parse(source) as string, theme.style);
      expect(container.querySelector('strong')?.textContent).toBe('加粗');
      expect(container.textContent).not.toContain('**');
    },
  );

  it('preserves quoted and lazy continuation line breaks without changing ordinary paragraphs', () => {
    const source = '>1. 完善文档元数据\n2. 更换合适的主题\n3. 输入您的正文内容\n\n> 12323\n> 21323\n\n> 12323\n21323\n\nordinary\nparagraph';
    const container = document.createElement('div');
    container.innerHTML = postProcessRenderedHtml(marked.parse(source) as string, theme.style);
    const quotes = container.querySelectorAll('blockquote');
    expect(quotes).toHaveLength(3);
    expect(quotes[0].querySelectorAll('li')).toHaveLength(1);
    expect(container.querySelector(':scope > ol')?.querySelectorAll('li')).toHaveLength(2);
    for (const quote of Array.from(quotes).slice(1)) {
      expect(quote.querySelectorAll('p')).toHaveLength(1);
      expect(quote.querySelectorAll('br')).toHaveLength(1);
      expect(quote.textContent).toContain('12323');
      expect(quote.textContent).toContain('21323');
    }
    expect(container.querySelector(':scope > p')?.querySelector('br')).toBeNull();
  });

  it('keeps explicit breaks, paragraph separation and nested quotes intact', () => {
    const container = document.createElement('div');
    container.innerHTML = marked.parse('> first  \n> second\n>\n> third\n>\n> > nested\n> > continuation') as string;
    expect(container.querySelectorAll('blockquote')).toHaveLength(2);
    expect(container.querySelectorAll('blockquote > p')).toHaveLength(3);
    expect(container.querySelectorAll('br')).toHaveLength(2);
  });

  it('uses compact padding and removes the first and last child margins even for a single paragraph', () => {
    const sheet = document.createElement('style');
    sheet.textContent = getMarkdownBodyCss('.quote-test', theme.style);
    const container = document.createElement('div');
    container.className = 'quote-test';
    container.style.fontSize = '16px';
    container.innerHTML = marked.parse('> single\n\n> first\n>\n> last') as string;
    document.head.appendChild(sheet);
    document.body.appendChild(container);
    try {
      for (const quote of container.querySelectorAll('blockquote')) {
        expect(getComputedStyle(quote).padding).toBe('6px 12px');
        expect(getComputedStyle(quote.firstElementChild!).marginTop).toBe('0px');
        expect(getComputedStyle(quote.lastElementChild!).marginBottom).toBe('0px');
      }
      expect(getComputedStyle(container.querySelectorAll('blockquote')[1].firstElementChild!).marginBottom).toBe('9.6px');
    } finally {
      container.remove();
      sheet.remove();
    }
  });
});

describe('Markdown pagination and numbering', () => {
  it('shares link appearance and long URL wrapping across preview, measurement and export', () => {
    for (const selector of ['.markdown-rendered-body', '.pagination-measurer', '.markdown-content']) {
      const css = getMarkdownBodyCss(selector, theme.style);
      expect(css).toContain(`${selector} a { color: var(--link-color, #0000ee); text-decoration: underline; word-break: normal; overflow-wrap: anywhere; }`);
      expect(getMarkdownBodyCss(selector, { ...theme.style, linkUnderline: false })).toContain('text-decoration: none; word-break: normal; overflow-wrap: anywhere;');
    }
  });

  it('shares nested paragraph margins and line height with the A4 preview', () => {
    const css = getMarkdownBodyCss('.pagination-measurer', theme.style);
    expect(css).toContain('.pagination-measurer p { margin-bottom: 0.6em; line-height: 1.6; }');
    expect(css).toContain('.pagination-measurer > p');
    expect(css).toContain('line-height: inherit;');
  });

  it('measures inline covers at content width including the gap before the body', () => {
    const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      expect(this.style.width).toBe('180mm');
      expect(this.style.display).toBe('flow-root');
      return 111;
    });
    try {
      expect(measureInlineCoverHeight('<h1>Report</h1>', theme.style)).toBe(135);
    } finally {
      height.mockRestore();
    }
    expect(document.body.children).toHaveLength(0);
    expect(measureInlineCoverHeight('<h1>Report</h1>', theme.style, 150)).toBe(150);
  });

  it('keeps explicit infographic height and measures compact diagrams below 180 pixels', () => {
    const observedHeights: string[] = [];
    const scrollHeight = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      const height = this.querySelector<HTMLElement>('.infographic')?.style.height || '';
      if (height) observedHeights.push(height);
      return Number.parseFloat(height) || 180;
    });
    const source = 'infographic list-row-horizontal-icon-arrow\ndata\n  title Growth';
    try {
      paginateContentByDom(`\`\`\`infographic {w=320 h=100 align=left}\n${source}\n\`\`\``, {
        style: theme.style, infographicHeights: { [source]: 400 },
      });
      expect(observedHeights).toContain('100px');
      observedHeights.length = 0;
      paginateContentByDom(`\`\`\`infographic {w=160}\n${source}\n\`\`\``, {
        style: theme.style, infographicHeights: { [source]: 80 },
      });
      expect(observedHeights).toContain('80px');
      expect(observedHeights).not.toContain('180px');
    } finally {
      scrollHeight.mockRestore();
    }
  });

  it('escapes infographic source instead of interpreting it as HTML', () => {
    const html = marked.parse('```infographic\ninfographic list-row-horizontal-icon-arrow\ndata\n  title <img src=x onerror=alert(1)>\n```') as string;
    const parsed = new DOMParser().parseFromString(html, 'text/html');
    expect(parsed.querySelector('.infographic')?.textContent).toContain('<img src=x onerror=alert(1)>');
    expect(parsed.querySelector('img')).toBeNull();
  });

  it('keeps infographic captions attached and uses measured heights for pagination', () => {
    const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      const diagram = this.querySelector<HTMLElement>('.infographic');
      return this.querySelectorAll('h2').length * 300
        + (diagram ? Number.parseFloat(diagram.style.height) || 180 : 0)
        + this.querySelectorAll('.doc-image-caption').length * 30;
    });
    const diagram = 'infographic list-row-horizontal-icon-arrow\ndata\n  title Growth';
    const source = `## Before\n\n<!-- caption: Growth engine -->\n\n\`\`\`infographic\n${diagram}\n\`\`\`\n\n## After`;
    try {
      expect(paginateContentByDom(source, { style: theme.style })).toHaveLength(1);
      const pages = paginateContentByDom(source, { style: theme.style, infographicHeights: { [diagram]: 700 } });
      expect(pages.length).toBeGreaterThan(1);
      expect(pages.find((page) => page.includes('```infographic'))).toContain('<!-- caption: Growth engine -->');
      expect(pages.join('\n').match(/```infographic/g)).toHaveLength(1);
    } finally {
      height.mockRestore();
    }
  });

  it('keeps long infographic fences intact in DOM pagination', () => {
    const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.querySelectorAll('h2').length * 800 + this.querySelectorAll('.infographic').length * 180;
    });
    const diagram = ['infographic chart-line-plain-text', 'data', '  values', ...Array.from({ length: 50 }, (_, index) => `    - label ${index}\n      value ${index}`)].join('\n');
    const fence = String.fromCharCode(96).repeat(3);
    const source = `## Before\n\n${fence}infographic\n${diagram}\n${fence}`;
    try {
      const pages = paginateContentByDom(source, { style: theme.style });
      expect(pages).toHaveLength(2);
      expect(pages.join('\n').match(new RegExp(`${fence}infographic`, 'g'))).toHaveLength(1);
      expect(pages[1]).toContain('value 49');
      expect(pages[1]).toContain(fence);
    } finally {
      height.mockRestore();
    }
  });

  it('keeps long infographic fences intact in the non-DOM pagination fallback', () => {
    const diagram = ['infographic chart-line-plain-text', 'data', '  values', ...Array.from({ length: 50 }, (_, index) => `    - label ${index}\n      value ${index}`)].join('\n');
    const fence = String.fromCharCode(96).repeat(3);
    const source = `${fence}infographic\n${diagram}\n${fence}`;
    const pages = splitContentByPages(source);

    expect(pages).toHaveLength(1);
    expect(pages[0]).toContain('value 49');
    expect(pages[0].match(new RegExp(`${fence}infographic`, 'g'))).toHaveLength(1);
  });

  it('uses measured Mermaid heights instead of reserving the maximum height', () => {
    const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      const mermaid = this.querySelector<HTMLElement>('.mermaid');
      return this.querySelectorAll('h2').length * 300 + (mermaid ? Number.parseFloat(mermaid.style.height) || 180 : 0);
    });
    const source = '## Before\n\n```mermaid\nflowchart LR\nA --> B\n```\n\n## After';
    try {
      expect(paginateContentByDom(source, { style: theme.style })).toHaveLength(1);
      const measuredPages = paginateContentByDom(source, {
        style: theme.style,
        mermaidHeights: { 'flowchart LR\nA --> B': 700 },
      });
      expect(measuredPages.length).toBeGreaterThan(1);
      expect(measuredPages.join('\n')).toContain('A --> B');
    } finally {
      height.mockRestore();
    }
  });

  it('keeps a declared Mermaid height for pagination even after measuring the SVG', () => {
    const observedHeights: string[] = [];
    const scrollHeight = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      const height = this.querySelector<HTMLElement>('.mermaid')?.style.height || '';
      if (height) observedHeights.push(height);
      return Number.parseFloat(height) || 180;
    });
    try {
      paginateContentByDom('```mermaid {h=320}\nflowchart LR\nA --> B\n```', {
        style: theme.style,
        mermaidHeights: { 'flowchart LR\nA --> B': 100 },
      });
      expect(observedHeights).toContain('320px');
      expect(observedHeights).not.toContain('180px');
    } finally {
      scrollHeight.mockRestore();
    }
  });

  it('keeps a Mermaid figure caption with its diagram when the page fills up', () => {
    const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.querySelectorAll('h2').length * 630 + this.querySelectorAll('.mermaid').length * 250
        + this.querySelectorAll('.doc-image-caption').length * 100;
    });
    try {
      const source = '## Intro\n\n<!-- caption: 数据处理结构 -->\n\n```mermaid\nflowchart LR\nA --> B\n```';
      const pages = paginateContentByDom(source, { style: theme.style });
      expect(pages).toHaveLength(2);
      expect(pages[0]).not.toContain('caption:');
      expect(pages[1]).toContain('<!-- caption: 数据处理结构 -->');
      expect(pages[1]).toContain('flowchart LR');
    } finally {
      height.mockRestore();
    }
  });

  it.each([4, 5])('measures %i list items with the same width and direct-child margins as the page', (itemCount) => {
    const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      expect(this.style.width).toBe('180mm');
      expect(this.style.display).toBe('flow-root');
      expect(this.querySelectorAll(':scope > div')).toHaveLength(0);
      return this.querySelectorAll('h1').length * 100 + this.querySelectorAll('li').length * 180;
    });
    try {
      const source = '# Conclusion\n\n' + Array.from({ length: itemCount }, (_, index) => `- Recommendation ${index + 1}`).join('\n');
      const pages = paginateContentByDom(source, { style: theme.style, h1PageBreak: true, headerShow: true, footerShow: true });
      expect(pages).toHaveLength(itemCount === 4 ? 1 : 2);
      expect(pages[0]).toContain('Recommendation 4');
      const items = pages.flatMap(page => marked.lexer(page).flatMap(token => token.type === 'list' ? token.items : []));
      expect(items.map(item => item.text)).toEqual(Array.from({ length: itemCount }, (_, index) => `Recommendation ${index + 1}`));
    } finally {
      height.mockRestore();
    }
    expect(document.querySelector('.pagination-measurer')).toBeNull();
  });

  it('measures content at the configured horizontal page margins', () => {
    const widths: string[] = [];
    const scrollHeight = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains('pagination-measurer')) widths.push(this.style.width);
      return 0;
    });
    try {
      paginateContentByDom('Page content', {
        style: theme.style,
        pageMargins: { top: 12, right: 18, bottom: 14, left: 16 },
      });
      expect(widths).toContain('176mm');
    } finally {
      scrollHeight.mockRestore();
    }
  });

  it('measures content at the preview zoom', () => {
    const zooms: string[] = [];
    const scrollHeight = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains('pagination-measurer')) zooms.push(this.style.zoom);
      return 0;
    });
    try {
      paginateContentByDom('Page content', { style: theme.style, zoom: 1.35 });
      expect(zooms).toContain('1.35');
    } finally {
      scrollHeight.mockRestore();
    }
  });

  it('reserves the rendered header and footer for complete blocks', () => {
    const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.querySelectorAll('p').length * 450;
    });
    try {
      const pages = paginateContentByDom('First paragraph\n\nSecond paragraph', {
        style: theme.style,
        headerShow: true,
        footerShow: true,
      });

      expect(pages).toEqual(['First paragraph', 'Second paragraph']);
    } finally {
      height.mockRestore();
    }
  });

  it('only reserves visible header and footer boxes on the first content page', () => {
    const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.querySelectorAll('p').length * 310;
    });
    const options = {
      style: theme.style,
      headerShow: true,
      footerShow: true,
      firstPageReservedHeight: 150,
    };
    try {
      const source = 'First\n\nSecond\n\nThird\n\nFourth\n\nFifth\n\nSixth';
      expect(paginateContentByDom(source, options)).toEqual(['First\n\nSecond', 'Third\n\nFourth', 'Fifth\n\nSixth']);
      expect(paginateContentByDom(source, {
        ...options, firstPageReservedHeight: 0, firstPageHeaderShow: false, firstPageFooterShow: false,
      })).toEqual(['First\n\nSecond\n\nThird', 'Fourth\n\nFifth', 'Sixth']);
      expect(paginateContentByDom('First\n\nSecond', { ...options, firstPageReservedHeight: 270 }))
        .toEqual(['First', 'Second']);
      expect(paginateContentByDom('First\n\nSecond', { ...options, firstPageReservedHeight: 270, firstPageHeaderShow: false }))
        .toEqual(['First\n\nSecond']);
    } finally {
      height.mockRestore();
    }
  });

  it.each(['plain text', '`inline code`'])('keeps an intact paragraph with %s within the usable height', (content) => {
    const paragraph = `A complete paragraph with ${content} that fits within the remaining page height.`;
    const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.querySelectorAll('h2').length * 600 + this.querySelectorAll('p').length * 268;
    });
    try {
      expect(paginateContentByDom(`## Previous section\n\n${paragraph}`, { style: theme.style }))
        .toEqual([`## Previous section\n\n${paragraph}`]);
    } finally {
      height.mockRestore();
    }
  });

  it.each(['word'.repeat(750), ','.repeat(3000)])('measures split paragraphs with their rendered indentation and exact cut length', (source) => {
    const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return Array.from(this.querySelectorAll('p')).reduce((total, paragraph) =>
        total + (paragraph.textContent?.length ?? 0) + (paragraph.classList.contains('p-continuation') ? 0 : 24), 0);
    });
    try {
      const paragraphContinuations = new Set<number>();
      const pages = paginateContentByDom(source, {
        style: { ...theme.style, indentParagraph: true }, headerShow: true, footerShow: true,
        onParagraphContinuation: pageIndex => paragraphContinuations.add(pageIndex),
      });
      expect(pages.length).toBeGreaterThan(1);
      expect(pages.join('')).toBe(source);
      expect([...paragraphContinuations]).toEqual(pages.slice(1).map((_, index) => index + 1));
      pages.forEach((page, pageIndex) => {
        const rendered = document.createElement('div');
        rendered.innerHTML = postProcessRenderedHtml(marked.parse(page) as string, theme.style, undefined, undefined, paragraphContinuations.has(pageIndex));
        expect(rendered.firstElementChild?.classList.contains('p-continuation')).toBe(pageIndex > 0);
        expect(rendered.scrollHeight).toBeLessThanOrEqual(888);
      });
    } finally {
      height.mockRestore();
    }
  });

  it.each([
    ['**', '前文 '],
    ['**', '前文'],
    ['__', '前文 '],
  ])('preserves %s bold formatting after %j across multiple pages without changing the source', (marker, prefix) => {
    const text = '加粗内容'.repeat(800);
    const source = `${prefix}${marker}${text}${marker}后文`;
    const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return Array.from(this.querySelectorAll('p')).reduce((total, paragraph) => total + (paragraph.textContent?.length ?? 0), 0);
    });
    try {
      const prefixes = new Map<number, string>();
      const suffixes = new Map<number, string>();
      const pages = paginateContentByDom(source, {
        style: theme.style, headerShow: true, footerShow: true,
        onParagraphSplit: (index, closing, opening) => { suffixes.set(index, closing); prefixes.set(index + 1, opening); },
      });
      expect(pages.length).toBeGreaterThan(2);
      expect(pages.join('')).toBe(source);
      const elements = pages.map((page, index) => {
        const rendered = document.createElement('div');
        rendered.innerHTML = marked.parse((prefixes.get(index) ?? '') + page + (suffixes.get(index) ?? '')) as string;
        return rendered;
      });
      expect(elements.map(element => element.querySelector('strong')?.textContent ?? '').join('')).toBe(text);
      expect(elements.map(element => element.textContent?.trim()).join('')).toBe(`${prefix}${text}后文`);
    } finally {
      height.mockRestore();
    }
  });

  it('preserves nested emphasis while keeping links and formulas intact across page breaks', () => {
    const boldStart = '甲'.repeat(700);
    const italicText = '斜体'.repeat(700);
    const boldEnd = '乙'.repeat(700);
    const source = `前文 **${boldStart} *${italicText}* [链接](https://example.com) $x+y$ ${boldEnd}** 后文`;
    const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return Array.from(this.querySelectorAll('p')).reduce((total, paragraph) => total + (paragraph.textContent?.length ?? 0), 0);
    });
    try {
      const prefixes = new Map<number, string>();
      const suffixes = new Map<number, string>();
      const pages = paginateContentByDom(source, {
        style: theme.style, headerShow: true, footerShow: true,
        onParagraphSplit: (index, closing, opening) => { suffixes.set(index, closing); prefixes.set(index + 1, opening); },
      });
      const elements = pages.map((page, index) => {
        const rendered = document.createElement('div');
        rendered.innerHTML = marked.parse((prefixes.get(index) ?? '') + page + (suffixes.get(index) ?? '')) as string;
        return rendered;
      });
      expect(pages.length).toBeGreaterThan(2);
      expect(pages.join('')).toBe(source);
      const emphasized = elements.flatMap(element => Array.from(element.querySelectorAll('em')));
      expect(emphasized.every(element => element.closest('strong') || element.querySelector('strong'))).toBe(true);
      expect(emphasized.map(element => element.textContent).join('')).toBe(italicText);
      const links = elements.flatMap(element => Array.from(element.querySelectorAll('strong a')));
      expect(links).toHaveLength(1);
      expect(links[0].getAttribute('href')).toBe('https://example.com');
      expect(elements.map(element => element.textContent).join('')).not.toContain('**');
      expect(elements.map(element => element.textContent).join('')).not.toContain('[链接]');
    } finally {
      height.mockRestore();
    }
  });

  it('measures a Markdown link by its rendered label instead of its destination length', () => {
    const source = `产品认证 [百度百科](${'https://baike.baidu.com/item/'.repeat(40)}) 信息`;
    const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return Array.from(this.querySelectorAll('p')).reduce((total, paragraph) => total + (paragraph.textContent?.length ?? 0), 0);
    });
    try {
      expect(paginateContentByDom(source, { style: theme.style })).toEqual([source]);
    } finally {
      height.mockRestore();
    }
  });

  it('splits long link labels by rendered text and preserves the same clickable target on every page', () => {
    const linkText = '产品认证百度百科'.repeat(260);
    const href = 'https://baike.baidu.com/item/%E5%8C%97%E4%BA%AC%EF%BC%88%E5%8C%97%E4%BA%AC%EF%BC%89';
    const source = `前文 [${linkText}](${href}) 后文`;
    const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return Array.from(this.querySelectorAll('p')).reduce((total, paragraph) => total + (paragraph.textContent?.length ?? 0), 0);
    });
    try {
      const prefixes = new Map<number, string>();
      const suffixes = new Map<number, string>();
      const pages = paginateContentByDom(source, {
        style: theme.style, headerShow: true, footerShow: true,
        onParagraphSplit: (index, closing, opening) => { suffixes.set(index, closing); prefixes.set(index + 1, opening); },
      });
      expect(pages.length).toBeGreaterThan(1);
      expect(pages.join('')).toBe(source);
      const elements = pages.map((page, index) => {
        const rendered = document.createElement('div');
        rendered.innerHTML = marked.parse((prefixes.get(index) ?? '') + page + (suffixes.get(index) ?? '')) as string;
        return rendered;
      });
      const links = elements.flatMap(element => Array.from(element.querySelectorAll('a')));
      expect(links.length).toBeGreaterThan(1);
      expect(links.every(link => link.getAttribute('href') === href)).toBe(true);
      expect(links.map(link => link.textContent).join('')).toBe(linkText);
    } finally {
      height.mockRestore();
    }
  });

  it('does not split surrogate pairs or HTML entities inside bold text', () => {
    const text = '😀 &amp; 字符 '.repeat(700).trimEnd();
    const source = `**${text}**`;
    const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return Array.from(this.querySelectorAll('p')).reduce((total, paragraph) => total + (paragraph.textContent?.length ?? 0), 0);
    });
    try {
      const prefixes = new Map<number, string>();
      const suffixes = new Map<number, string>();
      const pages = paginateContentByDom(source, {
        style: theme.style, headerShow: true, footerShow: true,
        onParagraphSplit: (index, closing, opening) => { suffixes.set(index, closing); prefixes.set(index + 1, opening); },
      });
      expect(pages.length).toBeGreaterThan(1);
      expect(pages.join('')).toBe(source);
      expect(pages.every(page => !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(page))).toBe(true);
      const rendered = pages.map((page, index) => {
        const element = document.createElement('div');
        element.innerHTML = marked.parse((prefixes.get(index) ?? '') + page + (suffixes.get(index) ?? '')) as string;
        return element.querySelector('strong')?.textContent;
      }).join('');
      expect(rendered).toBe('😀 & 字符 '.repeat(700).trimEnd());
    } finally {
      height.mockRestore();
    }
  });

  it('uses the remaining height instead of reserving an extra strip at the page bottom', () => {
    const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.querySelectorAll('p').length * 443;
    });
    try {
      expect(paginateContentByDom('First paragraph\n\nSecond paragraph', {
        style: theme.style, headerShow: true, footerShow: true,
      })).toEqual(['First paragraph\n\nSecond paragraph']);
    } finally {
      height.mockRestore();
    }
  });

  it.each([90, 106])('fills the final line instead of backing up to punctuation at character %i', (prefixLength) => {
    const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.querySelectorAll('h2').length * 600 + Array.from(this.querySelectorAll('p'))
        .reduce((total, paragraph) => total + Math.ceil((paragraph.textContent?.length ?? 0) / 10) * 24, 0);
    });
    try {
      const paragraph = `${'a'.repeat(prefixLength)}。${'b'.repeat(140)}`;
      const pages = paginateContentByDom(`## Heading\n\n${paragraph}`, { style: theme.style, headerShow: true, footerShow: true });
      expect(pages[0]).toContain(`${'a'.repeat(prefixLength)}。${'b'.repeat(109 - prefixLength)}`);
      expect(pages.join('').replace('## Heading\n\n', '')).toBe(paragraph);
    } finally {
      height.mockRestore();
    }
  });

  it('only removes indentation from the first paragraph of a continuation page', () => {
    const rendered = document.createElement('div');
    rendered.innerHTML = postProcessRenderedHtml('<p>Continued text</p><p>New paragraph</p>', theme.style, undefined, undefined, true);
    expect(rendered.firstElementChild?.classList.contains('p-continuation')).toBe(true);
    expect(rendered.lastElementChild?.classList.contains('p-continuation')).toBe(false);
  });

  it('does not mark a new paragraph after an explicit page break as a continuation', () => {
    const continuation = vi.fn();
    expect(paginateContentByDom('First paragraph\n\n<!-- pagebreak -->\n\nNew paragraph', {
      style: theme.style, onParagraphContinuation: continuation,
    })).toEqual(['First paragraph', 'New paragraph']);
    expect(continuation).not.toHaveBeenCalled();
  });

  it.each(['\n', '\n\n', '\n\n\n\n'])('measures and preserves a table caption separated by %j', (separator) => {
    const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.querySelectorAll('p').length * 200
        + this.querySelectorAll('table').length * 380
        + this.querySelectorAll('.doc-table-caption').length * 400;
    });
    const source = `Intro\n\n<!-- caption: Delivery formats -->${separator}| Format | Purpose |\n| --- | --- |\n| HTML | Archive |\n\nFollowing`;
    try {
      const pages = paginateContentByDom(source, { style: theme.style });
      expect(pages).toHaveLength(3);
      expect(pages[1]).toContain('<!-- caption: Delivery formats -->');
      expect(pages[1]).toContain('| HTML | Archive |');
      const container = document.createElement('div');
      container.innerHTML = postProcessRenderedHtml(marked.parse(pages[1]) as string, theme.style);
      expect(container.querySelectorAll('table')).toHaveLength(1);
      expect(container.querySelectorAll('.doc-table-caption')).toHaveLength(1);
      expect(container.innerHTML).not.toContain('<!-- caption:');
      expect(pages[2]).toBe('Following');
    } finally {
      height.mockRestore();
    }
  });

  it('starts image paragraphs on a fresh page before their dimensions are available', () => {
    const pages = paginateContentByDom(
      'Introductory content\n\n![Example](https://example.test/example.png)',
      { style: theme.style },
    );

    expect(pages).toEqual([
      'Introductory content',
      '![Example](https://example.test/example.png)',
    ]);
  });

  it('keeps a loaded image on the current page when it fits', () => {
    const complete = vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(true);
    const naturalWidth = vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(1200);
    const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.querySelectorAll('p').length * 100 + this.querySelectorAll('img').length * 250;
    });
    try {
      const pages = paginateContentByDom('Intro\n\n![Example](https://example.test/image.png){w=520}\n\nFollowing', { style: theme.style });
      expect(pages).toHaveLength(1);
    } finally {
      complete.mockRestore();
      naturalWidth.mockRestore();
      height.mockRestore();
    }
  });

  it('keeps a previously loaded image on the preceding page when it fits', () => {
    const source = 'https://example.test/cached-image.png';
    rememberImageDimensions(source, 858, 708);
    const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      const image = this.querySelector<HTMLImageElement>('img');
      if (image) {
        expect(image.width).toBe(858);
        expect(image.height).toBe(708);
      }
      return this.querySelectorAll('p').length * 100 + (image ? 380 : 0);
    });
    try {
      const pages = paginateContentByDom(`Intro\n\n![Example](${source}){w=455}`, { style: theme.style });
      expect(pages).toHaveLength(1);
    } finally {
      height.mockRestore();
    }
  });

  it('keeps an image markdown expression intact when it overflows the remaining page space', () => {
    const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.querySelectorAll('h2').length * 900 + this.querySelectorAll('img').length * 200;
    });
    const imageMarkdown = '![网络图片与内部资源示例](https://images.unsplash.com/photo-1558494949-ef010cbdcc31?w=1200&auto=format&fit=crop&q=80){w=520}';
    try {
      const pages = paginateContentByDom(`## 图片与内部资源\n\n${imageMarkdown}`, { style: theme.style });
      expect(pages).toHaveLength(2);
      expect(pages[1]).toBe(imageMarkdown);
      expect(marked.parse(pages[1])).toContain('<img');
    } finally {
      height.mockRestore();
    }
  });

  it('keeps image markdown intact in the non-DOM pagination fallback', () => {
    const imageMarkdown = '![架构图](https://example.com/architecture.png?w=1200&fit=crop){w=520}';
    const pages = splitContentByPages(`${'正文内容'.repeat(380)}\n\n${imageMarkdown}`);

    expect(pages.at(-1)).toBe(imageMarkdown);
    expect(marked.parse(pages.at(-1) || '')).toContain('<img');
  });

  it.each([
    ['| ID | Value |\n| --- | --- |\n| 1 | first |\n| 2 | second |', 'second'],
    ['| ID | Value |\r\n| --- | --- |\r\n| 1 | first |\r\n| 2 | second |\r\n', 'second'],
    ['ID | Value\n--- | ---\n1 | first\n2 | second', 'second'],
    ['9. first\n10. second', 'second'],
    ['- [x] first\n- [ ] second', 'second'],
  ])('inserts a toolbar break without damaging the containing row or item', (source, target) => {
    const insertion = getPageBreakInsertion(source, source.indexOf(target) + 2);
    const updated = source.slice(0, insertion.position) + insertion.text + source.slice(insertion.position);
    const pages = splitExplicitPages(updated);
    expect(pages).toHaveLength(2);
    expect(marked.parse(pages[0])).toContain('first');
    expect(marked.parse(pages[1])).toContain('second');
    expect(marked.lexer(pages[1])[0].type).toBe(source.includes('|') ? 'table' : 'list');
  });

  it('keeps empty tables and handles legacy HTML breaks adjacent to text', () => {
    expect(splitExplicitPages('| Header |\n| --- |')[0]).toContain('| Header |');
    expect(splitExplicitPages('First\n\n<div class="page-break"></div>\nSecond')).toEqual(['First', 'Second']);
    expect(splitExplicitPages('<pre>\n<!-- pagebreak -->\n</pre>')).toHaveLength(1);
  });

  it('moves a header-cell break before the entire table', () => {
    const pages = splitExplicitPages('Before\n\n| <!-- pagebreak --> ID | Value |\n| --- | --- |\n| 1 | kept |');
    expect(pages).toHaveLength(2);
    expect((marked.lexer(pages[1])[0] as import('marked').Tokens.Table).rows[0][1].text).toBe('kept');
    expect(pages.join('\n')).not.toContain('pagebreak');
  });

  it('uses only explicit boundaries in manual mode even with H1 breaks enabled', () => {
    const source = '# First\n\n' + 'Long paragraph. '.repeat(600) + '\n\n# Second\n\n<!-- pagebreak -->\n\n# Third';
    const options = { h1PageBreak: true, style: { ...theme.style, paginationMode: 'manual' as const } };
    expect(paginateContentByDom(source, options)).toHaveLength(2);
    expect(splitContentByPages(source, true, 'manual')).toHaveLength(2);
  });

  it('preserves table headers, alignment and escaped pipes across explicit row breaks', () => {
    const pages = splitExplicitPages('| ID | Value |\n| :--- | ---: |\n| 1 | a\\|b |\n<!-- pagebreak -->\n| 2 | second |\n| <!-- pagebreak --> 3 | third |');
    expect(pages).toHaveLength(3);
    const tables = pages.map(page => marked.lexer(page)[0] as import('marked').Tokens.Table);
    expect(tables.map(table => table.rows[0][0].text.trim())).toEqual(['1', '2', '3']);
    expect(tables[0].rows[0][1].text).toBe('a|b');
    expect(tables.every(table => table.align[1] === 'right')).toBe(true);
  });

  it('preserves nested task lists and ordered numbering around explicit breaks', () => {
    const pages = splitExplicitPages('9. first\n10. second\n    <!-- pagebreak -->\n    continuation\n    - [x] nested\n11. last');
    expect(pages).toHaveLength(2);
    expect(marked.parse(pages[1])).toContain('start="10"');
    expect(marked.parse(pages[1])).toContain('checked');
    expect(pages.join('\n')).toContain('continuation');
    expect(pages.join('\n')).toContain('last');
  });

  it('ignores break examples in code and avoids empty boundary pages', () => {
    const source = '<!-- pagebreak -->\n\n`<!-- pagebreak -->`\n\n```html\n<!-- pagebreak -->\n```\n\n    <!-- pagebreak -->\n\n<!-- pagebreak -->\n<!-- pagebreak -->';
    const pages = splitExplicitPages(source);
    expect(pages).toHaveLength(1);
    expect(marked.parse(pages[0])).toContain('&lt;!-- pagebreak --&gt;');
    expect(pages[0].match(/pagebreak/g)).toHaveLength(3);
  });

  it('repeatedly splits a table on empty continuation pages without losing rows', () => {
    const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.querySelectorAll('tr').length * 200 + this.querySelectorAll('h1').length * 100;
    });
    try {
      const markdown = '# Audit\n\n| ID | Value |\n| --- | --- |\n' +
        Array.from({ length: 17 }, (_, index) => `| ${index + 1} | Row ${index + 1} |`).join('\n');
      const pages = paginateContentByDom(markdown);
      expect(pages.length).toBeGreaterThan(2);
      const rows = pages.flatMap(page => marked.lexer(page).flatMap(token => token.type === 'table' ? token.rows : []));
      expect(rows.map(row => row[0].text)).toEqual(Array.from({ length: 17 }, (_, index) => String(index + 1)));
      pages.forEach(page => {
        const container = document.createElement('div');
        container.innerHTML = marked.parse(page) as string;
        expect(container.scrollHeight).toBeLessThanOrEqual(965.3);
      });
    } finally {
      height.mockRestore();
    }
  });

  it('reserves inline cover height on the first content page only', () => {
    const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.querySelectorAll('p').length * 250;
    });
    try {
      const source = Array.from({ length: 8 }, (_, index) => `P${index}`).join('\n\n');
      const pages = paginateContentByDom(source, { firstPageReservedHeight: 300 });
      expect(pages.length).toBeGreaterThan(1);
      expect(marked.lexer(pages[0]).filter((token) => token.type === 'paragraph')).toHaveLength(2);
      expect(marked.lexer(pages[1]).filter((token) => token.type === 'paragraph')).toHaveLength(3);
    } finally {
      height.mockRestore();
    }
  });

  it.each(['\n', '\n\n', '\n\n\n\n'])('reserves caption height when splitting a long table separated by %j', (separator) => {
    const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.querySelectorAll('tr').length * 200 + this.querySelectorAll('.doc-table-caption').length * 150;
    });
    try {
      const source = `<!-- caption: Audit -->${separator}| ID | Value |\n| --- | --- |\n`
        + Array.from({ length: 8 }, (_, index) => `| ${index + 1} | Entry |`).join('\n');
      const pages = paginateContentByDom(source, { style: theme.style });
      expect(pages.length).toBeGreaterThan(1);
      expect(pages.join('\n').match(/<!-- caption: Audit -->/g)).toHaveLength(1);
      expect(pages.flatMap(page => marked.lexer(page).flatMap(token => token.type === 'table' ? token.rows : []))
        .map(row => row[0].text)).toEqual(Array.from({ length: 8 }, (_, index) => String(index + 1)));
      pages.forEach(page => {
        const rendered = document.createElement('div');
        rendered.innerHTML = postProcessRenderedHtml(marked.parse(page) as string, theme.style);
        expect(rendered.scrollHeight).toBeLessThanOrEqual(963);
      });
    } finally {
      height.mockRestore();
    }
  });

  it.each(['\n', '\n\n', '\n\n\n\n'])('keeps a bottom table caption separated by %j on the final table page', (separator) => {
    const style = {
      ...theme.style,
      tableCaptionConfig: { ...theme.style.tableCaptionConfig!, captionPosition: 'bottom' as const },
    };
    const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.querySelectorAll('tr').length * 200 + this.querySelectorAll('.doc-table-caption').length * 150;
    });
    try {
      const source = `<!-- caption: Audit -->${separator}| ID | Value |\n| --- | --- |\n`
        + Array.from({ length: 8 }, (_, index) => `| ${index + 1} | Entry |`).join('\n');
      const pages = paginateContentByDom(source, { style });
      expect(pages.length).toBeGreaterThan(1);
      expect(pages.join('\n').match(/<!-- caption: Audit -->/g)).toHaveLength(1);
      expect(pages.at(-1)).toContain('<!-- caption: Audit -->');
      expect(pages.flatMap(page => marked.lexer(page).flatMap(token => token.type === 'table' ? token.rows : []))
        .map(row => row[0].text)).toEqual(Array.from({ length: 8 }, (_, index) => String(index + 1)));
      pages.forEach(page => {
        const rendered = document.createElement('div');
        rendered.innerHTML = postProcessRenderedHtml(marked.parse(page) as string, style);
        expect(rendered.scrollHeight).toBeLessThanOrEqual(880);
      });
    } finally {
      height.mockRestore();
    }
  });

  it('retains ordered list numbers through more than two automatic pages', () => {
    const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.querySelectorAll('li').length * 200;
    });
    try {
      const source = Array.from({ length: 17 }, (_, index) => `${index + 9}. item ${index}`).join('\n');
      const pages = paginateContentByDom(source);
      expect(pages).toHaveLength(5);
      expect(pages.map(page => (marked.lexer(page)[0] as import('marked').Tokens.List).start)).toEqual([9, 13, 17, 21, 25]);
    } finally {
      height.mockRestore();
    }
  });

  it('splits explicit page breaks without losing content', () => {
    const pages = splitContentByPages('First\n\n<!-- pagebreak -->\n\nSecond');
    expect(pages).toHaveLength(2);
    expect(pages.join('\n')).toContain('First');
    expect(pages.join('\n')).toContain('Second');
  });

  it('repeatedly splits long tables in the non-DOM fallback', () => {
    const source = '| ID | Value |\n| :--- | ---: |\n' + Array.from({ length: 100 }, (_, index) => `| ${index} | value\\|${index} |`).join('\n');
    const pages = splitContentByPages(source);
    expect(pages.length).toBeGreaterThan(2);
    const tables = pages.map(page => marked.lexer(page)[0] as import('marked').Tokens.Table);
    expect(tables.every(table => table.rows.length <= 34 && table.align[1] === 'right')).toBe(true);
    expect(tables.flatMap(table => table.rows).map(row => row[1].text)).toEqual(Array.from({ length: 100 }, (_, index) => `value|${index}`));
  });

  it('numbers headings and resets deeper counters', () => {
    const counters = [0, 0, 0, 0];
    expect(getHeadingText('One', 1, counters, 'decimal')).toBe('1. One');
    expect(getHeadingText('Child', 2, counters, 'decimal')).toBe('1.1. Child');
    expect(getHeadingText('Two', 1, counters, 'decimal')).toBe('2. Two');
    expect(counters).toEqual([2, 0, 0, 0]);
  });

  it('calculates TOC depth and page offsets from supplied pages', () => {
    const items = parseTableOfContents(
      '# One\n## Child\n### Hidden',
      2,
      { showCover: true },
      true,
      false,
      ['# One\n## Child', '### Hidden'],
      'decimal',
    );
    expect(items.map(({ text, pageNumber }) => ({ text, pageNumber }))).toEqual([
      { text: '1. One', pageNumber: 3 },
      { text: '1.1. Child', pageNumber: 3 },
    ]);
    expect(getTocChunks(Array.from({ length: 23 }, (_, index) => ({ id: `${index}`, text: '', level: 1 }))))
      .toHaveLength(2);
  });

  it('uses the measured TOC page count when assigning content page numbers', () => {
    const pages = ['# One\n## Child'];
    const auto = parseTableOfContents('# One\n## Child', 2, { showCover: true }, true, false, pages);
    const measured = parseTableOfContents('# One\n## Child', 2, { showCover: true }, true, false, pages, 'none', 3);

    expect(auto[0].pageNumber).toBe(3);
    expect(measured[0].pageNumber).toBe(5);
    expect(measured[1].pageNumber).toBe(5);
  });

  it('omits leading empty levels for decimal-skip-h1 without an h1', () => {
    const noH1 = [0, 0, 0, 0];
    expect(getHeadingText('Alpha', 2, noH1, 'decimal-skip-h1')).toBe('1 Alpha');
    expect(getHeadingText('Beta', 2, noH1, 'decimal-skip-h1')).toBe('2 Beta');

    const withH1 = [0, 0, 0, 0];
    expect(getHeadingText('Root', 1, withH1, 'decimal-skip-h1')).toBe('Root');
    expect(getHeadingText('Child', 2, withH1, 'decimal-skip-h1')).toBe('1.1 Child');
  });

  it('uses Chinese numbering for h1 and decimal numbering for lower heading levels', () => {
    const counters = [0, 0, 0, 0];
    expect(getHeadingText('Root', 1, counters, 'mixed')).toBe('一、 Root');
    expect(getHeadingText('Child', 2, counters, 'mixed')).toBe('1.1. Child');
    expect(getHeadingText('Detail', 3, counters, 'mixed')).toBe('1.1.1. Detail');
    expect(getHeadingText('Next root', 1, counters, 'mixed')).toBe('二、 Next root');
    expect(getHeadingText('Next child', 2, counters, 'mixed')).toBe('2.1. Next child');
  });

  it('continues Chinese heading numbers beyond ten', () => {
    const cases: Array<[number, string]> = [
      [10, '十'], [11, '十一'], [20, '二十'], [21, '二十一'],
      [99, '九十九'], [100, '一百'], [101, '一百零一'], [110, '一百一十'],
      [1001, '一千零一'], [10000, '一万'], [10001, '一万零一'], [10010, '一万零一十'],
      [100000, '十万'], [100000001, '一亿零一'], [100100000, '一亿零一十万'],
      [123456789, '一亿二千三百四十五万六千七百八十九'],
    ];
    for (const [value, expected] of cases) {
      expect(getHeadingText('标题', 1, [value - 1, 0, 0, 0], 'mixed')).toBe(`${expected}、 标题`);
      expect(getHeadingText('标题', 1, [value - 1, 0, 0, 0], 'chinese')).toBe(`${expected}、 标题`);
      expect(getHeadingText('标题', 2, [1, value - 1, 0, 0], 'chinese')).toBe(`（${expected}） 标题`);
    }
    expect(getHeadingText('子标题', 2, [11, 0, 0, 0], 'mixed')).toBe('11.1. 子标题');
  });

  it('splits long TOC items by measured height instead of a fixed count', () => {
    const { toc, style } = theme;
    const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      const titleHeight = this.querySelector('.doc-toc-title') ? 100 : 0;
      return titleHeight + this.querySelectorAll(':scope > div').length * 200;
    });
    const items = Array.from({ length: 10 }, (_, index) => ({
      id: `heading-${index + 1}`,
      text: `章节标题 ${index + 1}`,
      level: 1,
    }));
    try {
      const chunks = paginateTocItemsByDom(items, { toc: { ...toc, maxDepth: 3 }, style });
      // 可用高度约 907px：首页预留 100px 标题后每页 4 项，后续页无标题每页 4 项
      expect(chunks.length).toBeGreaterThan(1);
      expect(chunks.flat().map((item) => item.id)).toEqual(items.map((item) => item.id));
      expect(chunks[0]).toHaveLength(4);
    } finally {
      height.mockRestore();
    }
    expect(document.querySelector('.toc-pagination-measurer')).toBeNull();
  });

  it('keeps TOC rows that fit in the final line of the page', () => {
    const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return 30 + this.querySelectorAll(':scope > div:not(.doc-toc-title)').length * 30;
    });
    const items = Array.from({ length: 27 }, (_, index) => ({ id: `heading-${index}`, text: `Heading ${index}`, level: 1 }));
    try {
      expect(paginateTocItemsByDom(items, { toc: theme.toc, style: theme.style, headerShow: true, footerShow: true }))
        .toEqual([items]);
    } finally {
      height.mockRestore();
    }
  });

  it('re-measures TOC rows when the final page indicator changes', () => {
    const { toc, style } = theme;
    const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      const hasMultiPageIndicator = this.querySelector('.doc-toc-title span') !== null;
      return 700 + this.querySelectorAll(':scope > div').length * 100 + (hasMultiPageIndicator ? 100 : 0);
    });
    const items = Array.from({ length: 5 }, (_, index) => ({
      id: `heading-${index + 1}`,
      text: `章节标题 ${index + 1}`,
      level: 1,
    }));
    try {
      const chunks = paginateTocItemsByDom(items, {
        toc: { ...toc, titleOnEveryPage: true },
        style,
        headerShow: false,
        footerShow: false,
        coverPageCount: 1,
        contentPageCount: 9,
      });
      expect(chunks).toHaveLength(5);
      expect(chunks.every((chunk) => chunk.length === 1)).toBe(true);
    } finally {
      height.mockRestore();
    }
  });

  it.each([
    ['pageOfTotal', '第 2 页 / 共 5 页'],
    ['page', '第 2 页'],
    ['hyphen', '- 2 -'],
    ['simple', '2 / 5'],
    ['none', ''],
  ])('formats %s page numbers', (format, expected) => {
    expect(formatPageNumber(2, 5, format)).toBe(expected);
  });

  it('places the page number in the configured footer slot', () => {
    const slots = getFooterSlots(2, 5, { ...theme.footer, pageNumberPosition: 'center' }, DEFAULT_DOCUMENT_META);
    expect(slots.center).toBe('第 2 页 / 共 5 页');
    expect(slots.left).toBe(theme.footer.leftText || DEFAULT_DOCUMENT_META.organization);
  });

  it('leaves the left footer blank when explicitly cleared', () => {
    const slots = getFooterSlots(2, 5, { ...theme.footer, leftText: '', pageNumberFormat: 'none' }, DEFAULT_DOCUMENT_META);
    expect(slots.left).toBe('');
  });
});

describe('Rendered Markdown post-processing', () => {
  it('preserves empty image and table caption prefixes', () => {
    const html = postProcessRenderedHtml(
      '<img src="sample.png" alt="样例"><!-- table-caption: 数据表 --><table><tr><td>内容</td></tr></table>',
      {
        ...theme.style,
        imageConfig: { ...theme.style.imageConfig!, numberPrefix: '' },
        tableCaptionConfig: { ...theme.style.tableCaptionConfig!, numberPrefix: '' },
      },
    );
    const container = document.createElement('div');
    container.innerHTML = html;
    expect(container.querySelector('.doc-image-caption')?.textContent).toBe('1: 样例');
    expect(container.querySelector('.doc-table-caption')?.textContent).toBe('1: 数据表');
  });

  it('colors fenced SQL without changing its text or Mermaid diagrams', () => {
    const markdown = '```sql\nSELECT name FROM users WHERE id = 1; -- <safe>\n```\n\n```mermaid\nflowchart LR\nA --> B\n```';
    const html = postProcessRenderedHtml(marked.parse(markdown) as string, theme.style);
    const container = document.createElement('div');
    container.innerHTML = html;

    const code = container.querySelector('pre code.language-sql');
    expect(code?.querySelector('.hljs-keyword')).not.toBeNull();
    expect(code?.textContent).toBe('SELECT name FROM users WHERE id = 1; -- <safe>');
    expect(container.querySelector('.mermaid')?.textContent).toContain('flowchart LR');
    expect(container.querySelector('.mermaid .hljs-keyword')).toBeNull();
  });

  it('leaves unknown and unfenced languages as escaped plain code', () => {
    const markdown = '```not-a-language\n<tag> & text\n```\n\n```\nSELECT 1;\n```';
    const html = postProcessRenderedHtml(marked.parse(markdown) as string, theme.style);
    const container = document.createElement('div');
    container.innerHTML = html;

    expect(Array.from(container.querySelectorAll('pre code')).map(code => code.textContent?.trimEnd()))
      .toEqual(['<tag> & text', 'SELECT 1;']);
    expect(container.querySelector('.hljs-keyword')).toBeNull();
    expect(html).not.toContain('<tag>');
  });

  it('converts Mermaid fences and applies the page-safe height limit', () => {
    const html = postProcessRenderedHtml('<pre><code class="language-mermaid">flowchart TD\nA--&gt;B</code></pre>');
    const css = getMarkdownBodyCss('.body', theme.style);
    expect(html).toContain('<div class="mermaid">flowchart TD');
    expect(html).not.toContain('language-mermaid');
    expect(css).toContain('max-height: 720px');
  });

  it('supports single-diagram fence attributes with custom theme, width, height, and alignment', () => {
    const markdown = '```mermaid {theme=dark w=520 h=320 align=center}\nflowchart LR\nA --> B\n```';
    const parsed = marked.parse(markdown) as string;
    const html = postProcessRenderedHtml(parsed, theme.style);

    expect(html).toContain('class="mermaid"');
    expect(html).toContain('data-theme="dark"');
    expect(html).toContain('data-width="520"');
    expect(html).toContain('data-height="320"');
    expect(html).toContain('data-align="center"');
    expect(html).toContain('max-width: 520px');
    expect(html).toContain('max-height: 320px');
    expect(html).toContain('height: 320px');
    expect(html).toContain('justify-content: center');
  });

  it('resolves mermaid theme according to mermaidConfig or neutral fallback', () => {
    const markdown = '```mermaid {w=80% align=left}\nflowchart LR\nA --> B\n```';
    const parsed = marked.parse(markdown) as string;

    const darkHtml = postProcessRenderedHtml(parsed, theme.style, undefined, { theme: 'dark' });
    expect(darkHtml).toContain('data-theme="dark"');
    expect(darkHtml).toContain('justify-content: flex-start');

    const neutralHtml = postProcessRenderedHtml(parsed, theme.style);
    expect(neutralHtml).not.toContain('data-theme=');

    const explicitNeutralHtml = postProcessRenderedHtml(marked.parse('```mermaid {theme=neutral}\nflowchart LR\nA --> B\n```') as string, theme.style);
    expect(explicitNeutralHtml).toContain('data-theme="neutral"');

    const customHtml = postProcessRenderedHtml(parsed, theme.style, undefined, {
      theme: 'custom',
      customColors: { primaryColor: '#2563eb', primaryTextColor: '#ffffff', primaryBorderColor: '#1d4ed8', lineColor: '#64748b' },
    });
    expect(customHtml).toContain('data-theme="custom"');
    expect(customHtml).toContain('data-mermaid-custom-colors');
  });

  it('uses the global Mermaid theme for standard fences but lets explicit fences override it', () => {
    const markdown = '```mermaid\nflowchart LR\nA --> B\n```';
    const standardHtml = postProcessRenderedHtml(marked.parse(markdown) as string, theme.style, undefined, { theme: 'forest' });
    expect(standardHtml).toContain('data-theme="forest"');

    const explicitMarkdown = '```mermaid {theme=dark}\nflowchart LR\nA --> B\n```';
    const explicitHtml = postProcessRenderedHtml(marked.parse(explicitMarkdown) as string, theme.style, undefined, { theme: 'forest' });
    expect(explicitHtml).toContain('data-theme="dark"');
    expect(explicitHtml).not.toContain('data-theme="forest"');
  });

  it('applies custom heading typography and spacing', () => {
    const css = getMarkdownBodyCss('.body', {
      ...theme.style,
      headingFonts: {
        ...theme.style.headingFonts,
        h1: { fontFamily: 'Arial', fontSize: 31, bold: false, italic: true, underline: true, marginBefore: 41, marginAfter: 9 },
      },
    });

    expect(css).toContain('font-family: Arial');
    expect(css).toContain('font-size: 31px');
    expect(css).toContain('font-weight: 400');
    expect(css).toContain('font-style: italic');
    expect(css).toContain('text-decoration: underline');
    expect(css).toContain('margin-top: 41px');
    expect(css).toContain('margin-bottom: 9px');
  });

  it('applies custom body typography', () => {
    const css = getMarkdownBodyCss('.body', {
      ...theme.style,
      bodyFontFamily: 'Microsoft YaHei',
    });

    expect(css).toContain('.body { font-family: Microsoft YaHei; }');
  });

  it('centers display math regardless of the block-level svg imposed by Tailwind preflight', () => {
    const css = getMarkdownBodyCss('.body', theme.style);

    expect(css).toContain('.body .math-block { display: block; margin: 1.1em 0; text-align: center;');
    expect(css).toContain('.body .math-block mjx-container[jax="SVG"] > svg { display: block; margin-left: auto; margin-right: auto; }');
  });

  it('applies default and custom paragraph spacing to top-level paragraphs', () => {
    const defaultCss = getMarkdownBodyCss('.body', theme.style);
    const customCss = getMarkdownBodyCss('.body', {
      ...theme.style,
      paragraphMarginBefore: 8,
      paragraphMarginAfter: 12,
    });

    expect(defaultCss).toContain('.body > p { margin-top: 0px; margin-bottom: 6px;');
    expect(customCss).toContain('.body > p { margin-top: 8px; margin-bottom: 12px;');
  });

  it.each([
    ['striped', 'background: #f8fafc', 'background: var(--primary-color)', 'border: 1px solid #e2e8f0'],
    ['bordered', 'background: transparent', 'border: 1px solid var(--primary-color)', 'border: 1px solid #e2e8f0'],
    ['minimal', 'background: transparent', `border: none; border-bottom: 1px solid ${theme.style.primaryColor}`, 'border: none;'],
  ] as const)('applies the %s table style', (tableStyle, rowRule, headerRule, cellRule) => {
    const css = getMarkdownBodyCss('.body', { ...theme.style, tableStyle });

    expect(css).toContain(rowRule);
    expect(css).toContain(headerRule);
    expect(css).toContain(cellRule);
    expect(css).toMatch(/\.body th \{[^}]*padding: 8px;/);
    expect(css).toMatch(/\.body td \{[^}]*padding: 8px;/);
    if (tableStyle === 'minimal') {
      expect(css).toContain(`border-top: 1px solid ${theme.style.primaryColor}; border-bottom: 1px solid ${theme.style.primaryColor}`);
      expect(css).toContain('text-align: center');
      expect(css).toContain('font-weight: 400');
      expect(css).not.toContain('border-bottom: 1px solid #e2e8f0');
    }
  });

  it('wraps and numbers image captions with shared counters', () => {
    const counters = { imgCount: 0, tableCount: 0 };
    const first = postProcessRenderedHtml('<p><img src="a.png" alt="架构图"></p>', theme.style, counters);
    const second = postProcessRenderedHtml('<p><img src="b.png" alt="部署图"></p>', theme.style, counters);
    expect(first).toContain('图 1: 架构图');
    expect(second).toContain('图 2: 部署图');
    expect(counters.imgCount).toBe(2);
  });

  it('treats a caption before Mermaid as a numbered figure', () => {
    const counters = { imgCount: 0, tableCount: 0 };
    const source = '<!-- caption: 数据处理结构 -->\n\n```mermaid\nflowchart LR\nA --> B\n```';
    const html = postProcessRenderedHtml(marked.parse(source) as string, theme.style, counters);
    expect(html).toContain('图 1: 数据处理结构');
    expect(html).toContain('class="mermaid"');
    expect(html).not.toContain('<!-- caption:');
    expect(counters).toEqual({ imgCount: 1, tableCount: 0 });
    const next = postProcessRenderedHtml('<p><img src="a.png" alt="后续图片"></p>', theme.style, counters);
    expect(next).toContain('图 2: 后续图片');
  });

  it('does not attach an earlier table caption and following headings to an infographic', () => {
    const source = [
      '<!-- caption: 敏感性分析 -->',
      '| 指标 | 数值 |',
      '| --- | --- |',
      '| 用户 | 38.4 万 |',
      '',
      '# 风险评估与应对',
      '## SWOT 分析',
      '<!-- caption: SWOT 分析 -->',
      '',
      '```infographic',
      'infographic compare-swot',
      'data',
      '  title SWOT 分析',
      '```',
    ].join('\n');
    const html = postProcessRenderedHtml(marked.parse(source) as string, theme.style);
    const container = document.createElement('div');
    container.innerHTML = html;

    expect(container.querySelector('.doc-table-caption')?.textContent).toContain('敏感性分析');
    const figure = container.querySelector('.doc-infographic-figure');
    expect(figure?.querySelector('.doc-image-caption')?.textContent).toContain('SWOT 分析');
    expect(figure?.textContent).not.toContain('敏感性分析');
    expect(figure?.textContent).not.toContain('风险评估与应对');
  });

  it('numbers images and Mermaid diagrams in document order', () => {
    const source = '![第一张](a.png)\n\n<!-- caption: 数据处理结构 -->\n\n```mermaid\nflowchart LR\nA --> B\n```\n\n![第三张](b.png)';
    const html = postProcessRenderedHtml(marked.parse(source) as string, theme.style);
    expect(html).toMatch(/图 1: 第一张[\s\S]*图 2: 数据处理结构[\s\S]*图 3: 第三张/);
  });

  it('aligns the image block and its caption with imageConfig.captionAlign', () => {
    const markup = '<p><img src="a.png" alt="架构图"></p>';
    const render = (captionAlign: 'center' | 'left' | 'right') => postProcessRenderedHtml(markup, {
      ...theme.style,
      imageConfig: { ...theme.style.imageConfig!, captionAlign },
    });

    expect(render('left')).toContain('align-items: flex-start; text-align: left');
    expect(render('left')).toContain('class="doc-image-caption" style="text-align: left; width: 100%;"');
    expect(render('center')).toContain('align-items: center; text-align: center');
    expect(render('right')).toContain('align-items: flex-end; text-align: right');
  });

  it('overrides image alignment without changing the caption alignment', () => {
    const html = postProcessRenderedHtml(marked.parse('![架构图](a.png){w=320 align=right}') as string, theme.style);
    expect(html).toContain('align-items: flex-end; text-align: center');
    expect(html).toContain('class="doc-image-caption" style="text-align: center;');
    expect(html).not.toContain('{w=320 align=right}');
    expect(postProcessRenderedHtml(marked.parse('![图](a.png){align=left}') as string, theme.style))
      .toContain('align-items: flex-start; text-align: center');
  });

  it('aligns table captions with tableCaptionConfig.captionAlign', () => {
    const markup = '<p>表 1: 接口清单</p>\n<table><tr><td>a</td></tr></table>';
    const html = postProcessRenderedHtml(markup, {
      ...theme.style,
      tableCaptionConfig: { ...theme.style.tableCaptionConfig!, captionAlign: 'left' },
    });

    expect(html).toContain('class="doc-table-caption" style="text-align: left;"');
  });

  it('applies compact image dimensions and removes the attribute suffix', () => {
    const rawHtml = marked.parse('![架构图](a.png){w=320 h=180}') as string;
    const html = postProcessRenderedHtml(rawHtml, theme.style);

    expect(html).toContain('width: 320px');
    expect(html).toContain('height: 180px');
    expect(html).not.toContain('{w=320 h=180}');
  });
});