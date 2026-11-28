import { Blob } from 'node:buffer';
import { describe, expect, it, vi } from 'vitest';
import type { AssistantSnapshot } from 'sang-ai-kit';
import { collectAiDocumentData, createAiDocumentStorage } from './aiDocumentStorage';

describe('AI document storage', () => {
  it('exports and restores sessions and images without persistent storage', async () => {
    const changed = vi.fn();
    const memory = createAiDocumentStorage(undefined, changed);
    const snapshot: AssistantSnapshot = { activeSessionId: 'session-one', sessions: [{ id: 'session-one', title: '对话', updatedAt: 1, entries: [{ id: 'entry-one', role: 'user', content: '你好' }], requests: [] }] };
    await memory.storage.save(snapshot);
    await memory.storage.save(snapshot);
    await memory.images.saveImage('session-one', 'image-one', new Blob(['image'], { type: 'image/png' }) as globalThis.Blob);
    const data = await memory.export();
    expect(changed).toHaveBeenCalledOnce();
    expect(data.images[0].data).toEqual(new Uint8Array([105, 109, 97, 103, 101]));
    const restored = createAiDocumentStorage(data, vi.fn());
    expect(await restored.storage.load()).toEqual(snapshot);
    expect(await (await restored.images.loadImage('session-one', 'image-one'))?.text()).toBe('image');
    await restored.images.deleteSessionImages('session-one');
    expect((await restored.export()).images).toEqual([]);
  });

  it('exports the last committed snapshot when flushing a busy assistant is impossible', async () => {
    const memory = createAiDocumentStorage(undefined, vi.fn());
    const snapshot: AssistantSnapshot = { activeSessionId: 'session-one', sessions: [{ id: 'session-one', title: '对话', updatedAt: 1, entries: [], requests: [] }] };
    await memory.storage.save(snapshot);

    const flushed = await collectAiDocumentData(async () => {}, () => memory.export());
    expect(flushed.snapshot).toEqual(snapshot);

    const busy = await collectAiDocumentData(
      async () => { throw new Error('Cannot flush while the assistant is busy or storage is unavailable.'); },
      () => memory.export(),
    );
    expect(busy.snapshot).toEqual(snapshot);
  });

  it('still surfaces export failures so the document save can report them', async () => {
    await expect(collectAiDocumentData(async () => { throw new Error('busy'); }, async () => { throw new Error('storage unavailable'); }))
      .rejects.toThrow('storage unavailable');
  });
});