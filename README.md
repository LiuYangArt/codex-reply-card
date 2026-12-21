# Codex Reply Card

在 Codex 对话里展示结构化结果，点击按钮即可回复，也可以勾选多项、补充说明后一起发送。界面复用作者的 Antigravity Reply Card，读取宿主提供的主题和颜色。

## 安装

需要 Node.js 20+ 和支持 `codex plugin` 的 Codex CLI。仓库已包含构建产物，使用插件无需安装 npm 依赖。

```sh
codex plugin marketplace add LiuYangArt/codex-reply-card
codex plugin add reply-card@local-reply-card
```

在 Codex 桌面端新开对话，输入：

> 用 Reply Card 展示两种整理笔记的方案，给我两个可点选的下一步。

卡片由模型按需调用，不会拦截每一条消息。交互界面需要支持 MCP Apps 的客户端；命令行可以检查工具调用，但不显示图形卡片。颜色跟随范围取决于客户端提供的主题变量。

## 工作方式

插件只提供 `show_reply_card` 一个工具。模型只写内容，布局、样式、交互都在本地处理。按钮文字就是回复内容。卡片数据通过工具参数和界面专用元数据传递，工具的文本结果只有 `OK`。

```json
{
  "title": "笔记整理",
  "metrics": ["待整理：12 篇", "已归档：8 篇"],
  "kv": ["范围：本周笔记"],
  "actions": ["按主题分类", "按时间排序"]
}
```

## 开发

修改 `src/` 后运行 `npm ci` 和 `npm run build`，将更新后的 `plugins/reply-card/` 一起发布。插件接入方式参考 [TurnCue](https://github.com/xuhuawork/turncue)。

[MIT License](plugins/reply-card/LICENSE)
