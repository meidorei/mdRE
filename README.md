<p align="center"><img src="packages/desktop/static/logo-96px.png" alt="mdRE" width="96" height="96"></p>

# mdRE

mdRE 是一款单栏 Markdown 桌面编辑器。直接在正文里写作，按需切到源码查看 Markdown。两种模式编辑同一份文件。项目面向 Windows、macOS 和 Linux，界面默认使用简体中文。

[用户指南](docs/user/README.md) · [Markdown 语法](docs/user/MARKDOWN_SYNTAX.md) · [开发指南](docs/DEVELOPMENT.md) · [架构与数据流](docs/ARCHITECTURE.md) · [项目交接](docs/HANDOFF.md)

## 写作与阅读

- **编辑**　在段首输入 `/` 快速插入内容。通过段落菜单调整表格行列与对齐方式，在源码模式检查标记。
- **导航**　将多个文件夹添加到同一窗口，按文件名快速打开，按内容搜索，用大纲跳转和折叠章节。
- **阅读**　单独将当前标签切到阅读模式，浏览图片、公式和图表。也可以让已有文件默认以阅读模式打开。
- **保存与导出**　可配置自动保存和启动时恢复的内容。内置 HTML 和 PDF 导出，检测到 Pandoc 后还可启用 Word、EPUB 等格式转换。

第一次使用可从[新建一份笔记](docs/user/README.md#新建一份笔记)开始。迁移、备份或使用解压版时，先看[应用数据目录](docs/user/APPLICATION_DATA_DIRECTORY.md)和[便携模式](docs/user/PORTABLE.md)。应用内的“帮助 → 用户指南”和“帮助 → Markdown 参考”可离线打开。

## 从源码运行

工作区要求 Node.js ≥ 22.12.0，根 [package.json](package.json) 指定 `pnpm@10.33.4`。在依赖、Electron 和原生模块已就绪的仓库根目录运行以下命令。

```sh
pnpm run dev
```

新检出或缺少依赖时，先阅读[环境与依赖](docs/DEVELOPMENT.md#环境与依赖)。安装脚本涉及 Electron 下载、补丁和原生模块重建。桌面测试、Muya 测试与平台打包分别见[开发指南](docs/DEVELOPMENT.md)。

## 代码与文档

| 入口                                                         | 适合查找的内容                                                            |
| ------------------------------------------------------------ | ------------------------------------------------------------------------- |
| [桌面应用](packages/desktop/)                                | Electron 主进程、preload、Vue 3 界面、CodeMirror 源码模式、文件与窗口管理 |
| [Muya 编辑引擎](packages/muya/README.md)                     | 所见即所得编辑、Markdown 转换、事务、选区、历史、浮动工具                 |
| [开发约定](AGENTS.md) · [Muya 约定](packages/muya/AGENTS.md) | 修改边界、代码风格、按风险验证                                            |
| [项目交接](docs/HANDOFF.md)                                  | 最近变更、复现入口、已验证范围和接手检查项                                |
| [上游归档](archive/marktext/)                                | MarkText 历史资料，当前构建与行为以工作区代码为准                         |

## 许可证

项目沿用 [MIT 许可证](LICENSE)。第三方组件许可见[随包清单](packages/desktop/build/THIRD-PARTY-LICENSES.txt)。
