# Windows x64 测试与验收

[需求规格](REQUIREMENTS.md) · [架构与接口](ARCHITECTURE.md) · [开发命令](DEVELOPMENT.md#按改动验证) · [Rust 构建与验证](../packages/desktop/src-tauri/README.md) · [当前进度](HANDOFF.md)

## 需求与测试对照

编号对应[功能需求](REQUIREMENTS.md#功能需求)和[质量要求](REQUIREMENTS.md#质量要求)。每行给出实现或测量入口、可复用用例和需要核对的结果。用例只覆盖其中一部分，手工操作与脚本结果应分别记录。[已有构建记录](#windows-验收快照)单独保存。

| 编号 | 实现或入口                                                                | 可复用用例                                                                                                                                            | 重点核对                                                                                |
| ---- | ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| F01  | [启动与窗口](../packages/desktop/src-tauri/src/instance.rs)               | [并发启动和只读参数](../packages/desktop/test/parity/instances.ts) · [窗口恢复](../packages/desktop/test/e2e/window-recovery-geometry.spec.ts)        | 两个启动请求都到达预期窗口，首次迁移只执行一次                                          |
| F02  | [命令与菜单](../packages/desktop/src/renderer/src/host/menuState.ts)      | [菜单归属](../packages/desktop/test/parity/native.ts) · [键盘](../packages/desktop/test/e2e/host-keybindings.spec.ts)                                 | 在设置和编辑窗口之间切换，再对照禁用项和执行次数                                        |
| F03  | [输入与选区](../packages/muya/src/editor/transactions/index.ts)           | [组合输入与粘贴](../packages/desktop/test/parity/editing.ts) · [表格操作](../packages/desktop/test/e2e/editor-context-commands.spec.ts)               | 手动补测中文候选上屏、跨块选择和表格边界撤销                                            |
| F04  | [切换模式](../packages/desktop/src/renderer/src/services/documentMode.ts) | [末次编辑](../packages/desktop/test/e2e/source-mode-flush.spec.ts) · [阅读锁定](../packages/desktop/test/e2e/reading-mode.spec.ts)                    | 连续切换正文、源码、标签和阅读模式，确认编辑仍属于原文档                                |
| F05  | [Markdown](../packages/muya/src/state/markdownToState.ts)                 | [块往返](../packages/desktop/test/e2e/all-blocks-roundtrip.spec.ts) · [锚点](../packages/desktop/test/e2e/issue-5292-anchor-links.spec.ts)            | 同样本核对源码、正文、大纲和导出，另跑静态与实时解析基线                                |
| F06  | [保存](../packages/desktop/src-tauri/src/lifecycle.rs)                    | [字节往返](../packages/desktop/src-tauri/tests/encoding.rs) · [保存前同步](../packages/desktop/test/unit/specs/flush-before-save.spec.ts)             | 覆盖 BOM、换行、旧编码和另存为期间新增编辑                                              |
| F07  | [写入冲突](../packages/desktop/src-tauri/src/storage.rs)                  | [锁与并发](../packages/desktop/src-tauri/tests/writes.rs) · [重载撤销](../packages/desktop/test/e2e/external-reload-undo.spec.ts)                     | 改动或删除外部文件后再保存，检查原字节和本地修改                                        |
| F08  | [会话](../packages/desktop/src-tauri/src/session.rs)                      | [恢复与回滚](../packages/desktop/src-tauri/tests/session.rs) · [多窗口](../packages/desktop/test/e2e/session-recovery-multi.spec.ts)                  | 注入取消、过期请求和持久化失败，检查所有窗口的草稿归属                                  |
| F09  | [工作区](../packages/desktop/src-tauri/src/projects.rs)                   | [文件树](../packages/desktop/test/parity/windows.ts) · [检索与取消](../packages/desktop/src-tauri/tests/search.rs)                                    | 多根目录下快速换词，核对中文和表情的位置及旧结果是否消失                                |
| F10  | [图片](../packages/desktop/src-tauri/src/media.rs)                        | [剪贴板与预览](../packages/desktop/test/parity/clipboard.ts) · [相对路径](../packages/desktop/test/e2e/image-relative-path.spec.ts)                   | 切到同名图片的另一目录，检查预览及落盘路径。真实上传另验                                |
| F11  | [设置与帮助](../packages/desktop/src-tauri/src/settings.rs)               | [拼写](../packages/desktop/test/parity/spelling.ts) · [离线帮助](../packages/desktop/test/e2e/command-palette.spec.ts)                                | 复核主题与键位重启保留、拼写语言、自定义词典和两份帮助                                  |
| F12  | [导出](../packages/desktop/src-tauri/src/export.rs)                       | [菜单和文件](../packages/desktop/test/parity/commands.ts) · [格式转换](../packages/desktop/src-tauri/tests/pandoc.rs)                                 | 核对导出内容、原文件、相对媒体及取消结果。实物打印另验                                  |
| F13  | [迁移](../packages/desktop/src-tauri/src/profile.rs)                      | [真实旧版样本](../packages/desktop/test/parity/migration.ts) · [迁移竞态](../packages/desktop/test/parity/instances.ts)                               | 比较旧目录前后摘要，新版偏好修改后重启不得被旧设置覆盖                                  |
| F14  | [交付](../packages/desktop/src-tauri/scripts/windows.mjs)                 | [包清单](../packages/desktop/test/parity/package.ts) · [解压版运行](../packages/desktop/test/parity/editing.ts)                                       | 同时核对两个包的摘要，再运行解压副本。安装行为单独记录                                  |
| Q01  | [文档完整性](../packages/desktop/src-tauri/src/documents.rs)              | [文档写入](../packages/desktop/test/unit/specs/document-writes.spec.ts) · [窗口检查点](../packages/desktop/test/unit/specs/window-checkpoint.spec.ts) | 重复或迟到的回执不能清除较新的未保存内容                                                |
| Q02  | [视觉与焦点](../packages/desktop/src-tauri/src/chrome.rs)                 | [界面采集](../packages/desktop/test/parity/capture.ts) · [窗口边框](../packages/desktop/test/parity/frames.ts)                                        | 搭配[主题检查](../packages/desktop/test/parity/appearance.ts)，按同一配置对照截图及焦点 |
| Q03  | [响应与内存](../packages/desktop/test/parity/bench.ts)                    | [可见搜索](../packages/desktop/test/parity/search.ts) · [长帧](../packages/desktop/test/parity/scroll.ts)                                             | 逐项对照[性能目标](#性能验收方法)，核对输入、保存、搜索命中和滚动位置                   |
| Q04  | [权限与隔离](../packages/desktop/src-tauri/src/scope.rs)                  | [路径授权](../packages/desktop/src-tauri/src/scope.rs) · [传输边界](../packages/desktop/test/unit/specs/windows-transport.spec.ts)                    | 用专用目录验证路径边界。设置窗口和编辑窗口分别尝试相同受限操作                          |

## 选择验证环境

1. **确认对照程序**。记录原版和候选版的版本、路径、构建模式及摘要。先固定迁移前的 Electron 便携版，再比较修改前后的 Rust 发布版。原版与 Rust 版共用前端源码，重新编译的 Electron 可能已含同一改动。
2. **隔离样本**。为每个宿主准备独立的仓库外资料目录和相同文档副本。只有恢复与重启场景复用同一份测试资料。检查测试脚本是否接触真实剪贴板、系统对话框、网络或外部程序。安装器的静态检查不执行安装、升级或卸载。
3. **先验证契约**。运行受影响的[单测与静态检查](DEVELOPMENT.md#按改动验证)。遇到失败先用同一输入对照基线。需要模拟保存等待、错误或取消时，选带 `parity-tests` 的[调试程序](../packages/desktop/src-tauri/README.md#调试程序与桌面用例)。
4. **再验证用户入口**。使用[正常发布程序](../packages/desktop/src-tauri/README.md#发布程序验证)复现关键路径。界面比较固定语言、主题、字体、DPI、窗口状态与缩放。分别核对内容、坐标、截图、键盘和焦点，记录差异出现在哪个区域。
5. **核对实际交付物**。用[包检查脚本](../packages/desktop/test/parity/package.ts)解包比对，核查资源清单、离线帮助及词典，再从本轮 ZIP 的新解压目录启动。记录安装与卸载是否另行实测。

## 优先回归场景

以下是改动相应模块时的验收路径。测试文件提供可复用的文档与操作步骤，单文件运行方式见[定向复现](DEVELOPMENT.md#定向复现)。

| 场景                                                     | 预期结果                                                           | 现有用例                                                                                                                                                                                                                |
| -------------------------------------------------------- | ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 勾选任务后立刻切到源码，再修改文字、回切和撤销           | 刚才的勾选仍在。回到正文后可撤销本轮源码修改，未保存状态与内容一致 | [即时切换](../packages/desktop/test/e2e/source-mode-flush.spec.ts) · [回切与撤销](../packages/desktop/test/e2e/parity-source-undo-saved.spec.ts)                                                                        |
| 在另存为对话框等待期间继续输入                           | 文件只写入已捕获版本。之后的输入仍显示为未保存且可恢复             | [单窗口恢复](../packages/desktop/test/e2e/session-recovery-single.spec.ts) · [窗口检查点](../packages/desktop/test/unit/specs/window-checkpoint.spec.ts)                                                                |
| 同一工作区开两个窗口，分别创建草稿，测试退出、取消和重启 | 草稿跟随原窗口。重新打开最近工作区不会复制其他窗口的草稿           | [多窗口恢复](../packages/desktop/test/e2e/session-recovery-multi.spec.ts)                                                                                                                                               |
| 用外部编辑器改动已保存及未保存的文件                     | 前者自动重载，后者保留本地修改并提示。检查重载后的撤销、光标和滚动 | [外部变更](../packages/desktop/test/e2e/issue-3652-auto-reload.spec.ts) · [重载撤销](../packages/desktop/test/e2e/external-reload-undo.spec.ts)                                                                         |
| 将有修改的源码标签切到阅读模式，再切换其他标签           | 锁定仅作用于当前文档，未保存修改保留，切回后源码和历史可用         | [阅读模式](../packages/desktop/test/e2e/reading-mode.spec.ts) · [写入协调](../packages/desktop/test/unit/specs/document-writes.spec.ts)                                                                                 |
| 修改扩展、标题或链接解析                                 | 对照正文、大纲、源码、导出和保存重开。核对中文锚点和相对资源路径   | [标题链接](../packages/desktop/test/e2e/issue-5292-anchor-links.spec.ts) · [相对图片](../packages/desktop/test/e2e/image-relative-path.spec.ts) · [块级往返](../packages/desktop/test/e2e/all-blocks-roundtrip.spec.ts) |

### 迁移前的专项回归

| 提交      | 改动                                                                        | 回归检查                                                                                                                                                                                    |
| --------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0d84da4` | 更新应用图标、窗口资源、打包图标和[离线帮助图片](user/assets/mdre-icon.png) | 核对 [static](../packages/desktop/static/)、[渲染进程图片](../packages/desktop/src/renderer/src/assets/images/)和[打包资源](../packages/desktop/build/icons/)。平台安装后的图标需要单独验收 |
| `997decc` | 修正整表删除后的光标位置，避免已关闭菜单执行旧操作                          | 删除唯一列后继续输入，验证相邻段落和空文档的光标。关闭菜单后旧按钮不能再修改表格                                                                                                            |
| `6cb0bf0` | 在表格左侧段落菜单加入当前行列位置、行列增删和整列对齐                      | 在第二张表、图片单元格、浅色和深色窄窗口中核对操作目标。保存重开应保留列对齐                                                                                                                |

表格问题先读 [ParagraphFrontMenu](../packages/muya/src/ui/paragraphFrontMenu/index.ts)、[共享行列操作](../packages/muya/src/ui/tableRowColumMenu/edit.ts) 和 [Table](../packages/muya/src/block/gfm/table/index.ts)。右键菜单先查[菜单项定义](../packages/desktop/src/main/contextMenu/editor/menuItems.ts)，再查 [Windows 菜单状态](../packages/desktop/src/renderer/src/host/menuState.ts)或 [Electron 上下文菜单](../packages/desktop/src/main/contextMenu/editor/index.ts)。对应的[引擎单测](../packages/muya/src/block/gfm/table/__tests__/removeRowColumn.spec.ts)与[桌面交互测试](../packages/desktop/test/e2e/editor-context-commands.spec.ts)应配合使用。

## 性能验收方法

沿用迁移计划已有目标。用[性能对照命令](../packages/desktop/src-tauri/README.md#重复性能对照)在同一机器交替运行两版，复核历史数据时沿用 10 轮。保留每轮原始记录。复测一次改动时固定原版，分别配对修改前和修改后的 Rust 发布程序。

| 场景           | 统计方式                                                           | 相对原版的目标 |
| -------------- | ------------------------------------------------------------------ | -------------- |
| 启动到可编辑   | 中位数，分新资料、重复启动及合并样本报告                           | 各降低至少 15% |
| 空闲内存       | 进程树私有工作集的中位数，单位 MiB                                 | 降低至少 20%   |
| 打开与标签切换 | 千段、万段、表格的打开时间及切回普通文档、表格的时间，分别取中位数 | 各降低至少 15% |
| 万段输入       | 合并逐字样本，取插入文字到字体就绪及两次动画帧回调的 P95           | 降低至少 20%   |
| 搜索           | 文件名和正文首批结果、快速打开与侧栏实际可见时间，分别取中位数     | 各降低至少 15% |
| 滚动           | 每轮统计超过两个刷新周期的回调间隔占比，再取各轮均值               | 不增加         |

- **计算**。降幅为 `(原版值 - 候选值) / 原版值 × 100%`。占比差用百分点。记录实际刷新率及脚本参数。相同参数的结果可对照，阈值改变时重新计算两版。回调间隔不能直接等同于丢帧数。
- **复核样本**。[汇总脚本](../packages/desktop/test/parity/results.ts)核对轮次、顺序与样本数。保留千段输入、快速打开 P95、保存及长停顿等补充指标。中位数改善时仍要检查慢样本。逐字注入不能证明候选输入法的体验。
- **排查输入延迟**。在 [bench.ts](../packages/desktop/test/parity/bench.ts) 生成的 `measurements.json` 中选 `launch` 为 `repeat` 的记录。对齐同一轮的 `events.inputDispatch` 与 `events.input`，区分首字、表情、表情后一个字和其余字符。万段对应 `input10kDispatch` 与 `input10k`。先按样本配对再统计，不能直接用两个 P95 相减推算绘制耗时。
- **核对保存内容**。性能样本回读时会统一 CRLF 并去掉末尾空白。字节一致性另按 F06 检查编码、BOM、换行和文件末尾。

## 记录一次验证

变更说明或验收记录应使下一位开发者能复现结果。避免在仓库中存入真实文档、用户名、密钥或原始系统日志。

| 字段       | 记录内容                                                                         |
| ---------- | -------------------------------------------------------------------------------- |
| 对象       | 需求编号、基线与候选提交或工作区差异、程序摘要、调试或发布、直接运行或 ZIP 解压  |
| 环境与样本 | Windows、WebView2、语言、DPI、刷新率、测试资料初始状态、样本文档与操作顺序       |
| 方法       | 实际执行的命令、人工操作、预期结果、观察位置、重复次数与统计口径                 |
| 结果       | 通过、失败、跳过、未测分列。附实测值、证据位置、已有问题与新增回归的区分依据     |
| 处置       | 对文档和用户的影响、下一步复现或修复方式、是否保留原路径、回退后如何确认数据完整 |

回退时先退出新版，保留其未保存内容和资料副本。具体路径见[资料与回退](user/APPLICATION_DATA_DIRECTORY.md)。应用资料分离无法撤回两版写入同一 Markdown 文件的修改。

## Windows 验收快照

这是 2026-12-26 整理的既有 Windows x64 构建记录，后续版本须另行验证。程序为 `0.24.0-dev`，当时的 `mdre.exe` SHA-256 为 `aee8d43ab46e083aaed8e29116ae9e591a50a14bccab5dca41cdd0a3028d5a0e`。本地报告位于 `dist/mdRE-Tauri-0.24.0-dev-win-x64-验收报告.md`。报告、截图与构建产物不纳入 Git。重新构建后核对程序及整包摘要，帮助文件变更也会改变包摘要。

| 范围       | 该构建的结果与边界                                                                                                                                                           |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 构建与分发 | Windows 11 x64，Rust GNU 1.100.1、GCC 16.2.0、Tauri 2.13.1、NSIS 3.0.4.1。ZIP 和安装包各核对 203 个应用文件。安装包未签名，未执行安装、升级或卸载                            |
| Rust       | 格式、常规和测试构建 Clippy 通过。含需本地资源的测试共 69 项通过                                                                                                             |
| 前端及引擎 | 类型检查通过。桌面单测 1,739 通过、39 跳过、2 失败。Muya 单测 5,046 通过、1 失败。静态规范与往返 1,347 通过，实时行内 1,011 通过                                             |
| 实机       | 开发期 Rust 调试版分批去重 690 通过、5 跳过。155 个文件中 139 个有通过记录。发布包另验迁移、编辑、保存、窗口、菜单、搜索、拼写、图片及导出。Muya 浏览器测试 682 通过、5 跳过 |
| 界面       | 42 组场景的测量字段一致，整幅 PNG 约 0.56% 像素有差异，文字边缘仍可见差别。150% 缩放下，24 组窗口状态测量一致。没有覆盖所有 DPI、硬件和输入方式                              |

### 性能基线

用[性能对照脚本](../packages/desktop/src-tauri/README.md#重复性能对照)在同机交替运行 10 轮。下表为原版与这次 Rust 交付版的实测，时间以毫秒计。输入包含字体就绪和两次动画帧回调，不能与只测按键处理函数的数字直接比较。

| 指标                                   | Electron |  Rust 版 |
| -------------------------------------- | -------: | -------: |
| 启动至可编辑，中位数                   | 1,556.46 | 1,319.72 |
| 空闲进程树私有工作集，MiB              |   191.86 |   120.91 |
| 打开万段文档，中位数                   | 5,631.31 | 1,859.86 |
| 保存万段文档，中位数                   |    89.84 |    62.20 |
| 万段输入 P95                           |   140.61 |    62.17 |
| 千段输入 P95                           |    41.65 |    51.93 |
| 快速打开 P95                           |   440.40 |   456.80 |
| 追加滚动超过 12.1212 ms 的回调间隔占比 |   6.292% |   7.267% |

快速打开中位数从 406.50 ms 降至 342.70 ms，但千段输入和快速打开的 P95 上升，滚动时超过阈值的间隔也增多。新资料启动与重复启动分别改善 14.97% 和 12.04%，未达到 15% 的目标。主测试滚动超阈值占比从 6.17% 增至 7.58%，表中另列追加测试。最后一批桌面为 144 Hz，表内滚动沿用原测试设定的 `2000 / 165` ms 阈值。追加测试每版 12,000 帧，超过 33.34 ms 均为 18 次。复测同时记录桌面实际刷新率和脚本阈值。

### 如何读兼容性数字

测试通过表示结果符合已审核的预期。上面的 1,347 项包括比较器、往返样本和预期失败断言。

- [静态 HTML 解析](../packages/muya/test/spec/conformance.md)中，CommonMark 通过 593/652，GFM 通过 600/672。
- [实时行内解析](../packages/muya/test/inline-spec/README.md)单独统计。当前基线的 722 个示例中，690 个匹配，6 个为扩展差异，9 个为版本差异，17 个尚未覆盖。

修改行内逻辑时运行 `pnpm -C packages/muya test:inline-spec`，按示例编号核对差异报告。修复后若出现意外通过，先核对样例，再更新对应基线及统计。

## 已知问题与测试边界

- 桌面 [sidebar-move.spec.ts](../packages/desktop/test/unit/specs/sidebar-move.spec.ts) 两项创建符号链接时报 `EPERM`，迁移前也能复现。目录联接已另测，仍缺文件符号链接实测。Muya [fancyLists.spec.ts](../packages/muya/src/state/__tests__/fancyLists.spec.ts) 中嵌套 `ii.` 的预期和 Pandoc 3.8.3 行为不同。保留原断言。
- 两个版本的编码自动识别和拼写候选可能不同。Word 导入保留相对 `media/` 引用，未自动提取内嵌图片。开发期曾出现一次横向 PDF 导出等待超时，后续复测和交付包均通过，首次原因未确定。
- 真实输入法候选窗口、跨应用剪贴板、回收站、物理打印、在线上传及不同 DPI 多显示器仍需按场景验证。部分旧脚本依赖 Electron 私有接口。查看[调试程序说明](../packages/desktop/src-tauri/README.md#调试程序与桌面用例)后再选择用例。
- 隔离应用资料不能隔离系统剪贴板或系统对话框。旧复制用例曾可能覆盖剪贴板，另存为测试曾在测试目录外产生一个已移回的测试文件。保留复制拦截和[对话框的进程、目录及标记校验](../packages/desktop/test/parity/dialog.ps1)。原测试区含待核实的恢复记录，换用新子目录，勿直接清理旧资料。
