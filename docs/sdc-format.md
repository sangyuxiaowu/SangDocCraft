# SangDocCraft 文档格式

## 文件标识

- 扩展名：`.sdc`
- MIME：`application/vnd.sangdoccraft.document+zip`
- 容器：ZIP
- 当前格式版本：`2`

## 包结构

```text
manifest.json      文档 ID、标题、时间与格式版本
document.md        Markdown 正文
meta.json          文档标题、作者、机构、日期、编号与版本等业务元数据
theme.json         当前文档视觉主题，不包含文档业务元数据
images.json        图片名称、描述、类型、大小、SHA-256 与作用域
history.json       版本历史，保存正文、文档元数据、主题与版本信息
chats.json         旧版 AI 对话记录，仅保留兼容读取
images/            按内容哈希 ID 存放的图片二进制
ai/chats.json      SangAIKit 会话快照与对话图片索引
ai/images/         按会话和图片 ID 存放的对话图片二进制
```

图片 ID 通常由 SHA-256 摘要生成。相同作用域和 ID 的记录只保留一份；不同图片引用即使内容相同也会保留各自的元数据。同一 ID 和类型使用同一份二进制，内容冲突时拒绝打包。

文档包不再写入 `settings.json`；旧包中如果存在该文件会被忽略，不再控制版本历史或其他行为。

## AI 对话数据

`ai/chats.json` 保存 SangAIKit 的会话快照和对话图片索引：

```json
{
  "snapshot": {
    "sessions": [],
    "activeSessionId": ""
  },
  "images": [
    { "sessionId": "…", "imageId": "…", "type": "image/webp" }
  ]
}
```

- `snapshot` 包含会话、消息、工具调用记录和当前活跃会话；没有对话时可以为 `null`。
- `images` 只保存对话图片的元数据，二进制写入 `ai/images/<sessionId>/<imageId>`。
- 模型端点、API Key、生图模型、SKILL 和快捷短语保存在本机 IndexedDB，不写入文档，因此换设备打开文档后仍需要重新配置。
- 对话快照在文档保存时一次性导出，不保证实时：保存时助手仍在生成，则使用最近一次已提交的会话快照，不会因此阻塞文档保存。
- 旧版 `chats.json` 仅为兼容读取保留，不会转换为新版会话。
- 对话和图片在 `.sdc` 中没有额外加密。分享文档前请检查会话中是否包含敏感提示词、正文片段或图片附件。

## 目录配置

`theme.json` 的 `toc` 保存目录设置，与插入位置相关的可选字段：

```json
{
  "toc": {
    "show": true,
    "insertionMode": "manual",
    "includeHeadingsBeforeToc": false,
    "numberHeadingsBeforeToc": false,
    "resetPageNumberAfterToc": false
  }
}
```

- `insertionMode`：`auto` 表示封面后、正文前；`manual` 表示在正文中的独立 `[TOC]` 标记处插入。旧文档没有该字段时按 `auto` 处理。
- `includeHeadingsBeforeToc`：手动模式下是否把 `[TOC]` 之前的标题收录进目录。
- `numberHeadingsBeforeToc`：手动模式下 `[TOC]` 之前的标题是否参与自动编号。
- `resetPageNumberAfterToc`：手动模式下目录后的正文页码是否从 1 开始。

`[TOC]` 标记保留在 `document.md` 中，由预览和导出链路在渲染时识别并移除。手动模式未找到标记时会回退到默认目录位置。具体行为见 [目录指南](toc-guide.md)。

## Mermaid 图表

`document.md` 原样保存 Mermaid 围栏及其单图属性，例如：

````markdown
```mermaid {theme=custom w=80% h=320 align=center}
flowchart LR
	A --> B
```
````

`theme.json` 的可选 `mermaid` 字段保存文档级默认主题（`theme`）和自定义配色（`customColors`）。旧文档没有该字段时默认采用 `neutral`；单图声明的 `theme` 优先于文档默认主题，`custom` 使用当前文档保存的配色。具体属性与导出行为见 [Mermaid 图表指南](mermaid-guide.md)。

## 内部引用

- `@images/<id>`：当前文档图片，切换或新建文档时从 IndexedDB 清理。
- `@library/<id>`：永久图片库，不随文档切换清理。

Markdown 使用标准图片语法，例如：

```markdown
![系统架构](@images/img-0123456789abcdef01234567)
![系统架构](@images/img-0123456789abcdef01234567){w=640 h=360 align=right}
```

封面 Logo 与页眉 Logo 直接保存内部引用。保存自定义主题时，主题使用的文档图片会提升到永久库，并改写为 `@library/<id>`。

## 网络图片收集

“收集文档网络图片”扫描以下位置：

- Markdown 图片语法中的 HTTP/HTTPS 图片；
- 封面 Logo；
- 页眉 Logo。

收集后下载图片、按内容去重、写入当前文档图片库，并将原 URL 改写为 `@images/<id>`。Markdown 普通链接不会改写。

## 保存与版本历史

- Web 端内容变化 1.5 秒后写入 IndexedDB 恢复草稿，不创建版本。
- `Ctrl+S` 或“保存”直接保存草稿或已绑定文件，不创建版本；需要版本时在「文件 → 快照管理」中点击“保存当前版本”。
- Web 端仅在用户从“导出文档”选择下载 `.sdc` 时生成独立文件。
- Tauri 端首次 `Ctrl+S` 显示文件对话框；已有文件路径时写入该文件。
- AI 每轮交互结束（正常完成、失败或用户停止）后，如果文档已有保存目标且有未保存改动，自动执行一次普通保存，不创建版本；未保存到磁盘的新文档不弹原生另存为，交给 1.5 秒自动保存写入草稿。
- AI 工具 `save_document` 不传 `versionNote` 时只保存；传入说明时创建 `tool` 类型版本。AI 新会话首次编辑正文前尝试创建一次 `system` 安全快照；与上一条内容完全相同时跳过，并在下次编辑时重试。
- 版本来源只有 `manual`（版本管理手动创建）、`tool`（`save_document` 带 `versionNote`）、`system`（新会话首次编辑前）三种；系统快照去重，手动创建和工具版本允许重复。最多保留 50 条。
- 历史保存 Markdown、文档元数据和主题，不复制图片数据；每条包含 `versionId`、`creationType`、`reason`、`createdAt`、可选 `note`、`contentHash`，以及 Markdown、meta 和 theme 快照。
- 新建或打开其他文档会清理当前文档临时图片和恢复草稿，永久图片库不受影响。
