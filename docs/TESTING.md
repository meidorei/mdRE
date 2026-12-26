# Windows x64 测试与验收

[需求规格](REQUIREMENTS.md) · [架构与接口](ARCHITECTURE.md) · [开发命令](DEVELOPMENT.md#按改动验证) · [Rust 构建与验证](../packages/desktop/src-tauri/README.md) · [当前进度](HANDOFF.md)

## 需求与测试对照

编号对应[功能需求](REQUIREMENTS.md#功能需求)和[质量要求](REQUIREMENTS.md#质量要求)。每行给出实现或测量入口、可复用用例和需要核对的结果。用例只覆盖其中一部分，手工操作与脚本结果应分别记录。本轮见 [Muya Rust 对照](#muya-rust-对照)，另保留[首次验收记录](#windows-验收快照)。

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

## Muya Rust 对照

2026-12-26，Windows x64，`0.24.0-dev`。本轮验收的代码已提交为 `65369d1`，包含[编辑与恢复优化](#编辑与恢复优化复核)和 [Muya 第一阶段的 Rust 计算](ARCHITECTURE.md#muya-的-rust-计算)。下列测试在提交前完成。

[同一宿主的输入与打开](#同一宿主的输入与打开)使用 [Tauri 中间构建](#发布版输入对照)作为基线。该版本没有独立提交。`f56d956` 到 `65369d1` 的代码差异包含两项序列化优化，测速时两版都已启用。复查时按下表核对 SHA-256。

本机保留首次交付的文件，第一阶段产物另存至 `dist/muya-rust-win-x64/`。ZIP 与安装包解出的主程序均与本轮 Tauri 程序逐字节一致。

| 对象           | SHA-256                                                            |
| -------------- | ------------------------------------------------------------------ |
| 迁移前的 Tauri | `0abf44b60c0c8a936fee0cddb0aab4bf1ead3d3cfb46bc90b29d20bb637a089e` |
| 本轮 Tauri     | `46c79d103d3c0a13e83f1decfdeb543f016b3eca2b1498ae56fbb6c6f7e7e253` |
| 便携 ZIP       | `05ffbc7a025435d45e9427723fc8f42728375f166603a95d428c76bb685323ad` |
| 当前用户安装包 | `e9b37dea9204d047a48d3bffa2d08d1cd5b38933698d27773a66d2d627321baf` |

### 功能与页面

按[构建和测试说明](../packages/desktop/src-tauri/README.md#muya-对照检查)编译实际模块，再运行 `pnpm -C packages/muya test:rust` 和 [muya.ts](../packages/desktop/test/parity/muya.ts)。单独执行常规测试只覆盖默认路径。下列套件有重叠，计数分别列出。

| 检查                 | 结果                                                                                                                                                                                                                                               |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rust 原生            | `muya-text` 17 项和宿主 71 项通过，格式及 Clippy 检查通过                                                                                                                                                                                          |
| 编译后的 WebAssembly | 2,507 项通过，包含 CommonMark、GFM、实时行内规则和[迁移对照用例](../packages/muya/test/rust/text.spec.ts)。未改已知失败清单                                                                                                                        |
| Muya 常规套件        | 开启与关闭 WebAssembly 各通过 4,973 项，各跳过 76 项。单独指定 Pandoc 3.8.3 后，两条路径均出现已有的嵌套 `ii.` 断言差异                                                                                                                            |
| 真实浏览器与桌面     | 已有 Edge 运行 Muya 用例，通过 682 项、跳过 5 项。Windows 测试宿主按 61 个文件去重，通过 292 项、跳过 1 项。桌面单测通过 1,740 项、跳过 39 项，两项文件符号链接遇到已有的 `EPERM`                                                                  |
| 程序内对照           | 发布程序加载一次模块，观察到 2 次块解析命中、127 次行内命中、1 次反引号索引命中、4 次统计和 2 次独立保存标识计算。再分别模拟加载被拒、首次编辑中发生运行时异常，并运行旧程序。四组编辑结果、复选状态、表格对齐、位置和保存字节相同                 |
| 编辑和显示           | [发布程序编辑检查](../packages/desktop/test/parity/editing.ts)通过 16 项。浅色和 Dracula 各 21 对截图，42 对 PNG 及对应的布局、焦点和选区采样一致。覆盖编辑和源码模式、窄窗口、大纲、命令和偏好页面                                                |
| 包结构               | [解包核对](../packages/desktop/test/parity/package.ts)分别比对两包的 203 个应用文件，摘要全部匹配。在 ZIP 解压副本重跑编辑及四组对照，通过[自动迁移和独立存储检查](../packages/desktop/test/parity/migration.ts)，测试旧资料未改写。未执行安装程序 |

另用 `f56d956` 的实现作差分对照。64,907 份块级输入中 40,310 份可直接构建状态，24,597 份交回完整解析器。对直接构建的输入按默认、开启和关闭扩展各检查一次，120,930 组状态和 Markdown 输出一致。另核对 92,760 组行内结果及 77,914 组字数和保存标识。另用 15,593 份含未完成语法和插删的输入，按四种设置核对 62,372 组，均无差异。这里的命中率只适用于该输入集合。真实输入法候选、跨应用剪贴板、其他 DPI 和安装升级仍见[测试边界](#已知问题与测试边界)。

另核对以下边界。

- **跨宿主显示**。用原版 `app.asar` 和对应的 Electron 45.0.0 对照本轮 Tauri。42 组中文界面中 40 组测量字段一致。浅色和 Dracula 首次进入源码时，CodeMirror 缓存的最小高度为 459 → 456 CSS 像素，20 行文字的实际行高和总高一致。缩窄和复原窗口后测量字段一致。迁移前的 Tauri 已是 456 像素。整幅截图共 72,943,200 个像素，差异约 0.473%。同宿主对照和跨宿主对照分别统计。
- **窗口变化**。两版 Tauri 对照了普通编辑的 8 个布局和源码模式的 12 个布局，测量一致。快速调整大纲时，两版均能在 780 像素宽时复现 `ResizeObserver loop completed with undelivered notifications.`，没有未捕获的页面异常。
- **菜单和撤销**。Windows 下启用[分隔线与键盘插表](../packages/desktop/test/e2e/paragraph-blocks.spec.ts)和[打字机光标定位](../packages/desktop/test/e2e/view-modes.spec.ts)检查，三项分别复跑 3 次。仍跳过的旧用例假定插表窗口打开时立即按 Enter 会提交。前后两版实际都需要先把焦点移到确认按钮。用 Tab 和 Enter 都能生成 4 行 3 列的表格，保存字节一致。
- **空白文档**。空文件或只有一个 LF 的文件，插入分隔线后撤销，内存正文会在空串和一个 LF 之间切换，仍显示未保存。两版 Tauri 结果相同，撤销本身没有改写磁盘文件。保留原有末尾换行规则。

### 同一宿主的输入与打开

按[发布版输入对照](#发布版输入对照)的步骤和样本在 WebView2 `159.0.4402.78`、150% 缩放、144 Hz 下交替运行 10 轮。两版共 780 次逐字输入、40 次保存，每种规模的文件分别逐字节一致。单位为毫秒，箭头从迁移前的 Tauri 指向本轮程序。

| 段落数 |        打开中位数 |    保存中位数 | 插入调用中位数 | 含帧等待中位数 |  含帧等待 P95 | 含帧等待最大值 |
| -----: | ----------------: | ------------: | -------------: | -------------: | ------------: | -------------: |
|  1,000 |   145.21 → 121.77 | 35.80 → 35.13 |    8.79 → 8.20 |  21.04 → 21.00 | 39.97 → 35.10 | 164.77 → 63.69 |
| 10,000 | 1,907.77 → 791.09 | 50.57 → 47.48 |  30.09 → 27.61 |  49.20 → 48.53 | 62.21 → 57.74 | 63.35 → 191.71 |

万段打开中位数下降约 58.5%，含帧等待的输入 P95 下降约 7.2%。基线千段有两次超过 150 ms，本轮万段出现两次超过 190 ms。逐条对齐后，本轮这两次插入调用为 30.41 和 27.20 ms，返回后等待为 161.29 和 163.85 ms。该区间包含自动化往返、字体就绪和帧回调，无法据此判定是绘制或某个函数阻塞。

在 Edge 中单独计时，万段样本从 Markdown 生成状态的中位数为 1,368.20 → 2.60 ms，中文万段为 2,238.80 → 5.70 ms。两者各交替 5 轮。对前一份样本，字数和保存标识合并计算为 2.90 → 0.85 ms，交替 14 轮。这里包含数据传递和结果构造，均未计入文档读取、DOM 渲染和输入处理。评估交互时以上表和实际桌面测试为准。

另用隔离的 WebView2 窗口交替 4 轮，在页面记录输入事件、帧回调、长任务和 Rust 调用。千段和万段每版分别输入 648 和 144 个字符，16 份文件按规模逐字节相同。千段和万段从 `input` 捕获到冒泡后微任务的中位数分别为 3.90 → 3.00 ms、7.45 → 5.40 ms。含帧等待的 P95 分别为 28.48 → 28.55 ms、53.82 → 57.50 ms。观测会影响时序，单独报告。

两版分别有 2、6 次输入超过 150 ms。这 8 次均对应一次长动画帧。帧回调最大间隔为 126.1–182.5 ms，没有同时记录到超过 50 ms 的长任务。新版这 6 次的 Rust 调用区间合计各为 0.1–1.1 ms，包含分配与输入复制。记录能定位等待阶段，不能据此将长停顿归因于某一进程或函数。

### 同机 Electron 综合对照

本轮另用 Electron 原版与本轮 Tauri 运行 [bench.ts](../packages/desktop/test/parity/bench.ts)、[search.ts](../packages/desktop/test/parity/search.ts) 和 [scroll.ts](../packages/desktop/test/parity/scroll.ts)。每组交替 10 轮，视口 1200 × 802，缩放 150%，脚本和桌面均为 144 Hz。可见搜索使用 1,000 个文件。按[性能验收方法](#性能验收方法)计时，耗时单位为毫秒，变化按本轮 Tauri 相对 Electron 的增减列出。首次启动指隔离的新资料。长帧指超过两个刷新周期的回调间隔。

| 指标                  | 每版样本 | Electron | 本轮 Tauri |            变化 |   目标 | 结果     |
| --------------------- | -------: | -------: | ---------: | --------------: | -----: | -------- |
| 首次启动至可编辑      |       10 | 1,513.78 |   1,340.46 |         -11.45% | 降 15% | 未达到   |
| 重复启动至可编辑      |       10 | 1,446.32 |   1,341.80 |          -7.23% | 降 15% | 未达到   |
| 启动合并              |       20 | 1,500.33 |   1,340.46 |         -10.66% | 降 15% | 未达到   |
| 空闲私有工作集（MiB） |       20 |   191.85 |     124.42 |         -35.15% | 降 20% | 达到     |
| 打开千段              |       10 |   420.54 |     101.55 |         -75.85% | 降 15% | 达到     |
| 打开万段              |       10 | 5,599.83 |     734.97 |         -86.88% | 降 15% | 达到     |
| 打开 55 张表格        |       10 | 2,595.89 |     928.91 |         -64.22% | 降 15% | 达到     |
| 切回千段              |      100 |   171.26 |      97.13 |         -43.28% | 降 15% | 达到     |
| 切回表格              |      100 |   840.74 |     604.43 |         -28.11% | 降 15% | 达到     |
| 万段输入 P95          |      120 |   144.68 |      90.39 |         -37.52% | 降 20% | 达到     |
| 文件名搜索首批        |       50 |    57.20 |      10.50 |         -81.64% | 降 15% | 达到     |
| 正文搜索首批          |       50 |    57.05 |      10.20 |         -82.12% | 降 15% | 达到     |
| 快速打开可见          |       40 |   405.15 |     342.45 |         -15.48% | 降 15% | 达到     |
| 侧栏搜索可见          |       40 |   140.00 |      66.55 |         -52.46% | 降 15% | 达到     |
| 综合测试长帧占比      |       10 |   4.000% |     4.083% | +0.083 个百分点 | 不增加 | 未达到   |
| 独立滚动长帧占比      |   12,000 |   3.858% |     4.467% | +0.608 个百分点 | 不增加 | 未达到   |
| 保存千段              |       10 |    71.40 |      44.83 |         -37.21% |      — | 补充指标 |
| 保存万段              |       10 |    86.50 |      61.04 |         -29.43% |      — | 补充指标 |
| 千段输入 P95          |      270 |    41.25 |      49.73 |         +20.56% |      — | 补充指标 |
| 快速打开可见 P95      |       40 |   504.10 |     457.90 |          -9.16% |      — | 补充指标 |

- **输入**。综合测试包含表格滚动、标签切换与搜索。千段输入中位数从 28.07 降至 21.06 ms，插入调用 P95 从 28.86 降至 18.11 ms，等待字体及帧回调后的整体 P95 上升。新版最慢的 14 次均为首字、表情或表情后的第一个字。另外 240 次常规输入的 P95 为 35.24 → 28.39 ms。全部样本都计入上表。
- **慢样本**。万段输入最大值为 270.32 → 229.19 ms，保存最大值为 94.19 → 206.85 ms。Tauri 第一轮万段打开耗时 1,848.15 ms，其他 9 轮均低于 900 ms。保留首轮。现有数据不能单独解释这些尖峰。
- **滚动**。综合测试在每轮采样 120 次。另用 55 张表格，每轮实际移动 1,200 次，每版共 12,000 次。按 `2000 / 144` ms 阈值，独立滚动中超过阈值的回调间隔为 463 → 536 次，超过 33.34 ms 为 17 → 18 次。独立测量与综合测试分列。旧记录使用不同刷新率参数，请勿混算。

三组启动改善幅度均不到 15%，两次滚动对照也未达到长帧占比不增加的目标。跨宿主的差异还涉及 Web 引擎、启动和存储策略等因素。仅评估本轮 Muya 改动时使用[同宿主对照](#同一宿主的输入与打开)。

## 编辑与恢复优化复核

2026-12-26，在 `f56d956` 之后、迁移 Muya 计算之前，复核 F03、F04、F05、F06、F08、Q01 和 Q03。本节只比较首次交付和完成两项序列化优化后的 Windows x64 Tauri 程序。两项优化随后一并提交到 `65369d1`。

### 变更与兼容性

- [Muya 输出](../packages/muya/src/state/stateToMarkdown.ts)对无缩进文本直接保留原串，嵌套内容逐行插入前缀。[段落回归](../packages/muya/src/state/__tests__/blockSerialization.spec.ts)覆盖软换行、空段、末尾空白、分隔线、中文、表情和引用内的 Setext 标题。
- [草稿写入](../packages/desktop/src-tauri/src/documents.rs)借用正文，直接序列化到预留容量的字节缓冲区。`draft_and_tombstone_bytes_match_version_one` 用旧格式逐字节核对未命名草稿、磁盘文件、空文档和丢弃记录，再从磁盘读取校验。检查点摘要算法和原子替换流程沿用原实现。
- Rust 离线测试 70 项、Muya 定向单测 310 项、规范与往返 1,347 项、实时行内 1,011 项通过。Rust 格式及 Clippy、Muya 类型检查和改动文件 ESLint 通过。此处是定向复核，未重新执行全部桌面和 Muya 单测，见[已知问题](#已知问题与测试边界)。
- Edge 无窗口模式下，16 个 Muya 浏览器测试文件共 77 项通过。Rust 调试程序的 35 项桌面测试通过，包括[混合块保存](../packages/desktop/test/e2e/all-blocks-roundtrip.spec.ts)、[源码切换](../packages/desktop/test/e2e/source-mode-flush.spec.ts)、[撤销与已保存状态](../packages/desktop/test/e2e/parity-source-undo-saved.spec.ts)、[会话恢复](../packages/desktop/test/e2e/session-recovery-single.spec.ts)和[离线帮助](../packages/desktop/test/e2e/command-palette.spec.ts)。重载用例出现一次 Tauri 回调找不到的警告，文档恢复断言通过。
- 新发布程序通过[输入与保存用例](../packages/desktop/test/parity/editing.ts)。组合输入通过浏览器事件模拟，粘贴使用内存数据。未验证真实输入法候选窗和跨程序剪贴板。

### 分项测量

- 在同一 Edge 进程内交替运行优化前后的序列化函数。1,324 个规范样本和 2,500 组生成的状态各使用四种列表缩进，共 15,296 组结果一致，输入状态未改变。预热后取 20 轮中位数，万段英文正文转为 Markdown 从 1.85 ms 降至 0.64 ms，万段中文混合表情从 2.00 ms 降至 0.74 ms。
- 取两版草稿序列化逻辑，用相同的模拟元数据与六种正文单独测量。4 MiB 单行正文产生的额外堆分配峰值约从 12 MiB 降至 4 MiB。这里只统计编码恢复记录期间的分配，不含文件系统、WebView 或进程其他内存。

### 发布版输入对照

基线为下方[验收快照](#windows-验收快照)的 Tauri 便携程序。候选为当时单独构建的 `mdre.exe`，SHA-256 为 `0abf44b60c0c8a936fee0cddb0aab4bf1ead3d3cfb46bc90b29d20bb637a089e`。在隔离目录中运行，未替换交付包。

1. 每轮交替两版先后顺序，共 10 轮。用 [startPortable](../packages/desktop/test/parity/webview.ts) 启动全新资料，中文界面，关闭自动保存，视口 1200 × 802，缩放 150%。显示标签栏后等待 400 ms。
2. 依次打开 [bench.ts](../packages/desktop/test/parity/bench.ts) 的千段和万段样本。在首段末尾用 `insertText` 逐字插入“测试输入中文内容以及表情📝共三十次连续输入操作用于计时”和“中文测试文档内容与输入📝”，每版分别得到 270、120 次输入。每次记录调用返回及[字体就绪和两次帧回调](../packages/desktop/test/parity/editor.ts)后的耗时。
3. 每份文档按 Ctrl+S，等待已保存状态，回读文件。两版共 780 次输入、40 次保存。每种规模下所有文件的 SHA-256 一致。未穿插表格滚动、标签往返和搜索，不能直接与历史综合测试比较。

以下单位为毫秒，箭头从基线指向候选。中位数取中间两项均值，P95 对每种规模的逐字样本合并后按最近秩取值。

| 段落数 | 插入调用中位数 | 含帧等待中位数 |  含帧等待 P95 | 首字含帧等待中位数 |          打开中位数 |    保存中位数 |
| -----: | -------------: | -------------: | ------------: | -----------------: | ------------------: | ------------: |
|  1,000 |    9.00 → 8.74 |  21.04 → 21.04 | 35.12 → 36.20 |      34.80 → 34.79 |     139.78 → 145.20 | 35.88 → 34.68 |
| 10,000 |  31.53 → 30.01 |  51.39 → 50.29 | 62.66 → 62.30 |      62.63 → 55.60 | 1,906.55 → 1,934.61 | 49.99 → 50.75 |

万段首字在 10 轮中均变快。按每轮全部字符的中位数比较，两种文档都只有 5 轮变快。千段候选有两次输入超过 150 ms，一次主要在插入调用内，一次主要在返回后。千段 P95 和两种文档的打开中位数均有上升，原因尚未确认。

### 输入停顿排查

以下两组诊断在隔离的 WebView2 页面中增加观测点。观测本身会影响时序，数据与上表分开统计。

- **连续输入**。交替 4 轮，千段重复输入串 6 次，万段重复 3 次。每个字符记录 `beforeinput`、`input` 的捕获与冒泡、字体就绪及两次帧回调。共 1,584 次输入、16 次保存。千段超过 150 ms 的输入在基线出现 4 次、候选出现 2 次。这 6 次从 `input` 捕获到冒泡后的微任务只用了 3.4–4.2 ms。事件前后及自动化往返也占用时间，尚无法确认停顿来源。
- **浏览器跟踪**。另取 1 轮，用 `performance.mark` 与 Chromium 的 `Tracing` 对齐主线程事件。共 132 次输入、4 次保存。候选万段的 12 次 `TypingCommand::InsertText` 中位数为 13.32 ms，同一时间段内 13 次 `Editor::SyncSelection` 中位数为 6.31 ms。部分事件互相嵌套，不能相加。跟踪期间未重现超过 150 ms 的输入。
- **文件复核**。逐字节比较三组试验保留的 60 份文件，同一试验、相同段落数下的两版文件全部一致。下一轮检查长停顿时应保留逐字时间线，分别核实浏览器原生编辑、Muya 处理、布局与自动化等待。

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
