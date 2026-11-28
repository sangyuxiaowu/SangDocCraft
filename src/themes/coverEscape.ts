import type { CoverRenderContext } from './contracts';
import type { CoverListItem } from '../types';
import { escapeHtmlAttr, escapeHtmlText } from '../utils/htmlEscape';

/**
 * 把封面上下文里的用户文本转成可安全插入 HTML 的形式。
 * 仅用于 `renderHtml`（字符串导出）；`renderPreview` 走 React，会自动转义。
 *
 * 注意：`coverListItems` 不在这里处理，由各渲染点（`coverMetadataHtml` /
 * 卡片渲染函数）逐项转义，避免同一份数据被二次转义。
 */
export function escapeCoverContext(context: CoverRenderContext): CoverRenderContext {
  const { meta } = context;
  return {
    ...context,
    meta: {
      ...meta,
      title: escapeHtmlText(meta.title),
      subtitle: escapeHtmlText(meta.subtitle),
      author: escapeHtmlText(meta.author),
      department: escapeHtmlText(meta.department),
      organization: escapeHtmlText(meta.organization),
      date: escapeHtmlText(meta.date),
      number: meta.number === undefined ? meta.number : escapeHtmlText(meta.number),
      version: meta.version === undefined ? meta.version : escapeHtmlText(meta.version),
    },
    cover: {
      ...context.cover,
      logoUrl: context.cover.logoUrl ? escapeHtmlAttr(context.cover.logoUrl) : context.cover.logoUrl,
    },
  };
}

/** 逐项转义封面信息表（供直接内联渲染 item 的模板使用） */
export function escapeCoverItems(items?: CoverListItem[]): CoverListItem[] {
  return (items ?? []).map((item) => ({
    ...item,
    label: escapeHtmlText(item.label),
    value: escapeHtmlText(item.value),
  }));
}
