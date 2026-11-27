import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import { createBuiltInTools, createEndpoint, createImageModel, createResponsesSender, prepareResponseInput, type AiConfig } from 'sang-ai-kit';
import { encodeWebp } from 'sang-ai-kit/image-attachments';
import { adaptAiTools, createImageReadTools, createImageReferenceLoader } from './aiKitTools';
import type { AiToolRuntime } from '../types/ai';
import { deleteAsset, putDocumentAsset } from './imageRepository';

vi.mock('sang-ai-kit/image-attachments', async (importOriginal) => ({
  ...await importOriginal<typeof import('sang-ai-kit/image-attachments')>(),
  encodeWebp: vi.fn(async () => new Blob(['converted'], { type: 'image/webp' }))
}));

describe('adaptAiTools', () => {
  it('preserves definitions and returns structured tool results', async () => {
    const handler = vi.fn(async () => '{"value":42}');
    const runtime: AiToolRuntime = {
      definition: { type: 'function', function: { name: 'read', description: 'Read', parameters: { type: 'object' } } },
      handler
    };
    const [tool] = adaptAiTools([runtime]);
    expect(tool.name).toBe('read');
    expect(await tool.execute({ key: 'value' }, new AbortController().signal)).toEqual({ value: 42 });
    expect(handler).toHaveBeenCalledWith({ key: 'value' });
  });

  it('cancels a pending confirmation when the request stops', async () => {
    const controller = new AbortController();
    let finish!: (value: string) => void;
    const onTimeout = vi.fn(() => finish('cancelled'));
    const [tool] = adaptAiTools([{
      definition: { type: 'function', function: { name: 'edit', description: 'Edit', parameters: {} } },
      requiresUserConfirmation: true,
      onTimeout,
      handler: () => new Promise(resolve => { finish = resolve; })
    }]);
    const result = tool.execute({}, controller.signal);
    controller.abort();
    await expect(result).rejects.toThrow();
    expect(onTimeout).toHaveBeenCalledOnce();
  });
});

describe('image references and vision tools', () => {
  it('resolves document and current session references without exposing other documents', async () => {
    const asset = { id: 'img-reference', scope: 'document' as const, fileName: 'image.png', description: '', mediaType: 'image/png', byteLength: 3, sha256: 'hash', data: new Uint8Array([1, 2, 3]) };
    await putDocumentAsset('vision-doc', asset);
    const chat = new Blob(['chat'], { type: 'image/png' });
    const loadChat = vi.fn(async (id: string) => id === 'chat-id' ? chat : null);
    try {
      const load = createImageReferenceLoader('vision-doc', loadChat);
      expect([...new Uint8Array(await (await load('@images/img-reference'))!.arrayBuffer())]).toEqual([1, 2, 3]);
      expect(await load('@chat/chat-id')).toBe(chat);
      expect(await load('chat-id')).toBe(chat);
      expect(await createImageReferenceLoader('other-doc', loadChat)('@images/img-reference')).toBeNull();
      expect(await load('@invalid/chat-id')).toBeNull();
    } finally { await deleteAsset('vision-doc', asset); }
  });

  it('registers a vision-only tool returning session references instead of image bytes', async () => {
    const chat = new Blob(['chat'], { type: 'image/png' });
    const load = vi.fn(async (reference: string) => reference === '@chat/chat-id' || reference === '@images/img-id' ? chat : null);
    const save = vi.fn(async (blob: Blob, name: string) => ({ id: 'saved-id', name, type: 'image/webp' as const, size: blob.size }));
    const onPreview = vi.fn();
    expect(createImageReadTools(false, load, save)).toEqual([]);
    const [tool] = createImageReadTools(true, load, save, onPreview);
    const signal = new AbortController().signal;
    expect(await tool.execute({ reference: '@images/img-id' }, signal)).toEqual({ type: 'responses_tool_content', content: [
      { type: 'input_text', text: '图片：@images/img-id' }, { type: 'input_image', image_url: 'attachment://saved-id' },
    ] });
    expect(await tool.execute({ reference: '@chat/chat-id' }, signal)).toEqual({ type: 'responses_tool_content', content: [
      { type: 'input_text', text: '图片：@chat/chat-id' }, { type: 'input_image', image_url: 'attachment://saved-id' },
    ] });
    expect(encodeWebp).toHaveBeenCalledWith(chat, 600, 0.82);
    expect(save).toHaveBeenCalledTimes(2);
    expect(onPreview).toHaveBeenCalledWith(expect.objectContaining({ id: 'saved-id', type: 'image/webp' }));
    await expect(tool.execute({ reference: '@chat/missing' }, signal)).rejects.toThrow('找不到');
    await expect(tool.execute({ reference: 'chat-id' }, signal)).rejects.toThrow('图片引用');
  });

  it('converts unsupported document image formats and rejects invalid or cancelled reads', async () => {
    const asset = { id: 'gif-image', scope: 'document' as const, fileName: 'image.gif', description: '', mediaType: 'image/gif', byteLength: 3, sha256: 'hash', data: new Uint8Array([1, 2, 3]) };
    await putDocumentAsset('vision-formats', asset);
    try {
      const load = createImageReferenceLoader('vision-formats', async () => null);
      expect((await load('@images/gif-image'))?.type).toBe('image/webp');
      expect(encodeWebp).toHaveBeenCalledWith(expect.objectContaining({ type: 'image/gif' }), Infinity, 0.95);
      const save = vi.fn();
      const [tool] = createImageReadTools(true, async () => new Blob(['bad'], { type: 'text/plain' }), save);
      await expect(tool.execute({ reference: '@images/gif-image' }, new AbortController().signal)).rejects.toThrow('格式');
      const controller = new AbortController();
      controller.abort();
      await expect(tool.execute({ reference: '@images/gif-image' }, controller.signal)).rejects.toThrow();
      expect(save).not.toHaveBeenCalled();
    } finally { await deleteAsset('vision-formats', asset); }
  });

  it('sends a vision tool result as an image while keeping attachment references in history', async () => {
    const image = new Blob(['image-bytes'], { type: 'image/png' });
    const images = new Map<string, Blob>();
    const load = vi.fn(async (id: string) => images.get(id) ?? null);
    const save = vi.fn(async (blob: Blob) => { images.set('saved-id', blob); return { id: 'saved-id', name: 'image.webp', type: 'image/webp' as const, size: blob.size }; });
    const tools = createImageReadTools(true, async () => image, save);
    const requests: Record<string, unknown>[] = [];
    let history: unknown[] = [];
    let requestCount = 0;
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      const output = requestCount++ === 0
        ? [{ type: 'function_call', id: 'item-1', call_id: 'call-1', name: 'read_image', arguments: '{"reference":"@images/img-id"}', status: 'completed' }]
        : [{ type: 'message', id: 'message-1', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: '已查看', annotations: [] }] }];
      const event = { type: 'response.completed', response: { id: 'response-1', status: 'completed', output } };
      return new Response(`event: response.completed\ndata: ${JSON.stringify(event)}\n\n`, { headers: { 'Content-Type': 'text/event-stream' } });
    });
    try {
      const sender = createResponsesSender({ baseURL: 'http://localhost:9000/v1', model: 'vision', supportsVision: true, tools, loadImage: load,
        onRequest: request => requests.push(request.body as Record<string, unknown>), onHistory: items => { history = items; } });
      await sender([{ role: 'user', content: '查看图片' }], new AbortController().signal, () => {});
      expect(requests).toHaveLength(2);
      const output = (requests[1].input as Array<{ type?: string; call_id?: string; output?: Array<{ type: string; image_url?: string }> }>).find(item => item.type === 'function_call_output');
      expect(output?.call_id).toBe('call-1');
      expect(output?.output?.find(part => part.type === 'input_image')?.image_url).toBe(`data:image/webp;base64,${btoa('converted')}`);
      expect(JSON.stringify(history)).toContain('attachment://saved-id');
      expect(JSON.stringify(history)).not.toContain('base64,');
      const noVisionLoad = vi.fn();
      const textOnly = await prepareResponseInput(history as object[], false, noVisionLoad);
      expect(JSON.stringify(textOnly)).toContain('current model does not support image input');
      expect(noVisionLoad).not.toHaveBeenCalled();
    } finally { fetchMock.mockRestore(); }
  });

  it('provides document and chat references to built-in generation and background removal', async () => {
    const asset = { id: 'img-reference', scope: 'document' as const, fileName: 'image.png', description: '', mediaType: 'image/png', byteLength: 3, sha256: 'hash', data: new Uint8Array([1, 2, 3]) };
    await putDocumentAsset('vision-builtins', asset);
    const chat = new Blob(['chat-image'], { type: 'image/png' });
    const load = createImageReferenceLoader('vision-builtins', async id => id === 'chat-id' ? chat : null);
    const save = vi.fn(async (blob: Blob, name: string) => ({ id: 'result-id', name, type: 'image/png' as const, size: blob.size }));
    const endpoint = { ...createEndpoint('openai'), endpoint: 'http://localhost:9000/v1' };
    const model = { ...createImageModel('gpt-image-2'), enabled: true, endpointId: endpoint.id, maxReferenceImages: 2 };
    const config: AiConfig = { endpoints: [endpoint], activeSelection: { endpointId: endpoint.id, modelId: endpoint.models[0].id }, systemPrompt: '', imageModels: [model] };
    let form: FormData | undefined;
    let removalInput: Blob | undefined;
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      form = init?.body as FormData;
      return Response.json({ data: [{ b64_json: btoa(String.fromCharCode(137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0)) }] });
    });
    vi.stubGlobal('Worker', class {
      onmessage?: (event: { data: { blob: Blob } }) => void;
      postMessage(message: { image: Blob }) { removalInput = message.image; queueMicrotask(() => this.onmessage?.({ data: { blob: message.image } })); }
      terminate() {}
    });
    try {
      const { tools } = createBuiltInTools({ config, features: { imageGeneration: true, backgroundRemoval: true }, loadImage: load, saveImage: save });
      const generate = tools.find(tool => tool.name === 'generate_image')!;
      const remove = tools.find(tool => tool.name === 'remove_background')!;
      const signal = new AbortController().signal;
      await generate.execute({ prompt: '生成图片', referenceImageIds: ['@images/img-reference', '@chat/chat-id'] }, signal);
      const references = form!.getAll('image[]') as Blob[];
      expect(references).toHaveLength(2);
      expect([...new Uint8Array(await references[0].arrayBuffer())]).toEqual([1, 2, 3]);
      expect(await references[1].text()).toBe('chat-image');
      await remove.execute({ imageId: '@images/img-reference', modelId: 'color' }, signal);
      expect([...new Uint8Array(await removalInput!.arrayBuffer())]).toEqual([1, 2, 3]);
      await remove.execute({ imageId: '@chat/chat-id', modelId: 'color' }, signal);
      expect(removalInput).toBe(chat);
      await expect(generate.execute({ prompt: '生成图片', referenceImageId: '@chat/missing' }, signal)).rejects.toThrow('Reference image not found');
    } finally {
      fetchMock.mockRestore();
      vi.unstubAllGlobals();
      await deleteAsset('vision-builtins', asset);
    }
  });
});