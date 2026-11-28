import type { DocumentChatSession } from './types/ai';
import type { AiDocumentData } from './utils/aiDocumentStorage';

export type ViewMode = 'split' | 'edit' | 'preview';
export type ThemeMode = 'system' | 'light' | 'dark';

export type CoverStyle = string;

export interface CoverListItem {
  label: string;
  value: string;
}

export interface DocumentMeta {
  title: string;
  subtitle: string;
  author: string;
  department: string;
  organization: string;
  date: string;
  number?: string;
  version?: string;
}

export interface CoverConfig {
  logoUrl?: string;
  logoHeight?: number;
  coverlist?: CoverListItem[];
  coverListColumns?: 1 | 2;
  showCover: boolean;
  coverStyle: CoverStyle;
}

export interface HeaderConfig {
  show: boolean;
  leftText: string;
  centerText: string;
  rightText: string;
  lineStyle: 'solid' | 'accent' | 'double' | 'none';
  hideOnCover: boolean;
  logoUrl?: string;
  logoHeight?: number;
  logoOpacity?: number;
  logoTopOffset?: number;
  leftTextOffset?: number;
}

export interface ImageStyleConfig {
  borderStyle: 'none' | 'solid' | 'subtle' | 'shadow' | 'card' | 'rounded';
  borderColor?: string;
  showCaption: boolean;
  autoNumber: boolean;
  numberPrefix: string;
  captionAlign: 'center' | 'left' | 'right';
}

export interface TableCaptionConfig {
  showCaption: boolean;
  autoNumber: boolean;
  numberPrefix: string;
  captionPosition: 'top' | 'bottom';
  captionAlign: 'center' | 'left' | 'right';
}

export interface FooterConfig {
  show: boolean;
  leftText: string;
  centerText: string;
  rightText: string;
  pageNumberFormat: 'page' | 'pageOfTotal' | 'hyphen' | 'simple' | 'none'; // e.g. "第 X 页", "第 X 页 / 共 Y 页", "- X -", "X / Y", "无"
  pageNumberPosition: 'left' | 'center' | 'right';
  hideOnCover: boolean;
}

export interface PageLayoutConfig {
  margins: { top: number; right: number; bottom: number; left: number };
  showSafeMarginGuides: boolean;
}

export interface TocTitleFont {
  fontFamily: string;
  fontSize: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  marginBefore: number;
  marginAfter: number;
}

export interface TocLevelStyle extends TocTitleFont {
  paddingLeft: number;
}

export interface TocConfig {
  show: boolean;
  /** 目录位置：默认自动插入，或在正文中的 [TOC] 标记处插入 */
  insertionMode?: 'auto' | 'manual';
  /** 手动插入时，目录是否包含目录标记之前的标题 */
  includeHeadingsBeforeToc?: boolean;
  /** 手动插入时，目录标记之前的标题是否参与自动编号 */
  numberHeadingsBeforeToc?: boolean;
  /** 手动插入时，目录结束后正文页码是否从 1 开始 */
  resetPageNumberAfterToc?: boolean;
  title: string;
  titleStyle?: 'underline' | 'accent-block' | 'badge' | 'minimal';
  titleCenter?: boolean;
  /** 目录页标题字体/字号/字形/段前段后 */
  titleFont?: TocTitleFont;
  /** 各级目录项样式（索引 0..3 对应 1..4 级） */
  levelStyles?: TocLevelStyle[];
  maxDepth: 1 | 2 | 3 | 4;
  headingNumbering?: 'none' | 'decimal' | 'chinese' | 'decimal-skip-h1' | 'mixed';
  leaderStyle: 'dots' | 'dashes' | 'line' | 'none';
  showPageNumbers: boolean;
  pageBreakAfter: boolean;
  /** 目录分页时是否每一页都显示目录标题（默认 false：仅第一页显示） */
  titleOnEveryPage?: boolean;
}

export type FontChoice = 'sans' | 'serif' | 'kaiti' | 'heiti' | 'mono';

export interface HeadingFontStyle {
  fontFamily: string;
  fontSize: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  marginBefore: number;
  marginAfter: number;
}

export interface StyleConfig {
  linkColor?: string;
  linkUnderline?: boolean;
  primaryColor: string;
  accentColor: string;
  textColor: string;
  textSecondaryColor?: string; // 辅助文本颜色 (--text-secondary，默认 #64748b)
  textMutedColor?: string; // 页眉页脚弱化文本颜色 (--text-muted，默认 #94a3b8)
  borderColor?: string; // 页眉/主要边框颜色 (--border-color，默认 #cbd5e1)
  borderLightColor?: string; // 页脚/浅色分割线颜色 (--border-light，默认 #e2e8f0)
  fontFamily: FontChoice;
  latinFontFamily?: string;
  bodyFontFamily: string;
  fontSize: number; // base font size in px (e.g., 14)
  lineHeight: number; // e.g. 1.6
  paragraphMarginBefore?: number; // 正文段前间距 px (默认 0)
  paragraphMarginAfter?: number; // 正文段后间距 px (默认 6)
  
  // Heading styles
  h1Style: 'underline' | 'accent-block' | 'badge' | 'minimal';
  h2Style: 'border-left' | 'underline-subtle' | 'plain';
  headingFonts: {
    h1: HeadingFontStyle;
    h2: HeadingFontStyle;
    h3: HeadingFontStyle;
    h4: HeadingFontStyle;
  };
  h1PageBreak?: boolean; // 一级标题另起一页 (默认 false)
  h1Center?: boolean; // 一级标题居中 (默认 false)
  paginationMode?: 'auto' | 'manual';
  indentParagraph?: boolean; // 正文首行缩进2字符 (默认 false)
  
  // List styles
  bulletStyle: 'dot' | 'square' | 'checkmark' | 'arrow';
  numberStyle: 'decimal' | 'paren' | 'chinese';
  
  // Code block style
  codeTheme: 'dark' | 'light';
  
  // Table style
  tableStyle: 'striped' | 'bordered' | 'minimal';
  
  // Image and Captions config
  imageConfig?: ImageStyleConfig;
  tableCaptionConfig?: TableCaptionConfig;

  // Document Watermark config
  watermark?: WatermarkConfig;

  // Mermaid chart theme config
  mermaid?: MermaidConfig;
}

export type MermaidThemeChoice = 'neutral' | 'default' | 'dark' | 'forest' | 'base' | 'custom';

export interface MermaidCustomColors {
  primaryColor: string;
  primaryTextColor: string;
  primaryBorderColor: string;
  lineColor: string;
  secondaryColor?: string;
  tertiaryColor?: string;
  background?: string;
}

export interface MermaidConfig {
  theme: MermaidThemeChoice;
  customColors?: MermaidCustomColors;
}

export interface WatermarkConfig {
  show: boolean;
  type: 'text' | 'image';
  text: string;
  fontSize: number;
  color: string;
  opacity: number;
  rotate: number;
  layout: 'single' | 'repeat';
  repeatGap: number;
  hideOnCover: boolean;
  imageUrl?: string;
  imageWidth?: number;
}

export interface DocumentTheme {
  id: string;
  name: string;
  description: string;
  cover: CoverConfig;
  pageLayout?: PageLayoutConfig;
  header: HeaderConfig;
  footer: FooterConfig;
  toc: TocConfig;
  style: StyleConfig;
  mermaid?: MermaidConfig;
}

export type DocumentHistoryCreationType = 'system' | 'manual' | 'tool';

export interface DocumentHistoryEntry {
  id: string;
  versionId?: number;
  note?: string;
  creationType?: DocumentHistoryCreationType;
  createdAt: string;
  reason: DocumentHistoryCreationType | 'idle' | 'ai';
  contentHash: string;
  markdown: string;
  meta: DocumentMeta;
  theme: DocumentTheme;
}

export type DocumentAssetScope = 'document' | 'library';

export interface DocumentAssetMetadata {
  id: string;
  fileName: string;
  description: string;
  mediaType: string;
  byteLength: number;
  sha256: string;
  scope: DocumentAssetScope;
}

export interface DocumentAsset extends DocumentAssetMetadata {
  data: Uint8Array;
}

export interface SangDocument {
  id: string;
  title: string;
  createdAt: string;
  modifiedAt: string;
  markdown: string;
  meta: DocumentMeta;
  theme: DocumentTheme;
  history: DocumentHistoryEntry[];
  chatSessions: DocumentChatSession[];
  aiData?: AiDocumentData;
  assets: DocumentAsset[];
}

export interface TocItem {
  id: string;
  text: string;
  level: number; // 1, 2, 3
  pageNumber?: number;
}
