import type { DocumentAsset } from '../types';

const assetUrls = new Map<string, string>();
const assetData = new Map<string, DocumentAsset>();

export function getAssetReference(asset: DocumentAsset): string {
  return `@${asset.scope === 'library' ? 'library' : 'images'}/${asset.id}`;
}

export function registerAssetUrl(asset: DocumentAsset): string {
  const reference = getAssetReference(asset);
  const previousUrl = assetUrls.get(reference);
  if (previousUrl) {
    // 页面上的 <img> 可能仍在引用旧地址，立即 revoke 会让图片短暂空白，
    // 延迟释放等 React 完成一次重渲染；无 window 的测试/Node 环境保持立即释放。
    const release = () => URL.revokeObjectURL(previousUrl);
    if (typeof window === 'undefined') release();
    else window.setTimeout(release, 1000);
  }
  const url = URL.createObjectURL(new Blob([new Uint8Array(asset.data)], { type: asset.mediaType }));
  assetUrls.set(reference, url);
  assetData.set(reference, asset);
  return url;
}

export function registerAssetUrls(assets: DocumentAsset[]): void {
  assets.forEach(registerAssetUrl);
}

export function resolveInternalAssetUrl(source: string): string | undefined {
  return assetUrls.get(source.trim());
}

export function getInternalAsset(source: string): DocumentAsset | undefined {
  return assetData.get(source.trim());
}

export function unregisterAssetUrl(reference: string): void {
  const url = assetUrls.get(reference);
  if (url) URL.revokeObjectURL(url);
  assetUrls.delete(reference);
  assetData.delete(reference);
}

export function clearDocumentAssetUrls(): void {
  for (const reference of assetUrls.keys()) {
    if (reference.startsWith('@images/')) unregisterAssetUrl(reference);
  }
}