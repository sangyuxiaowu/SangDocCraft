---
name: custom-html-layout
description: 需要使用自定义 Html 来做不出的高级精美版式时，自定义html区段容器语法、主题色彩变量、内置模板取用方式与分页。
order: 20
---

# 高级自定义 HTML 版式

只有普通 Markdown 表达不了的版式才用本节能力。能用表格、列表、标题解决的，一律用 Markdown。HTML 区块不参与分页拆分，这点需要注意。

## 容器写法

```html
<section data-sdc-html>
<style>
.sdc-card { border-left: 3px solid var(--accent-color); padding: 8px 12px; }
</style>
<div class="sdc-card">内容</div>
</section>
```

- 起始标记必须是 `<section ... data-sdc-html ...>`，属性名不能省略或改写；写成 `<section>` 会退化成普通 HTML 文本。
- 区块内是**原样 HTML**，不参与 Markdown 解析：内部写 `## 标题`、`**粗体**`、`- 列表` 都不会被转换，必须自己写 HTML 标签。
- `<style>` 只能出现在 section 内，作用域自动限定在该区块（编译时加唯一 `data-sdc-scope` 前缀），不要写全局选择器去改正文样式。
- 区块会被强制加上 `display:flow-root`、`break-inside:avoid`、`max-width:100%`：**它不会跨页拆分**，内容超过一页版心只会溢出或截断。宁可拆成两个区块。

## CSS 能写什么、不能写什么

- 可以用：布局（flex、grid）、边框、圆角、内外边距、字色、背景、`position:relative/absolute` 装饰、`:scope` 指代区块根。
- 会被静默剔除：`animation`、`transition`、`z-index`、`behavior`、`position:fixed`，以及任何 `url()`、`expression()`、`image-set()`。
- 只支持顶层规则与 `@media` / `@supports`；规则里混入嵌套规则（如 SCSS 花括号）会被整条丢弃。
- 样式里不要写 `-->`、`<!--`、`</`，否则区块解析会提前结束。
- 图片用文档资源引用（`<img src="@images/xxx">`），不要写外链；CSS 里的 `url()` 会被剔除。

## 优先复用主题色变量

自定义样式一律引用主题色彩变量，换主题或改配色时不用重写 HTML：

| 变量 | 典型用途 |
| :--- | :--- |
| `--primary-color` | 主色调，标题与强调文字 |
| `--accent-color` | 强调色，装饰线、图标、关键数值 |
| `--text-color` | 正文文字颜色 |
| `--text-secondary` | 辅助文字、说明与副标题 |
| `--text-muted` | 弱化文字、注脚与标签 |
| `--border-color` | 主边框颜色 |
| `--border-light` | 浅边框与分隔线 |
| `--img-border-color` | 图片边框颜色 |

不要硬编码品牌色或纯黑灰，否则导出后和文档主题打架。

## 先查模板库，再自己写

内置 10 个模板（id 前缀 `builtin-`）：

| id | 名称 | 适用场景 |
| :--- | :--- | :--- |
| `builtin-project` | 基本信息卡 | 关键字段网格化展示 |
| `builtin-team` | 项目团队架构 | 成员分工与联络方式 |
| `builtin-tables` | 任务表格组件 | 任务进度与状态跟踪 |
| `builtin-metrics` | 关键指标 | 核心数据统计展示 |
| `builtin-timeline` | 实施里程碑 | 阶段目标与交付时间线 |
| `builtin-checklist` | 交付验收清单表格 | 验收标准与结论 |
| `builtin-process` | 业务实施流程 | 分步流程与核心行动 |
| `builtin-callout` | 重点与风险提示 | 重要说明与合规风险 |
| `builtin-comparison` | 方案对比矩阵 | 多方案优劣势与选型 |
| `builtin-signature` | 签字确认 | 签字与日期栏 |

用 `manage_html_templates` 取用：`action=list` 看清单，`action=read` 带 id 取完整 HTML 与 CSS。内置模板只读；要改就 `action=add` 存成自定义模板，或用 `action=edit` 改自定义模板，提交时只给需要变更的字段。

模板里的文案、数字、条目必须按当前文档内容改写，不要把示例数据原样留在正式交付文档里。

## 职责边界

- 整篇观感（字体、字号阶梯、标题样式、配色、页眉页脚、目录）：用 `update_document_style` 与文档配置工具，不要用 HTML 区块替代。
- 某一段正文的局部微调（去首行缩进、缩小字号、加浅底边框）：用 `scoped-style` 技能，不要包一层 section。
- 结构化版式（卡片、矩阵、流程链、签字栏）：本节。

## 交付前必查

1. 每个区块单独成段，前后留空行，否则 Markdown 解析会把它粘进上一段。
2. 估算高度：区块不跨页，超过 A4 版心必然溢出，超了拆块。
3. 导出 Word 会简化复杂布局（flex、绝对定位、阴影），正式交付以 Word 效果为准核对；HTML 与 PDF 基本保真。
4. 不要用 `section[data-sdc-html]` 包裹整章内容，只需要装饰的片段才用它。
