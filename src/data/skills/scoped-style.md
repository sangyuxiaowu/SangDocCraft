---
name: scoped-style
description: 只微调某一段正文的字号、行距、缩进、段间距或局部边框时先读：区间标记语法、可用属性白名单、会被静默剔除的属性、与主题的分工及 Word 导出差异。
order: 30
---

# 局部样式（sdc:scope 区间）

给**某一段正文**做排版微调时用它：不动全局主题，不改变文档流，只影响被包住的内容。

## 语法

```markdown
<!--sdc:scope
p { text-indent: 0; font-size: 9pt; line-height: 1.6 }
-->
需要微调的这一段正文，照常写 Markdown，可以含标题、表格、图片、图表。

<!--/sdc:scope-->
```

- 开始标记 `<!--sdc:scope` 必须**独占一行**，CSS 直接写在注释里，可多行，`-->` 收尾。
- 结束标记 `<!--/sdc:scope-->` 也必须独占一行。
- 区间内是普通 Markdown，内容零改写，可以跨页、可以包含多级标题与图表。
- 同一文档可以多处使用，但区间不能交叉嵌套；一个区间一个样式块。
- 标记本身不会出现在预览、HTML 与 Word 里。

## 能改什么

只允许排版微调类属性：`font-size`、`line-height`、`text-indent`、`padding-left`、`margin` / `margin-top` / `margin-bottom`、`color`、`font-weight`、`letter-spacing`、`text-align`、`border` 等不改变文档流的属性。

会被**静默剔除**（不报错、不生效）：`display`、`visibility`、`float`、`clear`、`position`、`top/right/bottom/left`、`width`、`min-width`、`max-width`、`height`、`min-height`、`max-height`、`overflow*`、`columns*`、`break-*`、`page-break-*`、`transform`、`zoom`、`content`。

要布局、要卡片、要并排，那是 `custom-html-layout` 的活，不要在这里硬塞。

## 硬性禁止

- CSS 里出现 `-->`、`<!--`、`</`：整段样式作废（正文照常输出），别在字符串或注释里写这些。
- 不要写 `<style>` 标签、`@import`、外部字体、`url()`；标记本身就是容器。
- 选择器只写相对区块的简单选择器（`p`、`li`、`blockquote`、`p.note`、`:scope`）。写 `body`、`*`、全局类名没有意义，编译后一律挂在本区间下。

## 与其它能力的分工

- 整篇换字体、改标题字号、调配色：`update_document_style`，改主题，不要用区间样式。
- 单段结构化版式（指标卡、矩阵、流程链）：`custom-html-layout`。
- “这段字号小一点”“这段不要首行缩进”“这段加浅色底纹”：本节。

## 导出差异（必须知道）

- 预览、HTML、PDF 共用同一份区间样式，效果一致。
- Word 只映射**针对 `p` / `li` / `ul` / `ol` 的规则**，且只翻译：`font-size`、`line-height`（无单位倍数）、`text-indent`、`padding-left`、`margin-top`/`margin-bottom`、`color`（`#rgb`/`#rrggbb`）、`font-weight`（粗体）。
- 写 `h2 {}`、`table {}` 的区间样式在预览里生效，**Word 里不会生效**。要保证 Word 一致，就只调段落级属性。
- 无法翻译的属性会在导出结果里列出，不会静默丢失；看到告警就说明该换写法。

## 示例

缩小附录说明段：

```markdown
<!--sdc:scope
p { font-size: 9pt; line-height: 1.5; color: var(--text-secondary) }
-->
本附录列出全部字段的取值约束，正式交付时随正文一并提交。
<!--/sdc:scope-->
```

去掉某段首行缩进并加左侧细线：

```markdown
<!--sdc:scope
p { text-indent: 0; padding-left: 10pt; border-left: 2pt solid var(--accent-color) }
-->
注意：本节数据来自 2026 年第三季度内部统计，对外引用需注明口径。
<!--/sdc:scope-->
```
