# Windows x64 重构交接

**2026-12-27 · `codex/123` · `0.24.0-dev` · Muya 第二阶段修复，基于 `0b133bd` 的工作区**

Windows x64 的 Tauri 2 + Rust 版已生成便携 ZIP 和当前用户安装包。[第二阶段修复复核](TESTING.md#第二阶段修复复核)覆盖引用与扩展列表解析、保存重开、恢复记录、正文输入和启动耗时。保留原有页面布局、快捷键和编辑事务。复杂语法仍交给完整的 TypeScript 解析器。

## 接手检查

| 提交      | 用途                                        | 对照记录                                                       |
| --------- | ------------------------------------------- | -------------------------------------------------------------- |
| `9fd0558` | Electron 版的代码基线                       | [原版与当前 Tauri 的综合对照](TESTING.md#修复版与原版综合对照) |
| `f56d956` | Windows x64 的 Tauri 宿主、前端适配与测试   | [首次交付](TESTING.md#windows-验收快照)                        |
| `65369d1` | Muya 第一阶段，含编辑与草稿恢复的序列化优化 | [同一宿主下的迁移验收](TESTING.md#muya-rust-对照)              |

`0b133bd` 提交的是第一阶段验收记录和第二阶段计划。第二阶段及本轮修复都基于该提交之后的工作区。同名程序用[修复版程序与验证](TESTING.md#修复版程序与验证)和[修复前程序摘要](TESTING.md#程序与资源)区分。继续开发前先核对提交、工作区和未跟踪文件。

```sh
git status --short --branch --untracked-files=all
git log -4 --oneline
git diff --stat f56d956 65369d1
git diff --stat 0b133bd --
git ls-files --others --exclude-standard -- packages/desktop packages/muya
```

- 先读[项目约定](../AGENTS.md)，涉及引擎再读 [Muya 约定](../packages/muya/AGENTS.md)。核对 [Cargo.lock](../packages/desktop/src-tauri/Cargo.lock)、[构建脚本](../packages/desktop/src-tauri/scripts/windows.mjs)、[前端入口](../packages/desktop/src/renderer/src/host/tauri-entry.ts)及[对照用例](../packages/desktop/test/parity/)。
- 本机修复版在 `dist/muya-rust-fixes-win-x64/`，修复前的第二阶段在 `dist/muya-rust-stage2-win-x64/`，第一阶段在 `dist/muya-rust-win-x64/`。每个目录包括 `mdRE-Tauri-win-x64/mdre.exe` 及配套资源、ZIP、安装包和 `mdRE-Tauri-0.24.0-dev-win-x64-验收报告.md`。`dist/muya-rust-preview-win-x64/mdre.exe` 可免安装试用。交付时，该目录下的 203 个文件与修复版解压目录逐字节相同。真实启动时，两个 Tauri 副本可能使用同一份资料。以上文件和隔离工具均不随 Git 检出。
- `pnpm dev`、`pnpm build` 和 `pnpm build:win` 仍走 Electron。Rust 版按[开发指南](DEVELOPMENT.md#windows-x64-rust-版)构建。验收时 `dist/mdRE-Tauri-win-x64/mdre.exe` 仍是首次交付版，重新构建会覆盖该文件。
- 隔离工具与缓存位于 `temp/tauri-tools/`。复用现有工具，Cargo 使用 `--locked --offline`。`dist/mdre/` 中的原便携版只用于对照，旁边可能有真实资料。测试只用专用资料目录和文档副本。不要清空旧目录。

## 当前实现

- **Rust 宿主**已接入窗口、文件读写、会话恢复、资料迁移、目录监听、搜索、菜单、拼写、剪贴板和导出。保留 rg 和离线词典。Windows 版通过 [mdre-convert](../packages/convert/README.md) 处理 9 个导出目标和 14 种导入扩展名，运行及打包均无需 Pandoc。迁移后两版分别保存设置和草稿，用户文件仍可能共用。
- **文档转换**　普通导入和拖放生成定稿。“导入并保留修订和批注…”仅接受通过文件选择器选中的 DOCX 和 ODT，草稿会含删改原文及署名。两种模式共享同一套格式偏好。分节、浮动图表、旋转图组、字符格式修订、嵌套增删和 LaTeX 宏变更请按[转换验证](TESTING.md#windows-文档转换)回读，保留原件。开发对照可通过 `MARKTEXT_PANDOC` 使用外部参考程序。
- **原前端**继续使用 Vue、Pinia、Muya 和 CodeMirror。编辑器保留 DOM、选区、事务、历史和 `flush()`。宿主中的 `markdown.rs` 负责文件编码与换行。
- **Muya 的 Rust 计算**已进入 Windows 正常编辑路径。[muya-text](../packages/muya/rust/src/lib.rs)供宿主和当前 WebView 复用。Rust 扫描常用块、嵌套列表、空列表项、相邻列表、带续行的任务项、含标题和列表的引用、表格与部分可选语法，标记行内纯文本并配对反引号，计算字数和已保存状态标识。复杂语法保留完整的 TypeScript 回退，详见[调用边界](ARCHITECTURE.md#muya-的-rust-计算)。修改 Rust 库后需要同时重建 Tauri 前端和宿主，按[对照检查](../packages/desktop/src-tauri/README.md#muya-对照检查)检查实际模块。
- **序列化优化**　[Muya 序列化](../packages/muya/src/state/stateToMarkdown.ts)直接拼接顶层简单文本块，跳过无缩进代码、公式和图表的逐行拆分。正文可能提前关闭围栏时，由 [Rust](../packages/muya/rust/src/fence.rs) 计算安全长度，保留原有标记优先级。[Rust 草稿序列化](../packages/desktop/src-tauri/src/documents.rs)直接借用正文，保持原有恢复记录的字节格式。两项改动都没有改变编辑事务或新增跨进程调用。
- **文档完整性**　[解析与重开](TESTING.md#解析异常与重开)覆盖 560,591 组输入与选项。之前的 113 次解析异常及 39,213 组重开不稳定问题已修复。另有 11 组在导出时自动加长代码围栏以保护正文，正文、语言及再次导出均一致。新增窗口在显示后核对实际前台窗口，修复[上次窗口恢复错位](TESTING.md#兼容性与测试环境)。Windows 大文档检查点按条件使用 gzip，并保留原有恢复、冲突与保存检查。
- **验证边界**　在精确 100% 和 150% 下，修复前后 Tauri 的 84 对页面布局、焦点和选区采样一致，整窗 PNG 全部逐字节相同。与原 Electron 对照，82 对采样一致，150% 下首次切入源码的两对相差约 3 个 CSS 像素，84 对均有像素差异。[页面对照](TESTING.md#修复版页面对照)保留不同缩放与重复绘制的记录。桌面选取 526 项，524 项通过，2 项跳过。修复前的同一份 Tauri 程序在浅色主题下重复采集时，任务勾选图标有 4 个像素变化。真实输入法候选、系统剪贴板、安装升级与多屏重连仍未覆盖。

## 性能结果

[与 Electron 对照](TESTING.md#修复版与原版综合对照)共十轮，16 项目标达到 15 项。合并启动耗时中位数降低 17.21%，空闲私有工作集减少 37.54%，万段文档打开耗时中位数降低 87.06%，完整输入 P95 降低 60.42%。独立滚动的长帧占比增加 1.167 个百分点，未达目标。补充测量中，千段正文输入和快速打开的 P95 分别增加 3.60% 和 5.34%。

[修复前后两版 Tauri](TESTING.md#修复前后同宿主测量)使用同一 WebView2。[万段列表样本](TESTING.md#万段文档插入不同列表)共 32 对，打开时间均缩短，各类样本的中位数从 1.86–2.18 秒降到 0.81–0.86 秒。普通万段正文的完整输入 P95 从 56.60 降至 55.86 毫秒，保存中位数从 47.95 增至 49.61 毫秒。独立滚动两版各 12,000 个间隔，长帧数从 595 变为 600。

## 下一项建议

1. **保留对照**　按[发布程序验证](../packages/desktop/src-tauri/README.md#发布程序验证)运行 `muya.ts`、`muyaBench.ts` 和 `muyaBench.ts … 8 lists`。保留相同体量、视口、轮次、程序摘要和原始记录。先确认两个版本读写同样的字节，再比较速度。用同一版本重复采集来定位绘制波动。
2. **继续用 Rust 重构 Muya**　按[长列表与完整解析器](TESTING.md#长列表与完整解析器)复查[样本](../packages/muya/test/spec/fixtures/marktext-round-trip/common/Lists.md)的剩余片段。优先测量制表符缩进、需要续行的空项和列表中断处的实际成本。先补[索引对照用例](../packages/muya/test/rust/text.spec.ts)，按列宽、上下文和 UTF-16 位置确定无歧义的范围，保留整篇回退。完整解析已能快速处理部分样本，继续扩大覆盖面前先测打开、输入、保存和内存。
3. **输入和滚动**　在相同设备和刷新率下分别记录首次中文输入、表情、恢复输入与长表格滚动。把正文解析、页面挂载、事件到达、帧回调和保存往返分开看。优化后复查主题、选区、撤销、即时模式切换和未保存状态。
4. **环境验证**　在具备既有权限的测试机补测原生文件符号链接。真实输入法候选、跨应用剪贴板、跨显示器缩放、远程桌面重连和安装升级等见[待验证项](TESTING.md#已知问题与测试边界)。

## 按任务查阅

| 需要确认                   | 入口                                                                                  |
| -------------------------- | ------------------------------------------------------------------------------------- |
| 目标、范围及不可改变的行为 | [需求规格](REQUIREMENTS.md)                                                           |
| 模块归属、接口、保存与恢复 | [架构与数据流](ARCHITECTURE.md)                                                       |
| 命令、工具、调试及打包     | [开发指南](DEVELOPMENT.md) · [Rust 构建说明](../packages/desktop/src-tauri/README.md) |
| 需求对应的用例、性能与风险 | [测试与验收](TESTING.md)                                                              |
| 用户行为、资料迁移与回退   | [离线帮助](user/README.md) · [资料目录](user/APPLICATION_DATA_DIRECTORY.md)           |

后续交接只更新本页的工作区基线、实际完成项、阻塞问题和下一项复现入口。长期要求及验证方法维护在对应文档。
