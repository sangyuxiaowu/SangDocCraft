// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { marked } from 'marked';
import {
  expandScopeMarkers,
  flattenScopedRanges,
  mergeScopeDocxStyles,
  parseScopeDocxStyle,
  scopeAttributeValue,
  wrapScopedRanges,
} from './scopedRanges';
import { paginateContentByDom, postProcessRenderedHtml } from './markdownParser';
import { PRESET_THEMES } from '../data/presetThemes';

const RANGE_MD = `<!--sdc:scope
p { text-indent: 0; font-size: 9pt }
-->

参考文献条目一。

<!--/sdc:scope-->`;

describe('scoped markdown ranges', () => {
  it('wraps markdown tokens without rewriting their content', () => {
    const tokens = wrapScopedRanges(marked.lexer(RANGE_MD));
    const scope = tokens.find((token: any) => token.type === 'sdcScope');
    expect(scope).toBeTruthy();
    expect(scope.css).toContain('font-size: 9pt');
    expect(scope.children.some((token: any) => token.type === 'paragraph')).toBe(true);
    expect(scope.children.every((token: any) => token.type !== 'html')).toBe(true);
  });

  it('keeps content of an unclosed range instead of dropping it', () => {
    const tokens = wrapScopedRanges(marked.lexer('<!--sdc:scope p{color:red}-->\n\n正文\n'));
    const scope = tokens.find((token: any) => token.type === 'sdcScope');
    expect(scope.children.some((token: any) => token.type === 'paragraph' && token.text.includes('正文'))).toBe(true);
    expect(expandScopeMarkers('<p><!--sdc:scope p{color:red}--></p><p>正文</p>'))
      .toBe(`<section data-sdc-scope="${scopeAttributeValue('p{color:red}')}" data-sdc-range="" style="display:contents"><style>p{color:red}</style><p>正文</p></section>`);
  });

  it('expands markers into a non-box-generating section and pairs them', () => {
    const html = expandScopeMarkers('<p>\n<!--sdc:scope p{font-size:9pt}-->\n</p><p>正文</p><p><!--/sdc:scope--></p>');
    expect(html).toContain('display:contents');
    expect(html).toContain('<style>p{font-size:9pt}</style>');
    expect(html.match(/<\/section>/g)).toHaveLength(1);
    expect(html).not.toMatch(/<p>\s*<!--sdc:scope/);
  });

  it('handles nesting with independent scopes', () => {
    const html = expandScopeMarkers('<!--sdc:scope p{color:red}--><p>a</p><!--sdc:scope p{font-size:9pt}--><p>b</p><!--/sdc:scope--><!--/sdc:scope-->');
    expect(html.match(/<section /g)).toHaveLength(2);
    expect(html.match(/<\/section>/g)).toHaveLength(2);
    expect(html.indexOf('<section')).toBeLessThan(html.indexOf('<p>a</p>'));
  });

  it('drops stray end markers and rejects css that breaks out of the style element', () => {
    expect(expandScopeMarkers('<p>a</p><!--/sdc:scope--><p>b</p>')).toBe('<p>a</p><p>b</p>');
    expect(expandScopeMarkers('<!--sdc:scope p{color:red}</style>-->text')).toBe('text');
  });

  it('derives a stable scope from the css so pages and measurements agree', () => {
    expect(scopeAttributeValue('p{font-size:9pt}')).toBe(scopeAttributeValue('p{font-size:9pt}'));
    expect(scopeAttributeValue('p{font-size:9pt}')).not.toBe(scopeAttributeValue('p{font-size:10pt}'));
  });

  it('strips declarations that would desync preview and pagination', () => {
    const html = expandScopeMarkers('<!--sdc:scope p{display:none;font-size:9pt}-->内容');
    expect(html).toContain('font-size:9pt');
    expect(html).not.toContain('display:none');
  });

  it('renders markdown inside the range and scopes the css to the section', () => {
    const html = postProcessRenderedHtml(marked.parse(RANGE_MD) as string);
    expect(html).toMatch(/<section[^>]*data-sdc-scope="[^"]+"/);
    expect(html).toMatch(/\[data-sdc-scope="[^"]+"\] p/);
    expect(html).toContain('参考文献条目一');
  });

  it('flattens ranges into enter/exit markers for DOCX', () => {
    const flat = flattenScopedRanges(wrapScopedRanges(marked.lexer(RANGE_MD)));
    expect(flat[0].type).toBe('sdcScopeEnter');
    expect(flat[flat.length - 1].type).toBe('sdcScopeExit');
    expect(flat.some((token: any) => token.type === 'paragraph')).toBe(true);
  });

  it('translates whitelisted css into docx paragraph properties', () => {
    const parsed = parseScopeDocxStyle('p { font-size: 9pt; text-indent: 0; margin-bottom: 4px }', 14);
    expect(parsed.style.sizeHalfPt).toBe(18);
    expect(parsed.style.indentExplicit).toBe(true);
    expect(parsed.style.indent).toEqual({});
    expect(parsed.style.afterTwips).toBe(60);
  });

  it('maps hanging references indentation and keeps heading rules out of body text', () => {
    const hanging = parseScopeDocxStyle('p.ref { padding-left: 2em; text-indent: -2em; font-size: 10px }', 14);
    expect(hanging.style.sizeHalfPt).toBe(15);
    expect(hanging.style.indent).toEqual({ hanging: 300, left: 300 });

    const mixed = parseScopeDocxStyle('h2 { font-size: 20pt } p { color: #ff0000 }', 14);
    expect(mixed.style.sizeHalfPt).toBeUndefined();
    expect(mixed.style.colorHex).toBe('FF0000');
  });

  it('reports unsupported declarations instead of silently dropping them', () => {
    const parsed = parseScopeDocxStyle('p { border: 1px solid #000; font-size: 9pt }', 14);
    expect(parsed.dropped).toContain('border');
    expect(parsed.style.sizeHalfPt).toBe(18);
  });

  it('keeps outer declarations inside a nested scope and restores them on exit', () => {
    const outer = parseScopeDocxStyle('p { font-size: 9pt; line-height: 1.45; text-indent: 2em }', 14).style;
    const inner = parseScopeDocxStyle('p { color: #ff0000 }', 14).style;

    const merged = mergeScopeDocxStyles(outer, inner);
    expect(merged.sizeHalfPt).toBe(18);
    expect(merged.lineTwips).toBe(348);
    expect(merged.indent?.firstLine).toBe(360);
    expect(merged.colorHex).toBe('FF0000');

    // 复现导出器的进出栈：退出内层后外层的字号、行距和缩进必须回来
    const stack: Array<ReturnType<typeof parseScopeDocxStyle>['style'] | null> = [];
    let active = outer;
    stack.push(active);
    active = mergeScopeDocxStyles(active, inner);
    expect(active.sizeHalfPt).toBe(18);
    expect(active.colorHex).toBe('FF0000');
    active = stack.pop() ?? {};
    expect(active.sizeHalfPt).toBe(18);
    expect(active.indent?.firstLine).toBe(360);
  });

  it('lets an inner text-indent:0 clear outer indentation without wiping padding-left', () => {
    const outer = parseScopeDocxStyle('p.ref { padding-left: 2em; text-indent: -2em }', 14).style;
    const reset = mergeScopeDocxStyles(outer, parseScopeDocxStyle('p { text-indent: 0 }', 14).style);
    expect(reset.indent).toEqual({ left: 420 });

    const kept = mergeScopeDocxStyles(outer, parseScopeDocxStyle('p { font-size: 9pt }', 14).style);
    expect(kept.indent).toEqual({ hanging: 420, left: 420 });
    expect(kept.sizeHalfPt).toBe(18);
  });
});

describe('scoped ranges across pages', () => {
  it.each(['auto', 'manual'] as const)('preserves nested scopes across explicit page breaks in %s mode', (paginationMode) => {
    const markdown = '<!--sdc:scope p{font-size:9pt}-->\n\n第一段\n\n<!--sdc:scope p{color:red}-->\n\n第二段\n\n<!-- pagebreak -->\n\n第三段\n\n<!--/sdc:scope-->\n\n第四段\n\n<!-- pagebreak -->\n\n第五段\n\n<!--/sdc:scope-->\n\n第六段';
    const pages = paginateContentByDom(markdown, {
      style: { ...PRESET_THEMES[0].style, paginationMode },
      headerShow: false,
      footerShow: false,
    });
    expect(pages).toHaveLength(3);
    const second = postProcessRenderedHtml(marked.parse(pages[1]) as string);
    const third = postProcessRenderedHtml(marked.parse(pages[2]) as string);
    const container = document.createElement('div');
    container.innerHTML = second;
    const paragraphs = container.querySelectorAll('p');
    expect(paragraphs[0].closest('section')?.parentElement?.closest('section')).toBeTruthy();
    expect(paragraphs[1].closest('section')?.parentElement?.closest('section')).toBeFalsy();
    container.innerHTML = third;
    expect(container.querySelectorAll('p')[0].closest('section')).toBeTruthy();
    expect(container.querySelectorAll('p')[1].closest('section')).toBeFalsy();
  });

  it('uses the same range structure while measuring as when rendering', () => {
    const seen: string[] = [];
    const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      const range = this.querySelector('section[data-sdc-range]');
      if (range) seen.push(range.firstElementChild?.tagName ?? '');
      return 0;
    });
    try {
      paginateContentByDom(RANGE_MD, { style: PRESET_THEMES[0].style });
      expect(seen).toContain('STYLE');
    } finally {
      height.mockRestore();
    }
  });

  it('closes and reopens the scope on every page so each page renders standalone', () => {
    const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(2000);
    try {
      const pages = paginateContentByDom(
        '<!--sdc:scope p{font-size:9pt}-->\n\n段一\n\n段二\n\n<!--/sdc:scope-->',
        { style: PRESET_THEMES[0].style, headerShow: false, footerShow: false }
      );
      expect(pages.length).toBe(2);
      for (const page of pages) {
        expect(page.match(/<!--sdc:scope/g)).toHaveLength(1);
        expect(page.match(/<!--\/sdc:scope-->/g)).toHaveLength(1);
      }
      const rendered = postProcessRenderedHtml(marked.parse(pages[0]) as string);
      expect(rendered).toMatch(/<section[^>]*data-sdc-scope="[^"]+"/);
      expect(rendered).toContain('段一');
    } finally {
      height.mockRestore();
    }
  });
});
