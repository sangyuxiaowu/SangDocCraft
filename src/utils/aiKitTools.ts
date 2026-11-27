import type { ResponsesTool, SessionImage } from 'sang-ai-kit';
import { encodeWebp } from 'sang-ai-kit/image-attachments';
import { AiToolExecutionError, type AiToolRuntime } from '../types/ai';
import { listDocumentAssets, listLibraryAssets } from './imageRepository';

export function createImageReferenceLoader(documentId: string | undefined, loadChatImage: (id: string) => Promise<Blob | null>) {
  return async (reference: string): Promise<Blob | null> => {
    if (reference.startsWith('@chat/')) return loadChatImage(reference.slice(6));
    if (reference.startsWith('@images/') || reference.startsWith('@library/')) {
      const isLibrary = reference.startsWith('@library/');
      const id = reference.slice(isLibrary ? 9 : 8);
      if (!id || (!isLibrary && !documentId)) return null;
      const assets = isLibrary ? await listLibraryAssets() : await listDocumentAssets(documentId!);
      const asset = assets.find(item => item.id === id);
      if (!asset) return null;
      const image = new Blob([new Uint8Array(asset.data)], { type: asset.mediaType });
      if (!image.size || image.size > 25 * 1024 * 1024 || !image.type.startsWith('image/')) throw new Error('图片为空、超过 25 MB 或格式无效。');
      return ['image/png', 'image/jpeg', 'image/webp'].includes(image.type) ? image : encodeWebp(image, Infinity, 0.95);
    }
    if (reference.startsWith('@') || !reference) return null;
    return loadChatImage(reference);
  };
}

export function createImageReadTools(
  supportsVision: boolean,
  loadImage: (reference: string) => Promise<Blob | null>,
  saveImage: (blob: Blob, name: string) => Promise<SessionImage>,
  onPreview?: (image: SessionImage) => void,
): ResponsesTool[] {
  if (!supportsVision) return [];
  return [{
    name: 'read_image',
    description: '读取图片并查看其视觉内容。reference 使用文档图片 @images/<id>、图片库 @library/<id> 或当前会话图片 @chat/<id>，不要编造 ID。@chat 图片是临时的，插入正文前须使用 save_image 保存为 @images。生图参考图和去背景也支持这些引用。',
    parameters: { type: 'object', properties: { reference: { type: 'string', description: '图片引用，例如 @images/<id> 或 @chat/<id>。' } }, required: ['reference'], additionalProperties: false },
    execute: async (args, signal) => {
      signal.throwIfAborted();
      if (typeof args.reference !== 'string' || !/^@(images|library|chat)\/[a-zA-Z0-9_-]+$/.test(args.reference)) throw new Error('图片引用必须是 @images/<id>、@library/<id> 或 @chat/<id>。');
      const image = await loadImage(args.reference);
      signal.throwIfAborted();
      if (!image) throw new Error('找不到指定图片。');
      if (!image.size || image.size > 25 * 1024 * 1024 || !['image/png', 'image/jpeg', 'image/webp'].includes(image.type)) throw new Error('图片为空、超过 25 MB 或视觉模型不支持该格式。');
      const preview = await encodeWebp(image, 600, 0.82);
      signal.throwIfAborted();
      const attachment = await saveImage(preview, 'image-preview.webp');
      signal.throwIfAborted();
      onPreview?.(attachment);
      return { type: 'responses_tool_content', content: [
        { type: 'input_text', text: `图片：${args.reference}` },
        { type: 'input_image', image_url: `attachment://${attachment.id}` },
      ] };
    },
  }];
}

async function executeAiToolRuntime(runtime: AiToolRuntime, args: Record<string, unknown>) {
  const timeoutMs = runtime.requiresUserConfirmation ? 0 : (runtime.timeoutMs ?? 10_000);
  if (timeoutMs <= 0) return runtime.handler(args);
  return new Promise<string>((resolve, reject) => {
    const timeout = setTimeout(() => {
      runtime.onTimeout?.();
      reject(new AiToolExecutionError('timeout', `工具执行超时：${runtime.definition.function.name}`));
    }, timeoutMs);
    runtime.handler(args).then(resolve, reject).finally(() => clearTimeout(timeout));
  });
}

export function adaptAiTools(tools: AiToolRuntime[]): ResponsesTool[] {
  return tools.map(runtime => ({
    ...runtime.definition.function,
    execute: async (args, signal) => {
      signal.throwIfAborted();
      const cancel = () => runtime.onTimeout?.();
      signal.addEventListener('abort', cancel, { once: true });
      try {
        const result = await executeAiToolRuntime(runtime, args);
        signal.throwIfAborted();
        try {
          return JSON.parse(result) as unknown;
        } catch {
          return result;
        }
      } finally {
        signal.removeEventListener('abort', cancel);
      }
    }
  }));
}