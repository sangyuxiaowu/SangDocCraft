import { useEffect, useMemo, useRef, useState } from 'react';
import DOMPurify from 'dompurify';
import { marked } from 'marked';
import {
  AiAssistant, AiSettings, ConfigDecryptionError, EncryptionKeySettings,
  ImageModelSettings, ModelControls, SkillSettings, TokenUsageBar, DEFAULT_SETTINGS,
  availableImageModels, createBrowserAiStore, createEndpoint, createImageUpload,
  createKeyBackupCodec, createModel, createResponsesSender,
  getSelectedReasoningEffort, normalizeConfig, resolveSelection, selectModel,
  sessionUsageSummary, sumUsage, updateActiveModel, useAssistant, useFloatingPanel,
  type AiConfig, type FloatingStore, type RegenerateContext, type SessionImage,
} from 'sang-ai-kit';
import { buildAiTools, DEFAULT_SYSTEM_PROMPT, type AiToolContext } from '../../utils/aiAssistantService';
import { BUILT_IN_SKILLS } from '../../data/skills';
import { adaptAiTools, createImageReadTools, createImageReferenceLoader } from '../../utils/aiKitTools';
import { collectAiDocumentData, createAiDocumentStorage, type AiDocumentData } from '../../utils/aiDocumentStorage';
import type { AiToolName } from '../../utils/aiToolDefinitions';

const quickSnippets = [
  { label: '总结文档', text: '请读取当前文档，总结主要内容和关键结论。' },
  { label: '优化表达', text: '请检查当前文档的表达，提出润色建议并通过正文审查应用修改。' },
  { label: '检查结构', text: '请检查当前文档的章节结构、逻辑和遗漏，并给出改进建议。' },
  { label: '生成大纲', text: '请根据当前文档内容，生成一份清晰的章节大纲。' },
];
const defaults = { ...DEFAULT_SETTINGS, systemPrompt: DEFAULT_SYSTEM_PROMPT, quickSnippets };
export const documentAiFeatures = { imageGeneration: true, skills: true, quickSnippets: true, fontManagement: false, onlineFonts: false, backgroundRemoval: true, sessionToolPicker: false };
export const documentToolLabels: Record<AiToolName, [string, string]> = {
  get_document_config: ['读取文档配置', 'Read document configuration'],
  get_document_summary: ['读取文档摘要', 'Read document summary'],
  save_document: ['保存文档', 'Save document'],
  get_document_versions: ['查看文档版本', 'View document versions'],
  get_image_library: ['读取图片库', 'Read image library'],
  save_image: ['保存图片到图片库', 'Save image to library'],
  manage_html_templates: ['管理 HTML 模板', 'Manage HTML templates'],
  get_markdown_content: ['读取正文', 'Read document content'],
  edit_markdown_content: ['编辑正文', 'Edit document content'],
  replace_markdown_section: ['替换正文片段', 'Replace document section'],
  update_document_meta: ['修改文档信息', 'Update document metadata'],
  update_document_style: ['修改文档样式', 'Update document style'],
  update_header_footer_config: ['修改页眉页脚', 'Update header and footer'],
  update_page_layout_config: ['修改页面布局', 'Update page layout'],
  update_toc_config: ['修改目录配置', 'Update table of contents'],
};
const toolLabels: Record<string, [string, string]> = { ...documentToolLabels, read_image: ['查看图片', 'View image'] };
type DocumentAiConfig = AiConfig & { sangDocCraftQuickSnippetsVersion?: number };
export function initializeQuickSnippets(config: DocumentAiConfig): DocumentAiConfig {
  if (config.sangDocCraftQuickSnippetsVersion === 1) return config;
  return { ...config, quickSnippets: config.quickSnippets?.length ? config.quickSnippets : [...quickSnippets], sangDocCraftQuickSnippetsVersion: 1 };
}
const editingTools = new Set([
  'edit_markdown_content', 'replace_markdown_section', 'update_document_meta',
  'update_document_style', 'update_header_footer_config', 'update_page_layout_config', 'update_toc_config', 'save_image',
]);

export function confirmRegeneration({ assistantEntry, confirm }: Pick<RegenerateContext, 'assistantEntry' | 'confirm'>) {
  const edited = assistantEntry.tools?.some(tool => {
    if (editingTools.has(tool.name)) return true;
    if (tool.name !== 'manage_html_templates') return false;
    try {
      const args: unknown = JSON.parse(tool.arguments);
      if (!args || typeof args !== 'object' || !('action' in args)) return true;
      return args.action !== 'list' && args.action !== 'read';
    } catch { return true; }
  });
  if (!edited) return true;
  return confirm('重新生成可能再次执行文档操作，已有修改不会自动撤销。是否继续？', {
    title: '确认重新生成', confirmLabel: '继续', cancelLabel: '取消', danger: true,
  });
}
export function createAiImageImporter(
  loadImage: (imageId: string) => Promise<Blob | null>,
  saveImage: AiToolContext['onSaveDocumentImage'],
  signal: AbortSignal,
): NonNullable<AiToolContext['onImportAiImage']> {
  return async (imageId, description) => {
    signal.throwIfAborted();
    const image = await loadImage(imageId.startsWith('@chat/') ? imageId.slice(6) : imageId);
    if (!image) throw new Error('当前对话中找不到该图片。');
    if (!saveImage) throw new Error('当前文档无法接收对话图片。');
    signal.throwIfAborted();
    return saveImage(image, description, signal);
  };
}
const initialConfig = (): AiConfig => {
  const endpoint = createEndpoint('openai');
  return { endpoints: [endpoint], activeSelection: { endpointId: endpoint.id, modelId: endpoint.models[0].id }, systemPrompt: defaults.systemPrompt, quickSnippets: [...quickSnippets], skills: [], imageModels: [], sangDocCraftQuickSnippetsVersion: 1 } as DocumentAiConfig;
};
const configStore = createBrowserAiStore({ databaseName: 'sangdoccraft-ai-kit-config', defaultConfig: initialConfig, normalizeConfig });
const keyBackup = createKeyBackupCodec({ format: 'sangdoccraft-ai-key', context: 'SangDocCraft AI encryption key backup v1' });
const floatingStore: FloatingStore = {
  loadUiState: configStore.loadStoredUiState,
  saveUiState: configStore.saveStoredUiState,
};

async function saveBackup(content: string): Promise<boolean> {
  const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'sangdoccraft-ai-key.json';
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

export function DocumentAssistant({ open, onOpenChange, documentId, toolContext, isDark, initialData, onChange, onStorageReady, onBusyChange }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  documentId: string;
  toolContext: AiToolContext;
  isDark: boolean;
  initialData?: AiDocumentData;
  onChange: (documentId: string) => void;
  onStorageReady: (documentId: string, getData: (() => Promise<AiDocumentData>) | null) => void;
  onBusyChange: (documentId: string, busy: boolean) => void;
}) {
  const [config, setConfig] = useState(initialConfig);
  const [configLoading, setConfigLoading] = useState(true);
  const [configError, setConfigError] = useState('');
  const [keyError, setKeyError] = useState(false);
  const [autoApprove, setAutoApprove] = useState(false);
  const approvalSession = useRef<string | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const memory = useMemo(() => createAiDocumentStorage(initialData, () => onChangeRef.current(documentId)), [documentId, initialData]);

  // AI 自动快照只属于内存中的会话生命周期，不持久化为“会话状态”。
  // 已加载的历史会话不会进入 newAiSessionIds；切换到它们时不再创建快照。
  const knownAiSessionIdsRef = useRef(new Set(initialData?.snapshot?.sessions.map(session => session.id) ?? []));
  const newAiSessionIdsRef = useRef(new Set<string>());
  const aiSessionSnapshotCreatedIdsRef = useRef(new Set<string>());

  const reloadConfig = async () => {
    setConfigLoading(true);
    setConfigError('');
    try {
      let loaded: DocumentAiConfig = await configStore.loadConfig();
      const initialized = initializeQuickSnippets(loaded);
      if (initialized !== loaded) {
        await configStore.saveConfig(initialized);
        loaded = initialized;
      }
      setConfig(loaded);
      setKeyError(false);
    }
    catch (error) {
      if (error instanceof ConfigDecryptionError) { setConfig(error.config); setKeyError(true); }
      else setConfigError(error instanceof Error ? error.message : '加载 AI 配置失败');
    } finally { setConfigLoading(false); }
  };
  useEffect(() => { void reloadConfig(); }, []);
  const configure = async (value: AiConfig) => {
    const normalized = normalizeConfig(value);
    await configStore.saveConfig(normalized);
    setConfig(normalized);
  };
  const assistant = useAssistant(async (entries, events) => {
    const { endpoint, model } = resolveSelection(config);
    const loadImageReference = createImageReferenceLoader(toolContext.documentId, events.loadImage);
    const messages = entries.filter(entry => entry.content.trim() || entry.images?.length).map(entry => ({
      role: entry.role,
      content: entry.content,
      sentContent: entry.sentContent,
      images: entry.role === 'user' ? entry.images?.map(image => `attachment://${image.id}`) : undefined,
    }));
    let generatedImage: SessionImage | undefined;
    let readImagePreview: SessionImage | undefined;
    await createResponsesSender({
      baseURL: endpoint.endpoint, apiKey: endpoint.apiKey, model: model.modelId,
      instructions: config.systemPrompt, maxOutputTokens: model.maxTokens,
      tools: [...adaptAiTools(buildAiTools({
        ...toolContext,
        onStartDiffReview: session => {
          events.signal.throwIfAborted();
          return toolContext.onStartDiffReview(session, approvalSession.current === assistant.activeSessionId);
        },
        getAiSessionSnapshotState: () => {
          const sessionId = assistant.activeSessionId;
          return {
            isNewSession: !!sessionId && newAiSessionIdsRef.current.has(sessionId),
            snapshotCreated: !!sessionId && aiSessionSnapshotCreatedIdsRef.current.has(sessionId),
          };
        },
        markAiSessionSnapshotCreated: () => {
          if (assistant.activeSessionId) aiSessionSnapshotCreatedIdsRef.current.add(assistant.activeSessionId);
        },
        onImportAiImage: createAiImageImporter(events.loadImage, toolContext.onSaveDocumentImage, events.signal),
      })), ...createImageReadTools(model.supportsVision, loadImageReference, events.saveImage, image => { readImagePreview = image; })],
      builtIn: { config, builtInSkills: BUILT_IN_SKILLS, features: documentAiFeatures, loadImage: loadImageReference, saveImage: events.saveImage, askQuestions: events.askQuestions, onImage: image => { generatedImage = image; } },
      onReasoning: events.onReasoning, onUsage: events.onUsage, onTool: tool => {
        if (tool.name === 'generate_image' && tool.status === 'running') generatedImage = undefined;
        if (tool.name === 'read_image' && tool.status === 'running') readImagePreview = undefined;
        const image = tool.status === 'success' ? (tool.name === 'generate_image' ? generatedImage : tool.name === 'read_image' ? readImagePreview : undefined) : undefined;
        events.onTool(image ? { ...tool, image } : tool);
      },
      history: events.history, onHistory: events.onHistory, onLimit: events.onLimit,
      shouldYield: events.shouldYield, supportsVision: model.supportsVision, loadImage: events.loadImage,
      maxToolRounds: config.maxToolRounds,
      ...(model.thinkingAvailable ? { reasoningEffort: model.thinkingEnabled ? getSelectedReasoningEffort(model) : 'none' } : {}),
    })(messages, events.signal, events.onText);
  }, memory.storage, { features: documentAiFeatures, messageQueue: true, beforeRegenerate: confirmRegeneration });

  useEffect(() => {
    approvalSession.current = null;
    setAutoApprove(false);
  }, [documentId, assistant.activeSessionId]);

  useEffect(() => {
    knownAiSessionIdsRef.current = new Set(initialData?.snapshot?.sessions.map(session => session.id) ?? []);
    newAiSessionIdsRef.current = new Set();
    aiSessionSnapshotCreatedIdsRef.current = new Set();
  }, [documentId]);

  useEffect(() => {
    for (const session of assistant.sessions) {
      if (!knownAiSessionIdsRef.current.has(session.id)) {
        knownAiSessionIdsRef.current.add(session.id);
        // 新会话在 useAssistant 状态中首次出现时加入内存集合；切换已有会话不会经过此分支。
        if (session.id === assistant.activeSessionId) newAiSessionIdsRef.current.add(session.id);
      }
    }
  }, [assistant.sessions, assistant.activeSessionId]);

  const flushRef = useRef(assistant.flush);
  flushRef.current = assistant.flush;
  const loadErrorRef = useRef(assistant.loadError);
  loadErrorRef.current = assistant.loadError;
  useEffect(() => {
    // 文档保存不再等待对话数据：助手忙碌时用最近一次已提交的快照，对话随后自行落盘。
    onStorageReady(documentId, () => collectAiDocumentData(() => flushRef.current(), () => memory.export()));
    return () => onStorageReady(documentId, null);
  }, [documentId, memory, onStorageReady]);
  useEffect(() => {
    onBusyChange(documentId, assistant.busy || assistant.loading || assistant.saving);
  }, [documentId, assistant.busy, assistant.loading, assistant.saving, onBusyChange]);
  const floating = useFloatingPanel(floatingStore);
  const active = resolveSelection(config);
  const imageModels = availableImageModels(config);

  return <AiAssistant
    assistant={{ ...assistant, loading: assistant.loading || configLoading, loadError: assistant.loadError || configError, keyError, reloadConfig }}
    floating={floating} language="zh" theme={isDark ? 'dark' : 'light'} open={open} onOpenChange={onOpenChange}
    title="AI 助手" emptyTitle="AI 助手" emptyDescription="与助手一起编辑文档"
    quickSnippets={config.quickSnippets ?? []} features={documentAiFeatures} active={{ model: active.model }} toolLabels={toolLabels}
    imageToolsEnabled={imageModels.length > 0} maxImageAttachments={Math.max(4, ...imageModels.map(model => model.maxReferenceImages ?? 1))}
    loadImage={(sessionId, imageId) => memory.images.loadImage(sessionId, imageId)} createImageUpload={createImageUpload}
    imageModelForTool={tool => {
      try {
        const args: unknown = JSON.parse(tool.arguments);
        return args && typeof args === 'object' && 'modelConfigId' in args ? config.imageModels?.find(model => model.id === args.modelConfigId) : undefined;
      } catch { return undefined; }
    }} sumUsage={sumUsage}
    renderComposerToolbar={() => (
      <label
        className={`sdc-auto-approve-toggle${autoApprove ? ' is-active' : ''}${assistant.loading ? ' is-disabled' : ''}`}
        title="仅当前会话生效。开启后直接应用后续正文修改，原文有变化时仍需审查。"
      >
        <input
          type="checkbox"
          role="switch"
          className="sdc-auto-approve-input"
          checked={autoApprove}
          disabled={assistant.loading}
          onChange={event => {
            approvalSession.current = event.target.checked ? assistant.activeSessionId : null;
            setAutoApprove(event.target.checked);
          }}
        />
        <span className="sdc-auto-approve-track" aria-hidden="true">
          <span className="sdc-auto-approve-thumb" />
        </span>
        <span className="sdc-auto-approve-label">自动审批正文</span>
        <span className="sdc-auto-approve-divider" aria-hidden="true" />
        <span className="sdc-auto-approve-hint">{autoApprove ? '本会话直接应用' : '查看差异后确认'}</span>
      </label>
    )}
    renderMarkdown={content => <div className="cf-ai-markdown" dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(marked.parse(content, { async: false })) }} />}
    renderUsage={(prompt, english) => <TokenUsageBar usage={sessionUsageSummary(assistant.sessions.find(session => session.id === assistant.activeSessionId), active.model, active.endpoint.endpoint, config.systemPrompt, prompt)} model={active.model} busy={assistant.busy} english={english} />}
    renderModelControls={(disabled, english) => <ModelControls config={config} configure={configure} resolveSelection={resolveSelection} selectModel={selectModel} updateActiveModel={updateActiveModel} disabled={disabled} english={english} />}
    renderSettings={(close, initialSecurity) => <AiSettings
      config={config} features={documentAiFeatures} onSave={configure} onBack={close} english={false} theme={isDark ? 'dark' : 'light'}
      store={configStore} onKeyChanged={reloadConfig} initialSecurity={initialSecurity} showTurnLimits supportsVision={active.model.supportsVision}
      builtInSkills={BUILT_IN_SKILLS}
      createEndpoint={createEndpoint} createModel={createModel} normalizeConfig={normalizeConfig} resolveSelection={resolveSelection} defaults={defaults}
      renderImageModels={(draft, onChange, english) => <ImageModelSettings config={draft} onChange={onChange} english={english} />}
      renderSkills={(skills, onChange, english, builtIns) => <SkillSettings skills={skills} onChange={onChange} english={english} builtInSkills={builtIns ?? BUILT_IN_SKILLS} />}
      renderEncryption={(manager, callbacks, english) => <EncryptionKeySettings manager={manager} english={english} {...callbacks} {...keyBackup} saveBackup={saveBackup} isDecryptionError={error => error instanceof ConfigDecryptionError} />}
    />}
  />;
}