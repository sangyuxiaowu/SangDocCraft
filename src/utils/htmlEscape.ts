/**
 * HTML 转义工具：用于把用户可编辑的文本（标题、单位、页眉页脚、封面信息等）
 * 安全地放进导出的 HTML 字符串中，避免标签注入与 `&`/`<` 造成的排版错乱。
 */

/** 转义 HTML 文本节点内容 */
export function escapeHtmlText(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/** 转义 HTML 属性值（同时处理引号） */
export function escapeHtmlAttr(value: unknown): string {
  return escapeHtmlText(value)
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
