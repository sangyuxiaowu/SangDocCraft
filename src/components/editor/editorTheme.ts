import { EditorView } from '@codemirror/view';

export interface EditorTypography {
  fontFamily: string;
  fontSize: number;
  lineHeight: number;
}

export function createEditorTheme(isDark: boolean, typography: EditorTypography) {
  return EditorView.theme({
    '&': {
      height: '100%',
      color: isDark ? '#d4d4d8' : '#1e293b',
      backgroundColor: isDark ? '#0a0a0a' : '#ffffff',
      '--editor-heading-text': isDark ? '#93c5fd' : '#1d4ed8',
      '--editor-keyword': isDark ? '#f9a8d4' : '#be185d',
      '--editor-string': isDark ? '#86efac' : '#166534',
      '--editor-number': isDark ? '#fcd34d' : '#92400e',
      '--editor-muted': isDark ? '#a1a1aa' : '#64748b',
      '--editor-tag': isDark ? '#67e8f9' : '#0e7490',
      '--editor-property': isDark ? '#fdba74' : '#9a3412',
      '--editor-link': isDark ? '#93c5fd' : '#2563eb',
    },
    '&.cm-focused': { outline: 'none' },
    '.cm-scroller': {
      overflow: 'auto',
      fontFamily: typography.fontFamily,
      fontSize: `${typography.fontSize}px`,
      lineHeight: String(typography.lineHeight),
    },
    '.cm-content': { padding: '16px 0', caretColor: isDark ? '#f4f4f5' : '#18181b' },
    '.cm-line': { padding: '0 16px', overflowWrap: 'anywhere' },
    '.cm-gutters': {
      backgroundColor: isDark ? '#121212' : '#f8fafc',
      color: isDark ? '#71717a' : '#64748b',
      borderRight: `1px solid ${isDark ? '#27272a' : '#e2e8f0'}`,
    },
    '.cm-lineNumbers .cm-gutterElement': { minWidth: '3ch', padding: '0 8px' },
    '.cm-foldGutter .cm-gutterElement': { padding: '0 5px', cursor: 'pointer' },
    '.cm-activeLineGutter': { color: isDark ? '#e4e4e7' : '#0f172a', backgroundColor: isDark ? '#27272a' : '#e2e8f0' },
    '.cm-cursor, .cm-dropCursor': { borderLeftColor: isDark ? '#f4f4f5' : '#18181b' },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
      backgroundColor: isDark ? '#1e40af80' : '#bfdbfe',
    },
    '.cm-heading-line': { borderLeft: '2px solid transparent' },
    '.cm-heading-1': { backgroundColor: isDark ? '#17255470' : '#eff6ff', borderLeftColor: '#3b82f6' },
    '.cm-heading-2': { backgroundColor: isDark ? '#052e1670' : '#f0fdf4', borderLeftColor: '#22c55e' },
    '.cm-heading-3': { backgroundColor: isDark ? '#42200670' : '#fffbeb', borderLeftColor: '#f59e0b' },
    '.cm-heading-4, .cm-heading-5, .cm-heading-6': { backgroundColor: isDark ? '#27272a70' : '#f4f4f5', borderLeftColor: '#a1a1aa' },
    // 高亮当前行
    '.cm-activeLine': { backgroundColor: isDark ? '#ffffff12' : '#0f172a0d' },
    '.cm-heading-line.cm-activeLine': {
      outline: '1px solid ' + (isDark ? '#60a5fa' : '#2563eb'),
      outlineOffset: '-1px',
    },
    // 选中层 修复标题行无选中背景显示问题
    '.cm-selectionLayer': {
      zIndex: '2 !important',
      pointerEvents: 'none',
    },
    // 让选中背景色带一定透明度，防止盖住文字
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground': {
      backgroundColor: isDark ? 'rgba(96, 165, 250, 0.35) !important' : 'rgba(37, 99, 235, 0.25) !important',
    },
    '.cm-foldPlaceholder': {
      backgroundColor: isDark ? '#27272a' : '#f1f5f9',
      border: `1px solid ${isDark ? '#3f3f46' : '#cbd5e1'}`,
      color: isDark ? '#a1a1aa' : '#475569',
      borderRadius: '3px',
      padding: '0 6px',
      marginLeft: '8px',
      cursor: 'pointer',
    },
    '.cm-placeholder': { color: isDark ? '#71717a' : '#94a3b8' },
    '.cm-panels': {
      zIndex: '10',
      color: isDark ? '#d4d4d8' : '#334155',
      backgroundColor: isDark ? '#141414' : '#f8fafc',
    },
    '.cm-panels-bottom': {
      borderTop: `1px solid ${isDark ? '#2a2a2a' : '#e2e8f0'}`,
    },
    '.cm-panel.cm-search': {
      display: 'flex',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: '6px',
      padding: '8px 10px',
      color: isDark ? '#d4d4d8' : '#334155',
      backgroundColor: isDark ? '#141414' : '#f8fafc',
      fontFamily: 'inherit',
      fontSize: '12px',
    },
    '.cm-panel.cm-search > br': { flexBasis: '100%', height: '0' },
    '.cm-panel.cm-search input.cm-textfield': {
      boxSizing: 'border-box',
      flex: '1 1 150px',
      minWidth: '110px',
      height: '28px',
      padding: '0 8px',
      border: `1px solid ${isDark ? '#3f3f46' : '#cbd5e1'}`,
      borderRadius: '4px',
      color: isDark ? '#e4e4e7' : '#1e293b',
      backgroundColor: isDark ? '#0a0a0a' : '#ffffff',
      fontFamily: 'inherit',
      fontSize: '12px',
      outline: 'none',
    },
    '.cm-panel.cm-search input.cm-textfield:focus': {
      borderColor: '#3b82f6',
      boxShadow: `0 0 0 1px ${isDark ? '#3b82f680' : '#3b82f640'}`,
    },
    '.cm-panel.cm-search button.cm-button': {
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      minHeight: '28px',
      padding: '0 8px',
      border: `1px solid ${isDark ? '#3f3f46' : '#cbd5e1'}`,
      borderRadius: '4px',
      color: isDark ? '#d4d4d8' : '#334155',
      backgroundColor: isDark ? '#27272a' : '#ffffff',
      fontFamily: 'inherit',
      fontSize: '11px',
      lineHeight: '1',
      cursor: 'pointer',
    },
    '.cm-panel.cm-search button.cm-button:hover': {
      borderColor: isDark ? '#52525b' : '#94a3b8',
      backgroundColor: isDark ? '#3f3f46' : '#f1f5f9',
    },
    '.cm-panel.cm-search button[name="close"]': {
      position: 'static',
      width: '28px',
      flex: '0 0 28px',
      marginLeft: 'auto',
      border: '1px solid transparent',
      borderRadius: '4px',
      color: isDark ? '#a1a1aa' : '#64748b',
      backgroundColor: 'transparent',
      padding: '0',
      fontSize: '18px',
      lineHeight: '1',
      transition: 'background-color 120ms ease, color 120ms ease',
    },
    '.cm-panel.cm-search button[name="close"]:hover': {
      color: isDark ? '#f4f4f5' : '#334155',
      backgroundColor: isDark ? '#27272a' : '#e2e8f0',
    },
    '.cm-panel.cm-search button[name="close"]:focus-visible': {
      outline: '2px solid #3b82f6',
      outlineOffset: '1px',
    },
    '.cm-panel.cm-search label': {
      display: 'inline-flex',
      alignItems: 'center',
      gap: '4px',
      color: isDark ? '#a1a1aa' : '#64748b',
      whiteSpace: 'nowrap',
      fontSize: '11px',
      cursor: 'pointer',
    },
    '.cm-panel.cm-search input[type="checkbox"]': {
      width: '14px',
      height: '14px',
      margin: '0',
      accentColor: '#2563eb',
      cursor: 'pointer',
    },
  }, { dark: isDark });
}