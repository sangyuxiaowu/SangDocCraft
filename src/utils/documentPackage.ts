import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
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
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(data);
  } catch {
    throw new Error('无法读取文档包，请确认文件是有效的 .sdc 文件');
  }
  // 基础规模护栏：避免构造包在解压后把内存打满（.sdc 正常不超过数十 MB）
  const entryCount = Object.keys(files).length;
  let totalBytes = 0;
  for (const key of Object.keys(files)) totalBytes += files[key]?.byteLength ?? 0;
  if (entryCount > 5000 || totalBytes > 512 * 1024 * 1024) {
    throw new Error('文档包体积异常，可能已损坏；请重新导出后再试');
  }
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