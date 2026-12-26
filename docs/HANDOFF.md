# Windows x64 重构交接

**2026-12-26 · `codex/123` · `0.24.0-dev` · Electron 对照基线 `9fd0558`**

Tauri 2 + Rust 宿主已能运行并生成 Windows x64 便携 ZIP 与当前用户安装包。界面和编辑引擎继续共用。当前重点是定位输入延迟，保持功能、页面、布局、交互及文档兼容。已有构建仍有[未达标项和未验证场景](TESTING.md#windows-验收快照)。

## 接手检查

本次提交包含 Rust 源码、锁文件、前端适配和测试。隔离工具、依赖缓存、对照程序和交付包保存在本机，不随 Git 检出。接手时先核对当前提交和工作区状态，保留后续未提交的改动。

```sh
git status --short --branch --untracked-files=all
git log -1 --oneline
git diff --stat 9fd0558
git ls-files --others --exclude-standard -- packages/desktop packages/muya
```

- 先读[项目约定](../AGENTS.md)，涉及引擎再读 [Muya 约定](../packages/muya/AGENTS.md)。核对 [Cargo.lock](../packages/desktop/src-tauri/Cargo.lock)、[构建脚本](../packages/desktop/src-tauri/scripts/windows.mjs)、[前端入口](../packages/desktop/src/renderer/src/host/tauri-entry.ts)及[对照用例](../packages/desktop/test/parity/)。
- `pnpm dev`、`pnpm build` 和 `pnpm build:win` 仍走 Electron。Rust 版按[开发指南](DEVELOPMENT.md#windows-x64-rust-版)构建，程序在 `dist/mdRE-Tauri-win-x64/mdre.exe`。两版程序同名，先确认路径和摘要。
- 隔离工具与缓存位于 `temp/tauri-tools/`。复用现有工具，Cargo 使用 `--locked --offline`。`dist/mdre/` 中的原便携版是对照程序及默认 Pandoc 来源，旁边可能有真实资料。测试只用专用资料目录和文档副本。不要清空旧目录。

## 当前实现

- **Rust 宿主**已接入窗口、文件读写、会话恢复、资料迁移、目录监听、搜索、菜单、拼写、剪贴板和导出。保留 rg、Pandoc 及离线词典。迁移后两版分别保存设置和草稿，用户文件仍可能共用。
- **原前端**继续使用 Vue、Pinia、Muya 和 CodeMirror。Markdown 解析、编辑事务、选区和撤销仍在前端。`markdown.rs` 负责文件编码与换行。后续计算迁移根据实测决定。
- **验证边界**见[历史验收记录](TESTING.md#windows-验收快照)和[已知问题](TESTING.md#已知问题与测试边界)。文档更新阶段复核了 28 项 Rust 库测试和导出帮助的 13 个跳转。未重跑前台菜单，未重建安装包或 ZIP。旧产物仍包含此前的帮助内容。

## 下一项建议

**千段输入延迟，关联 F03、F04、Q01、Q03。** 上一轮发布版的千段输入 P95 从 41.65 ms 升至 51.93 ms。已观察到首字、表情附近的等待，原因尚未确认。

1. 按[复测方法](TESTING.md#性能验收方法)固定原版和当前发布程序。读取重复启动样本中的两组耗时，一组截至文字插入调用返回，另一组包含字体就绪和两次帧回调。补测时区分首字、表情和连续输入。
2. 若计算占主导，分别检查 [Markdown 解析](../packages/muya/src/state/markdownToState.ts)、[序列化](../packages/muya/src/state/stateToMarkdown.ts)和[标题提取](../packages/muya/src/state/getTOC.ts)。若主要等待发生在绘制阶段，先检查前端更新范围。迁移计算需计入跨进程往返，保持事务和 `flush()` 契约。
3. 用同一批样本复测，核对中文输入、撤销、模式切换、保存重开和文档字节。记录改善、回退及未测项。后续仍需复核快速打开 P95、表格滚动和分组启动目标。

## 按任务查阅

| 需要确认                   | 入口                                                                                  |
| -------------------------- | ------------------------------------------------------------------------------------- |
| 目标、范围及不可改变的行为 | [需求规格](REQUIREMENTS.md)                                                           |
| 模块归属、接口、保存与恢复 | [架构与数据流](ARCHITECTURE.md)                                                       |
| 命令、工具、调试及打包     | [开发指南](DEVELOPMENT.md) · [Rust 构建说明](../packages/desktop/src-tauri/README.md) |
| 需求对应的用例、性能与风险 | [测试与验收](TESTING.md)                                                              |
| 用户行为、资料迁移与回退   | [离线帮助](user/README.md) · [资料目录](user/APPLICATION_DATA_DIRECTORY.md)           |

后续交接只更新本页的工作区基线、实际完成项、阻塞问题和下一项复现入口。长期要求及验证方法维护在对应文档。
