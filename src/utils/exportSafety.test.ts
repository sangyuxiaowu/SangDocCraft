// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { PRESET_THEMES } from '../data/presetThemes';
import { DEFAULT_DOCUMENT_META } from '../data/defaultDocumentMeta';
import { escapeHtmlAttr, escapeHtmlText } from './htmlEscape';
import { generateStandaloneHtml } from './htmlExporter';

describe('HTML escaping helpers', () => {
  it('escapes text nodes and attribute values', () => {
    expect(escapeHtmlText('a & b < c > d')).toBe('a &amp; b &lt; c &gt; d');
    expect(escapeHtmlAttr(`"x" 'y' & z`)).toBe('&quot;x&quot; &#39;y&#39; &amp; z');
  });
});

describe('export escaping', () => {
  const base = PRESET_THEMES[0];

  it('escapes cover metadata instead of emitting live tags', () => {
    const html = generateStandaloneHtml('# 正文', {
      ...DEFAULT_DOCUMENT_META,
      title: 'A & B <img src=x onerror="alert(1)">',
      author: '<script>alert(1)</script>',
    }, {
      ...base,
      cover: {
        ...base.cover,
        showCover: true,
        coverlist: [{ label: '<b>标签</b>', value: 'v & <i>x</i>' }],
      },
      toc: { ...base.toc, show: false },
    });
    expect(html).not.toContain('<img src=x onerror');
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;img src=x');
    expect(html).toContain('A &amp; B');
  });

  it('escapes header and footer slot text', () => {
    const html = generateStandaloneHtml('# 正文', DEFAULT_DOCUMENT_META, {
      ...base,
      cover: { ...base.cover, showCover: false },
      toc: { ...base.toc, show: false },
      header: { ...base.header, show: true, leftText: '<b>左</b>', centerText: '中 & 心' },
      footer: { ...base.footer, show: true, leftText: '<b>x</b>', centerText: '<img src=x onerror="y">' },
    });
    expect(html).not.toContain('<b>x</b>');
    expect(html).not.toContain('<b>左</b>');
    expect(html).not.toContain('<img src=x onerror');
    expect(html).toContain('&lt;b&gt;x&lt;/b&gt;');
    expect(html).toContain('中 &amp; 心');
  });

  it('escapes table captions derived from HTML comments', () => {
    const html = generateStandaloneHtml(
      '<!-- caption: <img src=x onerror="alert(1)"> -->\n\n| A | B |\n| --- | --- |\n| 1 | 2 |',
      { ...DEFAULT_DOCUMENT_META, title: '题注注入' },
      { ...base, cover: { ...base.cover, showCover: false }, toc: { ...base.toc, show: false } },
    );
    expect(html).not.toContain('<img src=x onerror');
    expect(html).toContain('&lt;img src=x');
  });

  it('escapes the header logo URL on content pages', () => {
    const html = generateStandaloneHtml('# 正文\n\n第二段', DEFAULT_DOCUMENT_META, {
      ...base,
      cover: { ...base.cover, showCover: false },
      toc: { ...base.toc, show: false },
      header: {
        ...base.header,
        show: true,
        logoUrl: 'x" onerror="alert(1)" data-x="',
      },
    });
    expect(html).not.toContain('onerror="alert(1)"');
    expect(html).toContain('src="x&quot; onerror=&quot;alert(1)&quot; data-x=&quot;');
  });
});
