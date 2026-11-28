import { strFromU8, strToU8, Unzip, UnzipInflate, zipSync } from 'fflate';
import type {
  DocumentAsset,
  DocumentAssetMetadata,
  DocumentAssetScope,
  DocumentHistoryEntry,
  DocumentSettings,
  DocumentTheme,
  SangDocument,
} from '../types';
import type { DocumentChatSession } from '../types/ai';
import type { AiDocumentData } from './aiDocumentStorage';
import { CURRENT_DOCUMENT_FORMAT_VERSION, migrateDocumentData } from './documentMigrations';

export const SANG_DOCUMENT_EXTENSION = 'sdc';
export const SANG_DOCUMENT_MIME_TYPE = 'application/vnd.sangdoccraft.document+zip';
export const SANG_DOCUMENT_FORMAT_VERSION = CURRENT_DOCUMENT_FORMAT_VERSION;

/** 解包护栏：正常 .sdc 只有几十 MB，超过阈值基本是损坏包或压缩炸弹。 */
const MAX_PACKAGE_ENTRIES = 5000;
const MAX_UNPACKED_BYTES = 512 * 1024 * 1024;
const PACKAGE_TOO_LARGE_MESSAGE = '文档包体积异常，可能已损坏；请重新导出后再试';
const PACKAGE_UNREADABLE_MESSAGE = '无法读取文档包，请确认文件是有效的 .sdc 文件';

interface DocumentManifest {
  format: 'SangDocCraft';
  formatVersion: number;
  documentId: string;
  title: string;
  createdAt: string;
  modifiedAt: string;
}

interface ImageIndex {
  images: DocumentAssetMetadata[];
}

type AiImageMetadata = Omit<AiDocumentData['images'][number], 'data'>;

function aiImagePath(image: AiImageMetadata): string {
  if (!/^[a-z0-9_-]+$/i.test(image.sessionId) || !/^[a-z0-9_-]+$/i.test(image.imageId)) {
    throw new Error('无效的 AI 对话图片 ID');
  }
  return `ai/images/${image.sessionId}/${image.imageId}`;
}

function concatChunks(chunks: Uint8Array[], size: number): Uint8Array {
  if (chunks.length === 1) return chunks[0];
  const output = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.length;
  }
  return output;
}

/**
 * 流式解包：`unzipSync` 会先把所有条目解压完再返回，压缩炸弹可以在此之前吃满内存。
 * 这里改走 `Unzip` 的逐文件回调，用中央目录里的 `originalSize` 在解压前判体积，
 * 并在写入过程中再次累计校验，任何一项超限立即 reject。
 */
function unzipWithLimits(data: Uint8Array): Promise<Record<string, Uint8Array>> {
  return new Promise((resolve, reject) => {
    const files: Record<string, Uint8Array> = {};
    let entryCount = 0;
    let declaredBytes = 0;
    let failure: Error | null = null;
    const fail = (error: Error) => {
      if (failure) return;
      failure = error;
      reject(error);
    };

    const unzip = new Unzip();
    unzip.register(UnzipInflate);
    unzip.onfile = (file) => {
      if (failure) return;
      entryCount += 1;
      declaredBytes += file.originalSize ?? 0;
      if (entryCount > MAX_PACKAGE_ENTRIES || declaredBytes > MAX_UNPACKED_BYTES) {
        fail(new Error(PACKAGE_TOO_LARGE_MESSAGE));
        return;
      }

      const chunks: Uint8Array[] = [];
      let size = 0;
      file.ondata = (error, chunk, final) => {
        if (failure) return;
        if (error) {
          fail(new Error(PACKAGE_UNREADABLE_MESSAGE));
          return;
        }
        chunks.push(chunk);
        size += chunk.length;
        if (size > MAX_UNPACKED_BYTES) {
          fail(new Error(PACKAGE_TOO_LARGE_MESSAGE));
          return;
        }
        if (final) files[file.name] = concatChunks(chunks, size);
      };
      file.start();
    };

    try {
      // 一次 push 整个缓冲区时 fflate 会递归消费连续条目，条目过多会直接栈溢出；
      // 分块喂入可以把递归深度限制在单块内的条目数，同时让体积护栏能尽早中断。
      const chunkSize = 64 * 1024;
      if (data.length === 0) unzip.push(data, true);
      for (let offset = 0; offset < data.length && !failure; offset += chunkSize) {
        const end = Math.min(offset + chunkSize, data.length);
        unzip.push(data.subarray(offset, end), end >= data.length);
      }
    } catch {
      fail(new Error(PACKAGE_UNREADABLE_MESSAGE));
    }
    if (failure) return;
    if (Object.keys(files).length === 0) {
      fail(new Error(PACKAGE_UNREADABLE_MESSAGE));
      return;
    }
    resolve(files);
  });
}

function parseJson<T>(files: Record<string, Uint8Array>, path: string): T {
  const content = files[path];
  if (!content) throw new Error(`文档包缺少 ${path}`);
  try {
    return JSON.parse(strFromU8(content)) as T;
  } catch {
    throw new Error(`文档包中的 ${path} 不是有效 JSON`);
  }
}

function assertAssetId(id: string): void {
  if (!/^[a-z0-9][a-z0-9-]{7,63}$/i.test(id)) {
    throw new Error(`无效的图片 ID: ${id}`);
  }
}

function extensionForMediaType(mediaType: string): string {
  const subtype = mediaType.split('/')[1]?.toLowerCase();
  if (subtype === 'jpeg') return 'jpg';
  return subtype?.replace(/[^a-z0-9]/g, '') || 'bin';
}

function assetPath(asset: DocumentAssetMetadata): string {
  assertAssetId(asset.id);
  return `images/${asset.id}.${extensionForMediaType(asset.mediaType)}`;
}

export async function sha256Hex(data: Uint8Array): Promise<string> {
  const source = new Uint8Array(data);
  const digest = await crypto.subtle.digest('SHA-256', source.buffer);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function createDocumentAsset(
  data: Uint8Array,
  options: {
    fileName: string;
    description?: string;
    mediaType: string;
    scope?: DocumentAssetScope;
  },
): Promise<DocumentAsset> {
  const sha256 = await sha256Hex(data);
  return {
    id: `img-${sha256.slice(0, 24)}`,
    fileName: options.fileName,
    description: options.description || '',
    mediaType: options.mediaType,
    byteLength: data.byteLength,
    sha256,
    scope: options.scope || 'document',
    data,
  };
}

export function packSangDocument(document: SangDocument): Uint8Array {
  const manifest: DocumentManifest = {
    format: 'SangDocCraft',
    formatVersion: SANG_DOCUMENT_FORMAT_VERSION,
    documentId: document.id,
    title: document.title,
    createdAt: document.createdAt,
    modifiedAt: document.modifiedAt,
  };
  const assetsByReference = new Map<string, DocumentAsset>();
  for (const asset of document.assets) {
    assertAssetId(asset.id);
    const reference = `${asset.scope}:${asset.id}`;
    if (!assetsByReference.has(reference)) assetsByReference.set(reference, asset);
  }
  const assets = [...assetsByReference.values()];
  const files: Record<string, Uint8Array> = {
    'manifest.json': strToU8(JSON.stringify(manifest, null, 2)),
    'document.md': strToU8(document.markdown),
    'meta.json': strToU8(JSON.stringify(document.meta, null, 2)),
    'theme.json': strToU8(JSON.stringify(document.theme, null, 2)),
    'images.json': strToU8(JSON.stringify({ images: assets.map(({ data: _, ...metadata }) => metadata) }, null, 2)),
    'settings.json': strToU8(JSON.stringify(document.settings, null, 2)),
    'history.json': strToU8(JSON.stringify(document.history, null, 2)),
    'chats.json': strToU8(JSON.stringify(document.chatSessions, null, 2)),
  };
  const hashesByPath = new Map<string, string>();
  for (const asset of assets) {
    const path = assetPath(asset);
    if (hashesByPath.has(path) && hashesByPath.get(path) !== asset.sha256) throw new Error(`图片路径冲突：${asset.id}`);
    hashesByPath.set(path, asset.sha256);
    files[path] = asset.data;
  }
  if (document.aiData) {
    const images = document.aiData.images.map(({ data: _, ...metadata }) => metadata);
    files['ai/chats.json'] = strToU8(JSON.stringify({ snapshot: document.aiData.snapshot, images }));
    for (const image of document.aiData.images) files[aiImagePath(image)] = image.data;
  }
  return zipSync(files, { level: 6 });
}

export async function unpackSangDocument(data: Uint8Array): Promise<SangDocument> {
  const files = await unzipWithLimits(data);
  const manifest = parseJson<DocumentManifest>(files, 'manifest.json');
  if (manifest.format !== 'SangDocCraft' || manifest.formatVersion < 1 || manifest.formatVersion > SANG_DOCUMENT_FORMAT_VERSION) {
    throw new Error(`不支持的 SangDocCraft 文档版本: ${manifest.formatVersion}`);
  }
  const markdownFile = files['document.md'];
  if (!markdownFile) throw new Error('文档包缺少 document.md');
  const imageIndex = parseJson<ImageIndex>(files, 'images.json');
  if (!imageIndex || !Array.isArray(imageIndex.images)) throw new Error('文档包中的 images.json 无效');
  const assets = await Promise.all(imageIndex.images.map(async (metadata): Promise<DocumentAsset> => {
    const assetData = files[assetPath(metadata)];
    if (!assetData) throw new Error(`文档包缺少图片 ${metadata.id}`);
    if (assetData.byteLength !== metadata.byteLength || await sha256Hex(assetData) !== metadata.sha256) {
      throw new Error(`图片 ${metadata.id} 校验失败`);
    }
    return { ...metadata, data: assetData };
  }));
  const rawHistory = files['history.json'] ? parseJson<unknown>(files, 'history.json') : [];
  if (!Array.isArray(rawHistory)) throw new Error('文档包中的 history.json 不是有效数组');
  const migrated = migrateDocumentData(manifest.formatVersion, {
    meta: files['meta.json'] ? parseJson(files, 'meta.json') : undefined,
    theme: parseJson<DocumentTheme>(files, 'theme.json'),
    history: rawHistory as DocumentHistoryEntry[],
  });
  // settings.json 是后加的可选文件，旧版 .sdc 可能没有；缺失时用默认配置，存在但非法 JSON 仍按损坏包报错。
  const rawSettings = files['settings.json']
    ? parseJson<Partial<DocumentSettings> | null>(files, 'settings.json')
    : null;
  const settings: DocumentSettings = {
    historyEnabled: rawSettings?.historyEnabled === true,
    historyIdleMinutes: typeof rawSettings?.historyIdleMinutes === 'number'
      && Number.isFinite(rawSettings.historyIdleMinutes)
      && rawSettings.historyIdleMinutes > 0
      ? rawSettings.historyIdleMinutes
      : 10,
  };
  let aiData: AiDocumentData | undefined;
  if (files['ai/chats.json']) {
    const stored = parseJson<{ snapshot: AiDocumentData['snapshot']; images: AiImageMetadata[] }>(files, 'ai/chats.json');
    if (!Array.isArray(stored.images) || (stored.snapshot !== null && (!stored.snapshot || !Array.isArray(stored.snapshot.sessions) || typeof stored.snapshot.activeSessionId !== 'string'))) {
      throw new Error('文档包中的 AI 对话数据无效');
    }
    const seen = new Set<string>();
    const images = stored.images.map(image => {
      if (!image || typeof image.sessionId !== 'string' || typeof image.imageId !== 'string' || !['image/png', 'image/jpeg', 'image/webp'].includes(image.type)) throw new Error('文档包中的 AI 对话图片无效');
      const path = aiImagePath(image);
      if (seen.has(path) || !files[path]) throw new Error('文档包中的 AI 对话图片缺失或重复');
      seen.add(path);
      return { ...image, data: files[path] };
    });
    aiData = { snapshot: stored.snapshot, images };
  }
  return {
    id: manifest.documentId,
    title: manifest.title,
    createdAt: manifest.createdAt,
    modifiedAt: manifest.modifiedAt,
    markdown: strFromU8(markdownFile),
    meta: migrated.meta,
    theme: migrated.theme,
    settings,
    history: migrated.history,
    chatSessions: files['chats.json'] ? parseJson<DocumentChatSession[]>(files, 'chats.json') : [],
    ...(aiData ? { aiData } : {}),
    assets,
  };
}