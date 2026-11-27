import type { AssistantSnapshot, AssistantStorage, ImageStore } from 'sang-ai-kit';

export class AiAssistantBusyError extends Error {
  constructor() { super('AI 助手正在运行，请等待完成后再保存文档。'); }
}

export interface AiDocumentData {
  snapshot: AssistantSnapshot | null;
  images: Array<{ sessionId: string; imageId: string; type: string; data: Uint8Array }>;
}

export function createAiDocumentStorage(initial: AiDocumentData | undefined, onChange: () => void) {
  let snapshot = initial?.snapshot ? structuredClone(initial.snapshot) : null;
  const imageData = new Map<string, { sessionId: string; imageId: string; blob: Blob }>();
  const imageKey = (sessionId: string, imageId: string) => JSON.stringify([sessionId, imageId]);
  for (const image of initial?.images ?? []) {
    imageData.set(imageKey(image.sessionId, image.imageId), {
      sessionId: image.sessionId, imageId: image.imageId,
      blob: new Blob([new Uint8Array(image.data)], { type: image.type }),
    });
  }
  const images: ImageStore = {
    async saveImage(sessionId, imageId, blob) { imageData.set(imageKey(sessionId, imageId), { sessionId, imageId, blob }); },
    async loadImage(sessionId, imageId) { return imageData.get(imageKey(sessionId, imageId))?.blob ?? null; },
    async deleteImages(items) { for (const item of items) imageData.delete(imageKey(item.sessionId, item.imageId)); },
    async deleteSessionImages(sessionId) { for (const [key, image] of imageData) if (image.sessionId === sessionId) imageData.delete(key); },
  };
  const storage: AssistantStorage = {
    async load() { return snapshot ? structuredClone(snapshot) : null; },
    async save(value) {
      if (JSON.stringify(value) !== JSON.stringify(snapshot)) {
        const wasEmpty = snapshot === null && value.sessions.length === 1 && value.sessions[0].title === '新对话'
          && value.sessions[0].entries.length === 0 && value.sessions[0].requests.length === 0;
        snapshot = structuredClone(value);
        if (!wasEmpty) onChange();
      }
    },
    images,
  };
  return {
    storage,
    images,
    async export(): Promise<AiDocumentData> {
      return {
        snapshot: snapshot ? structuredClone(snapshot) : null,
        images: await Promise.all([...imageData.values()].map(async ({ sessionId, imageId, blob }) => ({
          sessionId, imageId, type: blob.type, data: new Uint8Array(await blob.arrayBuffer()),
        }))),
      };
    },
  };
}