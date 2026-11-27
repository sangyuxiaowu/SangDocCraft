import { describe, expect, it, vi } from 'vitest';
import { createBuiltInTools, createEndpoint, resolveToolLabel, type AiConfig, type ChatEntry, type ToolEvent } from 'sang-ai-kit';
import { confirmRegeneration, createAiImageImporter, documentAiFeatures, documentToolLabels, initializeQuickSnippets } from './DocumentAssistant';
import { AI_TOOL_DEFINITIONS } from '../../utils/aiToolDefinitions';

function makeConfig(): AiConfig {
  const endpoint = createEndpoint('openai');
  return { endpoints: [endpoint], activeSelection: { endpointId: endpoint.id, modelId: endpoint.models[0].id }, systemPrompt: '', quickSnippets: [] };
}

describe('document assistant defaults', () => {
  it('initializes empty configurations once without overwriting later changes', () => {
    const initialized = initializeQuickSnippets(makeConfig());
    expect(initialized.quickSnippets).toHaveLength(4);
    const cleared = { ...initialized, quickSnippets: [] };
    expect(initializeQuickSnippets(cleared)).toBe(cleared);
    const custom = [{ label: '自定义', text: '我的短语' }];
    expect(initializeQuickSnippets({ ...makeConfig(), quickSnippets: custom }).quickSnippets).toEqual(custom);
  });

  it('does not register the built-in font tool', () => {
    const result = createBuiltInTools({ config: makeConfig(), features: documentAiFeatures });
    expect(result.tools.map(tool => tool.name)).not.toContain('list_fonts');
  });

  it('provides localized labels for every document tool', () => {
    expect(Object.keys(documentToolLabels).sort()).toEqual(Object.keys(AI_TOOL_DEFINITIONS).sort());
    expect(resolveToolLabel({ name: 'get_document_config' }, false, documentToolLabels)).toBe('读取文档配置');
    expect(resolveToolLabel({ name: 'get_document_config' }, true, documentToolLabels)).toBe('Read document configuration');
  });

  it('loads the requested session image and passes it to document storage', async () => {
    const generated = new Blob(['generated'], { type: 'image/png' });
    const removed = new Blob(['removed'], { type: 'image/png' });
    const loadImage = vi.fn(async (id: string) => id === 'generated-id' ? generated : id === 'removed-id' ? removed : null);
    const saveImage = vi.fn(async () => ({ id: 'asset-id', fileName: 'image.png', description: '说明', reference: '@images/asset-id' }));
    const controller = new AbortController();
    const importer = createAiImageImporter(loadImage, saveImage, controller.signal);
    await importer('generated-id', '生图说明');
    await importer('@chat/removed-id', '抠图说明');
    expect(saveImage).toHaveBeenNthCalledWith(1, generated, '生图说明', controller.signal);
    expect(saveImage).toHaveBeenNthCalledWith(2, removed, '抠图说明', controller.signal);
    await expect(importer('missing-id', '说明')).rejects.toThrow('找不到该图片');
    controller.abort();
    await expect(importer('generated-id', '说明')).rejects.toThrow();
    expect(saveImage).toHaveBeenCalledTimes(2);
  });

  it('lets conversations and read-only tools regenerate without confirmation', async () => {
    const confirm = vi.fn();
    const assistantEntry: ChatEntry = { id: 'reply', role: 'assistant', content: '完成' };
    expect(await confirmRegeneration({ assistantEntry, confirm })).toBe(true);
    for (const [name, args] of [['get_document_summary', '{}'], ['manage_html_templates', '{"action":"list"}'], ['manage_html_templates', '{"action":"read"}']]) {
      assistantEntry.tools = [{ id: 'tool', name, arguments: args, status: 'success' }];
      expect(await confirmRegeneration({ assistantEntry, confirm })).toBe(true);
    }
    expect(confirm).not.toHaveBeenCalled();
  });

  it('asks for confirmation after editing tools and respects cancellation', async () => {
    const confirm = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const assistantEntry: ChatEntry = { id: 'reply', role: 'assistant', content: '完成', tools: [{ id: 'tool', name: 'edit_markdown_content', arguments: '{}', status: 'success' }] };
    expect(await confirmRegeneration({ assistantEntry, confirm })).toBe(false);
    expect(await confirmRegeneration({ assistantEntry, confirm })).toBe(true);
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('不会自动撤销'), {
      title: '确认重新生成', confirmLabel: '继续', cancelLabel: '取消', danger: true,
    });
  });

  it('treats template writes and uncertain edit outcomes as requiring confirmation', async () => {
    const confirm = vi.fn().mockResolvedValue(true);
    const tools: ToolEvent[] = [
      { id: 'tool', name: 'manage_html_templates', arguments: '{"action":"add"}', status: 'success' },
      { id: 'tool', name: 'manage_html_templates', arguments: '{"action":"edit"}', status: 'success' },
      { id: 'tool', name: 'manage_html_templates', arguments: 'invalid', status: 'error' },
      { id: 'tool', name: 'update_document_style', arguments: '{}', status: 'error' },
    ];
    for (const tool of tools) {
      expect(await confirmRegeneration({ assistantEntry: { id: 'reply', role: 'assistant', content: '', tools: [tool] }, confirm })).toBe(true);
    }
    expect(confirm).toHaveBeenCalledTimes(tools.length);
  });

  it.each([
    'edit_markdown_content', 'replace_markdown_section', 'update_document_meta',
    'update_document_style', 'update_header_footer_config', 'update_page_layout_config', 'update_toc_config', 'save_image',
  ])('requires confirmation for %s among other tool calls', async name => {
    const confirm = vi.fn().mockResolvedValue(false);
    const assistantEntry: ChatEntry = {
      id: 'reply', role: 'assistant', content: '', tools: [
        { id: 'read', name: 'get_document_config', arguments: '{}', status: 'success' },
        { id: 'edit', name, arguments: '{}', status: 'success' },
      ],
    };
    expect(await confirmRegeneration({ assistantEntry, confirm })).toBe(false);
    expect(confirm).toHaveBeenCalledOnce();
  });
});