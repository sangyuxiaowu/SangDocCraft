<div align="center">
	<img src="docs/assets/logo.png" alt="SangDocCraft Logo" width="112" />
	<h1>SangDocCraft</h1>
	<p>面向正式交付文档的 Markdown 编辑、A4 排版与导出工具</p>
	<p>
		<a href="https://github.com/sangyuxiaowu/SangDocCraft/releases"><img src="https://img.shields.io/github/v/release/sangyuxiaowu/SangDocCraft?label=release" alt="Release" /></a>
		<a href="LICENSE.txt"><img src="https://img.shields.io/github/license/sangyuxiaowu/SangDocCraft?label=license" alt="License" /></a>
		<img src="https://img.shields.io/badge/Tauri-2-24C8DB?logo=tauri&logoColor=white" alt="Tauri 2" />
		<img src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=white" alt="React 19" />
		<a href="#赞赏支持"><img src="https://img.shields.io/badge/%E8%B5%9E%E8%B5%8F%E6%94%AF%E6%8C%81-%E5%BE%AE%E4%BF%A1-07C160?logo=wechat&logoColor=white" alt="微信赞赏支持" /></a>
	</p>
</div>

SangDocCraft 将 Markdown 编辑、AI 辅助写作、分页预览和样式配置集中在一个工作区中，适合编写技术方案、架构设计、项目报告等需要规范版式的文档。项目既可作为 Web 应用运行，也可通过 Tauri 构建为桌面应用。

## 下载使用

SangDocCraft 可通过以下方式下载使用：

- **Web 端**：直接访问 <https://sangyuxiaowu.github.io/SangDocCraft/> 使用，无需安装。
- **桌面端**：前往 [GitHub Releases](https://github.com/sangyuxiaowu/SangDocCraft/releases) 下载对应平台的安装包进行安装。

在支持文件处理的浏览器中，可将 Web 端安装为 PWA，并从系统文件管理器直接打开 `.sdc` 文档。授予写入权限后，保存会直接更新原文件。

也可以直接前往网盘下载最新的安装包：[百度网盘链接](https://pan.baidu.com/s/1w0eFRlDX9WXqckSQZcAclA?pwd=mnjf)，提取码: `mnjf`。

## 使用 SKILL

SangDocCraft 提供了 SKILL 工具，帮助你接入 AI 辅助写作和文档处理工作流。

如果需要安装 SKILL，复制下面的 prompt 发送给你的 AI：

```text
下载这个SKILL压缩包并安装 https://api.skillhub.cn/api/v1/download?slug=%40indiv-sang%2Fsdc-authoring 
```

也可以通过 `skillhub` 来安装：

```text
请根据 https://skillhub.cn/install/skillhub.md，安装 @indiv-sang/sdc-authoring。
```

另外，在 Release 页面也可以找到 SKILL 的最新版本。

```text
下载这个SKILL压缩包并安装 https://github.com/sangyuxiaowu/SangDocCraft/releases/latest/download/sdc-authoring.zip
```

> [!NOTE]
> 这里的 SKILL 用于让外部 AI 生成 `.sdc` 文档；应用内 AI 助手另有一套 SKILL 任务规则，见 [AI 助手指南](docs/ai-assistant-guide.md)。

## 功能特性

- **实时 A4 预览**：提供双栏预览、专注编辑和 A4 全屏三种视图，支持拖动调整编辑区宽度、文档大纲和页码导航；双栏模式下双击 Markdown 内容可定位到对应预览位置。
- **预览中调整图片与图表**：点击正文图片、Mermaid 图表或 Infographic 信息图，通过悬浮手柄调整宽高、切换对齐，还可为 Mermaid 选择单图主题；操作会写回 Markdown 并重新分页。
- **自动分页排版**：根据页面尺寸处理段落、列表、表格、代码块和图片，支持手动分页符。
- **完整文档结构**：可配置封面、目录、页眉、页脚、页码和标题层级样式；封面条目及页眉页脚可引用文档信息，页眉页脚还可显示当前章节标题。
- **自定义目录位置**：目录可自动生成在封面后、正文前，也可在正文的独立 `[TOC]` 标记处插入；支持提取或编号标记前的标题，并可让目录后正文页码从 1 开始。详见 [目录指南](docs/toc-guide.md)。
- **可视化主题配置**：调整字体、字号、配色、正文段前/段后间距、列表、表格、代码块及 Mermaid 图表主题。
- **文档水印**：支持文本或图片水印，可设为居中单个或平铺，并调整透明度、旋转和封面显示；A4 预览、HTML 与打印 PDF 均会保留水印。
- **主题管理**：内置多套交付主题，支持创建、导入、导出和持久化自定义主题。
- **高效 Markdown 编辑**：基于 CodeMirror 6，提供行号、标题行背景、代码语法高亮及 HTML/代码块折叠；支持常用 Markdown 语法、任务列表、表格题注、图片尺寸、上标/下标、Mermaid 图表、LaTeX 数学公式和手动分页，并可使用 Tab/Shift+Tab 缩进选区、直接粘贴剪贴板图片。
- **Infographic 信息图**：使用 `infographic` 代码块渲染 AntV 信息图，支持 A4 分页、题注、HTML/PDF 和 Word 导出；Word 同时嵌入 SVG 与高清 PNG 兼容图。详见 [信息图使用指南](docs/infographic-guide.md)。
- **编辑器字体设置**：可调整编辑区字体、字号和行距，设置会本地记忆，也可一键恢复默认。
- **HTML 模板管理**：支持标题、说明、CSS/HTML 编辑、实时预览、内置与自定义模板、本机持久化和 JSON 导入导出；纯 HTML section 自动隔离样式、整块分页并过滤危险代码。详见 [HTML 模板指南](docs/html-template-guide.md)。
- **选中文本统计**：状态栏显示当前选中字符数，悬停可查看更详细统计信息。
- **AI 助手（SangAIKit）**：基于 SangAIKit 提供可拖动浮窗、会话历史、图片画廊、多端点与多模型、SKILL、快捷短语、生图、本地抠图、Token 用量和加密密钥管理；模型配置保存在本机，对话与图片随文档保存。
- **AI 辅助编辑**：支持配置兼容 OpenAI Responses API 的服务端点和模型、视觉输入与思考模式；AI 可读取文档结构、调用文档工具修改正文或样式，并在差异审查后逐项接受或拒绝变更。详见 [AI 助手指南](docs/ai-assistant-guide.md)。
- **智能预览定位**：编辑器与 A4 预览支持双向双击定位，可选开启滚动同步；超长页面提供页码输入导航并标记超出 A4 高度的页面，异常 Mermaid 图表不会破坏整体预览布局。
- **SangDocCraft 文档**：使用 `.sdc` ZIP 文档包统一保存 Markdown、主题、图片、设置、可选编辑历史与 AI 对话。
- **统一图片管理**：支持批量上传、网络图片收集、SHA-256 去重、WebP 压缩和引用保护。单张压缩可选择生成 WebP 副本或覆盖原图。
- **批量图片优化**：一次压缩文档内全部非 WebP 图片，可按图片显示尺寸重采样、移除未被引用的图片，并给出体积节省统计。
- **文档与永久图片库**：文档图片随文档切换清理，永久图片可供自定义主题、封面和页眉复用。
- **多格式导出**：导出 Word (`.docx`)、单文件 HTML (`.html`) 或完整 SangDocCraft 文档 (`.sdc`)，也可通过隔离的 A4 页面打印或另存为 PDF。
- **Word 导入**：从欢迎页或文件菜单打开 `.docx`，将标题、列表、表格、正文和文档图片转换为 Markdown 与内部图片引用；复杂浮动版式、页眉页脚、文本框、批注和修订等 Word 专有结构不会完整保留。
- **自动保存与历史**：编辑器实时显示保存状态；Web 草稿保存到 IndexedDB，持有文件句柄的 Web/PWA 文档及 Tauri 文档可直接写回本地文件，并支持文档级编辑历史。
- **桌面端支持**：基于 Tauri 2 构建 Windows、macOS 和 Linux 应用，支持 `.sdc` 文件关联。
- **可离线安装**：Web 端构建包含 PWA 清单与 Service Worker，可安装为独立窗口应用并离线使用。

## 技术栈

| 分类 | 技术 |
| --- | --- |
| 前端 | React 19、TypeScript、Vite 6、Tailwind CSS 4 |
| Markdown | Marked、Mermaid、MathJax |
| 文档导出 | docx |
| Word 导入 | mammoth、Turndown |
| AI 助手 | SangAIKit、OpenAI SDK（Responses API） |
| 文档容器 | fflate、IndexedDB |
| 离线与安装 | vite-plugin-pwa |
| 桌面端 | Tauri 2、Rust |
| 测试 | Vitest、jsdom |

## 快速开始

### 环境要求

- Node.js 18 或更高版本
- bun 或兼容的包管理器
- 构建桌面应用时，需额外安装 [Rust](https://www.rust-lang.org/tools/install) 和对应平台的 [Tauri 系统依赖](https://v2.tauri.app/start/prerequisites/)

### Web 开发

```bash
bun install
bun run dev
```

开发服务器默认运行在 <http://localhost:3000>。

构建并预览生产版本：

```bash
bun run build
bun run preview
```

### PWA 更新与部署

生产 Web 版本在启动、恢复联网、回到前台以及前台每小时检查一次更新。新版本下载完成后会提示确认；请先保存文档，再确认刷新。首次安装不会刷新页面，离线时继续使用已有缓存。开发服务器和 Tauri 版本不注册 Service Worker。

- 每次更新静态资源后执行 `bun run build`，完整发布 `dist`，包括 `sw.js`、Workbox 文件、入口页面和 `assets`；不要只替换某个缓存中的同名文件。Service Worker 的预缓存版本由构建时的资源内容决定，不需要手动修改应用版本号。
- 可配置响应头时，入口 HTML、`sw.js` 和 `manifest.webmanifest` 建议使用 `Cache-Control: no-cache`；带内容哈希的 `assets` 可使用 `Cache-Control: public, max-age=31536000, immutable`。部署后同步刷新 CDN 中的入口页面和 Service Worker，不要让它们长期返回旧版本。
- 尽量原子发布，并短期保留上一版本的哈希资源，避免仍打开旧页面的用户加载动态模块时遇到 404。
- 从旧版 PWA 首次迁移时，若仍没有更新提示，先保存文档，关闭该站点的全部标签页和已安装 PWA 窗口，再联网打开。必要时只注销该站点的 Service Worker 并清理 Cache Storage；不要清除 IndexedDB 或整个站点数据，以免丢失本地文档。

### 桌面端开发

```bash
bun install
bun run dev:tauri
```

构建桌面安装包：

```bash
bun run build:tauri
```

构建产物位于 `src-tauri/target/release/bundle/`。`prebuild:tauri` 会在构建前同步版本号，并使用 `docs/assets/logo.png` 重新生成桌面图标。

## 使用说明

1. 使用顶部的新建、打开和保存按钮管理文档，在欢迎页文档模板中心选择空白文档或内置模板快速起步；内置模板涵盖系统指南、技术方案、UI 设计规范、商业计划书、学术论文和会议纪要，并各自关联推荐主题。也可以从欢迎页或文件菜单选择「打开 Word 文档」导入 `.docx`。
2. 在左侧编辑 Markdown，通过工具栏插入标题、表格、分页符、上标/下标或图片；可粘贴剪贴板图片，并用 Tab/Shift+Tab 调整缩进。工具栏右侧的齿轮按钮可调整编辑器字体、字号和行距。
3. 选中文本后，编辑器底部状态栏会显示选中字符数，悬停该提示可查看更详细的统计信息。
4. 选择双栏、专注编辑或 A4 全屏视图检查最终分页效果；在双栏模式下双击编辑内容可定位预览，也可使用文档大纲和页码导航（可直接输入目标页码，或跳转首页 / 尾页）。点击预览中的正文图片或 Mermaid 图表，还可使用右侧 / 底部手柄调整宽高，在悬浮工具条输入尺寸、切换对齐，或为 Mermaid 选择单图主题；确认后会修改对应 Markdown 并重新分页。
5. 从右侧面板配置封面、页眉页脚、目录、配色和正文样式；封面条目值及页眉页脚文字可通过输入框内右侧的变量选择器引用文档信息，页眉页脚还可引用章节标题。在「目录」页签选择目录生成在封面后，或在正文中用独立 `[TOC]` 标记指定位置。在「样式」的「其他」页签可启用文本或图片水印，并设置居中或平铺、透明度、旋转及封面显示。
6. 在“图片”中批量上传、压缩或收集正文、封面及页眉使用的网络图片；单张图片可生成 WebP 副本或覆盖原图，也可用“整体压缩”批量优化整个文档。
7. 使用主题菜单切换预设主题，或在“主题管理”中维护自定义主题。
8. 需要联动检查时，在编辑器底部状态栏开启滚动同步；如果页面内容过高，按提示检查对应页并使用页码输入框快速跳转。
9. 打开「AI 助手」，先在配置中心创建或导入加密密钥，再配置端点、模型和系统提示词；需要生图或抠图时分别启用生图模型和本地抠图模型。AI 生成正文修改后，在差异审查面板中逐项确认，再应用到编辑器。
10. 从“导出文档”生成 Word、单文件 HTML 或完整 `.sdc` 文档包，或使用“打印 / 导出 PDF”调用系统打印。

### 封面与页眉页脚动态字段

在封面条目的值、页眉和页脚的左 / 中 / 右文字中，可通过输入框内右侧的「＋」填入 `@title`、`@subtitle`、`@author`、`@department`、`@organization`、`@date`、`@number` 或 `@version`，引用对应的文档信息。页眉页脚还支持 `@h1`（一级标题）和 `@h2`（二级标题）。预览及 HTML / PDF 中，当前章节尚无二级标题时 `@h2` 使用一级标题；封面没有正文章节，目录页使用目录标题。

字段必须单独占满整个输入框，例如 `@title` 会解析，`报告：@title` 不会解析；选择器会替换原有文字，不会在光标处插入。A4 预览与 HTML / PDF 按页面显示章节标题；Word 导出的章节字段使用 Word 标题引用域，仅整篇文档没有二级标题时 `@h2` 才回退到一级标题，章节交界处的结果可能与预览不同。

### 目录与插入位置

目录默认生成在封面之后、正文之前。选择「在正文中自行插入」后，在 Markdown 中单独放一行 `[TOC]`，目录页就会插在标记位置：

```markdown
# 摘要

[TOC]

# 第一章
```

- `[TOC]` 必须是独立的顶层段落；代码块和引用块中的同名文本不生效。只识别第一个标记，找不到时回退到默认位置。
- 手动模式可选择是否提取目录前的标题、这些标题是否参与自动编号，以及目录后正文是否从第 1 页重新编号。
- A4 预览、HTML 和打印 PDF 使用同一套目录分页与页码逻辑；Word 导出在标记处插入 Word 目录域，打开时更新域，目录样式和页码由 Word 重新计算。「提取目录前的标题」过滤在 Word 中不生效。

详见 [目录指南](docs/toc-guide.md)。

### 导入 Word 文档

从欢迎页或文件菜单选择 `.docx` 后，会新建一份文档：

- 标题、段落、列表、表格和正文转换为 Markdown，文档内图片导入为当前文档图片并改写为内部引用。
- 仅支持 `.docx`；旧版 `.doc` 需先用 Word 另存为 `.docx`。
- 页眉页脚、文本框、浮动对象、批注、修订和复杂域不会完整保留。导入后会应用当前主题，建议检查内容后重新套用模板和样式。

### 文档保存

- **Web/PWA 本地文件**：支持 File System Access API 的浏览器通过“打开”或 PWA 文件关联保留文件句柄。`Ctrl+S` 请求写入权限并直接更新原 `.sdc`；自动保存仅在已有写权限时写回，不会自行弹出授权框。权限不足、文件只读或写入失败会明确显示错误，不能将草稿保存视为原文件保存成功。“另存为”选择新文件后，后续保存写入新文件。
- **Web 草稿与兼容模式**：未绑定本地文件的新文档，以及不支持文件句柄的浏览器通过普通文件上传导入的文档，自动保存和 `Ctrl+S` 仍只写入 IndexedDB，不会自动下载文件。可通过“另存为”绑定本地文件（浏览器支持时），或从“导出文档”下载 `.sdc`。
- **Tauri**：首次 `Ctrl+S` 选择 `.sdc` 路径，之后手动保存和防抖自动保存均写入该文件。
- **最近文档**：欢迎页统一列出最近本地文件和浏览器草稿，以徽标区分。桌面文件显示完整路径；浏览器出于隐私限制仅提供文件名。文件句柄保存在 IndexedDB，重新打开时可能需要重新授权；清理站点数据会删除这些记录。移除文件记录不删除磁盘文件，删除草稿会清理草稿及其关联资源。
- **同时编辑多份文档**：每份文档使用独立窗口或浏览器标签页。已有文档时，新建、打开或恢复其他文档不会替换当前工作区；浏览器若拦截新窗口，需要允许此站点弹出窗口。支持 Web Locks 的环境会保护其他窗口的图片、聊天记录和草稿，并阻止同一文档在同一应用存储范围内重复编辑；不同浏览器或独立应用之间仍需避免同时写同一文件。
- **恢复草稿**：从欢迎页的最近文档列表选择浏览器草稿继续编辑；批量清理会保留正在编辑的草稿。
- **返回欢迎页**：不会关闭当前文档，也不代表修改已保存。最近文档上方会提示当前打开的文档及未保存或保存失败状态，点击“继续编辑”即可返回原工作区。点击“打开 .sdc 文档”会选择文件并在独立窗口打开；取消选择不影响当前文档，并会关闭预留的空白窗口。
- **兼容性保护**：不支持 Web Locks 的旧浏览器不会执行全局资源回收或草稿删除，以免误删其他窗口的数据；请使用支持该 API 的浏览器管理草稿。
- **编辑历史**：可为单个文档启用。手动保存和达到设置的空闲时间时生成去重快照，最多保留 50 条；每条快照记录生成时的文档版本号，可预览、复制 Markdown、恢复、单独删除或清空全部。
- **保存状态**：编辑器底部会显示正在保存、有未保存修改或最近自动保存时间。

`.sdc` 本质是 ZIP 容器，包含正文、主题、图片元数据、去重后的图片、文档设置和可选的 AI 对话数据。格式细节见 [SangDocCraft 文档格式](docs/sdc-format.md)。

### 图片管理

- `@images/<id>` 表示当前文档图片。
- `@library/<id>` 表示永久图片库资源。
- “收集文档网络图片”会扫描 Markdown 图片、封面 Logo 和页眉 Logo，下载后改写为内部引用；普通超链接不会改写。
- 正文、封面或页眉仍在引用的图片不能删除。
- 保存自定义主题时，主题引用的文档图片会自动提升到永久图片库。
- 删除图片不可撤销，且引用该图片的历史快照会同步失效。

单张压缩时可选择“生成副本”保留原图，或“覆盖原图”用压缩后的 WebP 数据替换原文件。覆盖时图片 ID 保持不变，正文、封面与页眉中的引用无需修改即可生效，但历史快照中使用该图片的页面同样会显示压缩后的效果。

“整体压缩”针对整个文档批量处理：

- 调整 WebP 质量滑块控制压缩强度，质量越低体积越小。
- 开启“处理分辨率（重采样）”后，仅对正文、封面或页眉中设置了宽度或高度的图片按 `显示尺寸 × 倍率` 重新采样，倍率可选 1x、1.5x、2x；不会放大原图，未设置尺寸的图片只做格式压缩。
- 可选择移除本文档中未被正文、封面或页眉引用的图片，素材库图片不受影响。
- 压缩后体积未减小的图片会被跳过，完成后给出压缩、重采样、移除数量与共节省体积。

从编辑器工具栏选择图片时，可选填写宽度 `w` 和高度 `h`。留空时保持图片比例：

```markdown
![系统架构](@images/img-0123456789abcdef01234567)
![系统架构](@images/img-0123456789abcdef01234567){w=640}
![系统架构](@images/img-0123456789abcdef01234567){w=640 h=360}
```

在 A4 预览中选中图片也能调整尺寸与对齐；只指定宽度时保持图片比例，宽高同时指定时按设定尺寸拉伸。滚动预览或开合设置面板会关闭悬浮控制层。仅支持 Markdown 正文图片，不处理封面、页眉或原生 HTML 图片。

### 文档水印

在右侧「样式」面板切换到「其他」页签，启用「文档水印」后可选择：

- **文本水印**：填写水印文字，并调整字号、颜色、透明度和旋转角度。
- **图片水印**：从当前文档图片中选择素材，并设置显示宽度、透明度和旋转角度。
- **布局**：可选择页面居中显示一个大水印，或按设置的间距重复平铺。
- **封面**：默认隐藏封面水印，可按需要取消该限制。

水印在 A4 预览、单文件 HTML 和打印生成的 PDF 中保留；当前 Word 导出不包含水印。

### 扩展语法

编辑器支持以下快捷交互：

- 文档首次加载时，超过 5 行的 HTML 块与代码块自动折叠；行数包含代码围栏或 HTML 首尾标签，5 行保持展开，6 行起折叠。点击行号旁的折叠箭头或折叠摘要可切换展开状态。
- 折叠只影响编辑区显示，不改变 Markdown 或导出内容。手动展开后，继续输入、切换外观或切换编辑/预览模式不会再次自动折叠；之后新插入的长块也不会自动折叠。
- 选中一行或多行后按 `Tab` 增加缩进，按 `Shift+Tab` 减少缩进。
- 直接粘贴剪贴板图片，图片会存入当前文档并自动插入内部引用。
- 点击工具栏右侧的齿轮按钮可调整编辑器字体、字号和行距。
- 选中文本后状态栏会显示选中字符数，悬停或聚焦该提示可查看更详细统计。
- 在双栏模式下双击 Markdown 内容，将预览滚动到对应位置。
- 选中文本后点击工具栏的上标或下标按钮，可将其包裹为 `<sup>` 或 `<sub>`。

插入强制分页符：

```html
<!-- pagebreak -->
```

为表格添加标题：

```html
<!-- caption: 表格标题 -->
```

上标和下标使用 `<sup>` 与 `<sub>`，工具栏中也有对应按钮；导出 HTML 与 Word 时均会保留上下标语义：

```html
水的分子式是 H<sub>2</sub>O，质能方程写作 E = mc<sup>2</sup>。
```

Mermaid 图表使用标准围栏代码块：

````markdown
```mermaid
flowchart LR
	A[Markdown] --> B[A4 预览]
	B --> C[Word / HTML]
```
````

右侧「样式」面板的「Mermaid 图表配色」设置当前文档内图表的默认主题；初始为 `neutral`。选择 `custom` 后可以调整节点、连线和背景颜色。也可以在单张图表的围栏语言后添加属性，覆盖文档默认主题并控制尺寸、对齐方式：

````markdown
```mermaid {theme=custom w=80% h=320 align=center}
flowchart LR
	A[开始] --> B[完成]
```
````

支持 `neutral`、`default`、`dark`、`forest`、`base` 和 `custom`。各属性及导出差异见 [Mermaid 图表指南](docs/mermaid-guide.md)。

也可点击 A4 预览中的图表，用悬浮工具条选择单图主题和对齐，或拖动右侧 / 底部手柄调整尺寸；操作完成后会改写该图表的围栏首行。图内已有 `init` 主题指令时，工具条不会覆盖它。

数学公式使用 LaTeX 语法，行内公式用单个 `$`，独立公式块用独占一行的 `$$`：

```markdown
打分融合公式 $score(q, d)$ 定义如下：

$$
score(q, d) = \sum_{i=1}^{n} w_i \cdot sim(q, d_i)
$$
```

也支持 `\(...\)`、`\[...\]` 与 `\begin{equation}...\end{equation}` 等写法。公式由 MathJax 渲染为矢量 SVG，参与分页测量；导出 HTML/PDF 时保持矢量清晰度，导出 Word 时自动栅格化为图片。为避免误判，正文中的货币金额（如 `$5`）不会被识别为公式。

### AI 助手

- 顶部「AI 助手」打开可拖动、缩放和最小化的对话浮窗；关闭只隐藏面板，生成会在后台继续。编辑器工具栏也提供快速入口。
- 助手基于 SangAIKit，使用兼容 OpenAI Responses API 的端点和模型。配置中心分为模型配置、生图模型、智能抠图、系统提示词、SKILL、快捷短语和其他设置，支持多端点、多模型、视觉输入和思考推理强度，并可测试连接。
- API Key 使用 AES-256-GCM 加密保存在本机；首次保存 Key 前需创建或导入加密密钥，可下载一次性口令备份。备份只包含主密钥，不包含端点和模型配置，换设备后仍需重新配置。模型配置不写入 `.sdc`。
- 每份文档有独立会话，可新建、切换、重命名和删除；历史面板包含会话列表与图片画廊。回复显示 Token 用量，支持待发送队列、停止、重试和重新生成。
- 重新生成最后一条回复时，如果上一轮执行过文档修改，会先弹出确认；已有修改不会自动撤销。
- SKILL 是助手的纯文本任务规则，最多 50 条，支持 JSON 导入导出；它与上方用于生成 `.sdc` 的 `sdc-authoring` SKILL 不是同一套东西。
- 支持视觉的模型可按需读取 `@images/<id>`、`@library/<id>` 和当前会话的 `@chat/<id>` 图片；输入框可附加图片，纯文本模型只发送文字。
- 配置并启用生图模型后，可在对话中生成或修改图片。本地抠图支持颜色抠图以及 `u2netp`、`birefnet`、`modnet` 模型，推理在本机执行，首次使用 AI 模型需下载。
- AI 可将当前对话的生图、抠图结果保存到文档图片资源并填写说明；需要插入正文时仍须通过差异审查。
- 正文编辑工具会先创建历史快照并打开差异审查，支持逐项接受、拒绝、全部处理或取消；样式和配置类工具直接修改当前主题并返回字段校验结果。
- AI 使用与系统一致的 `pagebreak`、表格题注、图片引用、Mermaid 与 LaTeX 公式语法，修改前会读取当前文档状态与章节结构。
- 生图和长上下文请求可能产生费用，费用由所接入的端点结算；浏览器直接请求端点时需要服务端允许跨域，公开环境建议使用后端代理。
- 旧版聊天记录和模型配置不会自动迁移；生成期间请等待完成或停止后再保存文档。

详见 [AI 助手指南](docs/ai-assistant-guide.md)。

### 预览定位与分页检查

- 双栏模式下双击编辑器内容可定位预览，双击预览正文也可定位回编辑器对应位置。
- 编辑器底部状态栏的“滚动同步”开关为双向同步：滚动预览会同步编辑器位置，滚动编辑器也会同步预览；开启时双击定位会停用。
- 页码导航支持直达首页 / 尾页并输入目标页码；当某页内容超过 A4 可用高度时，预览会显示提醒并列出对应页码。

> [!NOTE]
> Web 草稿和永久图片库存储在当前浏览器的 IndexedDB 中。清理站点数据前，请先下载重要 `.sdc` 文档。

## 常用脚本

| 命令 | 说明 |
| --- | --- |
| `bun run dev` | 启动 Vite 开发服务器 |
| `bun run build` | 构建 Web 生产版本 |
| `bun run preview` | 本地预览 Web 构建产物 |
| `bun run lint` | 执行 TypeScript 类型检查 |
| `bun test` | 运行 Vitest 测试 |
| `bun run clean` | 清理 Web 构建产物 |
| `bun run dev:tauri` | 启动 Tauri 桌面开发模式 |
| `bun run build:tauri` | 构建桌面安装包 |
| `bun run prebuild:tauri` | 同步版本并生成桌面图标 |
| `bun run tauri` | 直接调用 Tauri CLI，例如 `bun run tauri info` |
| `bun run release` | 在 `main` 分支提交版本、创建标签并推送远程仓库 |

> [!WARNING]
> `release` 会执行 Git 提交及推送操作，仅应在确认版本号和工作区状态后使用。

## 项目结构

```text
SangDocCraft/
├─ src/
│  ├─ components/       # 编辑器、预览、配置面板和 AI 助手浮窗
│  │  └─ ai/            # SangAIKit 浮窗、配置中心与文档工具接线
│  ├─ data/             # 预设主题、模板注册表与模板 Markdown 正文
│  │  └─ templates/     # 每个文档模板一个 .md 正文文件
│  ├─ themes/           # 主题注册、封面插件与主题存储
│  ├─ types/            # 共享类型定义
│  └─ utils/            # 文档包、图片仓库、Markdown 排版、分页及导出逻辑
├─ src-tauri/           # Tauri 桌面端配置与 Rust 入口
├─ docs/                # 文档格式、AI 助手、目录、Mermaid、HTML 模板与信息图指南
├─ scripts/             # 版本同步和发布脚本
└─ public/              # Web 静态资源
```

## 质量检查

提交代码前建议运行：

```bash
bun run lint
bun test
bun run build
```

## 赞赏支持

SangDocCraft 完全免费、无广告，不设付费功能，全部代码基于 Apache 2.0 开源。如果它帮你省下了排版校对和导出 Word 的时间，欢迎微信扫码赞赏支持作者（桑榆肖物）。

<div align="center">
	<img src="docs/reward-code.svg" alt="微信赞赏码" width="220" style="background: #fff; border: 1px solid #ddd; border-radius: 8px;" />
	<br />
	<sub>微信扫一扫，赞赏支持作者</sub>
</div>

除微信赞赏外，也欢迎通过这些方式支持项目：

- 在 [GitHub](https://github.com/sangyuxiaowu/SangDocCraft) 点亮 Star，让更多需要规范交付文档的人看到它。
- 通过 [Issues](https://github.com/sangyuxiaowu/SangDocCraft/issues) 反馈问题，或直接提交 Pull Request 一起完善排版与导出体验。
- 应用内的“关于”弹窗和欢迎页同样提供赞赏入口。

> [!NOTE]
> 赞赏完全自愿。无论是否赞赏，功能、更新与使用体验对所有用户完全一致。

## 许可证

本项目基于 [Apache License 2.0](LICENSE.txt) 开源。
