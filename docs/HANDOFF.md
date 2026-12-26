# Windows x64 重构交接

**2026-12-26 · `codex/123` · `0.24.0-dev` · Muya 第一阶段 `65369d1`**

Windows x64 的 Tauri 2 + Rust 版已生成便携 ZIP 和当前用户安装包。Muya 第一阶段已提交，常用 Markdown 解析与文本计算在窗口内通过 WebAssembly 运行。复杂语法回退、DOM、输入、选区和撤销仍由原编辑器处理。后续迁移继续保持原有功能、页面布局、交互和文档格式。

## 接手检查

| 提交      | 用途                                        | 对照记录                                                         |
| --------- | ------------------------------------------- | ---------------------------------------------------------------- |
| `9fd0558` | Electron 版的代码基线                       | [原版与当前 Tauri 的综合对照](TESTING.md#同机-electron-综合对照) |
| `f56d956` | Windows x64 的 Tauri 宿主、前端适配与测试   | [首次交付](TESTING.md#windows-验收快照)                          |
| `65369d1` | Muya 第一阶段，含编辑与草稿恢复的序列化优化 | [同一宿主下的迁移验收](TESTING.md#muya-rust-对照)                |

复查历史性能时，用[程序摘要](TESTING.md#muya-rust-对照)区分同名的 `mdre.exe`。迁移前的 Tauri 测速程序已包含两项序列化优化，未单独提交。继续开发时先核对提交和工作区，保留后续改动。

```sh
git status --short --branch --untracked-files=all
git log -3 --oneline
git diff --stat f56d956 65369d1
git diff --stat 65369d1 -- packages/desktop packages/muya
git ls-files --others --exclude-standard -- packages/desktop packages/muya
```

- 先读[项目约定](../AGENTS.md)，涉及引擎再读 [Muya 约定](../packages/muya/AGENTS.md)。核对 [Cargo.lock](../packages/desktop/src-tauri/Cargo.lock)、[构建脚本](../packages/desktop/src-tauri/scripts/windows.mjs)、[前端入口](../packages/desktop/src/renderer/src/host/tauri-entry.ts)及[对照用例](../packages/desktop/test/parity/)。
- 本机第一阶段产物位于 `dist/muya-rust-win-x64/`，包括 `mdRE-Tauri-win-x64/mdre.exe` 及配套资源、ZIP、安装包和 `mdRE-Tauri-0.24.0-dev-win-x64-验收报告.md`。这些文件和隔离工具均不随 Git 检出。
- `pnpm dev`、`pnpm build` 和 `pnpm build:win` 仍走 Electron。Rust 版按[开发指南](DEVELOPMENT.md#windows-x64-rust-版)构建。验收时 `dist/mdRE-Tauri-win-x64/mdre.exe` 仍是首次交付版，重新构建会覆盖该文件。
- 隔离工具与缓存位于 `temp/tauri-tools/`。复用现有工具，Cargo 使用 `--locked --offline`。`dist/mdre/` 中的原便携版是对照程序及默认 Pandoc 来源，旁边可能有真实资料。测试只用专用资料目录和文档副本。不要清空旧目录。

## 当前实现

- **Rust 宿主**已接入窗口、文件读写、会话恢复、资料迁移、目录监听、搜索、菜单、拼写、剪贴板和导出。保留 rg、Pandoc 及离线词典。迁移后两版分别保存设置和草稿，用户文件仍可能共用。
- **原前端**继续使用 Vue、Pinia、Muya 和 CodeMirror。编辑器保留 DOM、选区、事务、历史和 `flush()`。宿主中的 `markdown.rs` 负责文件编码与换行。
- **Muya 的 Rust 计算**已进入 Windows 正常编辑路径。[muya-text](../packages/muya/rust/src/lib.rs)供宿主和当前 WebView 复用。Rust 扫描常用块、嵌套列表和引用、表格与部分可选语法，标记行内纯文本并配对反引号，计算字数和已保存状态标识。复杂语法保留完整的 TypeScript 回退，详见[调用边界](ARCHITECTURE.md#muya-的-rust-计算)。修改 Rust 库后需要同时重建 Tauri 前端和宿主，按[对照检查](../packages/desktop/src-tauri/README.md#muya-对照检查)检查实际模块。
- **序列化优化**　[Muya 序列化](../packages/muya/src/state/stateToMarkdown.ts)跳过无缩进段落的逐行拆分和拼接。[Rust 草稿序列化](../packages/desktop/src-tauri/src/documents.rs)直接借用正文，保持原有恢复记录的字节格式。两项改动都没有改变编辑事务或新增跨进程调用。
- **验证边界**　[迁移前后两版 Tauri](TESTING.md#功能与页面)的 42 对截图、布局、焦点和选区采样一致。与原 Electron 对照时，两个主题首次进入源码模式的 CodeMirror 最小高度相差 3 个 CSS 像素。该差异在迁移 Muya 前已存在。其他限制见[已知问题与测试边界](TESTING.md#已知问题与测试边界)。

## 下一项建议

**Muya 第二阶段先定位输入停顿，再根据实测耗时决定将哪些计算迁移到 Rust。** 关联 F03、F04、Q01、Q02 和 Q03。[同一宿主下](TESTING.md#同一宿主的输入与打开)，万段打开中位数从 1,907.77 ms 降至 791.09 ms，但仍出现两次超过 190 ms 的输入。两次测量中，插入调用返回后的等待时间均约为 160 ms，具体原因待查。

1. **保留当前基线**。以 `65369d1` 对应的 Tauri 程序为下一轮对照，候选程序使用独立目录和测试资料。按[对照检查](../packages/desktop/src-tauri/README.md#muya-对照检查)重建模块并运行 `pnpm -C packages/muya test:rust`。再用[发布程序验证](../packages/desktop/src-tauri/README.md#发布程序验证)覆盖正常加载、加载被拒和编辑中异常，核对保存字节及浅色、深色、窄窗口页面。
2. **定位编辑慢样本**。[跨宿主综合测试](TESTING.md#同机-electron-综合对照)的千段输入 P95 仍比原版高。按[复测方法](TESTING.md#性能验收方法)分开首字、表情、表情后的首字和常规输入，保留每条插入、选区、字体和帧回调的时间。单独排查万段中超过 150 ms 的停顿。不要为降低指标跳过 `flush()`、延后未保存状态或改变撤销边界。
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
