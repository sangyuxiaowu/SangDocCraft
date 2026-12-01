import { marked } from 'marked';
import { getDocumentColorVariables } from './documentColors';
import { sanitizeDocumentHtml } from './htmlBlocks';
import hljs from 'highlight.js/lib/common';
import { TocItem, CoverConfig, StyleConfig, ImageStyleConfig, TableCaptionConfig, TocConfig } from '../types';
import {
  getHeadingText,
  getTocChunks,
  getTocLevelStyleObject,
  getTocLeaderStyleObject,
  getTocPageNumberStyleObject,
  getTocRowStyleObject,
  getTocTextStyleObject,
  getTocTitleStyleObject,
  styleObjectToCss,
  TOC_CONTENT_WIDTH_MM,
  TOC_ITEMS_PER_PAGE,
} from './documentStructure';
import { resolveImageSrc } from './tauriHelper';
import { splitExplicitPages } from './pageBreaks';
import { parseImageDimensions } from './imageDimensions';
import { getMathRanges, registerMathExtensions } from './mathRenderer';
import { isInfographicLang, parseInfographicFenceOptions } from './infographicRenderer';
import {
  SCOPE_END_MARKER,
  balanceScopedPages,
  buildScopeBeginMarker,
  expandScopeMarkers,
  getScopeMeasureCss,
  scopeAttributeValue,
  wrapScopedRanges,
} from './scopedRanges';
import { isMermaidLang, parseMermaidFenceOptions, resolveMermaidTheme, getMermaidConfig, DEFAULT_MERMAID_CUSTOM_COLORS } from './mermaidRenderer';
import type { MermaidFenceOptions } from './mermaidRenderer';
import type { MermaidConfig } from '../types';

// 公式（$...$ / $$...$$）作为 marked 扩展全局注册：预览、独立 HTML 导出、DOCX 导出共用
registerMathExtensions();

let mermaidExtensionsRegistered = false;
let adjacentStrongExtensionRegistered = false;

function registerAdjacentStrongExtension(): void {
  if (adjacentStrongExtensionRegistered) return;
  adjacentStrongExtensionRegistered = true;
  marked.use({
    extensions: [{
      name: 'adjacentStrong',
      level: 'inline',
      start(source) {
        const doubleAsterisk = source.indexOf('**');
        const doubleUnderscore = source.indexOf('__');
        if (doubleAsterisk < 0) return doubleUnderscore < 0 ? undefined : doubleUnderscore;
        if (doubleUnderscore < 0) return doubleAsterisk;
        return Math.min(doubleAsterisk, doubleUnderscore);
      },
      tokenizer(source) {
        const marker = source.startsWith('***') ? ''
          : source.startsWith('**') ? '**'
          : source.startsWith('___') ? ''
          : source.startsWith('__') ? '__' : '';
        if (!marker || !/\S/.test(source[marker.length] || '')) return;
        const markerCharacter = marker[0];
        let end = source.indexOf(marker, marker.length);
        while (end >= marker.length) {
          const content = source.slice(marker.length, end);
          const after = source[end + marker.length] || '';
          if (content.trim() && !/\s/.test(content.at(-1) || '')
            && source[end - 1] !== markerCharacter && after !== markerCharacter
            && after && !/\s/.test(after)) {
            return {
              type: 'adjacentStrong',
              raw: source.slice(0, end + marker.length),
              text: content,
              tokens: this.lexer.inlineTokens(content),
            };
          }
          end = source.indexOf(marker, end + marker.length);
        }
      },
      renderer(token) {
        return `<strong>${this.parser.parseInline(token.tokens ?? [])}</strong>`;
      },
    }],
  });
}

registerAdjacentStrongExtension();

export function registerMermaidExtensions(): void {
  if (mermaidExtensionsRegistered) return;
  mermaidExtensionsRegistered = true;
  marked.use({
    renderer: {
      blockquote(token) {
        const tokens = marked.lexer(token.text, { ...this.parser.options, breaks: true });
        return `<blockquote>\n${this.parser.parse(tokens)}</blockquote>\n`;
      },
      code(token) {
        if (isInfographicLang(token.lang)) {
          const options = parseInfographicFenceOptions(token.lang);
          const align = options.align || 'center';
          const attributes = [
            options.width ? `data-width="${options.width}"` : '',
            options.height ? `data-height="${options.height}"` : '',
            `data-align="${align}"`,
          ].filter(Boolean).join(' ');
          const dimensions = options.width || options.height
            ? `width: ${options.width ? `${options.width}px` : 'fit-content'}; max-width: 100%; min-height: 0;`
            : '';
          const height = options.height ? `height: ${options.height}px; max-height: ${options.height}px;` : '';
          const margins = align === 'left' ? 'margin-left: 0; margin-right: auto;' : align === 'right' ? 'margin-left: auto; margin-right: 0;' : 'margin-left: auto; margin-right: auto;';
          return `<div class="infographic" ${attributes} style="${dimensions} ${height} ${margins}">${escapeHtmlText(token.text)}</div>`;
        }
        if (isMermaidLang(token.lang)) {
          const options = parseMermaidFenceOptions(token.lang);
          const optionsAttr = options && Object.keys(options).length > 0
            ? ` data-mermaid-options="${escapeHtmlAttr(JSON.stringify(options))}"`
            : '';
          return `<pre><code class="language-mermaid"${optionsAttr}>${token.text}</code></pre>`;
        }
        const language = token.lang?.trim().split(/\s+/)[0].toLowerCase();
        if (language && hljs.getLanguage(language)) {
          const highlighted = hljs.highlight(token.text, { language, ignoreIllegals: true }).value;
          return `<pre><code class="language-${escapeHtmlAttr(language)}">${highlighted}</code></pre>`;
        }
        return false;
      },
    },
  });
}

registerMermaidExtensions();

export { formatPageNumber, getFooterSlots, getHeadingText, getTocChunks, TOC_ITEMS_PER_PAGE } from './documentStructure';
export {
  DEFAULT_TOC_LEVEL_STYLES,
  DEFAULT_TOC_TITLE_FONT,
  getTocLevelStyle,
  getTocLevelStyles,
  getTocTitleFont,
} from './documentStructure';

export interface DomPaginationOptions {
  fontSize?: number;
  lineHeight?: number;
  fontFamily?: string;
  primaryColor?: string;
  accentColor?: string;
  textColor?: string;
  h1PageBreak?: boolean;
  headerShow?: boolean;
  footerShow?: boolean;
  firstPageHeaderShow?: boolean;
  firstPageFooterShow?: boolean;
  style?: StyleConfig;
  mermaidHeights?: Record<string, number>;
  infographicHeights?: Record<string, number>;
  firstPageReservedHeight?: number;
  pageMargins?: { top: number; right: number; bottom: number; left: number };
  zoom?: number;
  onParagraphContinuation?: (pageIndex: number) => void;
  onParagraphSplit?: (pageIndex: number, closing: string, opening: string) => void;
}

const imageDimensions = new Map<string, { width: number; height: number }>();

export function hasImageDimensions(source: string): boolean {
  return imageDimensions.has(source);
}

export function rememberImageDimensions(source: string, width: number, height: number): boolean {
  if (!source || width <= 0 || height <= 0) return false;
  const previous = imageDimensions.get(source);
  if (previous?.width === width && previous.height === height) return false;
  imageDimensions.set(source, { width, height });
  return true;
}

export function getDocumentFontStack(style: Pick<StyleConfig, 'fontFamily' | 'latinFontFamily'>): string {
  const chineseFontStack = style.fontFamily === 'serif' ? 'SimSun, "Songti SC", STSong, serif' :
    style.fontFamily === 'kaiti' ? 'KaiTi, "Kaiti SC", STKaiti, serif' :
    style.fontFamily === 'heiti' ? 'SimHei, "Heiti SC", STHeiti, sans-serif' :
    style.fontFamily === 'mono' ? 'Consolas, "Fira Code", Monaco, monospace' :
    '"PingFang SC", "Microsoft YaHei", sans-serif';

  return `${style.latinFontFamily || 'Times New Roman'}, ${chineseFontStack}`;
}

export function measureInlineCoverHeight(html: string, style: StyleConfig, fallbackHeight = 150): number {
  if (typeof document === 'undefined') return fallbackHeight;
  const measurer = document.createElement('div');
  Object.assign(measurer.style, {
    position: 'absolute', left: '-9999px', top: '0', visibility: 'hidden',
    display: 'flow-root', width: '180mm', boxSizing: 'border-box',
    fontFamily: getDocumentFontStack(style), fontSize: `${style.fontSize}px`,
    lineHeight: String(style.lineHeight),
  });
  measurer.innerHTML = html;
  document.body.appendChild(measurer);
  try {
    return measurer.offsetHeight > 0 ? measurer.offsetHeight + 24 : fallbackHeight;
  } finally {
    measurer.remove();
  }
}

export function getTocTitleCss(selector: string, toc: TocConfig, style: StyleConfig): string {
  const titleStyle = toc.titleStyle ?? 'underline';
  return `${selector} {
    color: ${style.primaryColor};
    text-align: ${toc.titleCenter ? 'center' : 'left'};
    border-bottom: ${titleStyle === 'underline' ? `2px solid ${style.accentColor}` : 'none'};
    border-left: ${titleStyle === 'accent-block' ? `5px solid ${style.accentColor}` : 'none'};
    background: ${titleStyle === 'badge' ? `${style.accentColor}18` : 'transparent'};
    padding: ${titleStyle === 'badge' ? '6px 12px' : titleStyle === 'accent-block' ? '0 0 0 10px' : titleStyle === 'underline' ? '0 0 8px' : '0'};
  }`;
}

export function getMarkdownBodyCss(selector: string, style: StyleConfig): string {
  const bulletChar = style.bulletStyle === 'square' ? '■' :
    style.bulletStyle === 'checkmark' ? '✓' :
    style.bulletStyle === 'arrow' ? '▸' : '•';
  const minimalTable = style.tableStyle === 'minimal';
  const borderedTable = style.tableStyle === 'bordered';
  const tableHeaderBackground = minimalTable ? 'transparent' : 'var(--primary-color)';
  const tableHeaderColor = minimalTable ? style.primaryColor : '#fff';
  const tableBorder = minimalTable ? `border-top: 1px solid ${style.primaryColor}; border-bottom: 1px solid ${style.primaryColor};` : '';
  const tableHeaderBorder = minimalTable ? `border: none; border-bottom: 1px solid ${style.primaryColor};` : borderedTable ? 'border: 1px solid var(--primary-color);' : '';
  const tableCellBorder = minimalTable ? 'border: none;' : 'border: 1px solid #e2e8f0;';
  const tableTextAlign = minimalTable ? 'center' : 'left';
  const tableHeaderWeight = minimalTable ? 400 : 600;

  return `
    ${selector} { font-family: ${style.bodyFontFamily || 'inherit'}; }
    ${selector} > :first-child { margin-top: 0 !important; }
    ${selector} > :last-child { margin-bottom: 0 !important; }
    ${selector} a { color: var(--link-color, #0000ee); text-decoration: ${style.linkUnderline === false ? 'none' : 'underline'}; word-break: normal; overflow-wrap: anywhere; }
    ${selector} h1, ${selector} h2, ${selector} h3, ${selector} h4, ${selector} h5, ${selector} h6 { line-height: 1.3; }
    ${selector} h1 {
      font-family: ${style.headingFonts.h1.fontFamily};
      font-size: ${style.headingFonts.h1.fontSize}px;
      font-weight: ${style.headingFonts.h1.bold ? 700 : 400};
      font-style: ${style.headingFonts.h1.italic ? 'italic' : 'normal'};
      text-decoration: ${style.headingFonts.h1.underline ? 'underline' : 'none'};
      color: var(--primary-color);
      margin-top: ${style.headingFonts.h1.marginBefore}px;
      margin-bottom: ${style.headingFonts.h1.marginAfter}px;
      padding: ${style.h1Style === 'badge' ? '0.25em 0.5em' : style.h1Style === 'accent-block' ? '0 0 0 0.45em' : '0 0 0.3em'};
      background: ${style.h1Style === 'badge' ? `${style.accentColor}18` : 'transparent'};
      border-bottom: ${style.h1Style === 'underline' ? '2px solid var(--accent-color)' : 'none'};
      border-left: ${style.h1Style === 'accent-block' ? '5px solid var(--accent-color)' : 'none'};
      ${style.h1Center ? 'text-align: center;' : ''}
    }
    ${selector} h2 {
      font-family: ${style.headingFonts.h2.fontFamily};
      font-size: ${style.headingFonts.h2.fontSize}px;
      font-weight: ${style.headingFonts.h2.bold ? 700 : 400};
      font-style: ${style.headingFonts.h2.italic ? 'italic' : 'normal'};
      text-decoration: ${style.headingFonts.h2.underline ? 'underline' : 'none'};
      color: var(--primary-color);
      margin-top: ${style.headingFonts.h2.marginBefore}px;
      margin-bottom: ${style.headingFonts.h2.marginAfter}px;
      padding-left: ${style.h2Style === 'border-left' ? '8px' : '0'};
      border-left: ${style.h2Style === 'border-left' ? '4px solid var(--accent-color)' : 'none'};
      padding-bottom: ${style.h2Style === 'underline-subtle' ? '0.25em' : '0'};
      border-bottom: ${style.h2Style === 'underline-subtle' ? '1px solid var(--accent-color)' : 'none'};
    }
    ${selector} h3 {
      font-family: ${style.headingFonts.h3.fontFamily};
      font-size: ${style.headingFonts.h3.fontSize}px;
      font-weight: ${style.headingFonts.h3.bold ? 700 : 400};
      font-style: ${style.headingFonts.h3.italic ? 'italic' : 'normal'};
      text-decoration: ${style.headingFonts.h3.underline ? 'underline' : 'none'};
      color: var(--primary-color);
      margin-top: ${style.headingFonts.h3.marginBefore}px;
      margin-bottom: ${style.headingFonts.h3.marginAfter}px;
    }
    ${selector} h4 {
      font-family: ${style.headingFonts.h4.fontFamily};
      font-size: ${style.headingFonts.h4.fontSize}px;
      font-weight: ${style.headingFonts.h4.bold ? 700 : 400};
      font-style: ${style.headingFonts.h4.italic ? 'italic' : 'normal'};
      text-decoration: ${style.headingFonts.h4.underline ? 'underline' : 'none'};
      color: var(--primary-color);
      margin-top: ${style.headingFonts.h4.marginBefore}px;
      margin-bottom: ${style.headingFonts.h4.marginAfter}px;
    }
    ${selector} p { margin-bottom: 0.6em; line-height: 1.6; }
    ${selector} > p { margin-top: ${style.paragraphMarginBefore ?? 0}px; margin-bottom: ${style.paragraphMarginAfter ?? 6}px; line-height: inherit; text-indent: ${style.indentParagraph ? '2em' : '0'}; }
    /* 区间包裹层用 display:contents 不生成盒子，但会打断 > p 子选择器，这里用零优先级 :where() 补回正文几何 */
    ${selector} :where(section[data-sdc-range]) > :where(p) { margin-top: ${style.paragraphMarginBefore ?? 0}px; margin-bottom: ${style.paragraphMarginAfter ?? 6}px; line-height: inherit; text-indent: ${style.indentParagraph ? '2em' : '0'}; }
    ${selector} :where(section[data-sdc-range] > :first-child) { margin-top: 0 !important; }
    ${selector} :where(section[data-sdc-range] > :last-child) { margin-bottom: 0 !important; }
    ${selector} p.p-continuation, ${selector} .p-continuation p, ${selector} blockquote p, ${selector} li p, ${selector} table p { text-indent: 0 !important; }
    ${selector} blockquote { border-left: 4px solid var(--accent-color); background: #f8fafc; padding: 6px 12px; margin: 0.6em 0; border-radius: 0 6px 6px 0; color: #475569; font-style: italic; }
    ${selector} blockquote > :first-child { margin-top: 0; }
    ${selector} blockquote > :last-child { margin-bottom: 0; }
    ${selector} pre { background: ${style.codeTheme === 'light' ? '#f1f5f9' : '#0f172a'}; color: ${style.codeTheme === 'light' ? '#0f172a' : '#f8fafc'}; --code-keyword: ${style.codeTheme === 'light' ? '#a21caf' : '#f0abfc'}; --code-string: ${style.codeTheme === 'light' ? '#166534' : '#86efac'}; --code-number: ${style.codeTheme === 'light' ? '#9a3412' : '#fdba74'}; --code-comment: ${style.codeTheme === 'light' ? '#64748b' : '#94a3b8'}; --code-title: ${style.codeTheme === 'light' ? '#1d4ed8' : '#93c5fd'}; padding: 12px 16px; border-radius: 6px; overflow-x: auto; font-family: Consolas, monospace; font-size: 0.85em; margin: 1em 0; white-space: pre-wrap; word-break: break-all; overflow-wrap: break-word; }
    ${selector} code { background: #f1f5f9; color: #0f172a; padding: 2px 6px; border-radius: 4px; font-family: Consolas, monospace; font-size: 0.88em; }
    ${selector} pre code { background: transparent; color: inherit; padding: 0; }
    ${selector} pre .hljs-keyword, ${selector} pre .hljs-selector-tag, ${selector} pre .hljs-built_in, ${selector} pre .hljs-type { color: var(--code-keyword); }
    ${selector} pre .hljs-string, ${selector} pre .hljs-attr, ${selector} pre .hljs-attribute, ${selector} pre .hljs-addition { color: var(--code-string); }
    ${selector} pre .hljs-number, ${selector} pre .hljs-literal, ${selector} pre .hljs-symbol, ${selector} pre .hljs-deletion { color: var(--code-number); }
    ${selector} pre .hljs-comment, ${selector} pre .hljs-quote, ${selector} pre .hljs-meta { color: var(--code-comment); }
    ${selector} pre .hljs-title, ${selector} pre .hljs-section, ${selector} pre .hljs-selector-class, ${selector} pre .hljs-selector-id { color: var(--code-title); }
    ${selector} .mermaid { display: flex; align-items: center; justify-content: center; min-height: 180px; max-height: 720px; margin: 1.2em 0; overflow: hidden; text-indent: 0; }
    ${selector} .doc-mermaid-figure, ${selector} .doc-infographic-figure { margin: 1.2em 0; break-inside: avoid; }
    ${selector} .doc-mermaid-figure .mermaid { margin: 0; }
    ${selector} .infographic { display: flex; align-items: center; justify-content: center; min-height: 180px; max-height: 720px; margin: 1.2em 0; overflow: hidden; text-indent: 0; break-inside: avoid; }
    ${selector} .infographic > svg { display: block; width: 100%; height: auto; max-height: 720px; }
    ${selector} .doc-infographic-figure .infographic { margin: 0; }
    ${selector} .infographic-error { display: block; white-space: pre-wrap; min-height: 0; overflow-wrap: anywhere; }
    ${selector} .doc-image-caption { margin-top: 6px; font-size: 0.85em; color: #64748b; font-weight: 600; line-height: 1.4; }
    ${selector} .mermaid-error { display: block; min-height: 0; }
    ${selector} .mermaid svg { width: auto; height: auto; max-width: 100%; max-height: 720px; }
    ${selector} mjx-container[jax="SVG"] { direction: ltr; display: inline-block; text-align: left; line-height: 0; text-indent: 0; }
    ${selector} mjx-container[jax="SVG"] > svg { overflow: visible; min-height: 1px; min-width: 1px; max-width: 100%; }
    ${selector} .math-block { display: block; margin: 1.1em 0; text-align: center; text-indent: 0; break-inside: avoid; page-break-inside: avoid; }
    ${selector} .math-block mjx-container[jax="SVG"] { display: block; text-align: center; margin: 0; }
    /* 预览页的 Tailwind preflight 会把 svg 设为块级，仅靠 text-align 无法居中，故用自动外边距兜底 */
    ${selector} .math-block mjx-container[jax="SVG"] > svg { display: block; margin-left: auto; margin-right: auto; }
    ${selector} .math-pending, ${selector} .math-error { font-family: Consolas, monospace; font-size: 0.9em; padding: 0 4px; border-radius: 3px; }
    ${selector} .math-pending { color: #b45309; background: #fffbeb; }
    ${selector} .math-error { color: #b91c1c; background: #fef2f2; }
    ${selector} ul { margin: 0.8em 0; padding-left: 20px; list-style: none; }
    ${selector} ul li { position: relative; padding-left: 14px; margin-bottom: 0.3em; }
    ${selector} ul li::before { content: "${bulletChar}"; position: absolute; left: 0; color: var(--accent-color); font-weight: bold; }
    ${selector} ol { margin: 0.8em 0; padding-left: 20px; list-style-type: ${style.numberStyle === 'chinese' ? 'cjk-ideographic' : style.numberStyle === 'paren' ? 'none' : 'decimal'}; }
    ${selector} ol li { margin-bottom: 0.3em; }
    ${style.numberStyle === 'paren' ? `${selector} ol { counter-reset: item; } ${selector} ol li { counter-increment: item; } ${selector} ol li::before { content: '(' counter(item) ') '; color: var(--accent-color); font-weight: 700; }` : ''}
    ${selector} table { width: 100%; border-collapse: collapse; ${tableBorder} margin: 1.2em 0; font-size: 0.9em; table-layout: auto; word-break: break-word; overflow-wrap: break-word; }
    ${selector} th { background: ${tableHeaderBackground}; color: ${tableHeaderColor}; ${tableHeaderBorder} padding: 8px; text-align: ${tableTextAlign}; font-weight: ${tableHeaderWeight}; }
    ${selector} td { ${tableCellBorder} padding: 8px; text-align: ${tableTextAlign}; }
    ${selector} tr:nth-child(even) { background: ${style.tableStyle === 'striped' ? '#f8fafc' : 'transparent'}; }
    ${selector} .doc-table-caption { margin-top: 4px; margin-bottom: 6px; font-size: 0.88em; color: #475569; font-weight: 600; line-height: 1.4; }
    ${selector} hr { border: none; border-top: 1px solid #cbd5e1; margin: 1.8em 0; }
  `;
}

/**
 * Calculates effective character length considering CJK (1.0) vs ASCII/Latin (0.52)
 */
export function getEffectiveCharLength(str: string): number {
  if (!str) return 0;
  let len = 0;
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    // CJK, Fullwidth, Hangul, Hiragana/Katakana
    if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3000 && code <= 0x303f) ||
      (code >= 0xff00 && code <= 0xffef) ||
      (code >= 0xac00 && code <= 0xd7af) ||
      (code >= 0x3040 && code <= 0x30ff)
    ) {
      len += 1.0;
    } else {
      len += 0.52;
    }
  }
  return len;
}

function buildListMd(items: any[], ordered: boolean, startIdx: number): string {
  return items.map((item: any, idx: number) => {
    const prefix = ordered ? `${startIdx + idx}. ` : '- ';
    const text = `${item.task ? `[${item.checked ? 'x' : ' '}] ` : ''}${String(item.text || '').trimEnd()}`;
    const indentedText = text.replace(/\n/g, `\n${' '.repeat(prefix.length)}`);
    return `${prefix}${indentedText}`;
  }).join('\n');
}

function buildTableMd(token: any, start: number, end: number = token.rows.length): string {
  const lines = token.raw.trimEnd().split('\n');
  return [...lines.slice(0, 2), ...lines.slice(2 + start, 2 + end)].join('\n');
}

function buildCodeMd(lines: string[], lang: string = ''): string {
  return `\`\`\`${lang}\n${lines.join('\n')}\n\`\`\``;
}

function paragraphContainsImage(token: any): boolean {
  return Array.isArray(token.tokens) && token.tokens.some((inlineToken: any) => inlineToken.type === 'image');
}

function findDomParagraphSplit(
  text: string,
  measurer: HTMLElement,
  maxHeight: number,
  paragraphContinuation: boolean = false,
  opening: string = '',
  host?: HTMLElement
): { part1: string; part2: string; closing: string; opening: string } | null {
  if (!text || text.length < 10) return null;

  const target = host ?? measurer;

  const formattedText = opening + text;
  const wrappers: Array<{ start: number; end: number; contentStart: number; contentEnd: number; opening: string; closing: string }> = [];
  const protectedRanges: Array<{ start: number; end: number }> = getMathRanges(formattedText);
  const collectRanges = (tokens: ReturnType<typeof marked.Lexer.lexInline>, start: number) => {
    let position = start;
    for (const token of tokens) {
      const end = position + token.raw.length;
      const canSplitWrapper = token.type === 'strong'
        || token.type === 'adjacentStrong'
        || token.type === 'em'
        || token.type === 'del'
        || (token.type === 'link' && token.raw.startsWith('['));
      const wrapperText = canSplitWrapper && 'text' in token ? token.text : '';
      const contentOffset = wrapperText ? token.raw.indexOf(wrapperText) : -1;
      if (canSplitWrapper && 'tokens' in token && token.tokens && contentOffset >= 0) {
        const contentStart = position + contentOffset;
        const contentEnd = contentStart + wrapperText.length;
        wrappers.push({
          start: position, end, contentStart, contentEnd,
          opening: formattedText.slice(position, contentStart),
          closing: formattedText.slice(contentEnd, end),
        });
        collectRanges(token.tokens, contentStart);
      } else if (token.type !== 'text') {
        protectedRanges.push({ start: position, end });
      }
      position = end;
    }
  };
  collectRanges(marked.Lexer.lexInline(formattedText), 0);
  for (const match of formattedText.matchAll(/&(?:#[xX][\da-fA-F]+|#\d+|[a-zA-Z][a-zA-Z\d]+);/g)) {
    protectedRanges.push({ start: match.index, end: match.index + match[0].length });
  }

  const splitAt = (requested: number) => {
    let position = opening.length + requested;
    let previous: number;
    do {
      previous = position;
      while (position > opening.length && (/\s/.test(formattedText[position - 1]) || /\s/.test(formattedText[position] ?? ''))) position--;
      if (position > 0 && position < formattedText.length
        && /[\uD800-\uDBFF]/.test(formattedText[position - 1]) && /[\uDC00-\uDFFF]/.test(formattedText[position])) position--;
      for (const range of protectedRanges) {
        if (position > range.start && position < range.end) position = range.start;
      }
      for (const wrapper of wrappers) {
        if (position > wrapper.start && position <= wrapper.contentStart) position = wrapper.start;
        else if (position >= wrapper.contentEnd && position < wrapper.end) position = wrapper.contentEnd - 1;
      }
    } while (position !== previous);
    const active = wrappers.filter(wrapper => position > wrapper.contentStart && position < wrapper.contentEnd);
    return {
      index: Math.max(0, position - opening.length),
      closing: [...active].reverse().map(wrapper => wrapper.closing).join(''),
      opening: active.map(wrapper => wrapper.opening).join(''),
    };
  };

  const testP = document.createElement('p');
  if (paragraphContinuation) testP.className = 'p-continuation';
  target.appendChild(testP);

  let low = 1;
  let high = text.length;
  let bestSplit: ReturnType<typeof splitAt> | undefined;

  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const split = splitAt(mid);
    testP.innerHTML = marked.parseInline(opening + text.slice(0, split.index).trimEnd() + split.closing) as string;
    
    if (measurer.scrollHeight <= maxHeight + 1) {
      bestSplit = split;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  if (!bestSplit || bestSplit.index <= 5 || bestSplit.index >= text.length - 2) {
    target.removeChild(testP);
    return null;
  }

  target.removeChild(testP);

  const part1 = text.slice(0, bestSplit.index).trim();
  const part2 = text.slice(bestSplit.index).trim();

  if (!part1 || !part2) return null;

  return { part1, part2, closing: bestSplit.closing, opening: bestSplit.opening };
}

function findDomListSplit(
  token: any,
  measurer: HTMLElement,
  maxHeight: number,
  host?: HTMLElement
): { part1Md: string; part2Md: string } | null {
  const items = token.items || [];
  if (items.length <= 1) return null;
  const target = host ?? measurer;

  let testNodes: ChildNode[] = [];
  let fitCount = 0;
  for (let i = 0; i < items.length; i++) {
    testNodes.forEach(node => node.remove());
    const testMarkdown = buildListMd(items.slice(0, i + 1), token.ordered, Number(token.start) || 1);
    const template = document.createElement('template');
    template.innerHTML = marked.parse(testMarkdown) as string;
    testNodes = Array.from(template.content.childNodes);
    target.append(...testNodes);

    if (measurer.scrollHeight <= maxHeight + 1) {
      fitCount = i + 1;
    } else {
      break;
    }
  }

  testNodes.forEach(node => node.remove());

  if (fitCount < 1 || fitCount >= items.length) return null;

  const part1Items = items.slice(0, fitCount);
  const part2Items = items.slice(fitCount);

  return {
    part1Md: buildListMd(part1Items, token.ordered, Number(token.start) || 1),
    part2Md: buildListMd(part2Items, token.ordered, (Number(token.start) || 1) + fitCount),
  };
}

function findDomCodeSplit(
  token: any,
  measurer: HTMLElement,
  maxHeight: number,
  host?: HTMLElement
): { part1Md: string; part2Md: string } | null {
  const codeText = token.text || token.raw || '';
  const lines = codeText.split('\n');
  if (lines.length <= 2) return null;
  const target = host ?? measurer;

  const testPre = document.createElement('pre');
  const testCode = document.createElement('code');
  testPre.appendChild(testCode);
  target.appendChild(testPre);

  let fitCount = 0;
  for (let i = 0; i < lines.length; i++) {
    testCode.textContent = lines.slice(0, i + 1).join('\n');
    if (measurer.scrollHeight <= maxHeight + 1) {
      fitCount = i + 1;
    } else {
      break;
    }
  }

  target.removeChild(testPre);
  if (fitCount < 1 || fitCount >= lines.length) return null;

  return {
    part1Md: buildCodeMd(lines.slice(0, fitCount), token.lang),
    part2Md: buildCodeMd(lines.slice(fitCount), token.lang),
  };
}

function findDomTableSplit(
  token: any,
  measurer: HTMLElement,
  maxHeight: number,
  style?: StyleConfig,
  host?: HTMLElement
): { part1Md: string; part2Md: string } | null {
  const header = token.header || [];
  const rows = token.rows || [];
  if (rows.length <= 1) return null;
  const target = host ?? measurer;

  const testTable = document.createElement('table');
  let testContainer: HTMLElement = testTable;
  let measuredTable = testTable;
  let bottomCaption: HTMLElement | null = null;
  if (token.captionRaw) {
    const template = document.createElement('template');
    template.innerHTML = postProcessRenderedHtml(marked.parse(`${token.captionRaw}${buildTableMd(token, 0, 0)}`) as string, style);
    const wrapper = template.content.querySelector<HTMLElement>('.doc-table-wrapper');
    const wrappedTable = wrapper?.querySelector<HTMLTableElement>('table');
    if (wrapper && wrappedTable) {
      testContainer = wrapper;
      measuredTable = wrappedTable;
      measuredTable.replaceChildren();
      if (style?.tableCaptionConfig?.captionPosition === 'bottom') {
        bottomCaption = wrapper.querySelector<HTMLElement>('.doc-table-caption');
        bottomCaption?.remove();
      }
    }
  }
  target.appendChild(testContainer);

  const thead = document.createElement('thead');
  const trHead = document.createElement('tr');
  header.forEach((h: any) => {
    const th = document.createElement('th');
    th.innerHTML = marked.parseInline(h.text || h.raw || '') as string;
    trHead.appendChild(th);
  });
  thead.appendChild(trHead);
  measuredTable.appendChild(thead);

  const tbody = document.createElement('tbody');
  measuredTable.appendChild(tbody);

  let fitCount = 0;
  for (let i = 0; i < rows.length; i++) {
    const tr = document.createElement('tr');
    rows[i].forEach((cell: any) => {
      const td = document.createElement('td');
      td.innerHTML = marked.parseInline(cell.text || cell.raw || '') as string;
      tr.appendChild(td);
    });
    tbody.appendChild(tr);

    if (i === rows.length - 1 && bottomCaption) {
      testContainer.appendChild(bottomCaption);
    }

    if (measurer.scrollHeight <= maxHeight + 1) {
      fitCount = i + 1;
    } else {
      break;
    }
  }

  target.removeChild(testContainer);

  if (fitCount < 1 || fitCount >= rows.length) return null;

  return {
    part1Md: buildTableMd(token, 0, fitCount),
    part2Md: buildTableMd(token, fitCount),
  };
}

/**
 * Dynamically measures content overflow in DOM layout engine and splits markdown with pixel precision
 */
export function paginateContentByDom(
  markdownText: string,
  options: DomPaginationOptions = {}
): string[] {
  const paginationMode = options.style?.paginationMode || 'auto';
  if (paginationMode === 'manual') return balanceScopedPages(splitExplicitPages(markdownText));
  if (typeof document === 'undefined') {
    return splitContentByPages(markdownText, options.h1PageBreak);
  }

  const initialChunks = balanceScopedPages(splitExplicitPages(markdownText));
  const pages: string[] = [];

  const measurer = document.createElement('div');
  measurer.className = 'pagination-measurer';
  measurer.style.position = 'absolute';
  measurer.style.left = '-9999px';
  measurer.style.top = '-9999px';
  measurer.style.visibility = 'hidden';
  measurer.style.pointerEvents = 'none';
  measurer.style.boxSizing = 'border-box';
  measurer.style.display = 'flow-root';
  measurer.style.zoom = String(options.zoom ?? 1);
  const pageMargins = options.pageMargins ?? { top: 20, right: 15, bottom: 20, left: 15 };
  measurer.style.width = `${210 - pageMargins.left - pageMargins.right}mm`;
  measurer.style.fontFamily = options.fontFamily || 'sans-serif';
  measurer.style.fontSize = `${options.fontSize || 14}px`;
  measurer.style.lineHeight = `${options.lineHeight || 1.6}`;
  const colors = getDocumentColorVariables({
    ...options.style,
    primaryColor: options.primaryColor ?? options.style?.primaryColor,
    accentColor: options.accentColor ?? options.style?.accentColor,
    textColor: options.textColor ?? options.style?.textColor,
  });
  measurer.style.color = colors['--text-color'];
  Object.entries(colors).forEach(([property, value]) => measurer.style.setProperty(property, value));

  const measurerStyles = document.createElement('style');
  if (options.style) {
    measurerStyles.textContent = getMarkdownBodyCss('.pagination-measurer', options.style);
  }
  document.head.appendChild(measurerStyles);
  document.body.appendChild(measurer);

  // 区间样式在测量里必须与最终渲染同源，否则断行算不准。
  // 样式表按 hash 去重注入一次；宿主用 display:contents，不生成盒子，几何上与没有包裹完全一致。
  const scopeStyleMap = new Map<string, HTMLStyleElement>();
  const openScopes: string[] = [];
  const scopeHosts: HTMLElement[] = [];
  const ensureScopeStyle = (css: string): string => {
    const scope = scopeAttributeValue(css);
    if (!scopeStyleMap.has(scope)) {
      const element = document.createElement('style');
      element.textContent = getScopeMeasureCss(css);
      document.head.appendChild(element);
      scopeStyleMap.set(scope, element);
    }
    return scope;
  };
  const rebuildScopeHosts = () => {
    measurer.innerHTML = '';
    scopeHosts.length = 0;
    let parent: HTMLElement = measurer;
    for (const css of openScopes) {
      if (!css) continue;
      const host = document.createElement('section');
      host.setAttribute('data-sdc-scope', ensureScopeStyle(css));
      host.setAttribute('data-sdc-range', '');
      host.style.display = 'contents';
      host.appendChild(document.createElement('style'));
      parent.appendChild(host);
      scopeHosts.push(host);
      parent = host;
    }
  };
  const currentScopeHost = (): HTMLElement | undefined => scopeHosts[scopeHosts.length - 1];

  // Match the rendered sheet's outer header/footer boxes, including their 16px margins.
  const headerHeight = options.headerShow ? 42 : 0;
  const footerHeight = options.footerShow ? 42 : 0;
  const pageHeight = 1122.5 - (pageMargins.top + pageMargins.bottom) * 96 / 25.4;
  const maxHeight = pageHeight - headerHeight - footerHeight;
  const firstPageMaxHeight = maxHeight
    + headerHeight - ((options.firstPageHeaderShow ?? options.headerShow) ? 42 : 0)
    + footerHeight - ((options.firstPageFooterShow ?? options.footerShow) ? 42 : 0)
    - Math.max(0, options.firstPageReservedHeight ?? 0);
  let firstPage = true;

  try {
    initialChunks.forEach((chunk) => {
      const trimmed = chunk.trim();
      if (!trimmed) return;

      const preprocessedChunk = preprocessMarkdownCaptions(trimmed);

      let tokens: any[] = [];
      try {
        tokens = wrapScopedRanges(marked.lexer(preprocessedChunk));
      } catch (e) {
        tokens = [];
      }

      if (!tokens || tokens.length === 0) {
        pages.push(trimmed);
        return;
      }

      let currentPageTokens: string[] = openScopes.map(css => buildScopeBeginMarker(css));
      let pageStartsWithContinuation = false;
      let pageHasContent = false;
      let pageMaxHeight = firstPage ? firstPageMaxHeight : maxHeight;
      rebuildScopeHosts();

      const flushPage = () => {
        if (!pageHasContent) return;
        // 页内没闭合的区间必须在本页补 end 标记，下一页再补 begin 标记：
        // 页数组是 markdown，边界只能靠注释跨页，HTML 侧不能有跨页状态。
        const closers = openScopes.map(() => SCOPE_END_MARKER);
        const pageMd = [...currentPageTokens, ...closers].join('\n\n').trim();
        if (pageMd) {
          if (pageStartsWithContinuation) options.onParagraphContinuation?.(pages.length);
          pages.push(pageMd);
        }
        currentPageTokens = openScopes.map(css => buildScopeBeginMarker(css));
        pageHasContent = false;
        rebuildScopeHosts();
        firstPage = false;
        pageMaxHeight = maxHeight;
      };

      const processToken = (token: any) => {
        if (token.type === 'space') return;
        if (token.type === 'sdcScope') {
          const scopeCss = token.css || '';
          const beginRaw = token.rawBegin ?? buildScopeBeginMarker(scopeCss);
          openScopes.push(scopeCss);
          currentPageTokens.push(beginRaw);
          if (scopeCss) {
            const host = document.createElement('section');
            host.setAttribute('data-sdc-scope', ensureScopeStyle(scopeCss));
            host.setAttribute('data-sdc-range', '');
            host.style.display = 'contents';
            host.appendChild(document.createElement('style'));
            (currentScopeHost() ?? measurer).appendChild(host);
            scopeHosts.push(host);
          }
          (token.children || []).forEach(processToken);
          currentPageTokens.push(token.rawEnd ?? SCOPE_END_MARKER);
          if (scopeCss) scopeHosts.pop();
          openScopes.pop();
          return;
        }
        if (!pageHasContent) pageStartsWithContinuation = !!token.paragraphContinuation;
        const isH1 = token.type === 'heading' && token.depth === 1;
        const isHeading = token.type === 'heading';
        const isImageParagraph = token.type === 'paragraph' && paragraphContainsImage(token);

        if (options.h1PageBreak && isH1 && pageHasContent) {
          flushPage();
        }

        if (isHeading && pageHasContent) {
          const remSpace = pageMaxHeight - measurer.scrollHeight;
          if (remSpace < 48) {
            flushPage();
          }
        }

        const tempContainer = document.createElement('template');
        const rawTokenHtml = marked.parse((token.paragraphPrefix || '') + (token.raw || '')) as string;
        tempContainer.innerHTML = postProcessRenderedHtml(rawTokenHtml, options.style, undefined, undefined, !!token.paragraphContinuation);
        if (token.type === 'code' && (isMermaidLang(token.lang) || isInfographicLang(token.lang))) {
          const isInfographic = isInfographicLang(token.lang);
          const mermaidElement = tempContainer.content.querySelector<HTMLElement>(isInfographic ? '.infographic' : '.mermaid');
          const source = mermaidElement?.textContent?.trim();
          const measuredHeight = source ? (isInfographic ? options.infographicHeights : options.mermaidHeights)?.[source] : undefined;
          if (mermaidElement && measuredHeight !== undefined && !mermaidElement.style.height) {
            const maxHeightLimit = mermaidElement.style.maxHeight ? parseFloat(mermaidElement.style.maxHeight) : 720;
            mermaidElement.style.height = `${Math.min(maxHeightLimit, Math.max(isInfographic ? 0 : 180, measuredHeight))}px`;
          }
        }
        const tokenNodes = Array.from(tempContainer.content.childNodes);
        const appendTarget = currentScopeHost() ?? measurer;
        appendTarget.append(...tokenNodes);

        const image = isImageParagraph
          ? tokenNodes.find((node) => node instanceof Element && node.querySelector('img')) as Element | undefined
          : undefined;
        const imageElement = image?.querySelector<HTMLImageElement>('img');
        const imageSource = imageElement?.getAttribute('src') || '';
        const dimensions = imageDimensions.get(imageSource);
        if (imageElement && dimensions) {
          imageElement.width = dimensions.width;
          imageElement.height = dimensions.height;
        }
        if (isImageParagraph && pageHasContent && !dimensions && (!imageElement?.complete || !imageElement.naturalWidth)) {
          tokenNodes.forEach((node) => node.remove());
          flushPage();
          (currentScopeHost() ?? measurer).append(...tokenNodes);
        }

        if (measurer.scrollHeight <= pageMaxHeight) {
          currentPageTokens.push(token.raw);
          pageHasContent = true;
          return;
        }

        tokenNodes.forEach(node => node.remove());

        if (token.type === 'paragraph' && !paragraphContainsImage(token)) {
          const splitRes = findDomParagraphSplit(token.text || token.raw || '', measurer, pageMaxHeight, !!token.paragraphContinuation, token.paragraphPrefix, currentScopeHost());
          if (splitRes) {
            currentPageTokens.push(splitRes.part1);
            pageHasContent = true;
            options.onParagraphSplit?.(pages.length, splitRes.closing, splitRes.opening);
            flushPage();
            processToken({ ...token, type: 'paragraph', text: splitRes.part2, raw: splitRes.part2, paragraphContinuation: true, paragraphPrefix: splitRes.opening });
            return;
          }
        } else if (token.type === 'list') {
          const splitRes = findDomListSplit(token, measurer, pageMaxHeight, currentScopeHost());
          if (splitRes) {
            currentPageTokens.push(splitRes.part1Md);
            pageHasContent = true;
            flushPage();
            const newToken = marked.lexer(splitRes.part2Md)[0] || { type: 'raw', raw: splitRes.part2Md };
            processToken(newToken);
            return;
          }
        } else if (token.type === 'table') {
          const splitRes = findDomTableSplit({ ...token, raw: token.tableRaw ?? token.raw }, measurer, pageMaxHeight, options.style, currentScopeHost());
          if (splitRes) {
            const captionOnLastPage = token.captionRaw && options.style?.tableCaptionConfig?.captionPosition === 'bottom';
            currentPageTokens.push(`${captionOnLastPage ? '' : token.captionRaw ?? ''}${splitRes.part1Md}`);
            pageHasContent = true;
            flushPage();
            const newToken = marked.lexer(splitRes.part2Md)[0] || { type: 'raw', raw: splitRes.part2Md };
            processToken(captionOnLastPage
              ? { ...newToken, raw: `${token.captionRaw}${splitRes.part2Md}`, tableRaw: splitRes.part2Md, captionRaw: token.captionRaw }
              : newToken);
            return;
          }
        } else if (token.type === 'code' && !isMermaidLang(token.lang) && !isInfographicLang(token.lang)) {
          const splitRes = findDomCodeSplit(token, measurer, pageMaxHeight, currentScopeHost());
          if (splitRes) {
            currentPageTokens.push(splitRes.part1Md);
            pageHasContent = true;
            flushPage();
            const newToken = marked.lexer(splitRes.part2Md)[0] || { type: 'raw', raw: splitRes.part2Md };
            processToken(newToken);
            return;
          }
        }

        if (!pageHasContent) {
          currentPageTokens.push(token.raw);
          pageHasContent = true;
          (currentScopeHost() ?? measurer).append(...tokenNodes);
          return;
        }

        flushPage();
        processToken(token);
      };

      for (let index = 0; index < tokens.length; index++) {
        const token = tokens[index];
        const nextIndex = tokens[index + 1]?.type === 'space' ? index + 2 : index + 1;
        if (token.type === 'html' && /^<!--\s*(?:table-)?caption:[\s\S]*?-->$/i.test(token.raw.trim()) && tokens[nextIndex]?.type === 'table') {
          const table = tokens[nextIndex];
          const captionRaw = `${token.raw.trimEnd()}\n`;
          index = nextIndex;
          processToken({ ...table, raw: `${captionRaw}${table.raw}`, tableRaw: table.raw, captionRaw });
        } else if (token.type === 'html' && /^<!--\s*caption:[\s\S]*?-->$/i.test(token.raw.trim())
          && tokens[nextIndex]?.type === 'code' && (isMermaidLang(tokens[nextIndex].lang) || isInfographicLang(tokens[nextIndex].lang))) {
          const diagram = tokens[nextIndex];
          index = nextIndex;
          processToken({ ...diagram, raw: `${token.raw}\n\n${diagram.raw}` });
        } else {
          processToken(token);
        }
      }
      flushPage();
      firstPage = false;
    });
  } finally {
    if (document.body.contains(measurer)) {
      document.body.removeChild(measurer);
    }
    measurerStyles.remove();
    scopeStyleMap.forEach(element => element.remove());
  }

  return pages.length > 0 ? pages : [markdownText];
}

/**
 * Extracts H1, H2, H3 headings from markdown to build Table of Contents items with calculated page numbers
 */
export interface TocHeading {
  id: string;
  text: string;
  level: number;
  contentPageIndex: number;
  segment?: 'before-toc' | 'after-toc';
}

export interface ManualTocSegments {
  hasMarker: boolean;
  beforeMarkdown: string;
  afterMarkdown: string;
  bodyMarkdown: string;
}

/** 查找顶层独立段落中的第一个 [TOC] 标记，忽略代码围栏、缩进代码和引用中的相同文本。 */
export function findManualTocMarker(markdown: string): { start: number; end: number } | null {
  let sourceOffset = 0;

  for (const token of marked.lexer(markdown)) {
    const raw = token.raw || '';
    if (token.type === 'paragraph' && /^\s*\[TOC\]\s*$/.test(raw)) {
      const leadingWhitespace = raw.length - raw.trimStart().length;
      const markerStart = sourceOffset + leadingWhitespace;
      const markerEnd = sourceOffset + raw.length - (raw.length - raw.trimEnd().length);
      return { start: markerStart, end: markerEnd };
    }
    sourceOffset += raw.length;
  }

  return null;
}

/** 提取第一个独立的 [TOC] 标记，并将标记移出正文供各导出链路共用。 */
export function splitManualTocMarkdown(markdown: string): ManualTocSegments {
  const normalizedMarkdown = markdown.replace(/\r\n?/g, '\n');
  const marker = findManualTocMarker(normalizedMarkdown);
  if (!marker) {
    return { hasMarker: false, beforeMarkdown: normalizedMarkdown, afterMarkdown: '', bodyMarkdown: normalizedMarkdown };
  }

  const beforeMarkdown = normalizedMarkdown.slice(0, marker.start).trimEnd();
  const afterMarkdown = normalizedMarkdown.slice(marker.end).trimStart();
  const bodyMarkdown = (beforeMarkdown + (afterMarkdown ? `\n\n${afterMarkdown}` : '')).trim();
  return { hasMarker: true, beforeMarkdown, afterMarkdown, bodyMarkdown };
}

/** 解析各级标题（不含页码）；页码需在目录页数确定后再统一赋值 */
export function extractTocHeadings(
  contentPages: string[],
  maxDepth: number = 3,
  headingNumbering: TocConfig['headingNumbering'] = 'none',
): TocHeading[] {
  const headings: TocHeading[] = [];
  let index = 1;
  const counters = [0, 0, 0, 0];

  contentPages.forEach((pageMd, contentPageIndex) => {
    let tokens: any[] = [];
    try {
      tokens = marked.lexer(pageMd);
    } catch (e) {
      tokens = [];
    }

    tokens.forEach((token) => {
      if (token.type === 'heading' && token.depth <= maxDepth) {
        headings.push({
          id: `heading-${index++}`,
          text: getHeadingText(token.text, token.depth, counters, headingNumbering),
          level: token.depth,
          contentPageIndex,
        });
      }
    });
  });

  return headings;
}

/** 手动目录模式：按目录前后分别提取标题，并可选控制前置标题是否参与编号。 */
export function extractManualTocHeadings(
  beforePages: string[],
  afterPages: string[],
  maxDepth: number = 3,
  headingNumbering: TocConfig['headingNumbering'] = 'none',
  includeHeadingsBeforeToc: boolean = false,
  numberHeadingsBeforeToc: boolean = false,
): TocHeading[] {
  const counters = [0, 0, 0, 0];
  const headings: TocHeading[] = [];
  let anchorIndex = 0;

  const addSegment = (pages: string[], segment: 'before-toc' | 'after-toc') => {
    const includeSegment = segment === 'after-toc' || includeHeadingsBeforeToc;

    pages.forEach((pageMd, pageIndex) => {
      let tokens: any[] = [];
      try {
        tokens = marked.lexer(pageMd);
      } catch {
        tokens = [];
      }

      tokens.forEach((token) => {
        if (token.type !== 'heading' || token.depth > maxDepth) return;
        // 锚点编号覆盖目录前后全部标题，未收录的目录前标题也要占位，保证 id 与正文渲染一致。
        const id = `heading-${++anchorIndex}`;
        if (!includeSegment) return;
        const shouldNumber = segment === 'after-toc' || numberHeadingsBeforeToc;
        headings.push({
          id,
          text: shouldNumber
            ? getHeadingText(token.text, token.depth, counters, headingNumbering)
            : token.text,
          level: token.depth,
          contentPageIndex: segment === 'before-toc' ? pageIndex : beforePages.length + pageIndex,
          segment,
        });
      });
    });
  };

  addSegment(beforePages, 'before-toc');
  if (!numberHeadingsBeforeToc) counters.fill(0);
  addSegment(afterPages, 'after-toc');
  return headings;
}

export interface TocPaginationOptions {
  toc: TocConfig;
  style: StyleConfig;
  headerShow?: boolean;
  footerShow?: boolean;
  fontFamily?: string;
  coverPageCount?: number;
  contentPageCount?: number;
  /** 页面上下边距（mm），缺省按 20mm 计算，需与正文分页保持同一口径 */
  pageMargins?: { top?: number; right?: number; bottom?: number; left?: number };
}

/** 依据正文起始页码为标题项回填页码 */
export function assignTocPageNumbers(headings: TocHeading[], firstContentPageNum: number, options?: {
  beforeContentPageCount?: number;
  tocPageCount?: number;
  resetPageNumberAfterToc?: boolean;
}): TocItem[] {
  const beforeCount = options?.beforeContentPageCount ?? 0;
  const tocCount = options?.tocPageCount ?? 0;
  const resetAfterToc = options?.resetPageNumberAfterToc === true;
  // firstContentPageNum 已包含目录页数；手动目录模式下正文可能位于目录之前，需回退到封面之后的第一页。
  const contentBasePageNum = firstContentPageNum - tocCount;

  return headings.map((heading) => {
    let pageNumber: number;
    if (heading.segment === 'before-toc') {
      pageNumber = contentBasePageNum + heading.contentPageIndex;
    } else if (heading.segment === 'after-toc') {
      const afterIndex = heading.contentPageIndex - beforeCount;
      pageNumber = resetAfterToc
        ? 1 + afterIndex
        : firstContentPageNum + heading.contentPageIndex;
    } else {
      pageNumber = firstContentPageNum + heading.contentPageIndex;
    }

    return {
      id: heading.id,
      text: heading.text,
      level: heading.level,
      pageNumber,
    };
  });
}

function escapeHtmlText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** 渲染目录项所需的最小字段集合 */
export interface TocRenderableItem {
  id: string;
  text: string;
  level: number;
}

/** 目录页标题 HTML（与预览/导出使用同一套字号、行高与盒模型） */
export function buildTocTitleHtml(toc: TocConfig, className: string = 'doc-toc-title', suffixHtml: string = ''): string {
  const titleStyle = styleObjectToCss(getTocTitleStyleObject(toc));
  return `<h2 class="${className}" style="${titleStyle}">${escapeHtmlText(toc.title || '目 录')}${suffixHtml}</h2>`;
}

export function buildTocPageIndicator(chunkIdx: number, totalChunks: number): string {
  if (totalChunks <= 1) return '';
  return `<span style="font-size:12px;font-weight:400;color:#64748b;margin-left:8px;">(${chunkIdx + 1}/${totalChunks})</span>`;
}

/** 单个目录项 HTML（与预览/导出使用同一套行样式） */
export function buildTocItemHtml(
  item: TocRenderableItem,
  toc: TocConfig,
  pageNumberText: string,
  options: { href?: string; className?: string } = {},
): string {
  const rowCss = styleObjectToCss({ ...getTocRowStyleObject(), ...getTocLevelStyleObject(item.level, toc) });
  const textCss = styleObjectToCss(getTocTextStyleObject());
  const className = options.className ? ` class="${options.className}"` : '';
  const openTag = options.href ? `<a href="${options.href}"${className} style="${rowCss}">` : `<div${className} style="${rowCss}">`;
  const closeTag = options.href ? '</a>' : '</div>';
  const leaderHtml = toc.leaderStyle !== 'none'
    ? `<span style="${styleObjectToCss(getTocLeaderStyleObject(toc.leaderStyle))}"></span>`
    : '';
  const pageNumberHtml = toc.showPageNumbers
    ? `<span style="${styleObjectToCss(getTocPageNumberStyleObject())}">${escapeHtmlText(pageNumberText)}</span>`
    : '';
  return `${openTag}<span style="${textCss}">${escapeHtmlText(item.text)}</span>${leaderHtml}${pageNumberHtml}${closeTag}`;
}

/**
 * 依据真实渲染高度把目录项切分为多页。
 * 目录项高度受标题长度、级别字号与段间距影响，固定条数（TOC_ITEMS_PER_PAGE）会
 * 造成长标题溢出被裁切、短标题提前分页，因此这里沿用正文分页的离屏测量思路。
 */
export function paginateTocItemsByDom<T extends TocRenderableItem>(items: T[], options: TocPaginationOptions): T[][] {
  if (!items || items.length === 0) return [[]];
  if (typeof document === 'undefined') return getTocChunks(items);

  const { toc, style } = options;
  const measurer = document.createElement('div');
  measurer.className = 'toc-pagination-measurer';
  measurer.style.cssText = [
    'position:absolute',
    'left:-9999px',
    'top:-9999px',
    'visibility:hidden',
    'pointer-events:none',
    'box-sizing:border-box',
    'display:flex',
    'flex-direction:column',
    `width:${TOC_CONTENT_WIDTH_MM}mm`,
    `font-family:${options.fontFamily || 'sans-serif'}`,
    `font-size:${style.fontSize || 14}px`,
    `line-height:${style.lineHeight || 1.6}`,
    `color:${style.textColor || '#0f172a'}`,
  ].join(';');

  const headerHeight = options.headerShow ? 42 : 0;
  const footerHeight = options.footerShow ? 42 : 0;
  const renderingTolerance = 8;
  // 目录页正文区高度：A4 高 - 上下页边距 - 页眉页脚 - 容器 py-4(上下各 16px)
  // 边距必须跟随主题设置，否则自定义页边距时长目录会溢出裁切。
  const marginTop = options.pageMargins?.top ?? 20;
  const marginBottom = options.pageMargins?.bottom ?? 20;
  const verticalMarginPx = (marginTop + marginBottom) * 96 / 25.4;
  const availableHeight = 1122.5 - verticalMarginPx - headerHeight - footerHeight - renderingTolerance - 32;

  const measurerStyles = document.createElement('style');
  measurerStyles.textContent = getTocTitleCss('.toc-pagination-measurer .doc-toc-title', toc, style);
  document.head.appendChild(measurerStyles);
  document.body.appendChild(measurer);

  try {
    const paginate = (tocPageCount: number): T[][] => {
      const chunks: T[][] = [];
      let current: T[] = [];
      let pageIndex = 0;
      const firstContentPageNum = (options.coverPageCount ?? 0) + tocPageCount + 1;
      const lastContentPageNum = firstContentPageNum + Math.max(0, (options.contentPageCount ?? items.length) - 1);
      const pageNumberText = String(lastContentPageNum);

      const renderPageBase = () => {
        measurer.innerHTML = pageIndex === 0 || toc.titleOnEveryPage
          ? buildTocTitleHtml(toc, 'doc-toc-title', toc.titleOnEveryPage ? buildTocPageIndicator(pageIndex, tocPageCount) : '')
          : '';
      };
      renderPageBase();

      items.forEach((item) => {
        measurer.insertAdjacentHTML('beforeend', buildTocItemHtml(item, toc, pageNumberText));
        if (measurer.scrollHeight > availableHeight && current.length > 0) {
          if (measurer.lastElementChild) measurer.removeChild(measurer.lastElementChild);
          chunks.push(current);
          current = [];
          pageIndex += 1;
          renderPageBase();
          measurer.insertAdjacentHTML('beforeend', buildTocItemHtml(item, toc, pageNumberText));
        }
        current.push(item);
      });

      if (current.length > 0) chunks.push(current);
      return chunks.length > 0 ? chunks : [[]];
    };

    let expectedPageCount = 1;
    for (let attempt = 0; attempt <= items.length; attempt += 1) {
      const chunks = paginate(expectedPageCount);
      if (chunks.length === expectedPageCount) return chunks;
      expectedPageCount = chunks.length;
    }
    return paginate(expectedPageCount);
  } finally {
    if (document.body.contains(measurer)) document.body.removeChild(measurer);
    measurerStyles.remove();
  }
}

/**
 * Extracts H1, H2, H3 headings from markdown to build Table of Contents items with calculated page numbers
 */
export function parseTableOfContents(
  markdown: string,
  maxDepth: number = 3,
  cover?: Partial<CoverConfig>,
  tocShow: boolean = true,
  h1PageBreak: boolean = false,
  paginatedContent?: string[],
  headingNumbering: TocConfig['headingNumbering'] = 'none',
  tocPageCountOverride?: number
): TocItem[] {
  const showCover = cover?.showCover !== false;
  const showToc = tocShow !== false;

  const contentPages = paginatedContent || splitContentByPages(markdown, h1PageBreak);

  // Compute total TOC pages if TOC is shown. When the caller already measured the real
  // (adaptive) TOC page count, use it so content page numbers stay in sync.
  let tocPagesCount = 0;
  if (showToc) {
    if (typeof tocPageCountOverride === 'number' && Number.isFinite(tocPageCountOverride)) {
      tocPagesCount = Math.max(1, Math.trunc(tocPageCountOverride));
    } else {
      let totalHeadingsCount = 0;
      contentPages.forEach((pageMd) => {
        let tokens: any[] = [];
        try { tokens = marked.lexer(pageMd); } catch (e) { tokens = []; }
        tokens.forEach((token) => {
          if (token.type === 'heading' && token.depth <= maxDepth) {
            totalHeadingsCount++;
          }
        });
      });
      tocPagesCount = Math.max(1, Math.ceil(totalHeadingsCount / TOC_ITEMS_PER_PAGE));
    }
  }

  const firstContentPageNum = (showCover ? 1 : 0) + (showToc ? tocPagesCount : 0) + 1;

  return extractTocHeadings(contentPages, maxDepth, headingNumbering).map((heading) => ({
    id: heading.id,
    text: heading.text,
    level: heading.level,
    pageNumber: firstContentPageNum + heading.contentPageIndex,
  }));
}

/**
 * Splits markdown content by explicit pagebreak tags, level 1 headings (if enabled), and automatically when content overflows A4 printable height
 */
export function splitContentByPages(markdown: string, h1PageBreak: boolean = false, paginationMode: 'auto' | 'manual' = 'auto'): string[] {
  const contentToSplit = markdown.trim();
  if (!contentToSplit) return [''];

  const initialChunks = splitExplicitPages(contentToSplit);
  if (paginationMode === 'manual') return initialChunks;

  const pages: string[] = [];
  // Target printable capacity for A4 body area (~37.5 standard text line height units, perfectly matching A4 ~910px usable content height)
  const MAX_PAGE_UNITS = 37.5;

  const estimateTokenUnits = (token: any): number => {
    if (!token) return 1;
    if (token.type === 'heading') {
      return token.depth === 1 ? 2.2 : token.depth === 2 ? 1.6 : token.depth === 3 ? 1.3 : 1.1;
    }
    if (token.type === 'paragraph') {
      const text = token.text || token.raw || '';
      const effLen = getEffectiveCharLength(text);
      const textLines = Math.max(1, Math.ceil(effLen / 41));
      return textLines * 1.0 + 0.2;
    }
    if (token.type === 'code') {
      if (isMermaidLang(token.lang)) {
        const options = parseMermaidFenceOptions(token.lang);
        if (options?.height) {
          const numH = parseFloat(String(options.height));
          if (Number.isFinite(numH) && numH > 0) {
            return Math.min(30, Math.max(6, numH / 24));
          }
        }
        return 12.0;
      }
      const text = token.text || token.raw || '';
      const lines = text.split('\n').length;
      return lines * 0.77 + 0.8;
    }
    if (token.type === 'table') {
      const rowCount = (token.rows || []).length + 1;
      return rowCount * 1.05 + 0.5;
    }
    if (token.type === 'list') {
      const items = token.items || [];
      let totalLines = 0;
      items.forEach((item: any) => {
        const itemText = item.text || item.raw || '';
        totalLines += Math.max(1, Math.ceil(getEffectiveCharLength(itemText) / 38));
      });
      return totalLines * 0.9 + 0.3;
    }
    if (token.type === 'blockquote') {
      const text = token.text || token.raw || '';
      const textLines = Math.max(1, Math.ceil(getEffectiveCharLength(text) / 38));
      return textLines * 1.0 + 0.4;
    }
    if (token.type === 'space' || token.type === 'hr') {
      return 0.4;
    }
    if (token.type === 'mathBlock') {
      // 独立公式块：按 LaTeX 换行数估算行数
      const formulaLines = Math.max(1, String(token.text || '').split('\\\\').length);
      return formulaLines * 1.1 + 1.4;
    }
    if (token.type === 'image') {
      return 12.0;
    }
    return 1.0;
  };

  // Helper to split a long paragraph text across page boundaries
  const splitParagraph = (text: string, availUnits: number) => {
    const targetEffChars = Math.floor((availUnits - 0.2) * 41);
    if (targetEffChars < 10 || text.length < 10) {
      return null;
    }

    let currentEff = 0;
    let targetIdx = text.length - 1;
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      const charEff = ((code >= 0x4e00 && code <= 0x9fff) || (code >= 0x3000 && code <= 0x303f) || (code >= 0xff00 && code <= 0xffef)) ? 1.0 : 0.52;
      currentEff += charEff;
      if (currentEff >= targetEffChars) {
        targetIdx = i;
        break;
      }
    }

    if (targetIdx <= 5 || targetIdx >= text.length - 5) {
      return null;
    }

    let splitIdx = -1;
    // 1. Search backwards from targetIdx for sentence end (。, ！, ？, \n)
    for (let i = targetIdx; i >= Math.max(5, targetIdx - 35); i--) {
      if (['。', '！', '？', '\n'].includes(text[i])) {
        splitIdx = i + 1;
        break;
      }
    }

    // 2. Search backwards for clause end (，, ；, 、, ;, ,, ., ' ')
    if (splitIdx === -1) {
      for (let i = targetIdx; i >= Math.max(5, targetIdx - 25); i--) {
        if (['，', '；', '、', ',', ';', '.', ' '].includes(text[i])) {
          splitIdx = i + 1;
          break;
        }
      }
    }

    // 3. Fallback: split right at targetIdx if no punctuation found
    if (splitIdx === -1) {
      splitIdx = targetIdx;
    }

    // 公式不能被拆到两页：切点落在 $...$ 内部时前移到公式之前，让公式整体进入下一页
    const mathRange = getMathRanges(text).find((range) => splitIdx > range.start && splitIdx < range.end);
    if (mathRange) {
      if (mathRange.start <= 5) return null;
      splitIdx = mathRange.start;
    }

    const firstText = text.slice(0, splitIdx).trim();
    const secondText = text.slice(splitIdx).trim();

    if (!firstText || !secondText) return null;

    return {
      firstRaw: firstText,
      secondRaw: secondText,
    };
  };

  // Helper to split a long table token
  const splitTable = (token: any, availUnits: number) => {
    const rows = token.rows || [];
    if (rows.length <= 1) return null;

    const fitRowsCount = Math.floor((availUnits - 0.5) / 1.05) - 1;
    if (fitRowsCount < 1 || fitRowsCount >= rows.length) return null;

    const firstTableRaw = buildTableMd(token, 0, fitRowsCount);
    const secondTableRaw = buildTableMd(token, fitRowsCount);

    return {
      firstRaw: firstTableRaw,
      secondRaw: secondTableRaw,
    };
  };

  // Helper to split a code block token
  const splitCode = (token: any, availUnits: number) => {
    const codeText = token.text || token.raw || '';
    const lines = codeText.split('\n');
    if (lines.length <= 2) return null;

    const fitLinesCount = Math.floor((availUnits - 0.8) / 0.77);
    if (fitLinesCount < 1 || fitLinesCount >= lines.length) return null;

    const firstLines = lines.slice(0, fitLinesCount);
    const secondLines = lines.slice(fitLinesCount);

    const lang = token.lang || '';
    const firstRaw = `\`\`\`${lang}\n${firstLines.join('\n')}\n\`\`\``;
    const secondRaw = `\`\`\`${lang}\n${secondLines.join('\n')}\n\`\`\``;

    return {
      firstRaw,
      secondRaw,
    };
  };

  // Helper to split a list token
  const splitList = (token: any, availUnits: number) => {
    const items = token.items || [];
    if (items.length <= 1) return null;

    let fitCount = 0;
    let unitsUsed = 0.3;

    for (let i = 0; i < items.length; i++) {
      const itemText = items[i].text || items[i].raw || '';
      const itemUnits = Math.max(1, Math.ceil(getEffectiveCharLength(itemText) / 38)) * 0.9;
      if (unitsUsed + itemUnits <= availUnits) {
        unitsUsed += itemUnits;
        fitCount++;
      } else {
        break;
      }
    }

    if (fitCount < 1 || fitCount >= items.length) return null;

    const part1Items = items.slice(0, fitCount);
    const part2Items = items.slice(fitCount);

    return {
      firstRaw: buildListMd(part1Items, token.ordered, Number(token.start) || 1),
      secondRaw: buildListMd(part2Items, token.ordered, (Number(token.start) || 1) + fitCount),
    };
  };

  initialChunks.forEach((chunk) => {
    const trimmed = chunk.trim();
    if (!trimmed) return;

    let tokens: any[] = [];
    try {
      tokens = marked.lexer(trimmed);
    } catch (e) {
      tokens = [];
    }

    if (!tokens || tokens.length === 0) {
      pages.push(trimmed);
      return;
    }

    let currentPageTokens: string[] = [];
    let currentUnits = 0;

    const flushPage = () => {
      if (currentPageTokens.length > 0) {
        const pageMd = currentPageTokens.join('\n\n').trim();
        if (pageMd) {
          pages.push(pageMd);
        }
        currentPageTokens = [];
        currentUnits = 0;
      }
    };

    const processToken = (token: any) => {
      const isH1 = token.type === 'heading' && token.depth === 1;
      const isHeading = token.type === 'heading';
      const tokenUnits = estimateTokenUnits(token);

      // Level 1 heading forced page break option
      if (h1PageBreak && isH1 && currentPageTokens.length > 0) {
        flushPage();
      }

      // Heading orphan prevention: Only flush if remaining space is less than heading + 1 line (1.0 unit)
      const remainingBeforeHeading = MAX_PAGE_UNITS - currentUnits;
      if (isHeading && currentPageTokens.length > 0 && remainingBeforeHeading < tokenUnits + 1.0) {
        flushPage();
      }

      // Check if current token fits on current page
      if (currentUnits + tokenUnits <= MAX_PAGE_UNITS) {
        currentPageTokens.push(token.raw);
        currentUnits += tokenUnits;
        return;
      }

      // Overflow handling: try smart splitting
      const availUnits = MAX_PAGE_UNITS - currentUnits;

      if (token.type === 'paragraph' && !paragraphContainsImage(token)) {
        const splitRes = splitParagraph(token.text || token.raw || '', availUnits);
        if (splitRes) {
          currentPageTokens.push(splitRes.firstRaw);
          flushPage();
          marked.lexer(splitRes.secondRaw).forEach(processToken);
          return;
        }
      } else if (token.type === 'table') {
        const splitRes = splitTable(token, availUnits);
        if (splitRes) {
          currentPageTokens.push(splitRes.firstRaw);
          flushPage();
          marked.lexer(splitRes.secondRaw).forEach(processToken);
          return;
        }
      } else if (token.type === 'code' && !isMermaidLang(token.lang) && !isInfographicLang(token.lang)) {
        const splitRes = splitCode(token, availUnits);
        if (splitRes) {
          currentPageTokens.push(splitRes.firstRaw);
          flushPage();
          marked.lexer(splitRes.secondRaw).forEach(processToken);
          return;
        }
      } else if (token.type === 'list') {
        const splitRes = splitList(token, availUnits);
        if (splitRes) {
          currentPageTokens.push(splitRes.firstRaw);
          flushPage();
          marked.lexer(splitRes.secondRaw).forEach(processToken);
          return;
        }
      }

      // Default overflow behavior if block cannot be split or availUnits is too small:
      // Flush current page and start a new page with the full block
      if (currentPageTokens.length > 0) {
        flushPage();
        processToken(token);
        return;
      }
      currentPageTokens.push(token.raw);
      currentUnits = tokenUnits;
    };

    tokens.forEach(processToken);

    flushPage();
  });

  return pages.length > 0 ? pages : [contentToSplit];
}

/**
 * Preprocesses markdown text to detect table captions and inject markers before table HTML
 */
export function preprocessMarkdownCaptions(markdownText: string): string {
  return markdownText || '';
}

function escapeHtmlAttr(str: string): string {
  return str.replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Post-processes rendered HTML to wrap images in figure tags with border styles and captions,
 * and format table captions according to StyleConfig settings.
 */
export function postProcessRenderedHtml(
  html: string,
  style?: StyleConfig,
  counters: { imgCount: number; tableCount: number } = { imgCount: 0, tableCount: 0 },
  mermaidConfigInput?: MermaidConfig,
  paragraphContinuation: boolean = false
): string {
  if (!html) return '';
  // 区间注释必须先展开成 section + style，再交给 sanitize 重新发作用域
  html = expandScopeMarkers(html);
  html = sanitizeDocumentHtml(html);
  const blocks = new Map<string, string>();
  const container = document.createElement('div');
  container.innerHTML = html;
  if (paragraphContinuation) {
    const firstElement = container.firstElementChild;
    const continuationParagraph = firstElement?.tagName === 'P'
      ? firstElement
      : firstElement?.matches('section[data-sdc-range]')
        ? firstElement.querySelector('p')
        : null;
    continuationParagraph?.classList.add('p-continuation');
  }
  container.querySelectorAll<HTMLElement>('section[data-sdc-html]').forEach(section => {
    if (section.parentElement?.closest('section[data-sdc-html]')) return;
    section.querySelectorAll<HTMLImageElement>('img[src]').forEach(image => {
      image.setAttribute('src', resolveImageSrc(image.getAttribute('src') || ''));
    });
    const placeholder = `sdc-html-${crypto.randomUUID()}`;
    blocks.set(placeholder, section.outerHTML);
    section.replaceWith(document.createComment(placeholder));
  });
  html = container.innerHTML;

  const docMermaid = getMermaidConfig(mermaidConfigInput || style?.mermaid);

  const mermaidProcessed = html.replace(
    /<pre><code([^>]*?class=["'][^"']*language-mermaid[^"']*["'][^>]*)>([\s\S]*?)<\/code><\/pre>/gi,
    (_match, attrs, codeContent) => {
      let options: MermaidFenceOptions | null = null;
      const dataOptMatch = attrs.match(/data-mermaid-options=["']([^"']*)["']/i);
      if (dataOptMatch) {
        try {
          const decoded = dataOptMatch[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&');
          options = JSON.parse(decoded);
        } catch {
          options = parseMermaidFenceOptions(dataOptMatch[1]);
        }
      }
      if (!options) {
        options = parseMermaidFenceOptions(attrs);
      }

      const resolvedTheme = resolveMermaidTheme(options?.theme, docMermaid.theme);

      const dataAttrs = ['class="mermaid"'];
      if (resolvedTheme && resolvedTheme !== 'neutral') {
        dataAttrs.push(`data-theme="${escapeHtmlAttr(resolvedTheme)}"`);
      } else if (options?.theme) {
        dataAttrs.push(`data-theme="${escapeHtmlAttr(resolvedTheme)}"`);
      }

      if (resolvedTheme === 'custom') {
        const customColors = docMermaid.customColors || DEFAULT_MERMAID_CUSTOM_COLORS;
        dataAttrs.push(`data-mermaid-custom-colors="${escapeHtmlAttr(JSON.stringify(customColors))}"`);
      }

      if (options?.align) dataAttrs.push(`data-align="${escapeHtmlAttr(options.align)}"`);
      if (options?.width) dataAttrs.push(`data-width="${escapeHtmlAttr(String(options.width))}"`);
      if (options?.height) dataAttrs.push(`data-height="${escapeHtmlAttr(String(options.height))}"`);

      const inlineStyles: string[] = [];
      if (options?.align === 'left') {
        inlineStyles.push('justify-content: flex-start', 'text-align: left');
      } else if (options?.align === 'right') {
        inlineStyles.push('justify-content: flex-end', 'text-align: right');
      } else if (options?.align === 'center') {
        inlineStyles.push('justify-content: center', 'text-align: center');
      }

      if (options?.width) {
        const w = /^\d+$/.test(String(options.width)) ? `${options.width}px` : String(options.width);
        inlineStyles.push(`max-width: ${w}`, 'width: 100%');
        if (options.align === 'left') inlineStyles.push('margin-left: 0', 'margin-right: auto');
        else if (options.align === 'right') inlineStyles.push('margin-left: auto', 'margin-right: 0');
        else inlineStyles.push('margin-left: auto', 'margin-right: auto');
      }

      if (options?.height && options.height !== 'auto') {
        const h = /^\d+$/.test(String(options.height)) ? `${options.height}px` : String(options.height);
        inlineStyles.push(`height: ${h}`, `max-height: ${h}`, 'min-height: 0');
      }

      if (inlineStyles.length > 0) {
        dataAttrs.push(`style="${escapeHtmlAttr(inlineStyles.join('; '))};"`);
      }

      return `<div ${dataAttrs.join(' ')}>${codeContent}</div>`;
    }
  );

  const imgConfig: ImageStyleConfig = {
    borderStyle: style?.imageConfig?.borderStyle || 'subtle',
    borderColor: style?.imageConfig?.borderColor || '#cbd5e1',
    showCaption: style?.imageConfig?.showCaption !== false,
    autoNumber: style?.imageConfig?.autoNumber !== false,
    numberPrefix: style?.imageConfig?.numberPrefix ?? '图 ',
    captionAlign: style?.imageConfig?.captionAlign || 'center',
  };

  const tblConfig: TableCaptionConfig = {
    showCaption: style?.tableCaptionConfig?.showCaption !== false,
    autoNumber: style?.tableCaptionConfig?.autoNumber !== false,
    numberPrefix: style?.tableCaptionConfig?.numberPrefix ?? '表 ',
    captionPosition: style?.tableCaptionConfig?.captionPosition || 'top',
    captionAlign: style?.tableCaptionConfig?.captionAlign || 'center',
  };

  // Number both kinds of figures in source order.
  let processed = mermaidProcessed.replace(
    /<!--\s*caption:\s*((?:(?!-->)[\s\S])*)\s*-->\s*(<div\s+class="(?:mermaid|infographic)"[^>]*>[\s\S]*?<\/div>)|<img\s+([^>]*?)src=["']([^"']+)["']([^>]*?)\/?>\s*(?:\{([^{}]*)\})?/gi,
    (match, mermaidCaptionRaw, diagramHtml, p1, rawSrc, p2, dimensionAttributes) => {
    if (diagramHtml) {
      if (!imgConfig.showCaption) return diagramHtml;
      const caption = mermaidCaptionRaw.replace(/^(?:图|表|Figure|Table)\s*\d*[:：]?\s*/i, '').trim();
      if (!caption) return diagramHtml;
      const captionText = imgConfig.autoNumber
        ? `${imgConfig.numberPrefix}${++counters.imgCount}: ${caption}`
        : caption;
      const figureClass = diagramHtml.startsWith('<div class="infographic"') ? 'doc-infographic-figure' : 'doc-mermaid-figure';
      return `<figure class="${figureClass}">${diagramHtml}<figcaption class="doc-image-caption" style="text-align: ${imgConfig.captionAlign};">${escapeHtmlText(captionText)}</figcaption></figure>`;
    }
    const combinedAttrs = `${p1} ${p2}`;

    const altMatch = combinedAttrs.match(/alt=["']([^"']*)["']/i);
    const rawAlt = altMatch ? altMatch[1] : '';

    const titleMatch = combinedAttrs.match(/title=["']([^"']*)["']/i);
    const title = titleMatch ? titleMatch[1] : '';

    const resolvedSrc = resolveImageSrc(rawSrc);

    const captionRaw = (rawAlt && rawAlt !== 'alt' && !rawAlt.startsWith('http')) ? rawAlt : title;

    let captionHtml = '';
    if (imgConfig.showCaption && captionRaw) {
      let cleanCaption = captionRaw.replace(/^(?:图|表|Figure|Table)\s*\d*[:：]?\s*/i, '').trim();

      if (imgConfig.autoNumber) {
        counters.imgCount++;
        cleanCaption = `${imgConfig.numberPrefix}${counters.imgCount}: ${cleanCaption}`;
      }

      captionHtml = `<figcaption class="doc-image-caption" style="text-align: ${imgConfig.captionAlign}; width: 100%;">${cleanCaption}</figcaption>`;
    }

    const borderClass = `doc-img-border-${imgConfig.borderStyle}`;
    // .doc-image-figure 是 flex 列容器，仅靠 text-align 无法移动图片本体，必须同时给出交叉轴对齐方式
    const dimensions = parseImageDimensions(dimensionAttributes);
    const imageAlign = dimensions?.align || imgConfig.captionAlign;
    const captionFlexAlign = imageAlign === 'left'
      ? 'flex-start'
      : imageAlign === 'right'
      ? 'flex-end'
      : 'center';
    const dimensionStyle = dimensions
      ? `${dimensions.width ? `width: ${dimensions.width}px; ` : 'width: auto; '}${dimensions.height ? `height: ${dimensions.height}px; ` : 'height: auto; '}`
      : 'height: auto; ';
    const alignmentStyle = dimensions?.align ? 'margin-left: 0; margin-right: 0; ' : '';
    const unparsedSuffix = dimensionAttributes && !dimensions ? `{${dimensionAttributes}}` : '';

    return `<figure class="doc-image-figure" style="align-items: ${captionFlexAlign}; text-align: ${imgConfig.captionAlign}; margin: 1.2em auto;">
      <img src="${resolvedSrc}" alt="${rawAlt || 'Image'}" class="doc-image ${borderClass}" style="max-width: 100%; ${dimensionStyle}${alignmentStyle}display: inline-block;" />
      ${captionHtml}
    </figure>${unparsedSuffix}`;
    }
  );

  // 2. Process Tables and Table Captions
  // `escapeCaption` 区分题注来源：注释/钩子里的题注是原始文本，必须转义；
  // 从 <p> 文本提取的题注已被 marked 转义，再转义会导致 &amp; 二次转义。
  const handleTableCaption = (captionRaw: string, tableHtml: string, escapeCaption: boolean) => {
    if (!tblConfig.showCaption || !captionRaw) {
      return tableHtml;
    }

    const safeCaption = escapeCaption ? escapeHtmlText(captionRaw) : captionRaw;
    let cleanCaption = safeCaption.replace(/^(?:图|表|Figure|Table)\s*\d*[:：]?\s*/i, '').trim();
    if (tblConfig.autoNumber) {
      counters.tableCount++;
      cleanCaption = `${tblConfig.numberPrefix}${counters.tableCount}: ${cleanCaption}`;
    }

    const captionElement = `<div class="doc-table-caption" style="text-align: ${tblConfig.captionAlign};">${cleanCaption}</div>`;

    if (tblConfig.captionPosition === 'top') {
      return `<div class="doc-table-wrapper" style="margin: 1.2em 0;">${captionElement}${tableHtml}</div>`;
    } else {
      return `<div class="doc-table-wrapper" style="margin: 1.2em 0;">${tableHtml}${captionElement}</div>`;
    }
  };

  // 2a. Match comment captions: <!-- caption: XXX --> or <!-- table-caption: XXX --> (with optional <p> or newlines) before <table>
  processed = processed.replace(
    /(?:<p>\s*)?<!--\s*(?:table-)?caption:\s*([\s\S]*?)\s*-->(?:\s*<\/p>)?\s*(<table[\s\S]*?<\/table>)/gi,
    (_, captionRaw, tableHtml) => handleTableCaption(captionRaw, tableHtml, true)
  );

  // 2b. Match text captions: <p>表 1: XXX</p> or <p>[表 1: XXX]</p> or <p>Table 1: XXX</p> before <table>
  processed = processed.replace(
    /<p>\s*(?:\[)?(?:Table|表)\s*\d*[:：]?\s*(.*?)(?:\])?\s*<\/p>\s*(<table[\s\S]*?<\/table>)/gi,
    (_, captionRaw, tableHtml) => handleTableCaption(captionRaw, tableHtml, false)
  );

  // 2c. Match hook tags if present
  processed = processed.replace(
    /<div\s+class=["']doc-table-caption-hook["']\s+data-caption=["']([^"']*)["']><\/div>\s*(<table[\s\S]*?<\/table>)/gi,
    (_, captionRaw, tableHtml) => handleTableCaption(captionRaw, tableHtml, true)
  );

  blocks.forEach((block, placeholder) => {
    processed = processed.replace(`<!--${placeholder}-->`, () => block);
  });
  return processed;
}
