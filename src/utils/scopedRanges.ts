import { generate, parse, walk, type Declaration } from 'css-tree';
import { marked } from 'marked';
import { compileScopedCss } from './htmlBlocks';

/**
 * 区间级样式作用域（markdown 区间版）
 *
 * 语法：
 *   <!--sdc:scope
 *   p { text-indent: 0; font-size: 9pt }
 *   -->
 *   ...普通 markdown 内容...
 *   <!--/sdc:scope-->
 *
 * 与 <section data-sdc-html> 的区别：data-sdc-html 里的内容是原样 HTML，不参与 markdown 解析、
 * 也不能跨页；这里只包住普通 markdown token，内容零改写，可以跨页，三端（预览 / HTML / DOCX）
 * 共用同一份区间信息。
 */

const SCOPE_BEGIN_TOKEN = /^\s*<!--\s*sdc:scope(?:\s+([\s\S]*?))?\s*-->\s*$/i;
const SCOPE_END_TOKEN = /^\s*<!--\s*\/\s*sdc:scope\s*-->\s*$/i;
const SCOPE_MARKER_HTML = /<!--\s*(\/\s*sdc:scope|sdc:scope)([\s\S]*?)-->/g;

export const SCOPE_END_MARKER = '<!--/sdc:scope-->';

export interface ScopedRangeNode {
  type: 'sdcScope';
  css: string;
  scope: string;
  rawBegin: string;
  rawEnd: string;
  children: any[];
}

// 会改变文档流、让预览与分页测量脱节的属性；区间样式只做排版微调，一律剔除
const FLOW_BENDING_PROPERTY = /^(?:display|visibility|float|clear|position|top|right|bottom|left|width|min-width|max-width|height|min-height|max-height|overflow|overflow-x|overflow-y|columns|column-count|column-width|break-before|break-after|break-inside|page-break-before|page-break-after|page-break-inside|transform|zoom|content)$/i;

const FLOW_BENDING_HINT = /(?:^|[{;\s])(?:display|visibility|float|clear|position|top|right|bottom|left|width|min-width|max-width|height|min-height|max-height|overflow|column|break-|page-break-|transform|zoom|content)\s*:/i;

function stripFlowBendingDeclarations(css: string): string {
  try {
    const ast = parse(css, { context: 'stylesheet' });
    walk(ast, {
      visit: 'Declaration',
      enter(node: Declaration, item, list) {
        if (FLOW_BENDING_PROPERTY.test(node.property)) (list as any).remove(item);
      },
    });
    return generate(ast);
  } catch {
    return '';
  }
}

export function normalizeScopeCss(input: string): string {
  const css = (input || '').trim();
  if (!css) return '';
  // 这些内容能让样式表提前闭合或注入非 CSS 内容，直接丢弃整段样式（内容仍照常输出）
  if (/-->|<!--|<\//.test(css)) {
    console.warn('[sdc:scope] 丢弃含 HTML 边界字符的样式声明:', css.slice(0, 80));
    return '';
  }
  if (!FLOW_BENDING_HINT.test(css)) return css;
  const stripped = stripFlowBendingDeclarations(css);
  if (!stripped) {
    console.warn('[sdc:scope] 丢弃会改变文档流的样式声明:', css.slice(0, 80));
  }
  return stripped;
}

/** FNV-1a：同一段 CSS 得到同一个作用域，保证跨页复制、测量与渲染的可复现性 */
export function hashScopeCss(css: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < css.length; index++) {
    hash ^= css.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `sdc-${hash.toString(36)}`;
}

export function scopeAttributeValue(css: string): string {
  return hashScopeCss(css);
}

export function buildScopeBeginMarker(css: string): string {
  return css ? `<!--sdc:scope\n${css}\n-->` : '<!--sdc:scope-->';
}

/** 分页器产物是 markdown 页数组，所以边界必须保持注释形态 */
export function isScopeMarker(raw: string): boolean {
  const text = String(raw || '').trim();
  return SCOPE_END_TOKEN.test(text) || SCOPE_BEGIN_TOKEN.test(text);
}

export function balanceScopedPages(pages: string[]): string[] {
  const openScopes: string[] = [];
  return pages.map(page => {
    const opening = openScopes.map(buildScopeBeginMarker);
    for (const token of marked.lexer(page)) {
      if (token.type !== 'html') continue;
      const begin = SCOPE_BEGIN_TOKEN.exec(token.raw);
      if (begin) openScopes.push(normalizeScopeCss(begin[1] || ''));
      else if (SCOPE_END_TOKEN.test(token.raw)) openScopes.pop();
    }
    return [...opening, page, ...openScopes.map(() => SCOPE_END_MARKER)].filter(Boolean).join('\n\n');
  });
}

/**
 * 把 token 流切成区间节点。未闭合的区间不报错、不吞内容：
 * 节点照常留在输出里，由 HTML / DOCX 侧在结尾补闭合。
 */
export function wrapScopedRanges(tokens: any[]): any[] {
  const root: any[] = [];
  const stack: any[] = [];
  const current = (): any[] => (stack.length ? stack[stack.length - 1].children : root);

  for (const token of tokens || []) {
    const raw = token && token.type === 'html' ? String(token.raw || '') : '';
    const begin = raw ? SCOPE_BEGIN_TOKEN.exec(raw) : null;
    if (begin) {
      const css = normalizeScopeCss(begin[1] || '');
      const node: ScopedRangeNode = {
        type: 'sdcScope',
        css,
        scope: scopeAttributeValue(css),
        rawBegin: buildScopeBeginMarker(css),
        rawEnd: SCOPE_END_MARKER,
        children: [],
      };
      current().push(node);
      stack.push(node);
      continue;
    }
    if (raw && SCOPE_END_TOKEN.test(raw)) {
      stack.pop();
      continue;
    }
    current().push(token);
  }
  return root;
}

/** DOCX 侧需要扁平 token 流：进入 / 退出节点夹住区间内的普通 token */
export function flattenScopedRanges(tokens: any[]): any[] {
  const flat: any[] = [];
  const emit = (list: any[]) => {
    for (const token of list || []) {
      if (token?.type === 'sdcScope') {
        flat.push({ type: 'sdcScopeEnter', css: token.css, raw: token.rawBegin });
        emit(token.children);
        flat.push({ type: 'sdcScopeExit', raw: token.rawEnd });
        continue;
      }
      flat.push(token);
    }
  };
  emit(tokens);
  return flat;
}

/**
 * 把区间注释展开成 section + style。
 * 必须放在 sanitizeDocumentHtml 之前：sanitize 会给 section 重新发作用域，
 * 并用 compileScopedCss 把 `p{}` 改写成 `[data-sdc-scope="…"] p{}`。
 * display:contents 让包裹层不生成盒子，margin 折叠 / 行盒 / 分页碎片与没有包裹时等价。
 */
export function expandScopeMarkers(html: string): string {
  if (!html || !html.includes('sdc:scope')) return html;

  const unwrapped = html.replace(
    /<p>\s*(<!--\s*(?:\/\s*sdc:scope|sdc:scope)[\s\S]*?-->)\s*<\/p>/gi,
    '$1'
  );

  let output = '';
  let lastIndex = 0;
  const stack: string[] = [];

  for (const match of unwrapped.matchAll(SCOPE_MARKER_HTML)) {
    output += unwrapped.slice(lastIndex, match.index);
    if (match[1].trim() === 'sdc:scope') {
      const css = normalizeScopeCss(match[2] || '');
      stack.push(css);
      if (css) {
        output += `<section data-sdc-scope="${scopeAttributeValue(css)}" data-sdc-range="" style="display:contents"><style>${css}</style>`;
      }
    } else {
      const css = stack.pop();
      if (css) output += '</section>';
    }
    lastIndex = (match.index || 0) + match[0].length;
  }
  output += unwrapped.slice(lastIndex);
  while (stack.length) {
    if (stack.pop()) output += '</section>';
  }
  return output;
}

/** 测量容器只注入一次；选择器前缀是属性选择器，不会外泄到正式渲染 */
export function getScopeMeasureCss(css: string): string {
  return compileScopedCss(css, scopeAttributeValue(css));
}

export interface ScopeDocxIndent {
  firstLine?: number;
  hanging?: number;
  left?: number;
}

export interface ScopeDocxStyle {
  sizeHalfPt?: number;
  lineTwips?: number;
  beforeTwips?: number;
  afterTwips?: number;
  indent?: ScopeDocxIndent;
  indentExplicit?: boolean;
  /** 本层是否声明了 text-indent（用于嵌套合并时区分“清零”和“未声明”） */
  textIndentExplicit?: boolean;
  /** 本层是否声明了 padding-left */
  paddingLeftExplicit?: boolean;
  colorHex?: string;
  bold?: boolean;
}

export interface ScopeDocxParseResult {
  style: ScopeDocxStyle;
  dropped: string[];
}

const TWIPS_PER_PX = 15;

// 只认正文类选择器（p / li / ul / ol，含 p.ref、:scope p 这类写法）；h2{} 之类不参与 DOCX 映射
const PARAGRAPH_SELECTOR = /(?:^|[,\s>+~])(?:p|li|ul|ol)(?=[.:#\s,]|$)/;

function lengthToPx(value: string, fontPx: number): number | undefined {
  const match = /^(-?[\d.]+)(px|pt|em|rem)?$/i.exec(value.trim());
  if (!match) return undefined;
  const number = Number(match[1]);
  if (!Number.isFinite(number)) return undefined;
  switch ((match[2] || '').toLowerCase()) {
    case 'em':
    case 'rem':
      return number * fontPx;
    case 'pt':
      return number * 4 / 3;
    case 'px':
      return number;
    default:
      // CSS 允许省略 0 的单位；其它无单位数值按 px 兜底
      return number;
  }
}

function parseHexColor(value: string): string | undefined {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim());
  if (!match) return undefined;
  const hex = match[1];
  return (hex.length === 3
    ? hex.split('').map(char => `${char}${char}`).join('')
    : hex).toUpperCase();
}

/**
 * 只翻译白名单属性；翻译不了的返回 dropped 名单，由调用方告警，绝不静默丢样式。
 * 传入的是完整样式表：只取“针对段落/列表”的规则，h2{} 之类不渗漏到正文。
 */
export function parseScopeDocxStyle(css: string, baseFontPx: number): ScopeDocxParseResult {
  const result: ScopeDocxParseResult = { style: {}, dropped: [] };
  const text = (css || '').trim();
  if (!text) return result;

  const declarationMap = new Map<string, string>();
  try {
    if (text.includes('{')) {
      walk(parse(text, { context: 'stylesheet' }), {
        visit: 'Rule',
        enter(node: any) {
          const selectors = node.prelude?.type === 'SelectorList' ? generate(node.prelude) : '';
          if (!PARAGRAPH_SELECTOR.test(selectors) || !node.block) return;
          walk(node.block, {
            visit: 'Declaration',
            enter(declaration: Declaration) {
              declarationMap.set(declaration.property.toLowerCase(), generate(declaration.value));
            },
          });
        },
      });
    } else {
      walk(parse(text, { context: 'declarationList' }), {
        visit: 'Declaration',
        enter(declaration: Declaration) {
          declarationMap.set(declaration.property.toLowerCase(), generate(declaration.value));
        },
      });
    }
  } catch {
    result.dropped.push('invalid-css');
    return result;
  }

  const declarations: Array<[string, string]> = Array.from(declarationMap.entries());

  let fontPx = baseFontPx;
  for (const [property, value] of declarations) {
    if (property === 'font-size') {
      const px = lengthToPx(value, baseFontPx);
      if (px && px > 0) fontPx = px;
    }
  }

  let textIndent: { px: number } | undefined;
  let paddingLeft: number | undefined;

  for (const [property, value] of declarations) {
    switch (property) {
      case 'font-size': {
        const px = lengthToPx(value, baseFontPx);
        if (px && px > 0) result.style.sizeHalfPt = Math.max(2, Math.round(px * 1.5));
        else result.dropped.push(property);
        break;
      }
      case 'line-height': {
        const unitless = /^([\d.]+)$/.exec(value.trim());
        if (unitless) result.style.lineTwips = Math.round(Number(unitless[1]) * 240);
        else result.dropped.push(property);
        break;
      }
      case 'text-indent': {
        const px = lengthToPx(value, fontPx);
        if (px === undefined) result.dropped.push(property);
        else textIndent = { px };
        break;
      }
      case 'padding-left': {
        const px = lengthToPx(value, fontPx);
        if (px === undefined) result.dropped.push(property);
        else paddingLeft = px;
        break;
      }
      case 'margin':
      case 'margin-top':
      case 'margin-bottom': {
        const parts = value.trim().split(/\s+/);
        const top = lengthToPx(parts[0] || '', fontPx);
        const bottom = lengthToPx(parts[2] ?? parts[0] ?? '', fontPx);
        if (property === 'margin' || property === 'margin-top') {
          if (top === undefined) result.dropped.push(property);
          else result.style.beforeTwips = Math.round(top * TWIPS_PER_PX);
        }
        if (property === 'margin' || property === 'margin-bottom') {
          if (bottom === undefined) result.dropped.push(property);
          else result.style.afterTwips = Math.round(bottom * TWIPS_PER_PX);
        }
        break;
      }
      case 'color': {
        const hex = parseHexColor(value);
        if (hex) result.style.colorHex = hex;
        else result.dropped.push(property);
        break;
      }
      case 'font-weight': {
        const weight = value.trim().toLowerCase();
        if (weight === 'bold' || Number(weight) >= 600) result.style.bold = true;
        else if (weight === 'normal' || Number(weight) === 400) result.style.bold = false;
        else result.dropped.push(property);
        break;
      }
      default:
        result.dropped.push(property);
        break;
    }
  }

  if (textIndent !== undefined || paddingLeft !== undefined) {
    result.style.indentExplicit = true;
    result.style.textIndentExplicit = textIndent !== undefined;
    result.style.paddingLeftExplicit = paddingLeft !== undefined;
    const indent: ScopeDocxIndent = {};
    if (textIndent !== undefined) {
      const twips = Math.round(Math.abs(textIndent.px) * TWIPS_PER_PX);
      if (textIndent.px < 0) {
        indent.hanging = twips;
        indent.left = paddingLeft !== undefined ? Math.round(paddingLeft * TWIPS_PER_PX) : twips;
      } else if (twips > 0) {
        indent.firstLine = twips;
      }
    }
    if (paddingLeft !== undefined && textIndent === undefined) {
      indent.left = Math.round(paddingLeft * TWIPS_PER_PX);
    }
    result.style.indent = indent;
  }

  return result;
}

/**
 * 嵌套区间按 CSS 层叠合并：内层只覆盖自己声明过的属性，外层其余声明继续生效。
 * text-indent:0 会清掉外层的首行/悬挂缩进，但不会动外层的 padding-left。
 */
export function mergeScopeDocxStyles(
  outer: ScopeDocxStyle | null | undefined,
  inner: ScopeDocxStyle
): ScopeDocxStyle {
  if (!outer) return { ...inner };

  const merged: ScopeDocxStyle = { ...outer };
  for (const key of Object.keys(inner) as Array<keyof ScopeDocxStyle>) {
    const value = inner[key];
    if (key === 'indent' || key === 'indentExplicit' || key === 'textIndentExplicit' || key === 'paddingLeftExplicit') continue;
    if (value !== undefined) (merged as any)[key] = value;
  }

  const indent: ScopeDocxIndent = { ...(outer.indent ?? {}) };
  if (inner.textIndentExplicit) {
    delete indent.firstLine;
    delete indent.hanging;
    if (inner.indent?.firstLine !== undefined) indent.firstLine = inner.indent.firstLine;
    if (inner.indent?.hanging !== undefined) indent.hanging = inner.indent.hanging;
  }
  if (inner.paddingLeftExplicit) {
    if (inner.indent?.left === undefined) delete indent.left;
    else indent.left = inner.indent.left;
  }

  merged.indent = Object.keys(indent).length > 0 ? indent : undefined;
  merged.indentExplicit = Boolean(outer.indentExplicit || inner.indentExplicit);
  merged.textIndentExplicit = Boolean(inner.textIndentExplicit ?? outer.textIndentExplicit);
  merged.paddingLeftExplicit = Boolean(inner.paddingLeftExplicit ?? outer.paddingLeftExplicit);
  return merged;
}
