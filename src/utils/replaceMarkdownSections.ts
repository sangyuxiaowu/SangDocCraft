import { AiToolExecutionError } from '../types/ai';

function invalid(message: string): never {
  throw new AiToolExecutionError('invalid_arguments', message);
}

function regexPattern(oldText: string) {
  let pattern: RegExp;
  try {
    pattern = new RegExp(oldText, 'g');
  } catch (error) {
    invalid(`oldText 不是合法的正则表达式：${error instanceof Error ? error.message : String(error)}`);
  }
  if (pattern.test('')) invalid('oldText 正则不能匹配空字符串，请改用更具体的模式。');
  return pattern;
}

export function replaceMarkdownSections(markdown: string, args: Record<string, unknown>): string {
  const batch = args.replacements !== undefined;
  const items = batch ? args.replacements : [args];
  if (!Array.isArray(items) || !items.length) invalid('replacements 必须是非空数组。');
  if (batch && ['oldText', 'newText', 'replaceAll', 'useRegex'].some(key => key in args)) {
    invalid('replacements 不能与顶层单项替换参数混用。');
  }

  const edits: Array<{ start: number; end: number; text: string; item: number }> = [];
  for (const [item, value] of items.entries()) {
    const prefix = batch ? `replacements[${item}]：` : '';
    if (!value || typeof value !== 'object' || Array.isArray(value)) invalid(`${prefix}必须是对象。`);
    const { oldText, newText, replaceAll, useRegex } = value as Record<string, unknown>;
    if (typeof oldText !== 'string' || !oldText) invalid(`${prefix}oldText 必须是非空字符串。`);
    if (typeof newText !== 'string') invalid(`${prefix}newText 必须是字符串。`);
    if (replaceAll !== undefined && typeof replaceAll !== 'boolean') invalid(`${prefix}replaceAll 必须是布尔值。`);
    if (batch && useRegex !== undefined) invalid(`${prefix}批量替换仅支持纯文本，请移除 useRegex。`);
    if (useRegex !== undefined && typeof useRegex !== 'boolean') invalid('useRegex 必须是布尔值。');

    const pattern = useRegex ? regexPattern(oldText) : undefined;
    const indexes: number[] = [];
    if (pattern) {
      for (const match of markdown.matchAll(pattern)) indexes.push(match.index);
    } else {
      let index = markdown.indexOf(oldText);
      while (index !== -1) {
        indexes.push(index);
        index = markdown.indexOf(oldText, index + oldText.length);
      }
    }
    if (!indexes.length) invalid(`${prefix}未找到与 oldText ${pattern ? '正则' : '完全'}匹配的内容。`);
    if (indexes.length > 1 && !replaceAll) {
      const candidates = indexes.map(index => {
        const lines = markdown.slice(0, index).split(/\r?\n/);
        return `第 ${lines.length} 行第 ${lines.at(-1)!.length + 1} 列`;
      });
      invalid(`${prefix}oldText 匹配到 ${indexes.length} 处，非唯一。候选位置：${candidates.join('；')}。如需全局替换，请显式设置 replaceAll=true。`);
    }
    if (pattern) return markdown.replace(pattern, newText);
    for (const start of indexes) edits.push({ start, end: start + oldText.length, text: newText, item });
  }

  edits.sort((a, b) => a.start - b.start);
  let cursor = 0;
  let result = '';
  for (const [index, edit] of edits.entries()) {
    if (edit.start < cursor) invalid(`replacements[${edits[index - 1].item}] 与 replacements[${edit.item}] 的匹配范围重叠，请合并后重试。`);
    result += markdown.slice(cursor, edit.start) + edit.text;
    cursor = edit.end;
  }
  return result + markdown.slice(cursor);
}
