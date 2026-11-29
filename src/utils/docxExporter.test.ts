// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import { PRESET_THEMES } from '../data/presetThemes';
import { DEFAULT_DOCUMENT_META } from '../data/defaultDocumentMeta';
import { exportToDocx } from './docxExporter';
import { fetchImageBinary } from './tauriHelper';
import { renderInfographicImage } from './infographicRenderer';

vi.mock('./infographicRenderer', async (importOriginal) => ({
  ...await importOriginal<typeof import('./infographicRenderer')>(),
  renderInfographicImage: vi.fn(async () => ({
    svg: Uint8Array.from(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 560 320"><text>Growth</text></svg>')),
    png: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    width: 560,
    height: 320,
  })),
}));

vi.mock('./mermaidRenderer', async (importOriginal) => ({
  ...await importOriginal<typeof import('./mermaidRenderer')>(),
  renderMermaidPng: vi.fn(async () => ({
    data: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    width: 24,
    height: 24,
  })),
}));

vi.mock('./tauriHelper', async (importOriginal) => ({
  ...await importOriginal<typeof import('./tauriHelper')>(),
  fetchImageBinary: vi.fn(async () => ({
    data: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]).buffer,
    contentType: 'image/png',
  })),
}));

afterEach(() => vi.restoreAllMocks());

it.each([
  { captionPosition: 'top' as const, showCaption: true, autoNumber: true, numberPrefix: '表 ', expected: '表 1: Delivery' },
  { captionPosition: 'bottom' as const, showCaption: true, autoNumber: true, numberPrefix: '表 ', expected: '表 1: Delivery' },
  { captionPosition: 'top' as const, showCaption: false, autoNumber: true, numberPrefix: '表 ', expected: '' },
  { captionPosition: 'top' as const, showCaption: true, autoNumber: false, numberPrefix: '表 ', expected: 'Delivery' },
  { captionPosition: 'top' as const, showCaption: true, autoNumber: true, numberPrefix: '', expected: '1: Delivery' },
])('exports table captions with settings %j', async (config) => {
  let exportedBlob: Blob | undefined;
  vi.stubGlobal('URL', {
    createObjectURL: (blob: Blob) => { exportedBlob = blob; return 'blob:document'; },
    revokeObjectURL: vi.fn(),
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const base = PRESET_THEMES[0];
  const table = '| Format | Purpose |\n| --- | --- |\n| HTML | Archive |';
  try {
    await exportToDocx(`<!-- caption: Table 9: Delivery -->\n\n${table}\n\n<!-- table-caption: Next -->\n\n\n${table}\n\n![Figure](a.png)`, DEFAULT_DOCUMENT_META, {
      ...base,
      cover: { ...base.cover, showCover: false },
      toc: { ...base.toc, show: false },
      style: {
        ...base.style,
        tableCaptionConfig: { ...base.style.tableCaptionConfig!, ...config, captionAlign: 'right' },
        imageConfig: { ...base.style.imageConfig!, showCaption: true, autoNumber: true, numberPrefix: '图 ' },
      },
    });
    const files = unzipSync(new Uint8Array(await exportedBlob!.arrayBuffer()));
    const xml = strFromU8(files['word/document.xml']);
    const documentXml = new DOMParser().parseFromString(xml, 'application/xml');
    const body = documentXml.getElementsByTagName('w:body')[0];
    const children = Array.from(body.children);
    expect(body.getElementsByTagName('w:tbl')).toHaveLength(2);
    expect(xml).not.toContain('caption:');
    expect(xml).toContain('图 1: Figure');
    if (config.showCaption) {
      const captionIndex = children.findIndex((child) => child.textContent === config.expected);
      const tableIndex = children.findIndex((child) => child.tagName === 'w:tbl');
      expect(captionIndex).toBeGreaterThanOrEqual(0);
      expect(captionIndex).toBe(tableIndex + (config.captionPosition === 'top' ? -1 : 1));
      expect(children[captionIndex].getElementsByTagName('w:jc')[0]?.getAttribute('w:val')).toBe('right');
      expect(xml).toContain(config.autoNumber ? `${config.numberPrefix}2: Next` : 'Next');
      expect(xml).not.toContain('Table 9:');
    } else {
      expect(xml).not.toContain('Delivery');
      expect(xml).not.toContain('Next');
    }
  } finally {
    vi.unstubAllGlobals();
  }
});

it('keeps outer range styles inside a nested range and restores them after exiting', async () => {
  let exportedBlob: Blob | undefined;
  vi.stubGlobal('URL', {
    createObjectURL: (blob: Blob) => { exportedBlob = blob; return 'blob:document'; },
    revokeObjectURL: vi.fn(),
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const base = PRESET_THEMES[0];
  const body = `<!--sdc:scope
p { font-size: 9pt; line-height: 1.45 }
-->

外层段落

<!--sdc:scope p { color: #ff0000 }-->

内层段落

<!--/sdc:scope-->

回到外层

<!--/sdc:scope-->`;
  try {
    await exportToDocx(body, DEFAULT_DOCUMENT_META, {
      ...base,
      cover: { ...base.cover, showCover: false },
      toc: { ...base.toc, show: false },
    });
    const files = unzipSync(new Uint8Array(await exportedBlob!.arrayBuffer()));
    const xml = strFromU8(files['word/document.xml']);
    const documentXml = new DOMParser().parseFromString(xml, 'application/xml');
    const paragraph = (text: string) => Array.from(documentXml.getElementsByTagName('w:p'))
      .find(node => node.textContent?.trim() === text);
    const sizeOf = (text: string) => paragraph(text)?.getElementsByTagName('w:sz')[0]?.getAttribute('w:val');
    const colorOf = (text: string) => paragraph(text)?.getElementsByTagName('w:color')[0]?.getAttribute('w:val');

    expect(sizeOf('外层段落')).toBe('18');
    // 内层只声明了 color：字号必须继承外层，而不是退回默认 22
    expect(sizeOf('内层段落')).toBe('18');
    expect(colorOf('内层段落')).toBe('FF0000');
    // 退出内层后外层样式回归
    expect(sizeOf('回到外层')).toBe('18');
    expect(colorOf('回到外层')).not.toBe('FF0000');
    expect(xml).not.toContain('sdc:scope');
  } finally {
    vi.unstubAllGlobals();
  }
});

it('writes custom page margins to Word section settings', async () => {
  let exportedBlob: Blob | undefined;
  vi.stubGlobal('URL', {
    createObjectURL: (blob: Blob) => { exportedBlob = blob; return 'blob:document'; },
    revokeObjectURL: vi.fn(),
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const base = PRESET_THEMES[0];
  try {
    await exportToDocx('# Content', DEFAULT_DOCUMENT_META, {
      ...base,
      cover: { ...base.cover, showCover: false },
      toc: { ...base.toc, show: false },
      pageLayout: { margins: { top: 12, right: 13, bottom: 14, left: 16 }, showSafeMarginGuides: false },
    });
    const files = unzipSync(new Uint8Array(await exportedBlob!.arrayBuffer()));
    expect(strFromU8(files['word/document.xml'])).toMatch(/<w:pgMar[^>]*w:top="680"[^>]*w:right="737"[^>]*w:bottom="794"[^>]*w:left="907"/);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('exports infographic SVG and a real PNG fallback with a numbered caption', async () => {
  let exportedBlob: Blob | undefined;
  vi.stubGlobal('URL', {
    createObjectURL: (blob: Blob) => { exportedBlob = blob; return 'blob:document'; },
    revokeObjectURL: vi.fn(),
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const base = PRESET_THEMES[0];
  try {
    await exportToDocx('<!-- caption: Growth -->\n\n```infographic\ninfographic list-row-horizontal-icon-arrow\ndata\n  title Growth\n```', DEFAULT_DOCUMENT_META, {
      ...base,
      cover: { ...base.cover, showCover: false },
      toc: { ...base.toc, show: false },
    });
    const files = unzipSync(new Uint8Array(await exportedBlob!.arrayBuffer()));
    const media = Object.entries(files).filter(([path]) => path.startsWith('word/media/'));
    expect(media.some(([path, data]) => path.endsWith('.svg') && strFromU8(data).includes('<text>Growth</text>'))).toBe(true);
    expect(media.some(([path, data]) => path.endsWith('.png') && data[0] === 137)).toBe(true);
    const xml = strFromU8(files['word/document.xml']);
    expect(xml).toContain('asvg:svgBlip');
    expect(xml).toContain('图 1: Growth');
    expect(xml).not.toContain('infographic list-row-horizontal-icon-arrow');
  } finally {
    vi.unstubAllGlobals();
  }
});

it('keeps infographic source in Word when rendering fails', async () => {
  vi.mocked(renderInfographicImage).mockRejectedValueOnce(new Error('Invalid syntax'));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  let exportedBlob: Blob | undefined;
  vi.stubGlobal('URL', {
    createObjectURL: (blob: Blob) => { exportedBlob = blob; return 'blob:document'; },
    revokeObjectURL: vi.fn(),
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const base = PRESET_THEMES[0];
  try {
    await exportToDocx('```infographic\ninfographic invalid-template\n```', DEFAULT_DOCUMENT_META, {
      ...base, cover: { ...base.cover, showCover: false }, toc: { ...base.toc, show: false },
    });
    const files = unzipSync(new Uint8Array(await exportedBlob!.arrayBuffer()));
    expect(strFromU8(files['word/document.xml'])).toContain('infographic invalid-template');
  } finally {
    vi.unstubAllGlobals();
  }
});

it.each(['minimal-header', 'minimal-logo'])('exports %s before body content without a standalone cover page break', async (coverStyle) => {
  let exportedBlob: Blob | undefined;
  vi.stubGlobal('URL', {
    createObjectURL: (blob: Blob) => { exportedBlob = blob; return 'blob:document'; },
    revokeObjectURL: vi.fn(),
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const base = PRESET_THEMES[0];
  try {
    await exportToDocx('# 正文标题\n\n正文内容', { ...DEFAULT_DOCUMENT_META, title: '季度经营报告', number: 'DOC-2026-0891' }, {
      ...base,
      cover: { ...base.cover, coverStyle, showCover: true, logoUrl: 'brand.png' },
      toc: { ...base.toc, show: false },
    });
    const files = unzipSync(new Uint8Array(await exportedBlob!.arrayBuffer()));
    const xml = strFromU8(files['word/document.xml']);
    expect(xml).toContain('季度经营报告');
    expect(xml).toContain('正文标题');
    expect(xml.indexOf('季度经营报告')).toBeLessThan(xml.indexOf('正文标题'));
    expect(xml).not.toMatch(/w:type="page"/);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('rasterizes SVG images to PNG in Word documents', async () => {
  let exportedBlob: Blob | undefined;
  vi.stubGlobal('URL', {
    createObjectURL: (blob: Blob) => { exportedBlob = blob; return 'blob:document'; },
    revokeObjectURL: vi.fn(),
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({
    width: 64,
    height: 32,
    close: vi.fn(),
  })));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ({
    drawImage: vi.fn(),
  }) as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback) => {
    callback(new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], { type: 'image/png' }));
  });
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.mocked(fetchImageBinary).mockResolvedValueOnce({
    data: await new Blob(['<svg xmlns="http://www.w3.org/2000/svg"/>']).arrayBuffer(),
    contentType: 'image/svg+xml',
  });
  const base = PRESET_THEMES[0];
  try {
    await exportToDocx('![矢量图](https://example.com/diagram.svg)', DEFAULT_DOCUMENT_META, {
      ...base,
      cover: { ...base.cover, showCover: false },
      toc: { ...base.toc, show: false },
    });
    expect(warning.mock.calls).toEqual([]);
    const files = unzipSync(new Uint8Array(await exportedBlob!.arrayBuffer()));
    const mediaFiles = Object.entries(files).filter(([path]) => /^word\/media\/[^/]+$/.test(path));
    const svg = mediaFiles.find(([path]) => path.endsWith('.svg'))?.[1];
    const png = mediaFiles.find(([path]) => path.endsWith('.png'))?.[1];
    const relationships = new DOMParser().parseFromString(strFromU8(files['word/_rels/document.xml.rels']), 'application/xml');
    const relationshipElements = Array.from(relationships.getElementsByTagName('Relationship'));
    const svgRelationship = relationshipElements.find((relationship) => relationship.getAttribute('Target')?.endsWith('.svg'));
    const pngRelationship = relationshipElements.find((relationship) => relationship.getAttribute('Target')?.endsWith('.png'));
    const documentXml = new DOMParser().parseFromString(strFromU8(files['word/document.xml']), 'application/xml');
    const extent = documentXml.getElementsByTagName('wp:extent')[0];
    const svgBlip = documentXml.getElementsByTagName('asvg:svgBlip')[0];
    const blip = documentXml.getElementsByTagName('a:blip')[0];
    expect(svg).toBeDefined();
    expect(new TextDecoder().decode(svg)).toContain('<svg');
    expect(Array.from(png!.slice(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    expect(svgRelationship).toBeDefined();
    expect(pngRelationship).toBeDefined();
    expect(svgBlip.getAttribute('r:embed')).toBe(svgRelationship?.getAttribute('Id'));
    expect(blip.getAttribute('r:embed')).toBe(pngRelationship?.getAttribute('Id'));
    expect(Number(extent.getAttribute('cx')) / 9525).toBeCloseTo(64);
    expect(Number(extent.getAttribute('cy')) / 9525).toBeCloseTo(32);
    expect(Number(extent.getAttribute('cx')) / Number(extent.getAttribute('cy'))).toBeCloseTo(2);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('embeds SVG when browser rasterization for the fallback fails', async () => {
  let exportedBlob: Blob | undefined;
  vi.stubGlobal('URL', {
    createObjectURL: (blob: Blob) => { exportedBlob = blob; return 'blob:document'; },
    revokeObjectURL: vi.fn(),
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  vi.stubGlobal('createImageBitmap', vi.fn().mockRejectedValue(new Error('SVG decoding failed')));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.mocked(fetchImageBinary).mockResolvedValueOnce({
    data: await new Blob(['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 32"><circle r="20"/></svg>']).arrayBuffer(),
    contentType: 'image/svg+xml',
  });
  const base = PRESET_THEMES[0];
  try {
    await exportToDocx('![矢量图](diagram.svg)', DEFAULT_DOCUMENT_META, {
      ...base,
      cover: { ...base.cover, showCover: false },
      toc: { ...base.toc, show: false },
    });
    const files = unzipSync(new Uint8Array(await exportedBlob!.arrayBuffer()));
    const svg = Object.entries(files).find(([path]) => path.endsWith('.svg'))?.[1];
    const documentXml = new DOMParser().parseFromString(strFromU8(files['word/document.xml']), 'application/xml');
    const extent = documentXml.getElementsByTagName('wp:extent')[0];
    expect(svg).toBeDefined();
    expect(new TextDecoder().decode(svg)).toContain('<circle');
    expect(documentXml.getElementsByTagName('asvg:svgBlip').length).toBeGreaterThan(0);
    expect(Number(extent.getAttribute('cx')) / Number(extent.getAttribute('cy'))).toBeCloseTo(2);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('preserves empty left footer and image caption prefix in Word', async () => {
  let exportedBlob: Blob | undefined;
  vi.stubGlobal('URL', {
    createObjectURL: (blob: Blob) => { exportedBlob = blob; return 'blob:document'; },
    revokeObjectURL: vi.fn(),
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const base = PRESET_THEMES[0];
  try {
    await exportToDocx('![图像说明](a.png)', { ...DEFAULT_DOCUMENT_META, organization: 'Only in organization' }, {
      ...base,
      cover: { ...base.cover, showCover: false },
      toc: { ...base.toc, show: false },
      footer: { ...base.footer, show: true, leftText: '', centerText: '', rightText: '', pageNumberFormat: 'none' },
      style: { ...base.style, imageConfig: { ...base.style.imageConfig!, numberPrefix: '' } },
    });
    const files = unzipSync(new Uint8Array(await exportedBlob!.arrayBuffer()));
    const footers = Object.entries(files).filter(([name]) => /^word\/footer\d+\.xml$/.test(name))
      .map(([, bytes]) => strFromU8(bytes)).join('');
    const documentXml = strFromU8(files['word/document.xml']);
    expect(footers).not.toContain('Only in organization');
    expect(documentXml).toContain('1: 图像说明');
    expect(documentXml).not.toContain('图 1: 图像说明');
  } finally {
    vi.unstubAllGlobals();
  }
});

it('keeps an explicitly empty right header blank in Word', async () => {
  let exportedBlob: Blob | undefined;
  vi.stubGlobal('URL', {
    createObjectURL: (blob: Blob) => { exportedBlob = blob; return 'blob:document'; },
    revokeObjectURL: vi.fn(),
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const base = PRESET_THEMES[0];
  try {
    await exportToDocx('# Body', { ...DEFAULT_DOCUMENT_META, title: 'Only in document title' }, {
      ...base,
      cover: { ...base.cover, showCover: false },
      toc: { ...base.toc, show: false },
      header: { ...base.header, show: true, leftText: '', centerText: '', rightText: '' },
    });
    const files = unzipSync(new Uint8Array(await exportedBlob!.arrayBuffer()));
    const headers = Object.entries(files).filter(([name]) => /^word\/header\d+\.xml$/.test(name))
      .map(([, bytes]) => strFromU8(bytes)).join('');
    expect(headers).not.toContain('Only in document title');
  } finally {
    vi.unstubAllGlobals();
  }
});

it.each(['light', 'dark'] as const)('exports editable %s highlighted SQL with blank lines', async (codeTheme) => {
  let exportedBlob: Blob | undefined;
  vi.stubGlobal('URL', {
    createObjectURL: (blob: Blob) => { exportedBlob = blob; return 'blob:document'; },
    revokeObjectURL: vi.fn(),
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const base = PRESET_THEMES[0];
  try {
    await exportToDocx('```sql\n  SELECT name FROM users;\n\nWHERE id = 1;\n```', DEFAULT_DOCUMENT_META, {
      ...base,
      style: { ...base.style, codeTheme },
      cover: { ...base.cover, showCover: false },
      toc: { ...base.toc, show: false },
    });
    const files = unzipSync(new Uint8Array(await exportedBlob!.arrayBuffer()));
    const xml = new DOMParser().parseFromString(strFromU8(files['word/document.xml']), 'application/xml');
    const paragraphs = Array.from(xml.getElementsByTagName('w:p'))
      .filter(paragraph => paragraph.getElementsByTagName('w:shd').length > 0);
    expect(paragraphs.map(paragraph => Array.from(paragraph.getElementsByTagName('w:t'))
      .map(text => text.textContent).join(''))).toEqual(['  SELECT name FROM users;', '', 'WHERE id = 1;']);
    expect(paragraphs[0].getElementsByTagName('w:t')[0]?.getAttribute('xml:space')).toBe('preserve');
    expect(paragraphs[0].getElementsByTagName('w:r').length).toBeGreaterThan(1);
    const keywordRun = Array.from(paragraphs[0].getElementsByTagName('w:r'))
      .find(run => run.getElementsByTagName('w:t')[0]?.textContent === 'SELECT');
    expect(keywordRun?.getElementsByTagName('w:color')[0]?.getAttribute('w:val'))
      .toBe(codeTheme === 'light' ? 'A21CAF' : 'F0ABFC');
    expect(paragraphs[0].getElementsByTagName('w:shd')[0]?.getAttribute('w:fill'))
      .toBe(codeTheme === 'light' ? 'F1F5F9' : '0F172A');
  } finally {
    vi.unstubAllGlobals();
  }
});

it('preserves unknown-language code literally without embedding HTML markup', async () => {
  let exportedBlob: Blob | undefined;
  vi.stubGlobal('URL', {
    createObjectURL: (blob: Blob) => { exportedBlob = blob; return 'blob:document'; },
    revokeObjectURL: vi.fn(),
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const base = PRESET_THEMES[0];
  try {
    await exportToDocx('```not-a-language\n  <tag> & text\n```', DEFAULT_DOCUMENT_META, {
      ...base,
      cover: { ...base.cover, showCover: false },
      toc: { ...base.toc, show: false },
    });
    const files = unzipSync(new Uint8Array(await exportedBlob!.arrayBuffer()));
    const xml = new DOMParser().parseFromString(strFromU8(files['word/document.xml']), 'application/xml');
    const code = Array.from(xml.getElementsByTagName('w:p'))
      .find(paragraph => paragraph.getElementsByTagName('w:shd').length > 0);
    expect(code?.getElementsByTagName('w:t')[0]?.textContent).toBe('  <tag> & text');
    expect(code?.getElementsByTagName('w:r').length).toBe(1);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('separates code blocks from each other and surrounding text without spacing their lines', async () => {
  let exportedBlob: Blob | undefined;
  vi.stubGlobal('URL', {
    createObjectURL: (blob: Blob) => { exportedBlob = blob; return 'blob:document'; },
    revokeObjectURL: vi.fn(),
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const base = PRESET_THEMES[0];
  try {
    await exportToDocx('Before\n\n```json\n{\n  "ok": true\n}\n```\n\n```ts\nconst done = true;\n```\n\nAfter', DEFAULT_DOCUMENT_META, {
      ...base,
      cover: { ...base.cover, showCover: false },
      toc: { ...base.toc, show: false },
    });
    const files = unzipSync(new Uint8Array(await exportedBlob!.arrayBuffer()));
    const xml = new DOMParser().parseFromString(strFromU8(files['word/document.xml']), 'application/xml');
    const codeParagraphs = Array.from(xml.getElementsByTagName('w:p'))
      .filter(paragraph => paragraph.getElementsByTagName('w:shd').length > 0);
    const spacing = codeParagraphs.map(paragraph => {
      const element = paragraph.getElementsByTagName('w:spacing')[0];
      return [element?.getAttribute('w:before'), element?.getAttribute('w:after')];
    });
    expect(spacing).toEqual([['0', '0'], ['0', '0'], ['0', '0'], ['0', '0']]);
    const paragraphs = Array.from(xml.getElementsByTagName('w:p'));
    const codeIndexes = codeParagraphs.map(paragraph => paragraphs.indexOf(paragraph));
    const isSpacer = (paragraph: Element | undefined) => paragraph?.getElementsByTagName('w:shd').length === 0
      && paragraph.getElementsByTagName('w:spacing')[0]?.getAttribute('w:before') === '160'
      && paragraph.getElementsByTagName('w:t')[0]?.textContent === ' ';
    expect(isSpacer(paragraphs[codeIndexes[0] - 1])).toBe(true);
    expect(codeIndexes[1] - codeIndexes[0]).toBe(1);
    expect(codeIndexes[2] - codeIndexes[1]).toBe(1);
    expect(codeIndexes[3] - codeIndexes[2]).toBe(2);
    expect(isSpacer(paragraphs[codeIndexes[2] + 1])).toBe(true);
    expect(isSpacer(paragraphs[codeIndexes[3] + 1])).toBe(true);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('exports exact metadata references and Word chapter fields', async () => {
  let exportedBlob: Blob | undefined;
  vi.stubGlobal('URL', {
    createObjectURL: (blob: Blob) => { exportedBlob = blob; return 'blob:document'; },
    revokeObjectURL: vi.fn(),
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const base = PRESET_THEMES[0];
  try {
    await exportToDocx('# 第一章\n\n## 第二节', { ...DEFAULT_DOCUMENT_META, title: '动态标题' }, {
      ...base,
      cover: { ...base.cover, coverlist: [{ label: '标题', value: '@title' }] },
      header: { ...base.header, show: true, leftText: '@h1', centerText: '@title', rightText: '文字@title' },
      footer: { ...base.footer, show: true, leftText: '@h2', centerText: '@number', rightText: '@version' },
    });
    const files = unzipSync(new Uint8Array(await exportedBlob!.arrayBuffer()));
    const xml = strFromU8(files['word/document.xml']);
    const styles = strFromU8(files['word/styles.xml']);
    const headerParts = Object.entries(files).filter(([name]) => /^word\/header\d+\.xml$/.test(name))
      .map(([, bytes]) => strFromU8(bytes));
    const footerParts = Object.entries(files).filter(([name]) => /^word\/footer\d+\.xml$/.test(name))
      .map(([, bytes]) => strFromU8(bytes));
    const headers = headerParts.join('');
    const footers = footerParts.join('');
    expect(xml).toContain('动态标题');
    expect(xml).toContain('<w:pStyle w:val="Heading1"/>');
    expect(xml).toContain('<w:pStyle w:val="Heading2"/>');
    expect(styles).toContain('w:styleId="Heading1"');
    expect(styles).toContain('w:styleId="Heading2"');
    expect(headers).toContain('STYLEREF');
    expect(headers).toContain('STYLEREF 1');
    expect(headers).toContain('MERGEFORMAT');
    expect(headers).toContain('<w:sz w:val="18"/>');
    expect(headers).toMatch(/<w:color[^>]*w:val="94a3b8"/i);
    expect(headers).toContain('第一章');
    const styleRefFields = headers.match(/<w:fldSimple\b[\s\S]*?<\/w:fldSimple>/g) || [];
    expect(styleRefFields.length).toBeGreaterThan(0);
    expect(styleRefFields.every((field) => !/<w:t[^>]*\/>/.test(field))).toBe(true);
    expect(headerParts.some((part) => part.includes('动态标题') && !part.includes('STYLEREF'))).toBe(true);
    expect(headers).toContain('文字@title');
    expect(headers).toContain('动态标题');
    expect(footers).toContain('STYLEREF 2');
    expect(footers).toContain('MERGEFORMAT');
    expect(footers).toContain('第二节');
    expect(footerParts.some((part) => part.includes('目 录') && !part.includes('STYLEREF'))).toBe(true);
    expect(footers).not.toContain('>@h2<');
  } finally {
    vi.unstubAllGlobals();
  }
});

it('exports a Mermaid caption with the shared figure number into DOCX', async () => {
  let exportedBlob: Blob | undefined;
  vi.stubGlobal('URL', {
    createObjectURL: (blob: Blob) => { exportedBlob = blob; return 'blob:document'; },
    revokeObjectURL: vi.fn(),
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const base = PRESET_THEMES[0];
  const theme = {
    ...base,
    cover: { ...base.cover, showCover: false },
    toc: { ...base.toc, show: false },
  };

  try {
    await exportToDocx(
      '<!-- caption: 数据处理结构 -->\n\n```mermaid\nflowchart LR\nA --> B\n```\n\n![后续图片](a.png){align=right}',
      DEFAULT_DOCUMENT_META,
      theme,
    );
    expect(exportedBlob).toBeDefined();
    const files = unzipSync(new Uint8Array(await exportedBlob!.arrayBuffer()));
    const xml = strFromU8(files['word/document.xml']);
    expect(xml).toContain('图 1: 数据处理结构');
    expect(xml).toContain('图 2: 后续图片');
    expect(xml).not.toContain('<!-- caption:');
    expect(xml).not.toContain('{align=right}');
    expect(xml).toMatch(/<w:p>\s*<w:pPr>[\s\S]*?<w:jc w:val="right"\/>[\s\S]*?<\/w:pPr>[\s\S]*?<wp:docPr[^>]*descr="后续图片"/);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('uses the theme image alignment for standalone images without an align suffix', async () => {
  let exportedBlob: Blob | undefined;
  vi.stubGlobal('URL', {
    createObjectURL: (blob: Blob) => { exportedBlob = blob; return 'blob:document'; },
    revokeObjectURL: vi.fn(),
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const base = PRESET_THEMES[0];
  try {
    await exportToDocx('![主题对齐](a.png)', DEFAULT_DOCUMENT_META, {
      ...base,
      cover: { ...base.cover, showCover: false },
      toc: { ...base.toc, show: false },
      style: { ...base.style, imageConfig: { ...base.style.imageConfig!, captionAlign: 'right' } },
    });
    const files = unzipSync(new Uint8Array(await exportedBlob!.arrayBuffer()));
    const xml = strFromU8(files['word/document.xml']);
    expect(xml).toMatch(/<w:p>\s*<w:pPr>[\s\S]*?<w:jc w:val="right"\/>[\s\S]*?<\/w:pPr>[\s\S]*?<wp:docPr[^>]*descr="主题对齐"/);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('falls back to the first-level Word field when no second-level heading exists', async () => {
  let exportedBlob: Blob | undefined;
  vi.stubGlobal('URL', {
    createObjectURL: (blob: Blob) => { exportedBlob = blob; return 'blob:document'; },
    revokeObjectURL: vi.fn(),
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const base = PRESET_THEMES[0];
  try {
    await exportToDocx('# 第一章', DEFAULT_DOCUMENT_META, {
      ...base,
      cover: { ...base.cover, showCover: false },
      toc: { ...base.toc, show: false },
      header: { ...base.header, show: true, leftText: '@h2' },
    });
    const files = unzipSync(new Uint8Array(await exportedBlob!.arrayBuffer()));
    const headers = Object.entries(files).filter(([name]) => /^word\/header\d+\.xml$/.test(name))
      .map(([, bytes]) => strFromU8(bytes)).join('');
    expect(headers).toContain('STYLEREF');
    expect(headers).toContain('STYLEREF 1');
    expect(headers).not.toContain('STYLEREF 2');
  } finally {
    vi.unstubAllGlobals();
  }
});

it('uses infographic fence dimensions and alignment in Word', async () => {
  vi.mocked(renderInfographicImage).mockResolvedValueOnce({
    svg: Uint8Array.from(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="120"/>')),
    png: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    width: 320,
    height: 120,
  });
  let exportedBlob: Blob | undefined;
  vi.stubGlobal('URL', {
    createObjectURL: (blob: Blob) => { exportedBlob = blob; return 'blob:document'; },
    revokeObjectURL: vi.fn(),
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const base = PRESET_THEMES[0];
  const source = 'infographic list-row-horizontal-icon-arrow\ndata\n  title Growth';
  try {
    await exportToDocx(`\`\`\`infographic {w=320 h=120 align=right}\n${source}\n\`\`\``, DEFAULT_DOCUMENT_META, {
      ...base, cover: { ...base.cover, showCover: false }, toc: { ...base.toc, show: false },
    });
    expect(renderInfographicImage).toHaveBeenLastCalledWith(source, { width: 320, height: 120, align: 'right' });
    const files = unzipSync(new Uint8Array(await exportedBlob!.arrayBuffer()));
    const xml = new DOMParser().parseFromString(strFromU8(files['word/document.xml']), 'application/xml');
    const extent = xml.getElementsByTagName('wp:extent')[0];
    expect(Number(extent.getAttribute('cx')) / 9525).toBe(320);
    expect(Number(extent.getAttribute('cy')) / 9525).toBe(120);
    expect(strFromU8(files['word/document.xml'])).toContain('<w:jc w:val="right"');
  } finally {
    vi.unstubAllGlobals();
  }
});

it.each(['minimal-header', 'minimal-logo'])('disables the TOC and hides the first-page header for %s in Word', async (coverStyle) => {
  let exportedBlob: Blob | undefined;
  vi.stubGlobal('URL', {
    createObjectURL: (blob: Blob) => { exportedBlob = blob; return 'blob:document'; },
    revokeObjectURL: vi.fn(),
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const base = PRESET_THEMES[0];
  try {
    await exportToDocx('# 第一页\n\n正文\n\n<!-- pagebreak -->\n\n# 第二页', DEFAULT_DOCUMENT_META, {
      ...base,
      cover: { ...base.cover, coverStyle, showCover: true },
      toc: { ...base.toc, show: true, title: '不应生成的目录' },
      header: { ...base.header, show: true, hideOnCover: true, leftText: '页眉标记' },
    });
    const files = unzipSync(new Uint8Array(await exportedBlob!.arrayBuffer()));
    const bodyXml = new DOMParser().parseFromString(strFromU8(files['word/document.xml']), 'application/xml');
    const relationships = new DOMParser().parseFromString(strFromU8(files['word/_rels/document.xml.rels']), 'application/xml');
    const headerByType = new Map(Array.from(bodyXml.getElementsByTagName('w:headerReference')).map((reference) => {
      const relationship = Array.from(relationships.getElementsByTagName('Relationship'))
        .find((item) => item.getAttribute('Id') === reference.getAttribute('r:id'))!;
      const target = relationship.getAttribute('Target')!;
      return [reference.getAttribute('w:type')!, strFromU8(files[`word/${target}`])];
    }));
    expect(strFromU8(files['word/document.xml'])).not.toContain('不应生成的目录');
    expect(headerByType.get('first')).not.toContain('页眉标记');
    expect(headerByType.get('default')).toContain('页眉标记');
  } finally {
    vi.unstubAllGlobals();
  }
});

it('uses an in-document Word TOC field for manual placement', async () => {
  let exportedBlob: Blob | undefined;
  vi.stubGlobal('URL', {
    createObjectURL: (blob: Blob) => { exportedBlob = blob; return 'blob:document'; },
    revokeObjectURL: vi.fn(),
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const base = PRESET_THEMES[0];

  try {
    await exportToDocx('# 摘要\n\n[TOC]\n\n# 第一章\n\n正文', DEFAULT_DOCUMENT_META, {
      ...base,
      cover: { ...base.cover, showCover: false },
      toc: { ...base.toc, show: true, insertionMode: 'manual', resetPageNumberAfterToc: true },
    });
    const files = unzipSync(new Uint8Array(await exportedBlob!.arrayBuffer()));
    const documentXml = strFromU8(files['word/document.xml']);
    expect(documentXml).not.toContain('[TOC]');
    expect(documentXml).toContain('目录概览');
    expect(documentXml).toMatch(/TOC|PAGEREF/i);
    expect(documentXml).toContain('摘要');
    expect(documentXml).toContain('第一章');
  } finally {
    vi.unstubAllGlobals();
  }
});