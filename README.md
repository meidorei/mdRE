<p align="center"><img src="packages/desktop/static/logo-96px.png" alt="mdRE" width="96" height="96"></p>

# mdRE

mdRE 是一款单栏 Markdown 桌面编辑器。直接在正文里写作，按需切到源码查看 Markdown。两种模式编辑同一份文件，界面默认使用简体中文。

**本分支继续开发 Windows x64 的 Tauri 2 + Rust 版。** Rust 已接管桌面窗口、文件、会话恢复与工作区搜索。页面沿用 Vue 3 和 Pinia，正文由 [myRE](packages/myre/README.md)（原名 Muya）编辑，源码模式仍用 CodeMirror。[myRE 的 Rust 模块](docs/ARCHITECTURE.md#myre-的-rust-计算)处理常见 Markdown 块、列表续行与空项、部分引用与脚注、代码围栏长度、行内纯文本扫描、字数和保存状态计算。原有解析器处理其余语法。原 Electron 版保留用于对照和回退。

[用户指南](docs/user/README.md) · [Markdown 语法](docs/user/MARKDOWN_SYNTAX.md) · [Windows 构建](packages/desktop/src-tauri/README.md) · [工程文档](#工程文档) · [重构交接](docs/HANDOFF.md) · [myRE 计划](docs/REQUIREMENTS.md#myre-第三至第八阶段计划)

## 写作与阅读

- **编辑**　在段首输入 `/` 快速插入内容。通过段落菜单调整表格行列与对齐方式，在源码模式检查标记。
- **导航**　将多个文件夹添加到同一窗口，按文件名快速打开，按内容搜索，用大纲跳转和折叠章节。
- **阅读**　单独将当前标签切到阅读模式，浏览图片、公式和图表。也可以让已有文件默认以阅读模式打开。
- **保存与导出**　可配置自动保存和启动时恢复的内容。Windows Tauri 版内置 HTML、PDF 导出和 [Word、EPUB 等格式转换](docs/user/PORTABLE.md#内置格式转换)，无需安装 Pandoc。

第一次使用可从[新建一份笔记](docs/user/README.md#新建一份笔记)开始。迁移、备份或使用解压版时，先看[应用数据目录](docs/user/APPLICATION_DATA_DIRECTORY.md)和[便携模式](docs/user/PORTABLE.md)。应用内的“帮助 → 用户指南”和“帮助 → Markdown 参考”可离线打开。

## 选择运行版本

**[下载 Windows x64 最新版](https://github.com/meidorei/mdRE/releases/latest)**　运行需要 WebView2。打开发行页的 Assets，按使用方式选择一个文件。

- 安装版运行 `mdRE-Tauri-<版本>-win-x64-setup.exe`。升级前请退出旧版。
- 使用便携包时，将 `mdRE-Tauri-<版本>-win-x64-portable.zip` 完整解压到新目录，再运行 `mdre.exe`。
- 从 v0.24.0 起，两种版本都可在“帮助 → 关于 mdRE”中管理[自动更新](docs/user/README.md#检查更新)。未内置更新公钥的开发版需要手动升级一次。
- 从源码构建时，默认程序在 `dist/mdRE-Tauri-win-x64/mdre.exe`。本机留存的 [myRE 各阶段验收版](docs/TESTING.md#第二阶段修复复核)分目录存放，见[交接说明](docs/HANDOFF.md#接手检查)。

首次启动前退出旧版，按[资料迁移说明](docs/user/APPLICATION_DATA_DIRECTORY.md#从-electron-版迁移到-rust-版)确认资料来源。两版各自保存设置和草稿，已保存的 Markdown 文档仍指向原文件。

**从源码构建 Rust 版**　在已备好工作区依赖、隔离编译工具和随包资源的 Windows 机器上，从仓库根目录执行以下命令。参数表示只生成可运行目录。

```powershell
node packages/desktop/src-tauri/scripts/windows.mjs --no-installer --no-zip
```

生成 x64 安装包和 ZIP 用 `pnpm run build:tauri`。工具路径、缺少依赖时的处理和隔离测试见 [Rust 桌面说明](packages/desktop/src-tauri/README.md#构建)。

**运行 Electron 对照版**　`pnpm run dev`、`pnpm run build` 和 `pnpm run build:win` 仍走 Electron。原版支持 Windows、macOS 和 Linux。在依赖、Electron 和原生模块已就绪的仓库根目录运行以下命令。

```sh
pnpm run dev
```

工作区要求 Node.js ≥ 22.12.0，根 [package.json](package.json) 指定 `pnpm@10.33.4`。新检出或缺少依赖时，先阅读[环境与依赖](docs/DEVELOPMENT.md#环境与依赖)。安装脚本涉及 Electron 下载、补丁和原生模块重建。

## 工程文档

| 文档                                                                                    | 用途                                                 |
| --------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| [需求规格](docs/REQUIREMENTS.md)                                                        | 重构目标、范围、功能与质量要求                       |
| [架构与数据流](docs/ARCHITECTURE.md)                                                    | 设计决策、桌面接口、状态归属与失败处理               |
| [开发指南](docs/DEVELOPMENT.md) · [Rust 构建说明](packages/desktop/src-tauri/README.md) | 环境、构建、调试、测试命令和打包                     |
| [测试与验收](docs/TESTING.md)                                                           | 需求到实现及测试的对应关系、性能目标、实测记录与缺口 |
| [重构交接](docs/HANDOFF.md)                                                             | 当前分支、工作区基线、最近验证和下一项可复现的问题   |

## 源码入口

初次阅读建议从[模块导览](docs/ARCHITECTURE.md#模块导览)开始，沿着一次“输入后立即保存”了解编辑引擎、桌面状态与文件服务如何配合。已有具体现象时，可直接查[场景与入口对照](docs/ARCHITECTURE.md#从现象定位入口)。

| 入口                                                                                                    | 适合查找的内容                                            |
| ------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| [Rust 宿主](packages/desktop/src-tauri/src/) · [Windows 适配](packages/desktop/src/renderer/src/host/)  | 窗口、文件、迁移、搜索、菜单、系统集成                    |
| [共享界面](packages/desktop/src/renderer/src/) · [桌面接口](packages/desktop/src/shared/host/bridge.ts) | Vue 3 页面、标签、源码模式、两套宿主共用的调用契约        |
| [Electron 主进程](packages/desktop/src/main/) · [preload](packages/desktop/src/preload/index.ts)        | 原版实现、菜单模板、快捷键定义和行为对照                  |
| [myRE 编辑引擎](packages/myre/README.md)                                                                | 所见即所得编辑、Markdown 转换、事务、选区、历史、浮动工具 |
| [myRE 文本计算](packages/myre/rust/src/lib.rs) · [WASM 适配](packages/myre/src/utils/rustText.ts)       | 原生字数统计、窗口内的块与行内扫描、序列化辅助计算        |
| [文档转换库](packages/convert/README.md) · [转换宿主](packages/desktop/src-tauri/src/conversion.rs)     | DOCX、ODT、EPUB 等格式的导入导出、资源解析与写盘          |
| [开发约定](AGENTS.md) · [myRE 约定](packages/myre/AGENTS.md)                                            | 修改边界、代码风格、按风险验证                            |
| [上游归档](archive/marktext/)                                                                           | MarkText 历史资料，当前构建与行为以工作区代码为准         |

## 许可证

项目沿用 [MIT 许可证](LICENSE)。Rust 构建在[基础许可清单](packages/desktop/build/THIRD-PARTY-LICENSES.txt)上补入随包依赖信息，见成品中的 `resources/THIRD-PARTY-LICENSES.txt` 及词典目录。
