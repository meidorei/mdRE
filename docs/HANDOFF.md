# Windows x64 重构交接

**2026-12-26 · `codex/123` · `0.24.0-dev` · Electron 对照基线 `9fd0558`**

Tauri 2 + Rust 宿主已能运行并生成 Windows x64 便携 ZIP 与当前用户安装包。界面和编辑引擎继续共用。本轮在 Muya 中迁移 Markdown 解析和文本计算，保持功能、页面、布局、交互及文档兼容。对照结果和限制见 [Muya Rust 对照](TESTING.md#muya-rust-对照)及[测试边界](TESTING.md#已知问题与测试边界)。

## 接手检查

`f56d956` 是 Windows x64 重构的首个本地提交，包含 Rust 源码、锁文件、前端适配和测试。隔离工具、依赖缓存、对照程序和交付包保存在本机，不随 Git 检出。接手时先核对当前提交和工作区状态，保留后续未提交的改动。

```sh
git status --short --branch --untracked-files=all
git log -1 --oneline
git diff --stat 9fd0558
git diff --stat f56d956
git ls-files --others --exclude-standard -- packages/desktop packages/muya
```

- 先读[项目约定](../AGENTS.md)，涉及引擎再读 [Muya 约定](../packages/muya/AGENTS.md)。核对 [Cargo.lock](../packages/desktop/src-tauri/Cargo.lock)、[构建脚本](../packages/desktop/src-tauri/scripts/windows.mjs)、[前端入口](../packages/desktop/src/renderer/src/host/tauri-entry.ts)及[对照用例](../packages/desktop/test/parity/)。
- `pnpm dev`、`pnpm build` 和 `pnpm build:win` 仍走 Electron。Rust 版按[开发指南](DEVELOPMENT.md#windows-x64-rust-版)构建，程序在 `dist/mdRE-Tauri-win-x64/mdre.exe`。两版程序同名，先确认路径和摘要。
- 隔离工具与缓存位于 `temp/tauri-tools/`。复用现有工具，Cargo 使用 `--locked --offline`。`dist/mdre/` 中的原便携版是对照程序及默认 Pandoc 来源，旁边可能有真实资料。测试只用专用资料目录和文档副本。不要清空旧目录。

## 当前实现

- **Rust 宿主**已接入窗口、文件读写、会话恢复、资料迁移、目录监听、搜索、菜单、拼写、剪贴板和导出。保留 rg、Pandoc 及离线词典。迁移后两版分别保存设置和草稿，用户文件仍可能共用。
- **原前端**继续使用 Vue、Pinia、Muya 和 CodeMirror。编辑器保留 DOM、选区、事务、历史和 `flush()`。宿主中的 `markdown.rs` 负责文件编码与换行。
- **Muya 的 Rust 计算**已进入 Windows 正常编辑路径。[muya-text](../packages/muya/rust/src/lib.rs)供宿主和当前 WebView 复用。Rust 扫描常用块、嵌套列表和引用、表格与部分可选语法，标记行内纯文本并配对反引号，计算字数和已保存状态标识。复杂语法保留完整的 TypeScript 回退，详见[调用边界](ARCHITECTURE.md#muya-的-rust-计算)。修改 Rust 库后需要同时重建 Tauri 前端和宿主，按[对照检查](../packages/desktop/src-tauri/README.md#muya-对照检查)检查实际模块。
- **首个提交之后**，[Muya 序列化](../packages/muya/src/state/stateToMarkdown.ts)跳过无缩进段落的逐行拆分和拼接。[Rust 草稿序列化](../packages/desktop/src-tauri/src/documents.rs)直接借用正文，保持原有恢复记录的字节格式。两项改动都没有改变编辑事务或新增跨进程调用。
- **验证边界**见[Muya Rust 对照](TESTING.md#muya-rust-对照)、[编辑与恢复优化复核](TESTING.md#编辑与恢复优化复核)、[历史验收记录](TESTING.md#windows-验收快照)和[已知问题](TESTING.md#已知问题与测试边界)。本机本轮产物在 `dist/muya-rust-win-x64/`，原 `dist/` 下同名程序、ZIP 和安装包仍是首次交付的对照版本。构建脚本默认输出路径保持原样。

## 下一项建议

**继续分阶段重构 Muya，先复查输入停顿，再扩展能证明兼容的语法范围。** 关联 F03、F04、Q01、Q02 和 Q03。比较不同实现时要分清基线。[同一宿主的输入与打开](TESTING.md#同一宿主的输入与打开)只衡量这一轮改动。和[原版 Electron 的综合对照](TESTING.md#同机-electron-综合对照)还包括宿主、浏览器及其他差别。

1. **保留当前基线**。记录 [程序和包的摘要](TESTING.md#muya-rust-对照)，另存候选程序和独立测试资料。先复跑正常模块、禁用模块及编辑中异常三条路径，再比较保存字节和浅色、深色、窄窗口页面。
2. **定位编辑慢样本**。综合测试的千段输入 P95 仍比原版高。按[复测方法](TESTING.md#性能验收方法)分开首字、表情、表情后的首字和常规输入，保留每条插入、选区、字体和帧回调的时间。单独排查万段中超过 150 ms 的停顿。不要为降低指标跳过 `flush()`、延后未保存状态或改变撤销边界。
3. **再迁移一类纯计算**。先在[完整解析入口](../packages/muya/src/state/markdownToState.ts)记录测试文档回退原因。优先检查有实际耗时的延续行、脚注或复杂引用。用[差分测试](../packages/muya/test/rust/text.spec.ts)覆盖输入中途、选项切换、嵌套、原文往返和 UTF-16 坐标后再放宽条件。保留现有 DOM、事务、选区、导出语义及主题。若瓶颈在排版阶段，先检查触发更新的范围。
4. **复核 Windows 体验**。保留启动分组、表格滚动和快速打开 P95 的复测。真实输入法候选、跨应用粘贴及安装升级仍须单独验收。

## 按任务查阅

| 需要确认                   | 入口                                                                                  |
| -------------------------- | ------------------------------------------------------------------------------------- |
| 目标、范围及不可改变的行为 | [需求规格](REQUIREMENTS.md)                                                           |
| 模块归属、接口、保存与恢复 | [架构与数据流](ARCHITECTURE.md)                                                       |
| 命令、工具、调试及打包     | [开发指南](DEVELOPMENT.md) · [Rust 构建说明](../packages/desktop/src-tauri/README.md) |
| 需求对应的用例、性能与风险 | [测试与验收](TESTING.md)                                                              |
| 用户行为、资料迁移与回退   | [离线帮助](user/README.md) · [资料目录](user/APPLICATION_DATA_DIRECTORY.md)           |

后续交接只更新本页的工作区基线、实际完成项、阻塞问题和下一项复现入口。长期要求及验证方法维护在对应文档。
