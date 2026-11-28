import { describe, expect, it } from 'vitest';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { getRegisteredThemes } from '../themes/themeRegistry';
import { DEFAULT_DOCUMENT_META } from '../data/defaultDocumentMeta';
import type { SangDocument } from '../types';
import { createDocumentAsset, packSangDocument, SANG_DOCUMENT_FORMAT_VERSION, unpackSangDocument } from './documentPackage';

describe('SangDocCraft document package', () => {
  const meta = { ...DEFAULT_DOCUMENT_META, title: '测试文档', author: '测试作者' };

  it('round-trips document content and stores duplicate image data once', async () => {
    const data = new Uint8Array([1, 2, 3, 4]);
    const asset = await createDocumentAsset(data, {
      fileName: 'logo.png',
      description: '项目标志',
      mediaType: 'image/png',
    });
    const document: SangDocument = {
      id: 'doc-test',
      title: '测试文档',
      createdAt: '2026-09-15T00:00:00.000Z',
      modifiedAt: '2026-09-15T01:00:00.000Z',
      markdown: `# 测试\n\n![标志](@images/${asset.id})`,
      meta,
      theme: getRegisteredThemes()[0],
      settings: { historyEnabled: true, historyIdleMinutes: 10 },
      history: [],
      chatSessions: [{
        id: 'session-1',
        documentId: 'doc-test',
        title: '测试对话',
        createdAt: '2026-09-15T00:30:00.000Z',
        updatedAt: '2026-09-15T00:40:00.000Z',
        messages: [{ role: 'assistant', content: '已完成文档检查。' }],
      }],
      assets: [asset, { ...asset, fileName: 'duplicate.png' }],
    };

    const packed = packSangDocument(document);
    const files = unzipSync(packed);
    expect(JSON.parse(new TextDecoder().decode(files['manifest.json'])).formatVersion).toBe(SANG_DOCUMENT_FORMAT_VERSION);
    expect(JSON.parse(new TextDecoder().decode(files['meta.json']))).toEqual(meta);
    expect(JSON.parse(new TextDecoder().decode(files['theme.json']))).not.toHaveProperty('meta');
    expect(Object.keys(files).filter((path) => path.startsWith('images/'))).toHaveLength(1);

    const unpacked = await unpackSangDocument(packed);
    expect(unpacked).toMatchObject({
      id: document.id,
      title: document.title,
      markdown: document.markdown,
      meta: document.meta,
      theme: document.theme,
      settings: document.settings,
      history: document.history,
      chatSessions: document.chatSessions,
    });
    expect(unpacked.assets).toHaveLength(1);
    expect(unpacked.assets[0].description).toBe('项目标志');
    expect([...unpacked.assets[0].data]).toEqual([...data]);

    delete files['chats.json'];
    const legacyUnpacked = await unpackSangDocument(zipSync(files));
    expect(legacyUnpacked.chatSessions).toEqual([]);
  });

  it('rejects a package with missing required files', async () => {
    await expect(unpackSangDocument(packSangDocument({
      id: 'doc-empty',
      title: '空文档',
      createdAt: '2026-09-15T00:00:00.000Z',
      modifiedAt: '2026-09-15T00:00:00.000Z',
      markdown: '',
      meta,
      theme: getRegisteredThemes()[0],
      settings: { historyEnabled: false, historyIdleMinutes: 10 },
      history: [],
      chatSessions: [],
      assets: [],
    }).slice(0, 10))).rejects.toThrow('有效的 .sdc 文件');
  });

  it('round-trips AI sessions and their image bytes', async () => {
    const document: SangDocument = {
      id: 'doc-ai', title: 'AI', createdAt: '', modifiedAt: '', markdown: '', meta,
      theme: getRegisteredThemes()[0], settings: { historyEnabled: false, historyIdleMinutes: 10 },
      history: [], chatSessions: [], assets: [],
      aiData: {
        snapshot: { activeSessionId: 'session-one', sessions: [{ id: 'session-one', title: '对话', updatedAt: 1, entries: [], requests: [], responseItems: [{ role: 'user', content: 'hello' }] }] },
        images: [{ sessionId: 'session-one', imageId: 'image-one', type: 'image/png', data: new Uint8Array([1, 2, 3]) }],
      },
    };
    const files = unzipSync(packSangDocument(document));
    expect(files['ai/images/session-one/image-one']).toEqual(new Uint8Array([1, 2, 3]));
    expect((await unpackSangDocument(zipSync(files))).aiData).toEqual(document.aiData);
    delete files['ai/images/session-one/image-one'];
    await expect(unpackSangDocument(zipSync(files))).rejects.toThrow('AI 对话图片缺失');
  });

  it('preserves distinct image references even when their bytes are identical', async () => {
    const asset = await createDocumentAsset(new Uint8Array([4, 5, 6]), { fileName: 'image.png', description: '文档图片', mediaType: 'image/png' });
    const document: SangDocument = {
      id: 'doc-images', title: '图片', createdAt: '', modifiedAt: '',
      markdown: `![文档](@images/${asset.id}) ![素材](@library/${asset.id}) ![副本](@images/img-different)`,
      meta, theme: getRegisteredThemes()[0], settings: { historyEnabled: false, historyIdleMinutes: 10 },
      history: [], chatSessions: [], assets: [asset, { ...asset, scope: 'library', description: '素材库图片' }, { ...asset, id: 'img-different', description: '另一张图片' }],
    };
    const restored = await unpackSangDocument(packSangDocument(document));
    expect(restored.assets.map(item => [item.scope, item.id, item.description])).toEqual([
      ['document', asset.id, '文档图片'], ['library', asset.id, '素材库图片'], ['document', 'img-different', '另一张图片'],
    ]);
    expect(() => packSangDocument({ ...document, assets: [asset, { ...asset, scope: 'library', sha256: 'different' }] })).toThrow('图片路径冲突');
  });

  it('opens legacy themes without a cover configuration', async () => {
    const document: SangDocument = {
      id: 'doc-legacy',
      title: '旧版文档',
      createdAt: '2026-09-15T00:00:00.000Z',
      modifiedAt: '2026-09-15T00:00:00.000Z',
      markdown: '# 旧版文档',
      meta,
      theme: getRegisteredThemes()[0],
      settings: { historyEnabled: false, historyIdleMinutes: 10 },
      history: [],
      chatSessions: [],
      assets: [],
    };
    const files = unzipSync(packSangDocument(document));
    const legacyTheme = { ...document.theme, meta: { ...document.meta, logoUrl: 'https://example.com/old-logo.png' } } as Record<string, unknown>;
    delete legacyTheme.cover;
    delete files['meta.json'];
    files['manifest.json'] = strToU8(JSON.stringify({ ...JSON.parse(new TextDecoder().decode(files['manifest.json'])), formatVersion: 1 }));
    files['theme.json'] = strToU8(JSON.stringify(legacyTheme));

    const unpacked = await unpackSangDocument(zipSync(files));

    expect(unpacked.theme.cover).toEqual({
      ...getRegisteredThemes()[0].cover,
      logoUrl: 'https://example.com/old-logo.png',
    });
    expect(unpacked.meta.title).toBe(document.meta.title);
    expect(unpacked.meta).not.toHaveProperty('logoUrl');
    expect(unpacked.theme).not.toHaveProperty('meta');
  });

  it('rejects packages whose history or image index is malformed', async () => {
    const packed = packSangDocument({
      id: 'doc-bad',
      title: '损坏文档',
      createdAt: '2026-09-15T00:00:00.000Z',
      modifiedAt: '2026-09-15T01:00:00.000Z',
      markdown: '# 测试',
      meta,
      theme: getRegisteredThemes()[0],
      settings: { historyEnabled: true, historyIdleMinutes: 10 },
      history: [],
      chatSessions: [],
      assets: [],
    });
    const files = unzipSync(packed);
    files['history.json'] = strToU8('{"not":"an array"}');
    await expect(unpackSangDocument(zipSync(files))).rejects.toThrow('history.json');

    const files2 = unzipSync(packed);
    files2['images.json'] = strToU8('{"images":"nope"}');
    await expect(unpackSangDocument(zipSync(files2))).rejects.toThrow('images.json');
  });

  it('normalizes malformed settings instead of trusting them', async () => {
    const packed = packSangDocument({
      id: 'doc-settings',
      title: '配置文档',
      createdAt: '2026-09-15T00:00:00.000Z',
      modifiedAt: '2026-09-15T01:00:00.000Z',
      markdown: '# 测试',
      meta,
      theme: getRegisteredThemes()[0],
      settings: { historyEnabled: true, historyIdleMinutes: 10 },
      history: [],
      chatSessions: [],
      assets: [],
    });
    const files = unzipSync(packed);
    files['settings.json'] = strToU8('{"historyEnabled":"yes","historyIdleMinutes":-3}');
    const unpacked = await unpackSangDocument(zipSync(files));
    expect(unpacked.settings).toEqual({ historyEnabled: false, historyIdleMinutes: 10 });
  });

  it('falls back to default settings when a legacy package has no settings.json', async () => {
    const files = unzipSync(packSangDocument({
      id: 'doc-legacy',
      title: '旧包',
      createdAt: '2025-01-01T00:00:00.000Z',
      modifiedAt: '2025-01-01T00:10:00.000Z',
      markdown: '# 旧文档',
      meta,
      theme: getRegisteredThemes()[0],
      settings: { historyEnabled: true, historyIdleMinutes: 30 },
      history: [],
      chatSessions: [],
      assets: [],
    }));
    delete files['settings.json'];
    const unpacked = await unpackSangDocument(zipSync(files));
    expect(unpacked.settings).toEqual({ historyEnabled: false, historyIdleMinutes: 10 });
  });

  it('rejects packages with too many entries before inflating them all', async () => {
    const files: Record<string, Uint8Array> = {};
    for (let index = 0; index < 5001; index += 1) files[`entries/${index}.json`] = strToU8('{}');
    await expect(unpackSangDocument(zipSync(files))).rejects.toThrow('文档包体积异常');
  });

  it('rejects a tampered entry whose declared size exceeds the unpacking limit', async () => {
    const header = strToU8(JSON.stringify({
      format: 'SangDocCraft',
      formatVersion: SANG_DOCUMENT_FORMAT_VERSION,
      documentId: 'doc-huge',
      title: '炸弹',
      createdAt: '2026-09-15T00:00:00.000Z',
      modifiedAt: '2026-09-15T00:00:00.000Z',
    }));
    const archive = zipSync({ 'manifest.json': header, 'document.md': strToU8('# x') });
    // 直接改写中央目录与本地文件头里的解压后大小字段，模拟伪造大包的压缩炸弹。
    const bytes = new Uint8Array(archive);
    const view = new DataView(bytes.buffer);
    for (let offset = 0; offset < bytes.length - 4; offset += 1) {
      if (view.getUint32(offset, true) === 0x02014b50 || view.getUint32(offset, true) === 0x04034b50) {
        const sizeOffset = offset + (view.getUint32(offset, true) === 0x02014b50 ? 24 : 22);
        view.setUint32(sizeOffset, 600 * 1024 * 1024, true);
      }
    }
    await expect(unpackSangDocument(bytes)).rejects.toThrow('文档包体积异常');
  });
});