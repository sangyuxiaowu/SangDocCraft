import mammoth from 'mammoth';
import TurndownService from 'turndown';
import { gfm } from 'turndown-plugin-gfm';
import type { DocumentAsset } from '../types';
import { createDocumentAsset } from './documentPackage';
import { getAssetReference } from './assetUrlRegistry';

export interface ImportedDocx {
  markdown: string;
  assets: DocumentAsset[];
}

function normalizeMarkdown(markdown: string): string {
  return markdown
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim() + '\n';
}

function extensionForMediaType(mediaType: string): string {
  const normalized = mediaType.toLowerCase();
  const extensions: Record<string, string> = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/gif': 'gif',
    'image/bmp': 'bmp',
    'image/webp': 'webp',
    'image/tiff': 'tiff',
  };
  return extensions[normalized] || 'bin';
}

export async function importDocxFile(file: File): Promise<ImportedDocx> {
  if (!file.name.toLowerCase().endsWith('.docx')) {
    throw new Error('仅支持 .docx 格式，请先用 Word 将旧版文档另存为 .docx。');
  }

  const assets: DocumentAsset[] = [];
  let imageIndex = 0;
  const convertImage = mammoth.images.imgElement(async (image) => {
    const data = new Uint8Array(await image.readAsArrayBuffer());
    imageIndex += 1;
    const mediaType = image.contentType || 'application/octet-stream';
    const asset = await createDocumentAsset(data, {
      fileName: `image-${imageIndex}.${extensionForMediaType(mediaType)}`,
      description: '',
      mediaType,
    });
    assets.push(asset);
    return { src: getAssetReference(asset), alt: '' };
  });

  const result = await mammoth.convertToHtml(
    { arrayBuffer: await file.arrayBuffer() },
    { convertImage },
  );

  const turndown = new TurndownService({
    headingStyle: 'atx',
    bulletListMarker: '-',
    codeBlockStyle: 'fenced',
    emDelimiter: '*',
  });
  turndown.use(gfm);

  return {
    markdown: normalizeMarkdown(turndown.turndown(result.value)),
    assets,
  };
}
