import type { DocumentAsset } from '../types';
import { getAssetReference, registerAssetUrl, unregisterAssetUrl } from './assetUrlRegistry';
import { deleteAsset, listDocumentAssets, putDocumentAsset, putLibraryAsset } from './imageRepository';
import { createDocumentAsset } from './documentPackage';

/** 按作用域写入图片，并刷新内存中的预览 URL */
export async function saveAsset(documentId: string, asset: DocumentAsset): Promise<void> {
  if (asset.scope === 'library') await putLibraryAsset(asset);
  else await putDocumentAsset(documentId, asset);
  registerAssetUrl(asset);
}

export async function saveConversationImage(documentId: string, image: Blob, description: string, signal: AbortSignal): Promise<DocumentAsset> {
  signal.throwIfAborted();
  if (!image.size || !image.type.startsWith('image/')) throw new Error('对话图片为空或格式不受支持。');
  const subtype = image.type.slice(6).split('+')[0].replace(/[^a-z0-9]/gi, '') || 'image';
  const fileName = `ai-image.${subtype === 'jpeg' ? 'jpg' : subtype}`;
  let asset = await createDocumentAsset(new Uint8Array(await image.arrayBuffer()), { fileName, description, mediaType: image.type });
  const existing = (await listDocumentAssets(documentId)).find(item => item.id === asset.id);
  if (existing) {
    if (existing.sha256 === asset.sha256 && existing.description === description) return existing;
    asset = existing.sha256 === asset.sha256 ? { ...existing, description } : { ...asset, id: `img-${crypto.randomUUID()}` };
  }
  signal.throwIfAborted();
  await saveAsset(documentId, asset);
  return asset;
}

/** 删除图片并释放其预览 URL */
export async function removeAsset(documentId: string, asset: DocumentAsset): Promise<void> {
  await deleteAsset(documentId, asset);
  unregisterAssetUrl(getAssetReference(asset));
}
