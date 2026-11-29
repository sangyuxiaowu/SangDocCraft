import {
  Document,
  Packer,
  Paragraph,
  TextRun,
  Table,
  TableRow,
  TableCell,
  HeadingLevel,
  Header,
  Footer,
  PageNumber,
  AlignmentType,
  BorderStyle,
  WidthType,
  ShadingType,
  PageBreak,
  SectionType,
  SimpleField,
  TableOfContents,
  ImageRun,
} from 'docx';
import { marked } from 'marked';
import hljs from 'highlight.js/lib/common';
import { DocumentMeta, DocumentTheme } from '../types';
import { getHeadingText, getTocLevelStyles, getTocTitleFont } from './documentStructure';
import { fetchImageBinary } from './tauriHelper';
import { getCoverTemplate } from '../themes/themeRegistry';
import { isMermaidLang, parseMermaidFenceOptions, resolveMermaidTheme, renderMermaidPng, getMermaidConfig } from './mermaidRenderer';
import { isInfographicLang, parseInfographicFenceOptions, renderInfographicImage } from './infographicRenderer';
import { registerMathExtensions, renderMathPng } from './mathRenderer';
import { splitExplicitPages } from './pageBreaks';
import { extractImageDimensionSuffix } from './imageDimensions';
import { resolveCoverList, resolveDynamicText } from './dynamicFields';
import { splitManualTocMarkdown } from './markdownParser';
import { flattenScopedRanges, mergeScopeDocxStyles, parseScopeDocxStyle, wrapScopedRanges, type ScopeDocxStyle } from './scopedRanges';

// 公式需要先注册 marked 扩展，才能在此链路中拿到 mathInline / mathBlock token
registerMathExtensions();

/**
 * Converts Hex color string (#RRGGBB) to pure Hex string without '#'
 */
function cleanHex(hex: string): string {
  if (!hex) return '000000';
  return hex.replace('#', '').trim();
}

class StyledStyleRefField extends SimpleField {
  constructor(level: number, cachedText: string, font: { ascii: string; hAnsi: string; eastAsia: string }, color: string) {
    super(`STYLEREF ${level} \\* MERGEFORMAT`);
    this.root.push(new TextRun({ text: cachedText, size: 18, color, font }));
  }
}

function dynamicWordRuns(text: string, meta: DocumentMeta, font: { ascii: string; hAnsi: string; eastAsia: string }, headings: Set<number>, headingTexts: Map<number, string>, color = '64748B', headingFallback?: { h1: string; h2: string }): (TextRun | SimpleField)[] {
  if (text === '@h1' || text === '@h2') {
    if (headingFallback) {
      return [new TextRun({ text: resolveDynamicText(text, meta, headingFallback), size: 18, color, font })];
    }
    const level = text === '@h1' ? 1 : headings.has(2) ? 2 : 1;
    return headings.has(level) ? [new StyledStyleRefField(level, headingTexts.get(level) || ' ', font, color)] : [];
  }
  return [new TextRun({ text: resolveDynamicText(text, meta), size: 18, color, font })];
}

function parseDimensionToNumber(val?: string | number, containerMax = 560): number | undefined {
  if (val === undefined || val === null) return undefined;
  if (typeof val === 'number') return val > 0 ? val : undefined;
  const str = String(val).trim();
  if (str.endsWith('%')) {
    const percent = parseFloat(str);
    return Number.isFinite(percent) && percent > 0 ? Math.round((containerMax * percent) / 100) : undefined;
  }
  const num = parseFloat(str);
  return Number.isFinite(num) && num > 0 ? Math.round(num) : undefined;
}

function getSvgIntrinsicSize(data: ArrayBuffer): { width: number; height: number } {
  try {
    const svg = new DOMParser().parseFromString(new TextDecoder().decode(data), 'image/svg+xml').documentElement;
    if (svg.localName !== 'svg') return { width: 300, height: 150 };
    const parseLength = (value: string | null): number | undefined => {
      const match = value?.trim().match(/^(\d+(?:\.\d+)?)(px|pt|pc|in|cm|mm)?$/i);
      if (!match) return undefined;
      const unitScale: Record<string, number> = { px: 1, pt: 4 / 3, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4 };
      return Number(match[1]) * (unitScale[match[2]?.toLowerCase() || 'px'] || 1);
    };
    const width = parseLength(svg.getAttribute('width'));
    const height = parseLength(svg.getAttribute('height'));
    if (width && height) return { width, height };

    const viewBox = svg.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number);
    if (viewBox?.length === 4 && viewBox[2] > 0 && viewBox[3] > 0) {
      const aspectRatio = viewBox[2] / viewBox[3];
      if (width) return { width, height: width / aspectRatio };
      if (height) return { width: height * aspectRatio, height };
      return aspectRatio >= 2 ? { width: 300, height: 300 / aspectRatio } : { width: 150 * aspectRatio, height: 150 };
    }
    return { width: width || 300, height: height || 150 };
  } catch {
    return { width: 300, height: 150 };
  }
}

const transparentPngFallback = Uint8Array.from(
  atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR4nGNgYAAAAAMAASsJTYQAAAAASUVORK5CYII='),
  (character) => character.charCodeAt(0),
);

export async function createDocxBlob(markdownText: string, meta: DocumentMeta, theme: DocumentTheme): Promise<Blob> {
  const { header, footer, toc, style } = theme;
  const pageMargins = theme.pageLayout?.margins ?? { top: 20, right: 15, bottom: 20, left: 15 };
  const millimetersToTwips = (millimeters: number) => Math.round(millimeters * 1440 / 25.4);
  const cover = theme.cover;
  const coverTemplate = getCoverTemplate(cover.coverStyle);
  const hasStandaloneCover = cover.showCover && coverTemplate.standalone !== false;
  const hasInlineCover = cover.showCover && coverTemplate.standalone === false;
  // DOCX 手动目录暂不支持 includeHeadingsBeforeToc 的“目录前标题过滤”语义；该选项仅适用于 HTML/预览。
  const manualTocSegments = toc.show && !hasInlineCover && toc.insertionMode === 'manual'
    ? splitManualTocMarkdown(markdownText)
    : null;
  const manualTocMode = manualTocSegments?.hasMarker === true;
  const hasToc = toc.show && !hasInlineCover && !manualTocMode;
  const bodyText = markdownText;
  const headings = new Set<number>();
  const headingTexts = new Map<number, string>();
  for (const token of marked.lexer(bodyText)) {
    if (token.type === 'heading') {
      headings.add(token.depth);
      if (!headingTexts.has(token.depth)) headingTexts.set(token.depth, token.text);
    }
  }

  const primaryHex = cleanHex(style.primaryColor);
  const accentHex = cleanHex(style.accentColor);
  const textHex = cleanHex(style.textColor);
  const textMutedHex = cleanHex(style.textMutedColor || '#94a3b8');
  const borderHex = cleanHex(style.borderColor || '#cbd5e1');
  const borderLightHex = cleanHex(style.borderLightColor || '#e2e8f0');

  const fontName = style.fontFamily === 'serif' ? 'SimSun' :
                   style.fontFamily === 'kaiti' ? 'KaiTi' :
                   style.fontFamily === 'heiti' ? 'SimHei' :
                   style.fontFamily === 'mono' ? 'Consolas' : 'Microsoft YaHei';
  const latinFontName = style.latinFontFamily || 'Times New Roman';
  const docxFont = { ascii: latinFontName, hAnsi: latinFontName, eastAsia: fontName };
  const bodyFont = !style.bodyFontFamily || style.bodyFontFamily === 'inherit' ? undefined : style.bodyFontFamily;
  const noTableBorders = {
    top: { style: BorderStyle.NONE, size: 0, color: 'auto' },
    bottom: { style: BorderStyle.NONE, size: 0, color: 'auto' },
    left: { style: BorderStyle.NONE, size: 0, color: 'auto' },
    right: { style: BorderStyle.NONE, size: 0, color: 'auto' },
    insideHorizontal: { style: BorderStyle.NONE, size: 0, color: 'auto' },
    insideVertical: { style: BorderStyle.NONE, size: 0, color: 'auto' },
  };

  const createImageRun = async (source: string, altText: string, width?: number, height?: number): Promise<ImageRun | null> => {
    try {
      const { data, contentType } = await fetchImageBinary(source);
      const isSvg = contentType.toLowerCase().includes('svg');
      let imageType: 'png' | 'gif' | 'bmp' | 'jpg' = contentType.includes('png') ? 'png' : contentType.includes('gif') ? 'gif' : contentType.includes('bmp') ? 'bmp' : 'jpg';
      let imageData: ArrayBuffer | Uint8Array = data;
      let imageWidth = width ?? 480;
      let imageHeight = height ?? 270;
      if (isSvg) {
        const intrinsicSize = getSvgIntrinsicSize(data);
        if (width === undefined && height === undefined) {
          imageWidth = intrinsicSize.width;
          imageHeight = intrinsicSize.height;
        } else if (width === undefined) {
          imageWidth = height! * intrinsicSize.width / intrinsicSize.height;
        } else if (height === undefined) {
          imageHeight = width * intrinsicSize.height / intrinsicSize.width;
        }
        imageData = transparentPngFallback;
        try {
          const bitmap = await createImageBitmap(new Blob([data], { type: contentType }));
          try {
            if (width === undefined && height === undefined) {
              imageWidth = bitmap.width;
              imageHeight = bitmap.height;
            } else if (width === undefined) {
              imageWidth = imageHeight * bitmap.width / bitmap.height;
            } else if (height === undefined) {
              imageHeight = imageWidth * bitmap.height / bitmap.width;
            }
            const scale = 2;
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.ceil(bitmap.width * scale));
            canvas.height = Math.max(1, Math.ceil(bitmap.height * scale));
            const context = canvas.getContext('2d');
            if (!context) throw new Error('Canvas is unavailable');
            context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
            const png = await new Promise<Blob>((resolve, reject) => {
              canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('Unable to create SVG PNG')), 'image/png');
            });
            imageData = await png.arrayBuffer();
          } finally {
            bitmap.close();
          }
        } catch (error) {
          console.warn('DOCX SVG fallback rasterization failed:', source, error);
        }
      } else if ((width === undefined) !== (height === undefined)) {
        const bitmap = await createImageBitmap(new Blob([data], { type: contentType }));
        try {
          if (width === undefined) {
            imageWidth = imageHeight * bitmap.width / bitmap.height;
          } else {
            imageHeight = imageWidth * bitmap.height / bitmap.width;
          }
        } finally {
          bitmap.close();
        }
      }
      const imageOptions = isSvg
        ? { type: 'svg' as const, data, fallback: { type: 'png' as const, data: imageData } }
        : { type: imageType, data: imageData };
      return new ImageRun({
        ...imageOptions,
        transformation: { width: imageWidth, height: imageHeight },
        altText: { title: altText, description: altText, name: altText },
      });
    } catch (error) {
      console.warn('DOCX image export failed:', source, error);
      return null;
    }
  };

  // Word 无法直接嵌入 SVG/MathML，公式统一栅格化为 PNG 后插入
  const createMathImageRun = async (latex: string, display: boolean, sizeHalfPoints = 22): Promise<ImageRun | null> => {
    try {
      const formula = await renderMathPng(latex, display, { fontSizePx: (sizeHalfPoints * 2) / 3 });
      const altText = (display ? `公式：${latex}` : latex).slice(0, 120);
      return new ImageRun({
        type: 'png',
        data: formula.data,
        transformation: { width: formula.width, height: formula.height },
        altText: { title: '公式', description: altText, name: '公式' },
      });
    } catch (error) {
      console.warn('DOCX formula rendering failed:', latex, error);
      return null;
    }
  };

  const createInlineRuns = async (tokens: any[], options: { bold?: boolean; italics?: boolean; underline?: boolean; superScript?: boolean; subScript?: boolean; size?: number; color?: string; font?: string } = {}): Promise<(TextRun | ImageRun)[]> => {
    const runs: (TextRun | ImageRun)[] = [];
    const inlineTokens = (tokens || []).map((token: any) => ({ ...token }));
    let superScript = Boolean(options.superScript);
    let subScript = Boolean(options.subScript);
    for (let index = 0; index < inlineTokens.length; index++) {
      const inlineToken = inlineTokens[index];
      const inherited = { bold: options.bold, italics: options.italics, underline: options.underline ? {} : undefined, superScript, subScript, size: options.size || 22, color: options.color || textHex, font: options.font || docxFont };
      if (inlineToken.type === 'strong' || inlineToken.type === 'em' || inlineToken.type === 'del' || inlineToken.type === 'link') {
        runs.push(...await createInlineRuns(inlineToken.tokens, {
          ...options,
          bold: inlineToken.type === 'strong' || options.bold,
          italics: inlineToken.type === 'em' || options.italics,
          superScript,
          subScript,
        }));
      } else if (inlineToken.type === 'html') {
        const tag = String(inlineToken.raw || inlineToken.text || '').toLowerCase();
        if (/^<sup\s*>$/.test(tag)) {
          superScript = true;
          subScript = false;
        } else if (/^<\/sup\s*>$/.test(tag)) {
          superScript = Boolean(options.superScript);
        } else if (/^<sub\s*>$/.test(tag)) {
          subScript = true;
          superScript = false;
        } else if (/^<\/sub\s*>$/.test(tag)) {
          subScript = Boolean(options.subScript);
        } else {
          runs.push(new TextRun({ text: inlineToken.text || inlineToken.raw || '', ...inherited }));
        }
      } else if (inlineToken.type === 'image') {
        const nextToken = inlineTokens[index + 1];
        const nextText = nextToken?.type === 'text' ? nextToken.text || nextToken.raw || '' : '';
        const dimensionSuffix = extractImageDimensionSuffix(nextText);
        if (dimensionSuffix) {
          const remainingText = nextText.slice(dimensionSuffix.length);
          nextToken.text = remainingText;
          nextToken.raw = remainingText;
        }
        const imageRun = await createImageRun(
          inlineToken.href,
          inlineToken.text || '图片',
          dimensionSuffix?.dimensions.width,
          dimensionSuffix?.dimensions.height
        );
        if (imageRun) {
          runs.push(imageRun);
        } else {
          runs.push(new TextRun({ text: inlineToken.text || '[图片]', ...inherited }));
        }
      } else if (inlineToken.type === 'mathInline') {
        const mathRun = await createMathImageRun(inlineToken.text || '', Boolean(inlineToken.display), inherited.size);
        runs.push(mathRun || new TextRun({
          text: `$${inlineToken.text || ''}$`,
          size: inherited.size,
          font: 'Consolas',
          color: inherited.color,
        }));
      } else if (inlineToken.tokens?.length) {
        runs.push(...await createInlineRuns(inlineToken.tokens, options));
      } else if (inlineToken.type === 'codespan') {
        runs.push(new TextRun({ text: inlineToken.text, ...inherited, font: 'Consolas', shading: { fill: 'F1F5F9', type: ShadingType.CLEAR } }));
      } else {
        runs.push(new TextRun({ text: inlineToken.text || inlineToken.raw || '', ...inherited }));
      }
    }
    return runs;
  };

  let imageCaptionCount = 0;
  const getImageTokens = (tokens: any[]): any[] => {
    return (tokens || []).flatMap((token) => token.type === 'image' ? [token] : getImageTokens(token.tokens || []));
  };
  const createFigureCaption = (caption: string): Paragraph | null => {
    const imageConfig = style.imageConfig;
    if (imageConfig?.showCaption === false || !caption) return null;
    imageCaptionCount += 1;
    const captionText = imageConfig?.autoNumber === false
      ? caption
      : `${imageConfig?.numberPrefix ?? '图 '}${imageCaptionCount}: ${caption}`;
    const alignment = imageConfig?.captionAlign === 'left'
      ? AlignmentType.LEFT
      : imageConfig?.captionAlign === 'right'
      ? AlignmentType.RIGHT
      : AlignmentType.CENTER;
    return new Paragraph({
      alignment,
      spacing: { before: 60, after: 160 },
      children: [new TextRun({ text: captionText, size: 18, color: '64748B', font: docxFont })],
    });
  };
  const createImageCaptions = (tokens: any[]): Paragraph[] => {
    return getImageTokens(tokens).flatMap((imageToken) => {
      const caption = imageToken.text?.trim();
      const paragraph = createFigureCaption(caption || '');
      return paragraph ? [paragraph] : [];
    });
  };
  let tableCaptionCount = 0;
  const createTableCaption = (caption: string): Paragraph | null => {
    const config = style.tableCaptionConfig;
    if (config?.showCaption === false || !caption) return null;
    const cleanCaption = caption.replace(/^(?:图|表|Figure|Table)\s*\d*[:：]?\s*/i, '').trim();
    const captionText = config?.autoNumber === false
      ? cleanCaption
      : `${config?.numberPrefix ?? '表 '}${++tableCaptionCount}: ${cleanCaption}`;
    const alignment = config?.captionAlign === 'left'
      ? AlignmentType.LEFT
      : config?.captionAlign === 'right'
      ? AlignmentType.RIGHT
      : AlignmentType.CENTER;
    return new Paragraph({
      alignment,
      keepNext: config?.captionPosition !== 'bottom',
      spacing: { before: 60, after: 160 },
      children: [new TextRun({ text: captionText, size: 18, color: '64748B', font: docxFont })],
    });
  };

  // Section children array
  const sectionsChildren: (Paragraph | Table | TableOfContents)[] = [];

  // markdown 区间样式（<!--sdc:scope ...-->）在 DOCX 里按白名单翻译成段落属性
  let activeScope: ScopeDocxStyle | null = null;
  const scopeStack: Array<ScopeDocxStyle | null> = [];

  const appendListParagraphs = async (listToken: any, level = 0): Promise<void> => {
    const start = typeof listToken.start === 'number' ? listToken.start : 1;
    for (const [index, item] of (listToken.items || []).entries()) {
      const itemTokens = item.tokens || [];
      const inlineTokens = itemTokens.filter((itemToken: any) => itemToken.type !== 'list');
      const nestedLists = itemTokens.filter((itemToken: any) => itemToken.type === 'list');
      const prefix = listToken.ordered ? `${start + index}. ` : '• ';

      const itemIndent = activeScope?.indent
        ? { left: activeScope.indent.left ?? 480 + level * 360, hanging: activeScope.indent.hanging, firstLine: activeScope.indent.firstLine }
        : { left: 480 + level * 360 };
      const itemSize = activeScope?.sizeHalfPt ?? 22;

      sectionsChildren.push(
        new Paragraph({
          indent: itemIndent,
          spacing: { before: activeScope?.beforeTwips ?? 80, after: activeScope?.afterTwips ?? 80, line: activeScope?.lineTwips },
          children: [
            new TextRun({
              text: prefix,
              bold: true,
              color: accentHex,
              size: itemSize,
              font: bodyFont || docxFont,
            }),
            ...(await createInlineRuns(inlineTokens.length > 0 ? inlineTokens : [{ type: 'text', text: item.text }], {
              font: bodyFont,
              size: activeScope?.sizeHalfPt,
              color: activeScope?.colorHex,
              bold: activeScope?.bold,
            })),
          ],
        })
      );

      for (const nestedList of nestedLists) {
        await appendListParagraphs(nestedList, level + 1);
      }
    }
  };

  // 1. Cover Page
  if (hasStandaloneCover) {
    const coverListItems = resolveCoverList(cover.coverlist ?? [], meta);

    sectionsChildren.push(...await coverTemplate.renderDocx({
      meta,
      cover,
      style,
      coverListItems,
      primaryHex,
      accentHex,
      textHex,
      fontName,
      docxFont,
      createImageRun,
    }));

    sectionsChildren.push(new Paragraph({ children: [new PageBreak()] }));
  }

  // 2. Table of Contents Page
  const tocStartIndex = sectionsChildren.length;
  let tocEndIndex = -1;
  if (hasToc) {
    const titleStyle = toc.titleStyle ?? 'underline';
    const titleFont = getTocTitleFont(toc);
    sectionsChildren.push(
      new Paragraph({
        alignment: toc.titleCenter ? AlignmentType.CENTER : undefined,
        spacing: { before: titleFont.marginBefore * 15, after: titleFont.marginAfter * 15 },
        border: titleStyle === 'underline'
          ? { bottom: { color: accentHex, style: BorderStyle.SINGLE, size: 12, space: 6 } }
          : titleStyle === 'accent-block'
          ? { left: { color: accentHex, style: BorderStyle.SINGLE, size: 30, space: 8 } }
          : undefined,
        shading: titleStyle === 'badge' ? { type: ShadingType.PERCENT_10, color: accentHex, fill: 'FFFFFF' } : undefined,
        children: [
          new TextRun({
            text: toc.title || '目 录',
            bold: titleFont.bold,
            italics: titleFont.italic,
            underline: titleFont.underline ? {} : undefined,
            size: titleFont.fontSize * 2,
            color: primaryHex,
            font: titleFont.fontFamily && titleFont.fontFamily !== 'inherit' ? titleFont.fontFamily : fontName,
          }),
        ],
      })
    );

    sectionsChildren.push(
      new TableOfContents('目录概览', {
        hyperlink: true,
        headingStyleRange: `1-${toc.maxDepth}`,
      })
    );

    tocEndIndex = sectionsChildren.length;
    if (toc.pageBreakAfter) {
      sectionsChildren.push(
        new Paragraph({
          children: [new PageBreak()],
        })
      );
    }
  }

  if (cover.showCover && !hasStandaloneCover) {
    sectionsChildren.push(...await coverTemplate.renderDocx({
      meta,
      cover,
      style,
      coverListItems: resolveCoverList(cover.coverlist ?? [], meta),
      primaryHex,
      accentHex,
      textHex,
      fontName,
      docxFont,
      createImageRun,
    }));
  }

  // 3. Parse Markdown Tokens
  const tokens = flattenScopedRanges(wrapScopedRanges(splitExplicitPages(bodyText).flatMap((page, index) => [
    ...(index > 0 ? [{ type: 'pagebreak', raw: '' }] : []),
    ...marked.lexer(page),
  ])));
  const headingCounters = [0, 0, 0, 0];
  let manualTocSeen = false;
  let manualTocStartIndex = -1;
  let manualTocEndIndex = -1;
  const mermaidCaptions = new Map<number, string>();
  const tableCaptions = new Map<number, string>();

  for (let tokenIndex = 0; tokenIndex < tokens.length; tokenIndex++) {
    const token = tokens[tokenIndex];
    const captionMatch = token.type === 'html' ? token.raw.trim().match(/^<!--\s*(table-)?caption:\s*([\s\S]*?)\s*-->$/i) : null;
    if (captionMatch) {
      const nextIndex = tokens[tokenIndex + 1]?.type === 'space' ? tokenIndex + 2 : tokenIndex + 1;
      if (tokens[nextIndex]?.type === 'table') {
        tableCaptions.set(nextIndex, captionMatch[2].trim());
        continue;
      }
      if (!captionMatch[1] && tokens[nextIndex]?.type === 'code' && (isMermaidLang(tokens[nextIndex].lang) || isInfographicLang(tokens[nextIndex].lang))) {
        mermaidCaptions.set(nextIndex, captionMatch[2].trim());
        continue;
      }
    }
    switch (token.type) {
      case 'pagebreak': {
        sectionsChildren.push(new Paragraph({ children: [new PageBreak()] }));
        break;
      }
      case 'heading': {
        const level = token.depth;
        let headingLevel: (typeof HeadingLevel)[keyof typeof HeadingLevel] = HeadingLevel.HEADING_1;
        let fontSize = 32; // 16pt
        let color = primaryHex;

        if (level === 1) {
          if (style.paginationMode !== 'manual' && style.h1PageBreak && sectionsChildren.length > 0) {
            sectionsChildren.push(
              new Paragraph({
                children: [new PageBreak()],
              })
            );
          }
          headingLevel = HeadingLevel.HEADING_1;
          fontSize = 36; // 18pt
          color = primaryHex;
        } else if (level === 2) {
          headingLevel = HeadingLevel.HEADING_2;
          fontSize = 28; // 14pt
          color = accentHex;
        } else if (level === 3) {
          headingLevel = HeadingLevel.HEADING_3;
          fontSize = 24; // 12pt
          color = textHex;
        } else {
          headingLevel = HeadingLevel.HEADING_4;
          fontSize = 22; // 11pt
          color = textHex;
        }

        const headingConfig = style.headingFonts[`h${Math.min(level, 4)}` as 'h1' | 'h2' | 'h3' | 'h4'];
        const headingFont = headingConfig.fontFamily === 'inherit' ? undefined : headingConfig.fontFamily;
        const beforeToc = manualTocMode && !manualTocSeen;
        const headingPrefix = beforeToc && toc.numberHeadingsBeforeToc !== true
          ? ''
          : getHeadingText('', level, headingCounters, toc.headingNumbering).trim();

        sectionsChildren.push(
          new Paragraph({
            heading: headingLevel,
            alignment: (level === 1 && style.h1Center) ? AlignmentType.CENTER : undefined,
            spacing: { before: headingConfig.marginBefore * 15, after: headingConfig.marginAfter * 15 },
            children: [
              ...(headingPrefix ? [new TextRun({
                text: `${headingPrefix} `,
                bold: headingConfig.bold,
                italics: headingConfig.italic,
                underline: headingConfig.underline ? {} : undefined,
                size: headingConfig.fontSize * 2,
                color,
                font: headingFont || docxFont,
              })] : []),
              ...(await createInlineRuns(token.tokens || [{ type: 'text', text: token.text }], {
                bold: headingConfig.bold,
                italics: headingConfig.italic,
                underline: headingConfig.underline,
                size: headingConfig.fontSize * 2,
                color,
                font: headingFont,
              })),
            ],
          })
        );
        break;
      }

      case 'paragraph': {
        if (manualTocMode && /^\s*\[TOC\]\s*$/.test(token.text || token.raw || '')) {
          manualTocStartIndex = sectionsChildren.length;
          const titleStyle = toc.titleStyle ?? 'underline';
          const titleFont = getTocTitleFont(toc);
          sectionsChildren.push(new Paragraph({
            alignment: toc.titleCenter ? AlignmentType.CENTER : undefined,
            spacing: { before: titleFont.marginBefore * 15, after: titleFont.marginAfter * 15 },
            border: titleStyle === 'underline'
              ? { bottom: { color: accentHex, style: BorderStyle.SINGLE, size: 12, space: 6 } }
              : titleStyle === 'accent-block'
              ? { left: { color: accentHex, style: BorderStyle.SINGLE, size: 30, space: 8 } }
              : undefined,
            shading: titleStyle === 'badge' ? { type: ShadingType.PERCENT_10, color: accentHex, fill: 'FFFFFF' } : undefined,
            children: [new TextRun({
              text: toc.title || '目 录',
              bold: titleFont.bold,
              italics: titleFont.italic,
              underline: titleFont.underline ? {} : undefined,
              size: titleFont.fontSize * 2,
              color: primaryHex,
              font: titleFont.fontFamily && titleFont.fontFamily !== 'inherit' ? titleFont.fontFamily : fontName,
            })],
          }), new TableOfContents('目录概览', {
            hyperlink: true,
            headingStyleRange: `1-${toc.maxDepth}`,
          }));
          manualTocEndIndex = sectionsChildren.length;
          manualTocSeen = true;
          if (toc.numberHeadingsBeforeToc !== true) headingCounters.fill(0);
          break;
        }

        const paragraphTokens = token.tokens || [{ type: 'text', text: token.text }];
        const scopeStyle = activeScope;
        const suffixText = paragraphTokens[1]?.type === 'text' ? paragraphTokens[1].text : '';
        const imageSuffix = paragraphTokens[0]?.type === 'image' && paragraphTokens.length <= 2
          ? extractImageDimensionSuffix(suffixText)
          : undefined;
        const isStandaloneImage = paragraphTokens[0]?.type === 'image'
          && (paragraphTokens.length === 1 || Boolean(imageSuffix && !suffixText.slice(imageSuffix.length).trim()));
        const imageAlign = isStandaloneImage
          ? imageSuffix?.dimensions.align || style.imageConfig?.captionAlign || 'center'
          : undefined;
        sectionsChildren.push(
          new Paragraph({
            alignment: imageAlign === 'left' ? AlignmentType.LEFT
              : imageAlign === 'right' ? AlignmentType.RIGHT
              : imageAlign === 'center' ? AlignmentType.CENTER : undefined,
            spacing: {
              before: scopeStyle?.beforeTwips ?? 120,
              after: scopeStyle?.afterTwips ?? 120,
              line: scopeStyle?.lineTwips ?? 320,
            },
            indent: scopeStyle?.indentExplicit
              ? (scopeStyle.indent ?? {})
              : (style.indentParagraph ? { firstLine: 480 } : undefined),
            children: await createInlineRuns(paragraphTokens, {
              font: bodyFont,
              size: scopeStyle?.sizeHalfPt,
              color: scopeStyle?.colorHex,
              bold: scopeStyle?.bold,
            }),
          })
        );
        sectionsChildren.push(...createImageCaptions(paragraphTokens));
        break;
      }

      case 'blockquote': {
        sectionsChildren.push(
          new Paragraph({
            indent: { left: 720 }, // 0.5 in
            spacing: { before: 200, after: 200, line: 300 },
            border: {
              left: {
                color: accentHex,
                space: 12,
                style: BorderStyle.SINGLE,
                size: 24, // 3pt
              },
            },
            children: await createInlineRuns(token.tokens || [{ type: 'text', text: token.text }], { italics: true, color: '475569', font: bodyFont }),
          })
        );
        break;
      }

      case 'code': {
        if (isInfographicLang(token.lang)) {
          try {
            const options = parseInfographicFenceOptions(token.lang);
            const diagram = await renderInfographicImage(token.text, options);
            sectionsChildren.push(new Paragraph({
              alignment: options.align === 'left' ? AlignmentType.LEFT : options.align === 'right' ? AlignmentType.RIGHT : AlignmentType.CENTER,
              spacing: { before: 160, after: 160 },
              children: [new ImageRun({
                type: 'svg',
                data: diagram.svg,
                fallback: { type: 'png', data: diagram.png },
                transformation: { width: diagram.width, height: diagram.height },
                altText: { title: 'Infographic 信息图', description: 'Infographic 信息图', name: 'Infographic 信息图' },
              })],
            }));
            const caption = (mermaidCaptions.get(tokenIndex) || '').replace(/^(?:图|表|Figure|Table)\s*\d*[:：]?\s*/i, '').trim();
            const captionParagraph = createFigureCaption(caption);
            if (captionParagraph) sectionsChildren.push(captionParagraph);
            break;
          } catch (error) {
            console.warn('DOCX Infographic rendering failed:', error);
          }
        }
        if (isMermaidLang(token.lang)) {
          try {
            const options = parseMermaidFenceOptions(token.lang);
            const mermaidConfig = getMermaidConfig(theme);
            const resolvedTheme = resolveMermaidTheme(options?.theme, mermaidConfig.theme);
            const customWidth = options?.width ? parseDimensionToNumber(options.width) : undefined;
            const customHeight = options?.height ? parseDimensionToNumber(options.height) : undefined;
            const diagram = await renderMermaidPng(token.text, {
              theme: resolvedTheme,
              customColors: mermaidConfig.customColors,
              width: customWidth,
              height: customHeight,
            });
            const alignment = options?.align === 'left'
              ? AlignmentType.LEFT
              : options?.align === 'right'
              ? AlignmentType.RIGHT
              : AlignmentType.CENTER;
            sectionsChildren.push(new Paragraph({
              alignment,
              spacing: { before: 160, after: 160 },
              children: [new ImageRun({
                type: 'png',
                data: diagram.data,
                transformation: { width: diagram.width, height: diagram.height },
                altText: { title: 'Mermaid 图表', description: 'Mermaid 图表', name: 'Mermaid 图表' },
              })],
            }));
            const caption = (mermaidCaptions.get(tokenIndex) || '').replace(/^(?:图|表|Figure|Table)\s*\d*[:：]?\s*/i, '').trim();
            const captionParagraph = createFigureCaption(caption);
            if (captionParagraph) sectionsChildren.push(captionParagraph);
            break;
          } catch (error) {
            console.warn('DOCX Mermaid rendering failed:', error);
          }
        }

        const isLightCode = style.codeTheme === 'light';
        const codeBackground = isLightCode ? 'F1F5F9' : '0F172A';
        const codeTextColor = isLightCode ? '0F172A' : 'F8FAFC';
        const keywordColor = isLightCode ? 'A21CAF' : 'F0ABFC';
        const stringColor = isLightCode ? '166534' : '86EFAC';
        const numberColor = isLightCode ? '9A3412' : 'FDBA74';
        const commentColor = isLightCode ? '64748B' : '94A3B8';
        const titleColor = isLightCode ? '1D4ED8' : '93C5FD';
        const highlightColors: Record<string, string> = {
          'hljs-keyword': keywordColor, 'hljs-selector-tag': keywordColor, 'hljs-built_in': keywordColor, 'hljs-type': keywordColor,
          'hljs-string': stringColor, 'hljs-attr': stringColor, 'hljs-attribute': stringColor, 'hljs-addition': stringColor,
          'hljs-number': numberColor, 'hljs-literal': numberColor, 'hljs-symbol': numberColor, 'hljs-deletion': numberColor,
          'hljs-comment': commentColor, 'hljs-quote': commentColor, 'hljs-meta': commentColor,
          'hljs-title': titleColor, 'hljs-section': titleColor, 'hljs-selector-class': titleColor, 'hljs-selector-id': titleColor,
        };
        const lineRuns: TextRun[][] = [[]];
        const appendCodeNode = (node: Node, color: string): void => {
          if (node.nodeType === Node.TEXT_NODE) {
            (node.textContent || '').split('\n').forEach((part, index) => {
              if (index > 0) lineRuns.push([]);
              if (part) lineRuns[lineRuns.length - 1].push(new TextRun({ text: part, size: 20, font: 'Consolas', color }));
            });
          } else if (node instanceof Element) {
            const tokenColor = Array.from(node.classList).map(name => highlightColors[name]).find(Boolean) || color;
            node.childNodes.forEach(child => appendCodeNode(child, tokenColor));
          }
        };

        const language = token.lang?.trim().split(/\s+/)[0].toLowerCase();
        if (language && hljs.getLanguage(language)) {
          const markup = document.createElement('template');
          markup.innerHTML = hljs.highlight(token.text, { language, ignoreIllegals: true }).value;
          markup.content.childNodes.forEach(node => appendCodeNode(node, codeTextColor));
        } else {
          appendCodeNode(document.createTextNode(token.text), codeTextColor);
        }

        const previousToken = tokens.slice(0, tokenIndex).reverse().find(item => item.type !== 'space');
        const nextToken = tokens.slice(tokenIndex + 1).find(item => item.type !== 'space');
        const addCodeGap = () => sectionsChildren.push(new Paragraph({
          spacing: { before: 160, after: 0 },
          children: [new TextRun({ text: ' ', size: 2 })],
        }));
        if (previousToken && previousToken.type !== 'pagebreak' && previousToken.type !== 'code') addCodeGap();

        lineRuns.forEach((runs) => {
          sectionsChildren.push(
            new Paragraph({
              spacing: { before: 0, after: 0 },
              shading: {
                fill: codeBackground,
                type: ShadingType.CLEAR,
              },
              indent: { left: 360, right: 360 },
              children: runs,
            })
          );
        });
        if (nextToken && nextToken.type !== 'pagebreak') addCodeGap();
        break;
      }

      case 'mathBlock': {
        const mathRun = await createMathImageRun(token.text || '', true, 22);
        if (mathRun) {
          sectionsChildren.push(
            new Paragraph({
              alignment: AlignmentType.CENTER,
              spacing: { before: 160, after: 160 },
              children: [mathRun],
            })
          );
        } else {
          sectionsChildren.push(
            new Paragraph({
              alignment: AlignmentType.CENTER,
              spacing: { before: 160, after: 160 },
              children: [new TextRun({ text: `$$${token.text || ''}$$`, size: 20, font: 'Consolas', color: textHex })],
            })
          );
        }
        break;
      }

      case 'list': {
        await appendListParagraphs(token);
        break;
      }

      case 'table': {
        const captionParagraph = createTableCaption(tableCaptions.get(tokenIndex) || '');
        const captionOnBottom = style.tableCaptionConfig?.captionPosition === 'bottom';
        if (captionParagraph && !captionOnBottom) sectionsChildren.push(captionParagraph);
        const minimalTable = style.tableStyle === 'minimal';
        const borderedTable = style.tableStyle === 'bordered';
        const minimalHeaderBorders = {
          top: { style: BorderStyle.NONE, size: 0, color: 'auto' },
          bottom: { style: BorderStyle.SINGLE, size: 4, color: primaryHex },
          left: { style: BorderStyle.NONE, size: 0, color: 'auto' },
          right: { style: BorderStyle.NONE, size: 0, color: 'auto' },
        };
        const minimalTableBorders = {
          top: { style: BorderStyle.SINGLE, size: 4, color: primaryHex },
          bottom: { style: BorderStyle.SINGLE, size: 4, color: primaryHex },
          left: { style: BorderStyle.NONE, size: 0, color: 'auto' },
          right: { style: BorderStyle.NONE, size: 0, color: 'auto' },
          insideHorizontal: { style: BorderStyle.NONE, size: 0, color: 'auto' },
          insideVertical: { style: BorderStyle.NONE, size: 0, color: 'auto' },
        };
        const headerCells = await Promise.all(token.header.map(async (col: any) => {
          return new TableCell({
            shading: minimalTable ? undefined : {
              fill: primaryHex,
              type: ShadingType.CLEAR,
            },
            borders: minimalTable ? minimalHeaderBorders : undefined,
            margins: { top: 120, bottom: 120, left: 160, right: 160 },
            children: [
              new Paragraph({
                alignment: minimalTable ? AlignmentType.CENTER : AlignmentType.LEFT,
                children: await createInlineRuns(col.tokens || [{ type: 'text', text: col.text }], {
                  bold: !minimalTable,
                  color: minimalTable ? primaryHex : 'FFFFFF',
                  size: 20,
                  font: bodyFont,
                }),
              }),
            ],
          });
        }));

        const tableRows = [
          new TableRow({
            children: headerCells,
            tableHeader: true,
          }),
        ];

        for (const [rowIndex, row] of token.rows.entries()) {
          const rowCells = await Promise.all(row.map(async (cell: any) => {
            return new TableCell({
              shading: {
                fill: style.tableStyle === 'striped' && rowIndex % 2 === 1 ? 'F8FAFC' : 'FFFFFF',
                type: ShadingType.CLEAR,
              },
              borders: minimalTable ? noTableBorders : undefined,
              margins: { top: 100, bottom: 100, left: 160, right: 160 },
              children: [
                new Paragraph({
                  alignment: minimalTable ? AlignmentType.CENTER : AlignmentType.LEFT,
                  children: await createInlineRuns(cell.tokens || [{ type: 'text', text: cell.text }], {
                    color: textHex,
                    size: 20,
                    font: bodyFont,
                  }),
                }),
              ],
            });
          }));
          tableRows.push(new TableRow({ children: rowCells }));
        }

        sectionsChildren.push(
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            borders: borderedTable ? undefined : minimalTable ? minimalTableBorders : undefined,
            rows: tableRows,
          })
        );
        if (captionParagraph && captionOnBottom) sectionsChildren.push(captionParagraph);
        // Add spacing after table
        sectionsChildren.push(new Paragraph({ spacing: { after: 200 } }));
        break;
      }

      case 'hr': {
        sectionsChildren.push(
          new Paragraph({
            spacing: { before: 300, after: 300 },
            border: {
              bottom: { color: 'CBD5E1', size: 6, style: BorderStyle.SINGLE },
            },
          })
        );
        break;
      }

      case 'sdcScopeEnter': {
        const parsed = parseScopeDocxStyle(token.css || '', style.fontSize);
        if (parsed.dropped.length > 0) {
          console.warn('[sdc:scope] DOCX 导出忽略了这些无法翻译的样式属性:', parsed.dropped.join(', '));
        }
        scopeStack.push(activeScope);
        activeScope = mergeScopeDocxStyles(activeScope, parsed.style);
        break;
      }

      case 'sdcScopeExit': {
        activeScope = scopeStack.pop() ?? null;
        break;
      }

      case 'html': {
        break;
      }

      default:
        break;
    }
  }

  // 4. Headers and Footers Construction
  const buildHeaderChildren = async (headingFallback?: { h1: string; h2: string }): Promise<(Paragraph | Table)[]> => {
    if (!header.show) return [];
    const headerTextLeft = header.leftText || '';
    const headerTextCenter = header.centerText || '';
    const headerTextRight = header.rightText ?? meta.title ?? '';

    const headerLogoRun = header.logoUrl
      ? await createImageRun(header.logoUrl, '页眉标志', 100, header.logoHeight || 20)
      : null;
    return [
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        borders: header.lineStyle !== 'none' ? {
          bottom: {
            color: header.lineStyle === 'accent' || header.lineStyle === 'double' ? accentHex : borderHex,
            size: header.lineStyle === 'double' ? 18 : 12,
            style: BorderStyle.SINGLE
          },
          top: noTableBorders.top,
          left: noTableBorders.left,
          right: noTableBorders.right,
          insideHorizontal: noTableBorders.insideHorizontal,
          insideVertical: noTableBorders.insideVertical,
        } : noTableBorders,
        rows: [new TableRow({ children: [
          { text: headerTextLeft, alignment: AlignmentType.LEFT, logoRun: headerLogoRun },
          { text: headerTextCenter, alignment: AlignmentType.CENTER },
          { text: headerTextRight, alignment: AlignmentType.RIGHT },
        ].map((cell) => new TableCell({
          borders: noTableBorders,
          children: [new Paragraph({ alignment: cell.alignment, children: [
            ...(cell.logoRun ? [cell.logoRun] : []),
            ...dynamicWordRuns(cell.text, meta, docxFont, headings, headingTexts, textMutedHex, headingFallback),
          ] })],
        })),
        })],
      })];
  };
  const headerChildren = await buildHeaderChildren();
  const tocHeadingFallback = { h1: meta.title || '', h2: toc.title || '目 录' };
  const tocHeaderChildren = await buildHeaderChildren(tocHeadingFallback);

  const buildFooterChildren = (headingFallback?: { h1: string; h2: string }): (Paragraph | Table)[] => {
    if (!footer.show) return [];
    const leftFooter = footer.leftText ?? meta.organization ?? '';
    const pageNumberRuns = (): TextRun[] => {
      const run = (text?: string, children?: (typeof PageNumber)[keyof typeof PageNumber][]) => new TextRun({ text, children, size: 18, color: textMutedHex, font: docxFont });
      if (footer.pageNumberFormat === 'none') return [];
      if (footer.pageNumberFormat === 'simple') return [run(undefined, [PageNumber.CURRENT])];
      if (footer.pageNumberFormat === 'hyphen') return [run('- '), run(undefined, [PageNumber.CURRENT]), run(' -')];
      if (footer.pageNumberFormat === 'page') return [run('第 '), run(undefined, [PageNumber.CURRENT]), run(' 页')];
      return [run('第 '), run(undefined, [PageNumber.CURRENT]), run(' 页 / 共 '), run(undefined, [PageNumber.TOTAL_PAGES]), run(' 页')];
    };
    const footerCells = [
      { text: leftFooter, alignment: AlignmentType.LEFT, includePage: footer.pageNumberPosition === 'left' },
      { text: footer.centerText || '', alignment: AlignmentType.CENTER, includePage: footer.pageNumberPosition === 'center' },
      { text: footer.rightText || '', alignment: AlignmentType.RIGHT, includePage: footer.pageNumberPosition === 'right' },
    ];
    return [
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        borders: {
          top: { color: borderLightHex, size: 6, style: BorderStyle.SINGLE },
          bottom: noTableBorders.bottom,
          left: noTableBorders.left,
          right: noTableBorders.right,
          insideHorizontal: noTableBorders.insideHorizontal,
          insideVertical: noTableBorders.insideVertical,
        },
        rows: [new TableRow({ children: footerCells.map((cell) => new TableCell({
          borders: noTableBorders,
          children: [new Paragraph({ alignment: cell.alignment, children: [
            ...dynamicWordRuns(cell.text, meta, docxFont, headings, headingTexts, textMutedHex, headingFallback),
            ...(cell.includePage ? pageNumberRuns() : []),
          ] })],
        })) })],
      })];
  };
  const footerChildren = buildFooterChildren();
  const tocFooterChildren = buildFooterChildren(tocHeadingFallback);

  const tocStyles = getTocLevelStyles(toc).map((level, index) => ({
    id: `TOC${index + 1}`,
    name: `TOC ${index + 1}`,
    basedOn: 'Normal',
    next: 'Normal',
    quickFormat: true,
    paragraph: {
      spacing: { before: level.marginBefore * 15, after: level.marginAfter * 15 },
      indent: { left: level.paddingLeft * 15 },
    },
    run: {
      bold: level.bold,
      italics: level.italic,
      underline: level.underline ? {} : undefined,
      size: level.fontSize * 2,
      font: level.fontFamily && level.fontFamily !== 'inherit' ? level.fontFamily : fontName,
    },
  }));

  const pageProperties = {
    page: {
      margin: {
        top: millimetersToTwips(pageMargins.top),
        bottom: millimetersToTwips(pageMargins.bottom),
        left: millimetersToTwips(pageMargins.left),
        right: millimetersToTwips(pageMargins.right),
      },
    },
  };
  const splitManualTocSection = manualTocMode && toc.resetPageNumberAfterToc === true && manualTocEndIndex > 0;
  const splitTocSection = hasToc && toc.pageBreakAfter && tocEndIndex >= tocStartIndex;
  const documentSections = splitManualTocSection
    ? [
      {
        properties: {
          ...pageProperties,
          type: SectionType.NEXT_PAGE,
          titlePage: cover.showCover && (header.hideOnCover || footer.hideOnCover),
        },
        headers: {
          first: new Header({ children: header.hideOnCover ? [] : headerChildren }),
          default: new Header({ children: headerChildren }),
        },
        footers: {
          first: new Footer({ children: footer.hideOnCover ? [] : footerChildren }),
          default: new Footer({ children: footerChildren }),
        },
        children: sectionsChildren.slice(0, manualTocEndIndex),
      },
      {
        properties: {
          ...pageProperties,
          type: SectionType.CONTINUOUS,
          pageNumbers: { start: 1 },
        },
        headers: {
          first: new Header({ children: headerChildren }),
          default: new Header({ children: headerChildren }),
        },
        footers: {
          first: new Footer({ children: footerChildren }),
          default: new Footer({ children: footerChildren }),
        },
        children: sectionsChildren.slice(manualTocEndIndex),
      },
    ]
    : splitTocSection
    ? [
      {
        properties: {
          ...pageProperties,
          type: SectionType.NEXT_PAGE,
          titlePage: cover.showCover && (header.hideOnCover || footer.hideOnCover),
        },
        headers: {
          first: new Header({ children: header.hideOnCover ? [] : tocHeaderChildren }),
          default: new Header({ children: tocHeaderChildren }),
        },
        footers: {
          first: new Footer({ children: footer.hideOnCover ? [] : tocFooterChildren }),
          default: new Footer({ children: tocFooterChildren }),
        },
        children: sectionsChildren.slice(0, tocEndIndex),
      },
      {
        properties: pageProperties,
        headers: {
          first: new Header({ children: headerChildren }),
          default: new Header({ children: headerChildren }),
        },
        footers: {
          first: new Footer({ children: footerChildren }),
          default: new Footer({ children: footerChildren }),
        },
        children: sectionsChildren.slice(tocEndIndex + 1),
      },
    ]
    : [{
      properties: {
        ...pageProperties,
        titlePage: cover.showCover && (header.hideOnCover || footer.hideOnCover),
      },
      headers: {
        first: new Header({ children: header.hideOnCover ? [] : headerChildren }),
        default: new Header({ children: headerChildren }),
      },
      footers: {
        first: new Footer({ children: footer.hideOnCover ? [] : footerChildren }),
        default: new Footer({ children: footerChildren }),
      },
      children: sectionsChildren,
    }];

  // Create docx Document
  const doc = new Document({
    features: { updateFields: true },
    styles: { paragraphStyles: tocStyles },
    sections: documentSections,
  });

  return Packer.toBlob(doc);
}

/** Generates and downloads a standard Microsoft Word .docx file. */
export async function exportToDocx(markdownText: string, meta: DocumentMeta, theme: DocumentTheme, filename?: string): Promise<void> {
  const blob = await createDocxBlob(markdownText, meta, theme);
  const outName = filename || `${meta.title || '交付文档'}.docx`;

  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = outName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(link.href);
}
