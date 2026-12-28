# Windows x64 测试与验收

[需求规格](REQUIREMENTS.md) · [架构与接口](ARCHITECTURE.md) · [开发命令](DEVELOPMENT.md#按改动验证) · [Rust 构建与验证](../packages/desktop/src-tauri/README.md) · [当前进度](HANDOFF.md)

## 需求与测试对照

编号对应[功能需求](REQUIREMENTS.md#功能需求)和[质量要求](REQUIREMENTS.md#质量要求)。每行给出实现或测量入口、可复用用例和需要核对的结果。用例只覆盖其中一部分，手工操作与脚本结果应分别记录。本轮见[第二阶段修复复核](#第二阶段修复复核)，历史记录保留[第二阶段](#muya-第二阶段验收)和[首次验收](#windows-验收快照)。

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
| F12  | [导出](../packages/desktop/src-tauri/src/export.rs)                       | [菜单和文件](../packages/desktop/test/parity/commands.ts) · [转换库与宿主](../packages/convert/README.md#验证) · [跨格式对照](../packages/desktop/src-tauri/tests/conversion/quality.rs) · [桌面转换](../packages/desktop/test/parity/nativeConversion.ts)                                 | 核对最新正文、表格合并、公式、脚注、相对图片、原件及取消结果。实物打印另验                                  |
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

### Windows 文档转换

- [转换库](../packages/convert/README.md#验证)检查 Markdown 快照、文件边界及各格式的文档结构。[独立对照](../packages/desktop/src-tauri/tests/conversion/quality.rs)用原版读写器核对列宽比例、每个单元格的文本和跨度、编号层级、中文超链接、脚注、数学对象和审阅视图。用两层、三层共 12 种插入和删除组合分别检查原文、定稿及嵌套区之后的文字。带修订的数学对象应读到完整公式，删除分式后不应留下空分子或分母。按格式区分原生结构、文字回退和读取器限制。
- [真实拖放和菜单](../packages/desktop/test/parity/nativeConversion.ts)覆盖 9 个目标、14 种导入扩展名、保存对话框取消、错误通知与越权重放。用带横向分节、两栏、公式、浮动表格、旋转图组、文字框、字体颜色和环绕插图的文件在两种模式间切换，核对导出和回读后未保存的最后一次编辑。检查 CJK 强调、高亮、行内差异和多行引用。桌面拖放测试应在拖动期间持续触发 `dragover`，等待指针中心确实命中对话框后再放下文件。回读 Word 的弯引号时用 `-t markdown-smart` 保留原标点。
- [桌面菜单](../packages/desktop/test/parity/commands.ts)从同一份含修订和批注的 DOCX 分别导入定稿和审阅草稿。前者检查正文样式及已删内容、旧格式和批注是否已移除。后者核对范围、署名、旧文、原始格式、已解决状态和回复的父批注。再次导出 DOCX 时，用 Word 分别接受和拒绝修订，核对段落、行、合并范围和共享脚注。另用 Word 修订过的文件检查中西文字体、半磅字号、前景色恢复为自动、取消高亮、粗体、取消中文斜体、下划线、删除线、上下标、居中和缩进。分两轮核对直接设置、默认正文样式和继承自其他段落样式的格式，取消单独设置后应恢复对应的字体与颜色。对比源文档和生成的 DOCX，反复导入导出不应复制表格行的插入或删除记录。检查生成的分节属性在段落格式修订之前。
- 复核分页时，用三节文档按纵向、横向双栏、纵向排版。首节从罗马页码 III 开始，第二节从阿拉伯数字 1 开始，末节续编并清空页眉。用 Word 打开 DOCX、RTF、ODT，核对每节纸张、栏距、页码、页眉与动态页脚。将副本另存后再导入，复查附录没有带入前节页眉。用窄栏表格核对图宽不超过单元格内容区。另用[异宽分栏示例](user/PORTABLE.md#纸张和分节)检查三栏实际宽度为 118、217、105 磅，两处栏距为 12 和 28 磅。用 Word 核对左右各一幅环绕图和一幅行内图，记录 ODT 读入器对图文间距的调整。
- 将 Word 打开的图文 RTF 另存为 DOCX，导入后再导出 DOCX。检查 VML 图片的水平和垂直参照、负偏移、轮廓、裁剪和图层。将旋转 24.5° 的对象分别设置为无翻转、水平、垂直、双轴翻转，回读后应仍为 24.5°。用相对页宽和相对页边距的图片改变纸张和页边距，对比重排前后的位置与尺寸。移动含图片和两段文字框的旋转图组，编辑组内文字后保存重开。核对浮动表格相对页面和段落的坐标与四边距离。核对[带段后距的中文段落和合并单元格](../packages/convert/src/tests/readers.rs)的强调样式。用各节正文起始位置的逻辑页码及页脚域类型检查重新编号。
- [宏和公式](../packages/convert/src/tests/equations.rs)检查多行注释、可选参数、作用域、矩阵、转义的美元符、含 `%20` 的链接和不安全命令回退。[参数宏](../packages/convert/src/tests/equations/templates.rs)另测星号、定界参数、默认值相互引用、列表拆分、命令副本、嵌套环境、成对定界符和递归限制。用带自定义命令的 `.tex` 和 Markdown 数学块分别导出，检查 Office Math 与 MathML 结构。[Markdown 扩展](../packages/convert/src/tests/extensions.rs)同时检查开关、嵌套引用、自动链接、字面代码和两轮读写。另用 Org、Textile、reStructuredText 验证中文标点紧邻强调标记、行内代码含下划线、网址后没有空格的情形。用独立读入器检查标记类型和链接目标。

### 迁移前的专项回归

| 提交      | 改动                                                                        | 回归检查                                                                                                                                                                                    |
| --------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0d84da4` | 更新应用图标、窗口资源、打包图标和[离线帮助图片](user/assets/mdre-icon.png) | 核对 [static](../packages/desktop/static/)、[渲染进程图片](../packages/desktop/src/renderer/src/assets/images/)和[打包资源](../packages/desktop/build/icons/)。平台安装后的图标需要单独验收 |
| `997decc` | 修正整表删除后的光标位置，避免已关闭菜单执行旧操作                          | 删除唯一列后继续输入，验证相邻段落和空文档的光标。关闭菜单后旧按钮不能再修改表格                                                                                                            |
| `6cb0bf0` | 在表格左侧段落菜单加入当前行列位置、行列增删和整列对齐                      | 在第二张表、图片单元格、浅色和深色窄窗口中核对操作目标。保存重开应保留列对齐                                                                                                                |

表格问题先读 [ParagraphFrontMenu](../packages/muya/src/ui/paragraphFrontMenu/index.ts)、[共享行列操作](../packages/muya/src/ui/tableRowColumMenu/edit.ts) 和 [Table](../packages/muya/src/block/gfm/table/index.ts)。右键菜单先查[菜单项定义](../packages/desktop/src/main/contextMenu/editor/menuItems.ts)，再查 [Windows 菜单状态](../packages/desktop/src/renderer/src/host/menuState.ts)或 [Electron 上下文菜单](../packages/desktop/src/main/contextMenu/editor/index.ts)。对应的[引擎单测](../packages/muya/src/block/gfm/table/__tests__/removeRowColumn.spec.ts)与[桌面交互测试](../packages/desktop/test/e2e/editor-context-commands.spec.ts)应配合使用。

## 性能验收方法

沿用迁移计划已有目标。用[性能对照命令](../packages/desktop/src-tauri/README.md#重复性能对照)在同一机器交替运行两版，复核历史数据时沿用 10 轮。保留每轮原始记录。复测一次改动时固定原版，分别配对修改前和修改后的 Rust 发布程序。

| 场景           | 统计方式                                                                       | 相对原版的目标 |
| -------------- | ------------------------------------------------------------------------------ | -------------- |
| 启动到可编辑   | 中位数，分新资料、重复启动及合并样本报告                                       | 各降低至少 15% |
| 空闲内存       | 进程树私有工作集的中位数，单位 MiB                                             | 降低至少 20%   |
| 打开与标签切换 | 千段、万段、表格的打开时间及切回普通文档、表格的时间，分别取中位数             | 各降低至少 15% |
| 万段输入       | 合并逐字样本，取插入文字到字体就绪及两次动画帧回调的 P95                       | 降低至少 20%   |
| 搜索           | 文件名和正文首批结果、快速打开与侧栏实际可见时间，分别取中位数                 | 各降低至少 15% |
| 滚动           | 每轮统计超过两个刷新周期的回调间隔占比。各轮样本等长，按总次数与总样本数算均值 | 不增加         |

- **计算**。降幅为 `(原版值 - 候选值) / 原版值 × 100%`。占比差用百分点。记录实际刷新率及脚本参数。相同参数的结果可对照，阈值改变时重新计算两版。回调间隔不能直接等同于丢帧数。
- **复核样本**。[汇总脚本](../packages/desktop/test/parity/results.ts)核对轮次、顺序与样本数。保留千段输入、快速打开 P95、保存及长停顿等补充指标。中位数改善时仍要检查慢样本。逐字注入不能证明候选输入法的体验。
- **排查输入延迟**。在 [bench.ts](../packages/desktop/test/parity/bench.ts) 生成的 `measurements.json` 中选 `launch` 为 `repeat` 的记录。对齐同一轮的 `events.inputDispatch` 与 `events.input`，区分首字、表情、表情后一个字和其余字符。万段对应 `input10kDispatch` 与 `input10k`。先按样本配对再统计，不能直接用两个 P95 相减推算绘制耗时。
- **同宿主比较**。用 [muyaBench.ts](../packages/desktop/test/parity/muyaBench.ts) 交替测量旧版和候选 Tauri。以 `round`、`size`、`wrapped` 配对。每轮每版 4 份文档，分别统计打开和保存中位数。按 `size` 和 `wrapped` 分别汇总逐字 `insertMs` 与 `totalMs`，后者含字体就绪及两帧等待。`events.kind` 区分首字、表情、表情后首字和普通输入。万段短语以表情结束，缺少表情后首字样本。仅接受轮次完整、视口一致、同类文档保存摘要相同的结果。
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

## 第二阶段修复复核

2026-12-27，Windows x64，`0.24.0-dev`。使用[第二阶段程序](#程序与资源)和它对应的源码快照复现问题，再与修复版逐项对照。两版都基于 `0b133bd` 后的工作区。第一阶段和 Electron 的历史测试保留在下方。重点复核 F01 至 F08、Q01 至 Q04。迁移、导出和安装包等仅覆盖下文列出的场景。

本轮修复 113 次解析异常和 39,213 组保存重开不稳定，另修复多窗口恢复到错误草稿、分数缩放下重启后窗口增长以及大纲缩放时的浏览器通知错误。保留原有编辑器、布局和快捷键。通过的对照只代表所列样本。

[程序摘要与自动化](#修复版程序与验证) · [页面对照](#修复版页面对照) · [同宿主测量](#修复前后同宿主测量) · [原版对照](#修复版与原版综合对照)

### 解析异常与重开

[扩展列表](../packages/muya/src/utils/marked/extensions/fancyLists.ts)在引用内按内容列恢复列表。[引用扩展](../packages/muya/src/utils/marked/extensions/multilineBlockquote.ts)隔离嵌套解析状态，给字面量 `>>>` 使用独立的行内队列。[之前的两类异常](#解析和导出差分)分别涉及读取 `raw` 与写入 `src`。使用相同输入与开关重放，92 份不同输入的 113 次异常全部修复。这些组合都走完整解析器。每次都检查结果非空、启用与停用模块的状态和导出一致、保存后重开状态相同、第二次导出字节稳定。

| 样本                  | 解析次数 | Rust 直接构造状态 | 旧异常已修复 | 旧版重开不稳定且本次恢复 | 仅围栏长度变化 | 新增重开差异 |
| --------------------- | -------: | ----------------: | -----------: | -----------------------: | -------------: | -----------: |
| 101,099 份 × 4 组开关 |  404,396 |            88,941 |           47 |                   28,041 |              8 |            0 |
| 52,065 份 × 3 组开关  |  156,195 |            34,267 |           66 |                   11,172 |              3 |            0 |
| 合计                  |  560,591 |           123,208 |          113 |                   39,213 |             11 |            0 |

- 对每组输入使用与读取一致的 `fancyLists`、`frontMatter` 写入选项。核对完整文档树和 Markdown，再用相同配置重开并重新导出。全部 Rust 索引与完整解析结果相符。11 组仍有元数据变化，逐字段核对只涉及 `fenceLength` 从默认 3 增至 4 或从 4 增至 5。原有规则会加长围栏以保护正文，语言、正文和再次导出均稳定。
- 旧版能打开的输入中，44,851 组的导出与修复前不同。其中 10,209 组首次解析状态也不同。44,800 组仅涉及空白或引用符号，34 组修正任务表头的重复复选框及列宽，17 组不再插入多余的空注释。这里统计样本差异，不代表实际文档的命中率。兼容性检查包含原始内容和结构，不以导出字符串相同作为唯一条件。
- [可重复的专项检查](../packages/muya/test/rust/text.spec.ts)组合引用、列表标记、脚注、任务表格和语法选项，共 484 组。另对 1、2、3、4、`dfm` 和 `tab` 六种列表缩进逐项检查。每种覆盖 2,880 组提示块、252 组混合换行引用，共 18,792 组。核对两条解析路径的结构、保存结果、重开结构及二次导出。另见[列表及表格](../packages/muya/src/state/__tests__/listBlockBoundaries.spec.ts)、[块序列化](../packages/muya/src/state/__tests__/blockSerialization.spec.ts)及[多行引用](../packages/muya/src/state/__tests__/multilineBlockquote.spec.ts)。维护时保留针对首遍结构的断言，避免两套实现同时发生相同错误。

**提示块开关。** 旧版会丢掉 GitHub 提示标记与正文之间单独成行的空引用。保留分隔行之后，一度在启用提示时输出 `> `，禁用时输出 `>`，仅切换渲染也会改变保存字节。[写入器](../packages/muya/src/state/stateToMarkdown.ts)现与普通引用使用同一种空行写法，不给 `>` 追加空格。[五种提示](../packages/muya/src/state/__tests__/githubAlerts.spec.ts)分别检查有无分隔行，关闭并重新启用后 Markdown 与文档树一致。两批样本对照修复这一处前后有 920 个写入结果变化，逐条核对只涉及该行的行尾空格。另有[从 HTML 粘贴再切换渲染](../packages/muya/e2e/tests/typing/github-alerts.spec.ts)的浏览器回归用例。

**Unicode 脚注。** 对 5,640 份脚注样本分别使用默认及全部打开的扩展，覆盖中文、阿拉伯文、组合字符、表情、空定义、连续定义、LF 与 CRLF。11,280 组中模块与完整解析器结果一致，全部重开稳定。开启扩展后，2,160 组由 Rust 直接生成索引。原来重开有差异的 1,500 组已通过。

**换行兼容。** 独立复核 960 组中英文提示块、列表、脚注和空行组合，含 480 组 CRLF。启用和停用模块时，文档树、导出和重开结果相同。50 组由 Rust 直接生成索引。按 [Windows 文件读取](../packages/desktop/src-tauri/src/markdown.rs)的规则先将 CRLF 转为 LF，用原始输入和 `9fd0558` 的实际导出分别往返，共 1,920 组通过，其中 160 组还切换了提示块渲染。直接给独立 Muya 传未经转换的 CRLF，30 组提示块会被识别为普通引用，与 `9fd0558` 的结构和输出一致。嵌入方需区分原始文件换行和编辑器内的换行。

**规范输入的编辑往返。** 另外将 1,324 份 CommonMark 和 GFM 样本与 11 份[项目往返样本](../packages/muya/test/spec/fixtures/marktext-round-trip/)分别按默认、关闭及打开扩展读写。4,005 组均核对启用与停用 Rust 模块时的首遍结构、导出与重开结果。第二阶段原有 44 组重开变化，修复后剩 6 组，没有新增。6 组来自两套规范共有的一份代码块样本，只有 `fenceLength` 从默认 3 增至 4，正文和二次导出相同。另有三份两套规范共有的续行样本在首遍解析时保留了原来被去掉的四个空格，避免重开时误识别为新列表项。这项检查和 HTML 规范测试分别计数。

**重读旧版本的输出。** 从上述样本中取导出有变化的 44,851 组和仅围栏长度变化的 11 组。每组以修复前的第二阶段写入器实际生成的文本为输入，比较修复版两条解析路径，再导出、重开、导出。新增的检查曾发现 16 组不稳定，其中 14 组涉及引用内的混合换行，2 组涉及提示块中以 `0.` 开头的列表。修复后 44,862 组均能稳定重开，第二次导出完全一致。

| 旧版自身的保存重开结果 | 复查组数 | 修复版读取旧版输出后的结果                                                                                                                            |
| ---------------------- | -------: | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| 稳定                   |    5,638 | 文档树全部保持一致。1,964 组再次导出仅改变空白或引用符号。                                                                                            |
| 不稳定                 |   39,224 | 旧版输出本身可能已改变语义，无法从错误的文本反推原稿。修复版重新保存后均稳定。16,812 组导出文本有变化，其中 543 组还涉及围栏字符，26 组涉及表格格式。 |

### 长列表与完整解析器

任务列表、无序列表与有序列表共用[容器扫描](../packages/muya/rust/src/blocks/containers.rs)。空项保留原始标记，嵌套列表的松紧度按空行所属层级确定。按分隔线拆开[列表往返样本](../packages/muya/test/spec/fixtures/marktext-round-trip/common/Lists.md)，17 段中可由 Rust 直接处理的从 3 段增至 14 段。整份样本仍走完整解析器。把 13 种片段分别放在万段文档的中间，Rust 能处理全文的从 4 种增至 11 种。[解析与重开](#解析异常与重开)统计的 560,591 组中，Rust 直接处理的由 121,700 组增至 123,208 组。与增加这些规则前的中间构建对照，文档树、导出和重开结果不变。

额外生成 21,870 份包含空项或嵌套列表的输入、50,400 份含相邻标记的输入，分别检查两组选项。又以固定种子枚举 320,000 个候选，复查其中 60,049 组，另对 2,792 个长输入核对嵌套和 4,096 字符缓存边界。均未发现新增差异。回归入口见[索引与原文校验](../packages/muya/test/rust/text.spec.ts)和[长文档解析](../packages/muya/src/state/__tests__/markdownToState.spec.ts)。

表中是 Node.js 24.24.0 进程内的解析时间中位数，单位毫秒。生成 `paragraph 0` 到 `paragraph 9999`，将第 5,001 段替换为对应片段。每种预热一次、测量十次，输入与模块开关轮换。表中对照本轮列表优化前的中间构建和最终构建，分批测量。每个样本单独核对启停模块的文档树、重开及导出。结果不含窗口启动、文件读取或绘制。

| 片段             | 优化前启用模块 | 优化后启用模块 | 优化后停用模块 | Rust 直接处理全文 |
| ---------------- | -------------: | -------------: | -------------: | ----------------- |
| 空列表项         |       1,793.98 |           2.08 |          22.66 | 是                |
| 子项之间有空行   |       1,686.94 |           2.04 |          21.42 | 是                |
| 相邻列表切换符号 |       1,764.52 |           2.19 |          20.85 | 是                |
| 制表符分隔行     |       1,789.35 |          25.90 |          23.46 | 否                |

原先超出调用参数上限的输入现在也能走完整解析器。单独预热一次后测量五次，13 万行标题中位数 212.39 毫秒，7 万段正文 141.41 毫秒，13 万项交替出现的已勾选任务与普通项 820.50 毫秒。逐项核对最后一组的文本、层级和勾选状态。该规模的实际编辑器挂载、滚动和保存未测。

### 兼容性与测试环境

- **多窗口恢复**　修复前，先后在两个窗口写入不同的草稿，第二个窗口已处于前台，四次重启均恢复成第一份。两份恢复文件本身完好。修复后，在[窗口激活与恢复用例](../packages/desktop/test/e2e/session-recovery-multi.spec.ts)中连续四次恢复正确。额外覆盖两种标题栏下不编辑文档、只打开和最小化窗口的情况，各重复三次。用解压的便携程序再测两种标题栏各两个方向，逐一核对 Windows 前台窗口、会话中的 `activeWindowId`、两份草稿文件及重启后的实际正文。
- **大纲与源码缩放**　在[大纲缩放回归](../packages/desktop/test/e2e/outline-layout-regressions.spec.ts)里先按 End 扩展大纲，再将窗口从 1280 缩到 850 像素，恢复后按 Home。修复前的调试程序在新增用例中报告 4 次 `ResizeObserver loop completed with undelivered notifications.`。两个大纲测试文件共 13 条 `ErrorEvent`。先隔离 CodeMirror 重排引起的自身高度变化，再为大纲监听外框尺寸，避免滚动条出现或消失时反复测量。保留当前帧内的行高及标题更新。九项专项通过，事件记录为零，未拦截或过滤浏览器错误。另用第二阶段程序和便携包分别测量 10 个连续状态，涵盖宽窄窗口、拖动大纲、显隐侧栏与切换源码。各状态的组件尺寸相同，浏览器报告的通知错误从 5 条降为零。
- **前台输入和缩放**　早期两组桌面用例共 4 项失败，涉及提示框、侧栏拖放和复选框切到源码模式。隔离文档里出现了操作脚本以外的输入。保留失败记录，在显示比例稳定、没有外部输入时重跑相同的两组测试，29 项与 43 项均通过。另在第二阶段与修复版分别循环切换 7 个主题 3 轮，42 个提示框状态的焦点、悬停、样式和位置符合预期。测试期间还发生过输入中断，按完整测试文件核对执行清单，被中断的文件从头复测，重叠部分只计一次。测试用的前台保护只针对本次启动的进程。
- **编辑中切换显示比例**　[编辑回归](../packages/desktop/test/parity/editing.ts)另在未保存的正文和源码里选择四个汉字，分开切换视口宽度和 100%、150% 的模拟像素比。检查选中文字、焦点、文档路径、未保存标志和磁盘原件，回到系统比例后撤销、重做，切换模式并保存、关闭和重开。测试未修改系统设置，也未模拟网络连接本身。另在两种标题栏下分别复测，正文、源码各切换 5 次，共检查 20 次。Windows 保持 150%，模拟页面回到与系统相同比例时再次核对选区和磁盘字节。
- **对话框**　命令面板、重命名和插入表格改用 Element Plus 支持的 `#header` 插槽，内部模板和事件保持不变。用替换插槽前的候选程序及修复版分别打开三个对话框，在浅色、Dracula 与 100%、150% 的组合下采集 24 张截图。12 对图片逐字节相同，标题、输入内容、控件位置、初始焦点和 Tab、Shift+Tab 顺序相同。旧程序出现 12 条插槽弃用提示，修复版未出现。取消后编辑区、未保存标志和磁盘文件未变。
- **重载日志**　[窗口初始化](../packages/desktop/src-tauri/src/desktop.rs)在刷新页面时替换原通信通道。分别对两种标题栏的正式程序强制刷新三次。六条 Tauri 回调已不存在的警告，其回调编号都对应旧通道的 `end: true` 结束通知。六次刷新后的正文、已保存状态和磁盘字节一致，未拦截警告。主动模拟恢复存储失败和渲染异常的负向用例仍会输出相应错误。
- **标签测试的窗口归属**　在原有[标签用例](../packages/desktop/test/e2e/tabs.spec.ts)中，五个用例共用一个程序，另五个各自启动新程序。共享程序曾一直保留到全部用例结束。即使 Playwright 只有一个工作进程，前台保护连续三次在输入文字并启动第二个程序时中止了该组。对照本机锁定的 Tao 0.38.0，Windows 拒绝切到目标窗口时，窗口库可能模拟一次 Alt 键。仅凭空闲时间变化无法断定每次触发的原因。现将共用同一窗口的五项放在一起，等程序和 WebView2 退出后再运行独立用例。调整前后，Playwright 列出的 155 个文件、753 项测试的标题及预置状态一致，原有断言保留。 修改后的标签与文件重载组 16 项一次通过。
- **图片重载**　[重载测试](../packages/desktop/test/e2e/source-mode-reload-images.spec.ts)原先只准备了引用相对路径的 Markdown，缺少对应图片，曾在两项通过的情况下记录 3 条 404。现在使用真实 PNG，进入源码模式前和回到正文后均核对宽高为 96 × 96。将同一路径的文件换成 64 × 64 的图片，重新加载后核对浏览器读到的图片原始尺寸。两项都检查通知送达和页面错误，复测未出现 404。
- **提示块粘贴和保存**　[成品回归](../packages/desktop/test/parity/muya.ts)在 Rust 模块正常、加载失败和编辑中断后回退三种情况下粘贴 GitHub HTML，分别使用空文件与已有 LF 的文件。关闭再重新开启渲染，检查编辑器导出、未保存状态和磁盘原件。新空文件按 Windows 默认使用 CRLF，已有 LF 保留 LF。六次保存重开均逐字节核验。
- **剪贴板补测**　[GitHub HTML 粘贴](../packages/muya/e2e/tests/typing/github-alerts.spec.ts)、[跨块复制](../packages/muya/e2e/tests/editing/copy-list-5753.spec.ts)、[表格矩形选区](../packages/muya/e2e/tests/editing/table-rect-clipboard.spec.ts)等共 34 项在隔离页面单独复测。临时测试夹具把浏览器剪贴板及系统快捷键的剪贴板操作改由内存中的 `DataTransfer` 和合成事件完成。原始断言保留，不向浏览器授予读写系统剪贴板的权限。首次复现了切换提示块渲染造成的空行差异，修复后全部通过。与直接执行的用例分别计数，不能替代真实的跨应用粘贴测试。
- **浏览器分词**　测试宿主原先把 UMD 格式的分词库排除在 Vite 预构建之外。在隔离页面中移除 `Intl.Segmenter` 后，页面因 `createIntlSegmenterPolyfill is not a function` 无法启动。显式预构建该入口，宿主只在浏览器缺少构造函数时动态加载。[组合字符测试](../packages/muya/e2e/tests/editing/segmenter.spec.ts)覆盖普通启动和强制兼容路径，搜索、替换与撤销都保留组合附加符号和零宽连接符组成的表情。另核对英语分词和中英文混排的 UTF-16 边界，原生路径未请求兼容库。
- **无障碍检查**　使用相同的测试宿主、同一 Edge 和 axe-core 4.14.0，分别载入 `9fd0558` 的 Muya 源码及本次实现。对初始页、行内工具、斜杠菜单、链接、图片和表格逐项比较。六个状态报告的规则、严重程度和元素选择器一致，均无 `critical` 项。`serious` 项包括快速插入面板滚动区的键盘焦点、快捷键文字和图片工具的对比度。页面地标、标题层级另有 `moderate` 提示。这里是测试宿主的对照，不代表桌面程序通过无障碍认证。
- [扩展列表对照](../packages/muya/src/state/__tests__/fancyLists.spec.ts)分别断言 Muya 与外部转换器的结果。对 `- x\n  ii. foo`，Muya 仍把第二行保留为段落续行，旧版 Pandoc 3.8.3 则读成罗马数字子列表。显式使用 `MARKTEXT_PANDOC` 校验版本和子列表结构。Windows Tauri 版内置的转换器按编辑器开关读取列表。[Electron HTML 导出](../packages/desktop/test/unit/specs/pandoc-reader.spec.ts)使用应用实际解析出的程序路径。[Word 往返](../packages/desktop/src-tauri/tests/pandoc.rs)用三组输入分别核对关闭扩展时的普通续行、关闭和开启扩展时的两项罗马数字列表。
- [侧栏移动](../packages/desktop/test/unit/specs/sidebar-move.spec.ts)在 Windows 上用真实目录联接检查源、目标、祖先和随目录移动的内部链接，并核对原件与目标。另有文件链接标志的模拟用例。原生文件符号链接单独实测，只有创建首个测试链接时遇到 Windows `EPERM` 才明确跳过。该机器缺少此权限，未调整系统策略。
- [Windows 保存路径](ARCHITECTURE.md#保存恢复与外部修改)只对合适大小的检查点尝试压缩。测试包含压缩失败、过大、截断、损坏、尾随数据、保存冲突与事件次数。[原生窗口用例](../packages/desktop/test/parity/muya.ts)校验最后一次输入、磁盘原件、恢复摘要和任务表格的四个单元格。[窗口关闭](../packages/desktop/test/e2e/session-recovery-single.spec.ts)中两份未命名草稿同时请求保存，第一份保存成功，第二份取消。检查第一份收到一次成功通知、磁盘文件及路径正确，第二份仍显示未保存且恢复正文完整。

### 修复版程序与验证

本机修复版单独放在 `dist/muya-rust-fixes-win-x64/`。保留原版及两个先前阶段的程序和配套资源。使用 Rust 1.100.1、Windows GNU x64 和 `wasm32-unknown-unknown`。应用依赖和锁文件未变。仅为 Muya 的浏览器测试补齐锁文件中已有的 `@axe-core/playwright`、`axe-core` 4.14.0、`intl-segmenter-polyfill` 0.4.4 和 `fast-text-encoding` 1.0.6。复用本机 Edge 和 Playwright 1.64.1，未下载浏览器或执行安装脚本。用 7-Zip 分别校验便携包和当前用户安装包，独立解压后逐项核对 203 个应用文件。安装程序另含自身插件和卸载程序。本次未签名，未执行安装或改动文件关联。

另留一份可直接运行的试用目录 `dist/muya-rust-preview-win-x64/`。逐一核对交付时的 203 个文件，内容与解压后的便携版相同。用试用版的 `--version` 和 `--help` 验证版本和命令行说明，此路径不加载用户资料。WebView2 版本为 `159.0.4402.78`。真实启动时，同一版本的多份副本可能共享 Tauri 资料。

| 对象                    |       字节 | SHA-256                                                            |
| ----------------------- | ---------: | ------------------------------------------------------------------ |
| `mdre.exe`              | 20,708,864 | `7ba5aa9cab2f86c5ea24d746d98bb0c0dc86531de7fed27e2283d9dc85036080` |
| 嵌入的 `muya_text.wasm` |     89,317 | `5b6947942c4326b147b9584feb912f402041491e1997f79fca492e700fceb4d6` |
| x64 便携 ZIP            | 88,694,808 | `0fdd736fa7e81c38ef61ad9d6a49f81fe41803c9cbd43d06e947d2bde0e7c6b8` |
| x64 NSIS 安装包         | 71,191,358 | `f024d32be58e81db378e58bb1eeec895e6e2a2dab7bbf286e16dc11801934b44` |

各套件覆盖重叠，分别计数。使用隔离测试资料和文档副本，不读取个人草稿或写入系统剪贴板。

| 检查             | 结果                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rust             | Muya 25 项、桌面 79 项通过，含显式运行的词典及 Pandoc 检查。格式和 Clippy 通过。发布及调试页面各嵌入同一份模块一次，模块没有外部导入。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Muya             | 完整解析器、启用模块两轮各 5,210 项通过。编译模块专项 3,057 项，常规规范与往返 1,347 项，实时行内 1,011 项通过。未改已知失败清单。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 样式与库构建     | Stylelint 原有 7 个错误、6 条警告已清零。与 `9fd0558` 对照两个语法样式表的 1,219 个选择器属性及同优先级声明的覆盖顺序，另核对时序图字体。Edge 的 8 组样本共 1,680 个元素，几何、计算样式和截图字节一致。独立库的 ES、UMD 和 CommonJS 构建及声明生成通过。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 仓库文档         | 对 54 份 Markdown 分别按默认、开启及关闭扩展复查。修复前后首遍状态和导出相同，启用与停用模块结果相同。两次导出稳定。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 静态检查         | 桌面 Vue、Muya 源码、实时行内用例和浏览器测试的类型检查通过。Muya 未发现循环依赖。Muya ESLint 通过，根目录 ESLint 0 错误、126 条警告，均在未改动的行。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 桌面单测         | 1,764 项通过、38 项跳过。含[大纲更新](../packages/desktop/test/unit/specs/editor-store-anchor.spec.ts)、[恢复宽度](../packages/desktop/test/unit/specs/window-recovery-outline.spec.ts)、[保存传输](../packages/desktop/test/unit/specs/windows-transport.spec.ts)和[实际 Pandoc 导出](../packages/desktop/test/unit/specs/pandoc-reader.spec.ts)。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 编辑器浏览器测试 | 在本机 Edge 加载本次 WebAssembly。完整运行 148 个测试文件，另从 8 个涉及系统剪贴板的文件选取不接触真实剪贴板的用例。共 754 项通过、6 项 macOS 专属用例跳过。另有 34 项在内存剪贴板下通过。按文件、行号和标题与 `--list` 核对，162 个文件中的 794 条记录无重复和遗漏。包括[搜索时隐藏标记与换行高亮](../packages/muya/e2e/tests/editing/search-replace.spec.ts)、[分词兼容](../packages/muya/e2e/tests/editing/segmenter.spec.ts)和[无障碍扫描](../packages/muya/e2e/tests/a11y/host-scan.spec.ts)。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Tauri 调试程序   | 从 155 个文件的 753 项桌面用例中，选取 112 个文件的 526 项。524 项通过、2 项跳过。按文件、行列和完整标题逐条比对，无重复或遗漏。[旧表格用例](../packages/desktop/test/e2e/paragraph-blocks.spec.ts)预期弹窗一打开就能按回车提交，原有跳过保留。Tab 移到确认按钮再按回车的实际路径通过。另一个跳过项为 [macOS 行内代码快捷键](../packages/desktop/test/e2e/host-keybindings.spec.ts)的专属用例。覆盖[带草稿关窗](../packages/desktop/test/e2e/issue-5596-unsaved-close.spec.ts)、[关闭途中收到输入](../packages/desktop/test/e2e/close-tabs-view-regressions.spec.ts)、[多窗口恢复](../packages/desktop/test/e2e/session-recovery-multi.spec.ts)及[标签操作](../packages/desktop/test/e2e/tabs.spec.ts)。另含[只读启动](../packages/desktop/test/e2e/cli-read-only.spec.ts)、[启动及恢复视图](../packages/desktop/test/e2e/startup-review-regressions.spec.ts)、[表格上下文菜单](../packages/desktop/test/e2e/editor-context-commands.spec.ts)与[键盘和无障碍名称](../packages/desktop/test/e2e/issue-4997-icon-button-names.spec.ts)。 |

- **桌面补测**　原有 98 个文件的 461 项中，460 项通过，1 项跳过。补测 14 个文件的 65 项，64 项通过，1 项跳过。覆盖[界面语言](../packages/desktop/test/e2e/i18n-shell.spec.ts)、[段落菜单勾选](../packages/desktop/test/e2e/parity-pg1-menu-state.spec.ts)、[偏好设置与重开](../packages/desktop/test/e2e/preferences-window.spec.ts)、自定义快捷键、[文件及正文搜索](../packages/desktop/test/e2e/ripgrep-search.spec.ts)等。[PDF 导出](../packages/desktop/test/e2e/export-pdf.spec.ts)在隔离目录实际生成文件，并验证取消时没有新文件和成功事件。另核对[时序图箭头引用](../packages/desktop/test/e2e/issue-2423-sequence-arrows.spec.ts)及[导出容器不改变页面尺寸](../packages/desktop/test/e2e/issue-5541-export-render-container.spec.ts)。
- **执行与日志**　正式计数取同一桌面参数下完整结束的组，每组一个 Playwright 工作进程。双进程试跑多次触发前台保护，未计入结果。修正测试命令中 PowerShell 对单文件数组的展开后，重新按实际清单核对。测试日志没有图片 404、Element Plus 插槽弃用或 `ResizeObserver` 循环错误。保留 3 条刷新时旧通道回调警告、9 条故意触发的恢复失败和 1 条主动抛出的渲染错误。
- **发布程序**　解压出的便携程序分别检查正常加载、拒绝加载、编辑中模块异常三种模式，再与未接入 WebAssembly 和第一阶段的 Tauri 做公共场景对照。核对实际模块调用、表格、脚注、提示块中的有序列表、用制表符缩进的子列表及同级正文、代码高亮、选区、源码及正文切换、撤销重做、立即保存和重开。[相邻列表](../packages/desktop/test/parity/muya.ts)用同一文档核对八个列表项中的两个嵌套项、子项间空行、空项和不同序号分隔符，编辑嵌套项后检查历史、层级、位置及重开文件。新增异常输入仅在修复版运行。
- **隔离回归**　另用 [editing.ts](../packages/desktop/test/parity/editing.ts)、[clipboard.ts](../packages/desktop/test/parity/clipboard.ts) 和 [migration.ts](../packages/desktop/test/parity/migration.ts) 检查跨段编辑、合成输入、图片粘贴、重载、资料发现、草稿恢复与独立写入。旧资料副本未变。真实输入法候选、跨应用粘贴、安装升级与多屏环境仍需[独立验证](#已知问题与测试边界)。

### 修复版页面对照

使用[页面采集](../packages/desktop/test/parity/capture.ts)在浅色和 Dracula 下分别采集 21 个状态，覆盖激活与失焦、正文和源码、调整窗口和还原、大纲、标签、命令、阅读、专注、打字机模式及偏好页面。桌面保持 150%。在精确 100% 和 150% 下，修复前后 Tauri 的 84 对页面布局、焦点和选区采样一致，整窗 PNG 全部逐字节相同。与原 Electron 对照，82 对采样一致，150% 下首次切入源码的两对相差约 3 个 CSS 像素，84 对均有像素差异。

在两种宿主上另做 100% 的调试协议模拟。下表分列精确 100%、桌面 150% 及模拟 100% 的结果，每组 42 对。离线对照页保留三种采集条件下的原图和逐像素差异，共 378 对。

#### 页面与操作

- **精确 100%**　仅给隔离测试进程指定 `--force-device-scale-factor=1`。加入 `MDRE_PARITY_EXACT_SCALE` 选项时，用独立脚本与[仓库脚本](../packages/desktop/test/parity/capture.ts)各采集 168 张图，四种运行条件下像素、布局、焦点、选区和源码记录一致。最终构建在三种显示条件下按主题各启动两次，复用同一桌面配置下原 Electron 和修复前 Tauri 的基准图。
- **模拟 100%**　在 150% 桌面用调试协议指定像素比 1，实际读数为 `1.0000000298023224`。修复前后 42 对布局采样相同，31 对截图逐字节相同，差异合计 4,264 个像素。其中偏好页共 4,072 个，单通道最多相差 6 个色阶。修复版重复采集有 3,414 个像素不同，与前述差异在同一页面、同一位置的有 1,417 个。未扣除同一程序的波动。
- **与原 Electron 的像素差异**　两档精确比例合计比较 105,362,400 个像素。其中 702,865 个不同（0.667%），有 426,164 个位于偏好设置窗口。取两侧 RGBA 分量差的最大值，共 268,536 个像素超过 16 级。在这些位置分别检查两张图中以该点为中心的 3 × 3 区域，没有两侧各自均为纯色的情况。该检查用来定位文字和控件边缘的差异。所有差异均计入下表。
- **源码初始高度**　原 Electron 在 150% 和模拟 100% 下各有 2 对采样差异。4 对均涉及首次切换源码时 `.CodeMirror`、滚动容器、占位元素和行号栏的高度。20 行文字的实际行高、焦点、选区和内容相同。另在浅色主题下用原版、第二阶段和修复版按以上两种条件各启动一次，每版共两次。每次检查初次进入、等待字体就绪后 950 毫秒、调用一次 `refresh()`、缩到 740 像素宽、恢复到 1120 像素宽五个状态。初次显示和等待后，原版缓存 459，实际行区高度取整为 456。刷新后，三版均为 456，窄窗口均为 478，复原后均为 456。三版的刷新、缩窄和复原记录逐字段相同。`f56d956` 已在[源码模式](../packages/desktop/src/renderer/src/components/editorWithTabs/sourceCode.vue)为晚到的字体增加重测，两版 Tauri 在首次打开时就是 456。精确 100% 时原版也为 456。
- **命令面板**　在搜索框获得焦点前松开 `Ctrl+Shift+P`，首项尚未选中，稍晚松开时首项会选中。首轮浅色主题中这两种画面相差 15,524 个像素，均可用对应操作重现。新测试保留刚打开时的状态，记录 `keyup` 目标。在首轮 150% 和模拟 100% 下共 16 次均未选中。再按方向键选中第一项，将鼠标移至第二项后移出，检查焦点、悬停和选中项。下表使用首项已选中、指针在菜单外的画面。初始、选中与悬停三组画面共 24 对，19 对逐字节相同。另在修复前和便携包上检查立即松开、按住 100 或 500 毫秒后松开时的 24 个交互状态，行为相同。

#### 窗口尺寸与显示比例

- **真实窗口**　[窗口对照](../packages/desktop/test/parity/frames.ts)在同一台机器上比较原 Electron 和修复版。100% 桌面下，最初的 Tauri 自定义标题栏窗口内容区为 1200 × 801，外框为 1216 × 809，纵坐标 295。修正首次尺寸计算后的候选程序（`15c9f7cd8c0f73013ae0182518c0f5d75ff2ca748b2b061e2a24e5e16957fd2a`）实测 1200 × 800、1216 × 808、296，与原版一致。原生标题栏内容区为 1184 × 735。旧版的 801 像素内容区按已保存尺寸恢复。
- **分数缩放**　连接远程桌面后，系统缩放从 100% 切换到 150%。这是测试环境的变化。切换前后采集的表格及脚注坐标无法直接对比。脚本现记录每次启动的缩放并复查。保持 150% 后，五种模式的正文、表格、选区与布局对照通过。另测首次打开窗口时，发现仅修正整数缩放的候选版自定义标题栏内容区为 1200 × 800，而原版是 1200 × 802。原生标题栏下，两版初次外框宽 1801 个物理像素，保存的逻辑宽同为 1201。重启后两版都变为 1802 个物理像素，网页内容宽度从 1186 变为 1187。桌面算法和[像素换算检查](../packages/desktop/src-tauri/src/windows/pixels.rs)覆盖 100%、125%、150%、175% 及 200% 的坐标往返。
- **修复版复测**　150% 桌面下，自定义标题栏的首次外框为 1821 × 1213 个物理像素，左上角为 `(369, 83)`，网页内容区为 1200 × 802 个 CSS 像素。原生标题栏外框为 1801 × 1200，左上角为 `(380, 84)`，网页内容区为 1186 × 737。与原 Electron 逐项一致。两种标题栏各 12 种状态均通过，包括调整大小、最大化、最小化后以两种方式恢复、全屏和换主题。将外框调整为 901 × 605 个逻辑像素，再分别重启两次，物理坐标、宽高及页面布局均保持一致。用修复前与修复版分别建立新资料，另做 12 次启动，其中 8 次从会话恢复，核对实际外框、内容区、关闭后的 `session.lastWindow.geometry` 和文档摘要。
- **缩放通知**　另在隔离窗口按 100%、150%、100%、150%、100% 切换两轮。第一轮只切网页模拟比例并滚动，第二轮核对整窗 PNG。每轮都与同时改变视口宽度的操作对照。固定宽度且仅用调试协议切换比例时，浏览器没有发出窗口大小和媒体查询变更事件，回到 100% 后仍用原有滚动方式。改变宽度时，优化随比例启停。两种操作在相同宽度下的 201 个正文元素、焦点、选区和 20 张窗口图按状态对齐后相同。没有改动系统显示设置，未验证实际远程连接的所有事件顺序。

#### 专项绘制

- **缩放精度**　150% 的桌面模拟 100% 时，浏览器用单精度数表示相对缩放，实际 `devicePixelRatio` 为 `1.0000000298023224`，同时匹配 `1dppx`。按原有绘制条件，浅色表格首屏有 682 个像素不同，其中 680 个相差一个色阶，2 个相差两个色阶。分别检查浅色与 Dracula，保留表格布局隔离、停用不透明滚动层后画面一致。仅停用表格布局隔离仍有差异。现按脚本读到的精确像素比决定是否使用滚动层，普通页面采集和编辑测试按原生比例复算模拟值，并在[同一调试连接](../packages/desktop/test/parity/capture.ts)上设置视口与截图，逐次核对比例和 PNG 尺寸。
- **按精确比例绘制**　在 150% 桌面上只调视口时，首轮 33 个行内代码主题中有 9 对不一致。中断记录保留。另选 6 个主题，用修复前的程序采一次、修复版独立采两次，逐主题各取三张整窗图。该方法的 54 张图中有 1 张与同一窗口后两张相差 37 个像素，最大相差一个色阶。仅给独立的绘制测试进程设置 `--force-device-scale-factor=1` 后，浏览器返回精确的 `1`，普通文档的滚动层实际启用。再采 54 张，同主题的 9 张整窗图逐字节相同。表格和主题测试改为分别指定 `1` 和 `1.5`，启动时检查实际像素比。系统、程序默认启动参数及测速条件均未修改。
- **内置主题**　[主题对照](../packages/desktop/test/parity/themePaint.ts)分别启动第二阶段和修复版，使用同一份测试文件及各自独立的资料目录。对照前等待标题栏和复选框的过渡结束。33 个内置主题、两档缩放、三类文档共 198 对，覆盖中英文、阿拉伯文、表情、行内代码、任务列表、引用与表格。文字、选区和 13,134 对元素坐标相同。首轮 197 对整窗截图逐字节相同，浅色主题在 100% 下的任务列表有 4 个像素不同，均位于第一个复选框的勾形边缘，单通道最多相差 16 个色阶。该组未通过首轮的逐字节断言。修复前同一程序另一次独立采集的整窗图与本次修复版相同。 使用同一脚本、同一测试文件和新的独立资料目录，重跑 100% 任务列表的全部 33 个主题，33 对均通过。修复版两轮的 33 张图均相同，修复前的程序两轮只有这 4 个像素不同。
- **表格**　[同窗对照](../packages/desktop/test/parity/tablePaint.ts)在两种主题、两档缩放下检查首屏、滚动、窄窗口、单字选择和跨六格拖选。20 个场景各比较 4,730 个元素的位置、尺寸以及滚动与选择结果。正式规则、还原上一版规则和关闭原有表格隔离三种状态的首帧分别相同，连拍图也分别相同。另用独立解码器按行核对 120 次编辑区裁剪，129,236,640 个像素与对应的整窗原图一致。还检查了打印、自定义样式、半透明滚动条、行内代码及撤销重做。
- **原生菜单**　[主题回归](../packages/desktop/test/parity/appearance.ts)覆盖两版的编辑器和偏好窗口。原生菜单的辅助功能默认操作曾触发前台保护。两级菜单的[测试脚本](../packages/desktop/test/parity/menu.ps1)继续核对辅助功能名称、启用状态和层级，并在每次操作前检查所属进程、窗口可见性和前台句柄。按键仅投递到该测试窗口，确认目标项高亮后才按回车。双向切换“跟随系统外观”，检查画面和偏好文件，未更改系统主题。

#### 复现截图差异

- **截图方法**　局部截图会重新绘制工具栏阴影。23 轮对照的整窗截图相同，46 张局部图中 45 张与对应区域相差 427 个像素。改为整窗截图后按原尺寸裁剪。单字选择先确认切换绘制规则时选区与布局不变，再在每个模式中重新点击单元格并按 `Shift+ArrowRight`，让工具栏从显示起就使用相应规则。对已经显示的工具栏直接切换表格分组，曾有 72 个阴影像素变化，正式规则与上一版相同。
- **首帧与连拍**　模拟 100% 时，标题栏末尾一列有 11 个像素波动。按两种路径各重复两次，84 张整窗图中三种规则在同一采集顺序的结果一致。固定末三级目录后仍有 15 个边缘像素波动，再采 144 张只得到这两种画面。等待 1.7 秒后的 12 组均能复现首帧与连拍差别，但随后一次全套复测的首帧仍不稳定。绘制测试改用精确像素比，保留首帧和连拍图分别对照。没有修改产品标题栏、遮罩差异或放宽阈值。

#### 逐组结果

| 对照                 |      缩放 | 布局、焦点和选区一致 | PNG 字节相同 | 不同像素 |
| -------------------- | --------: | -------------------: | -----------: | -------: |
| 修复前 → 修复版      | 精确 100% |              42 / 42 |      42 / 42 |        0 |
| 修复前 → 修复版      |      150% |              42 / 42 |      42 / 42 |        0 |
| 修复前 → 修复版      | 模拟 100% |              42 / 42 |      31 / 42 |    4,264 |
| 修复版重复采集       | 精确 100% |              42 / 42 |      42 / 42 |        0 |
| 修复版重复采集       |      150% |              42 / 42 |      42 / 42 |        0 |
| 修复版重复采集       | 模拟 100% |              42 / 42 |      33 / 42 |    3,414 |
| 原 Electron → 修复版 | 精确 100% |              42 / 42 |       0 / 42 |  358,030 |
| 原 Electron → 修复版 |      150% |              40 / 42 |       0 / 42 |  344,835 |
| 原 Electron → 修复版 | 模拟 100% |              40 / 42 |       0 / 42 |  433,908 |

### 修复前后同宿主测量

使用 [muyaBench.ts](../packages/desktop/test/parity/muyaBench.ts) 在同一 WebView2 上交替运行第二阶段与修复版各 10 轮。每轮换新资料，四种文档按表中顺序打开，每次只替换中间一个段落来构造列表续行。记录各自原始视口后，将两版测量视口固定为 1200 × 800，在 150% 桌面模拟 100%（实测像素比 `1.0000000298023224`）。真实窗口初始尺寸另用 [frames.ts](../packages/desktop/test/parity/frames.ts) 比较。每种千段样本输入 27 个字符，万段样本输入 12 个字符。两版合计打开并保存 80 份文档，逐字输入 1,560 次。正文、未保存状态和回读检查通过，同类样本的磁盘文件摘要全部相同。

每格为第二阶段 → 修复版，单位毫秒。插入指自动化输入调用，完整输入还包括字体就绪与两个帧回调。保存从按下 `Ctrl+S` 计至未保存标记消失。中位数在偶数样本时取中间两项平均，P95 取有序序列第 `ceil(0.95 × n)` 项。未剔除停顿。

| 场景       |      打开中位数 |      插入 P95 | 完整输入中位数 |  完整输入 P95 |    保存中位数 | 完整输入超过 150 ms 的次数 |
| ---------- | --------------: | ------------: | -------------: | ------------: | ------------: | -------------------------: |
| 千段正文   | 118.63 → 121.43 | 19.09 → 16.38 |  20.96 → 20.95 | 34.81 → 32.91 | 35.32 → 35.19 |                      2 → 0 |
| 万段正文   | 783.40 → 774.35 | 31.22 → 29.51 |  47.91 → 46.66 | 56.60 → 55.86 | 47.95 → 49.61 |                      1 → 0 |
| 千段含续行 | 241.17 → 195.44 |  11.09 → 8.43 |  20.94 → 20.89 | 29.09 → 27.95 | 35.05 → 35.51 |                      3 → 1 |
| 万段含续行 | 743.54 → 739.82 | 32.14 → 29.44 |  48.54 → 47.54 | 56.78 → 56.39 | 52.06 → 51.29 |                      2 → 1 |

- **输入**　逐轮比较各文档的插入耗时中位数，40 对中有 37 对下降。按表中顺序，完整输入中位数分别有 5、7、8、7 轮下降。完整输入超过 150 毫秒的次数合计从 8 次变为 2 次。插入调用包含自动化往返，不能把全部时间归入编辑器函数。
- **保存**　按表中顺序，保存时间分别有 6、2、3、6 轮下降。额外在第二阶段和调整绘制前的修复候选版各运行 32 次和 64 次保存跟踪。万段正文从调用检查点到收到回执的中位数为 22.50 → 19.80，万段含续行为 20.40 → 19.05。正式保存调用的中位数分别为 16.65 → 17.10 和 16.75 → 16.75。跟踪数据仅用于分段定位，未混入上表。

#### 交换文档顺序复查保存

上表中的万段含续行文档总在最后保存。另对两版各做 12 轮带事件跟踪的对照。每轮打开四份文档。两轮一换，把普通和含续行两组对调，组内保持先千段、再万段，两版每轮交换先后。每种万段样本分别在第二位及第四位保存各 6 次。逐份检查保存前后的未保存标志和回读内容，96 份文件在同类样本间的摘要一致。修复版的 24 次万段保存发送了 26,115–26,361 字节的 gzip 检查点。

每格为第二阶段 → 修复版的中位数，单位毫秒。完整时间从发送 `Ctrl+S` 开始，到测试程序确认未保存标记消失为止。“命令前”指页面收到 Ctrl 到调用 `FILE_SAVE` 的时间。“命令内”从调用到页面移除标记，包含检查点、保存请求及其他工作。其余等待包含按键到达和结果被观察到的时间。分项中位数不能相加。

| 场景       | 顺序 |      完整时间 |      命令前 |    检查点往返 |  保存请求往返 |        命令内 |    其余等待 | 完整时间缩短 | 命令内缩短 |
| ---------- | ---: | ------------: | ----------: | ------------: | ------------: | ------------: | ----------: | -----------: | ---------: |
| 万段正文   |    2 | 45.75 → 48.82 | 1.55 → 1.30 | 18.05 → 21.90 | 16.85 → 17.15 | 38.30 → 41.00 | 5.42 → 6.17 |        2 / 6 |      2 / 6 |
| 万段正文   |    4 | 52.88 → 49.42 | 1.60 → 1.45 | 24.10 → 22.15 | 17.00 → 18.80 | 43.60 → 42.80 | 7.24 → 5.12 |        4 / 6 |      3 / 6 |
| 万段含续行 |    2 | 51.20 → 48.51 | 1.50 → 1.45 | 22.35 → 22.20 | 16.55 → 17.05 | 41.80 → 41.85 | 6.63 → 4.46 |        4 / 6 |      4 / 6 |
| 万段含续行 |    4 | 52.64 → 46.16 | 1.40 → 1.45 | 24.35 → 17.25 | 16.60 → 19.00 | 43.80 → 38.50 | 7.03 → 6.13 |        4 / 6 |      5 / 6 |

按同轮、同文档配对，24 对万段样本中有 14 对完整时间缩短，14 对命令内耗时缩短。此处单独报告探针结果，不并入上方十轮测量。

#### 万段文档插入不同列表

单独运行 [`muyaBench.ts`](../packages/desktop/test/parity/muyaBench.ts) 的 `lists` 组，共 8 轮。与上表使用相同的两版程序和视口。每轮每版打开四份万段文档，替换第 5,001 段，每两轮轮换第一份文档。打开时间从发送打开命令到段落数达到预期并等待两帧。每份在首段逐字输入 12 次，再按 `Ctrl+S`。核对 64 份测试文件、768 次输入，保存字节在同类样本间相同。制表符分隔行按原有规则写成空行。

每格为第二阶段 → 修复版，单位毫秒。打开和保存取中位数，完整输入按同类样本的所有输入合并计算 P95。缩短次数按同轮同文档配对。空项、子项分段和相邻列表可直接使用 Rust 块索引。含制表符分隔行的样本走完整解析器。

| 列表     |              打开 | 打开缩短 |  完整输入 P95 |          保存 | 保存缩短 |
| -------- | ----------------: | -------: | ------------: | ------------: | -------: |
| 空项     | 1,905.20 → 860.08 |    8 / 8 | 63.03 → 61.86 | 49.91 → 46.81 |    7 / 8 |
| 子项分段 | 1,863.00 → 805.10 |    8 / 8 | 97.96 → 61.17 | 50.47 → 47.46 |    6 / 8 |
| 制表符   | 2,177.74 → 849.54 |    8 / 8 | 69.21 → 59.97 | 48.74 → 47.60 |    3 / 8 |
| 相邻列表 | 2,011.49 → 811.12 |    8 / 8 | 62.86 → 56.06 | 51.24 → 49.48 |    7 / 8 |

### 修复前后的独立滚动

使用 [scroll.ts](../packages/desktop/test/parity/scroll.ts) 的 `--tauri-baseline` 模式，第二阶段和修复版交替启动，各取 10 轮完整数据。两版均用 WebView2，在 1200 × 802 视口、150% 缩放、144 Hz 下打开同一份 55 张表格的文档。向下再向上各滚动 600 步，每步 100 个 CSS 像素。每轮逐步核对位置，核查了两份程序摘要。时间单位为毫秒，长帧按严格大于 `2000 / 144` 毫秒计算。

| 版本     | 帧间隔数 | 中位数 |   P95 |   P99 | 长帧次数及占比 | 超过 50 ms | 超过 100 ms |
| -------- | -------: | -----: | ----: | ----: | -------------: | ---------: | ----------: |
| 第二阶段 |   12,000 |   7.00 | 13.80 | 14.30 |   595 / 4.958% |         17 |          17 |
| 修复版   |   12,000 |   7.00 | 13.80 | 14.30 |   600 / 5.000% |         17 |          17 |

相比第二阶段，长帧占比增加 0.042 个百分点。十轮配对中，5 轮减少，0 轮持平，5 轮增加。此处比较代码版本，[综合对照](#修复版与原版综合对照)另用原 Electron 作为基线。

### 修复版与原版综合对照

Windows x64 同机交替运行原 Electron 与修复版 Tauri，各 10 轮。原版可执行程序为 249,918,976 字节，SHA-256 为 `51e0ba861728c9184d52fefcffcaf3f4b02e8ef2b86871bf460f924ff4a8e0eb`。显示器 2560 × 1440、144 Hz。按[性能验收方法](#性能验收方法)统计，时间单位为毫秒。使用[综合测试](../packages/desktop/test/parity/bench.ts)、[可见搜索](../packages/desktop/test/parity/search.ts)和[独立滚动](../packages/desktop/test/parity/scroll.ts)。变化按修复版相对 Electron 的增减列出，百分点用原始数据计算。

| 指标                  | 每版样本 | Electron | 修复版 Tauri |            变化 |   目标 | 结果     |
| --------------------- | -------: | -------: | -----------: | --------------: | -----: | -------- |
| 新资料启动            |       10 | 1,527.73 |     1,268.61 |         -16.96% | 降 15% | 达到     |
| 重复启动              |       10 | 1,469.71 |     1,242.15 |         -15.48% | 降 15% | 达到     |
| 合并启动              |       20 | 1,505.19 |     1,246.21 |         -17.21% | 降 15% | 达到     |
| 空闲私有工作集（MiB） |       20 |   192.29 |       120.09 |         -37.54% | 降 20% | 达到     |
| 打开千段              |       10 |   421.50 |        98.58 |         -76.61% | 降 15% | 达到     |
| 打开万段              |       10 | 5,617.01 |       726.63 |         -87.06% | 降 15% | 达到     |
| 打开表格文档          |       10 | 2,600.75 |       923.84 |         -64.48% | 降 15% | 达到     |
| 切回普通文档          |      100 |   170.56 |        96.51 |         -43.41% | 降 15% | 达到     |
| 切回表格文档          |      100 |   840.81 |       605.43 |         -27.99% | 降 15% | 达到     |
| 万段输入 P95          |      120 |   141.14 |        55.86 |         -60.42% | 降 20% | 达到     |
| 文件名搜索首批        |       50 |    57.10 |         9.90 |         -82.66% | 降 15% | 达到     |
| 正文搜索首批          |       50 |    56.95 |        10.20 |         -82.09% | 降 15% | 达到     |
| 快速打开可见          |       40 |   408.90 |       343.00 |         -16.12% | 降 15% | 达到     |
| 侧栏搜索可见          |       40 |   144.55 |        66.20 |         -54.20% | 降 15% | 达到     |
| 综合测试长帧占比      |       10 |   4.333% |       4.333% |  0.000 个百分点 | 不增加 | 达到     |
| 独立滚动长帧占比      |   12,000 |   3.717% |       4.883% | +1.167 个百分点 | 不增加 | 未达到   |
| 千段输入 P95          |      270 |    41.50 |        43.00 |          +3.60% |      — | 补充指标 |
| 千段输入中位数        |      270 |    27.99 |        20.93 |         -25.23% |      — | 补充指标 |
| 千段插入 P95          |      270 |    28.45 |        15.02 |         -47.22% |      — | 补充指标 |
| 万段插入 P95          |      120 |   110.88 |        29.20 |         -73.67% |      — | 补充指标 |
| 保存千段              |       10 |    71.52 |        44.96 |         -37.15% |      — | 补充指标 |
| 保存万段              |       10 |    88.38 |        60.06 |         -32.04% |      — | 补充指标 |
| 快速打开可见 P95      |       40 |   440.00 |       463.50 |          +5.34% |      — | 补充指标 |
| 侧栏搜索可见 P95      |       40 |   213.30 |       120.70 |         -43.41% |      — | 补充指标 |

- **输入**　千段正文逐字输入，分别保留插入调用与完整输入等待。对齐 270 次调用与返回后的等待，单独统计后半段的 P95 为 18.27 → 35.61。两版千段完整输入超过 50 毫秒的为 3 → 11 次，超过 150 毫秒的为 1 → 2 次。万段完整输入超过 150 毫秒的为 3 → 0 次。
- **滚动**　独立测试的视口为 1200 × 802，缩放 150%。每版 12,000 次实际滚动，位置及步长均通过检查。严格超过 `2000 / 144` 毫秒的间隔为 446 → 586 次。若按严格超过 13.9 毫秒统计则为 357 → 489 次。超过 50 毫秒的间隔为 18 → 20 次，其中超过 100 毫秒的为 18 → 20 次。
- **可见搜索**　每版在 1,000 个文件中分别验证快速打开与侧栏搜索。命中、无结果、达到上限和中途更换搜索词均断言数量，未改变原有输入等待。
- **中断与续测**　正式测速时只运行一组前台测试。使用临时脚本在两个程序都关闭后记录完整的配对轮次，保留每轮原始测量目录。程序、脚本摘要、参数或显示条件不一致时不接续。原 Electron 与修复版的独立滚动在第 8 轮发生缩放切换，保留此前 7 轮数据。显示恢复后重新开始第 8 轮，未合并被中断的半轮。两份 Tauri 的滚动对照也在第二轮结束后暂停，从第三轮恢复。交换保存顺序的 12 轮测试完成前 6 轮后遇到一次同样的缩放变化。恢复时保留前 6 轮，继续完成后 6 轮。以上纳入结果的记录都与原始文件逐条核对。
- **统计复查**　综合测量每轮各有 120 个间隔，每版累计 1,200 个间隔，均有 52 个超过 `2000 / 144` 毫秒。原先对每轮百分比做浮点累加，结果相差约 `8.88 × 10⁻¹⁶` 个百分点。[汇总脚本](../packages/desktop/test/parity/results.ts)现从原始间隔逐轮计数，核对各轮记录的百分比后，用总次数除以总间隔数。各轮长度相同，这与按轮取平均等价。用同一份原始记录比对新旧脚本，修正后两版的长帧占比差值为零，36 项非占比指标的汇总结果不变。另构造增加一个长帧、减少一个、完全相同及刚好达到阈值的对照，逐项核对变化方向。修改已记录的百分比或移除一个间隔都会触发校验错误。没有调整阈值或剔除样本。
- **滚动分布**　综合测试每版 1,200 个间隔，长帧数为 52 → 52，超过 100 毫秒为 3 → 2。独立滚动每版 12,000 个间隔，中位数为 7 → 7 毫秒，P95 为 13.6 → 13.8，P99 为 14.3 → 14.3。其中严格超过两个刷新周期且不超过 20 毫秒的间隔有 417 → 553 个，超过 20 毫秒的有 29 → 33 个。按全部间隔的总耗时折算，帧回调频率为 133 → 130.82 次/秒。此数值仅用于说明分布，仍按原阈值判定。

与原 Electron 各十轮对照，16 项性能目标达到 15 项。合并启动中位数降低 17.21%，空闲私有工作集降低 37.54%，万段打开中位数降低 87.06%，万段完整输入 P95 降低 60.42%。未达目标的有独立滚动长帧占比（+1.167 个百分点）。在同一 WebView2 上，修复前后千段与万段正文的完整输入 P95 分别为 34.81 → 32.91 和 56.60 → 55.86 毫秒。万段正文与含续行样本的保存中位数分别为 47.95 → 49.61 和 52.06 → 51.29 毫秒。

#### 保持静止与实际滚动

另在同一台机器上用原 Electron 和修复版 Tauri 各测四轮。固定 1200 × 802 视口、150% 和 144 Hz。每轮打开相同的 55 张表格，分别在静止和滚动时读取 1,200 个帧间隔。两种状态使用相同的计时和位置读取，静止时不写 `scrollTop`，滚动时每步移动 100 个 CSS 像素并回到起点。两轮后交换每轮的起始状态。所有位置及终点均核对。

每行 4,800 个间隔。按 `requestAnimationFrame` 提供的时间戳计算帧间隔，同时以 `performance.now()` 记录两次回调实际到达的间隔。长帧沿用严格超过两个刷新周期的判定。回调延迟为读取计时器的时刻与该帧时间戳之差。时间单位为毫秒。

| 版本        | 场景 | 帧间隔 P95 | 长帧次数 | 超过 50 ms | 到达间隔 P95 | 回调延迟 P95 |
| ----------- | ---- | ---------: | -------: | ---------: | -----------: | -----------: |
| 原 Electron | 静止 |       7.50 |      111 |          6 |         8.00 |         1.50 |
| 修复版      | 静止 |       7.60 |      117 |          6 |         8.20 |         1.60 |
| 原 Electron | 滚动 |      13.70 |      189 |          8 |        13.40 |         1.40 |
| 修复版      | 滚动 |      13.80 |      239 |          7 |        13.80 |         0.90 |

### 屏幕绘制与输入对照

此前文档与保存逻辑修复后，千段样本仍有首次输入等待。用这份尚未调整绘制的 Windows 候选程序（`e459f2ea75527d9bf1fde70400e0b6520ae99413a49b3c3b84c4d8fce6bfe885`）做以下诊断。所有改动只应用于单独的临时窗口。下文[同宿主测量](#修复前后同宿主测量)和[原版综合对照](#修复版与原版综合对照)使用正式交付程序。

同机用 Windows 的 `MonitorFromWindow` 和 `EnumDisplaySettingsW` 核对六个实际测试窗口，均在 2560 × 1440、144 Hz 主屏上，设备像素比为 1。对原 Electron 和这份候选版各开 3 个空白窗口，保持静止，每次等待 1,200 次 `requestAnimationFrame`。每版 3,600 个间隔，中位数均为 7.00 毫秒。超过 100 毫秒的间隔分别有 6、5 次，范围为 131.7–146.1 毫秒。五个窗口各出现两次，彼此相距 4,993–5,014 毫秒。未改系统显示设置，未从滚动和输入结果中扣除这些间隔。

用同一份千段样本和三个新建的测试资料目录，分别在首次启动与两次重启后输入。首轮前四个字里最慢的一次分别耗时 101、97、85 毫秒，均有持续 63–73 毫秒的 Dawn 任务。六次重启后的对应峰值为 29–36 毫秒，没有再次出现超过 20 毫秒的同类任务。三轮各 81 次完整输入，P95 分别为 41.49、35.15、29.05 毫秒。第二轮仍有一次等待 159.70 毫秒。九次保存的内容相同。

- 使用 [scroll.ts](../packages/desktop/test/parity/scroll.ts) 的同一份含 55 个表格的文档，每轮滚动 1,200 步。两批各 4 和 6 轮，原样与单独隔离顶层表格布局分别有 601 和 523 个长帧，比例为 5.008% 和 4.358%。另一次 4 轮对照中，原样、仅使用主题底色、使用主题底色并提示独立滚动的长帧数分别为 239、233 和 200，每组 4,800 步。最后一项会改变部分缩放下的外观，未直接采用该实验配置。
- 单独提示滚动会改变文字抗锯齿效果，浅色表格首屏有 62,190 个像素变化。沿用原主题的底色后文字一致，但文字选区的工具栏阴影仍有 459 个像素变化。局部截图原来会重置另一会话模拟的缩放。改为同一会话采集并检查尺寸后，150% 下的浅色首屏有 98,864 个像素变化，100% 下混合文档的列表标记及部分主题的滚动条也有差异。将新增规则限制在[适用的场景](ARCHITECTURE.md#windows-编辑区绘制)后，用正式程序[复核表格与选区](../packages/desktop/test/parity/tablePaint.ts)。

### 初次输入与绘制后端

另用第二阶段和调整绘制前的候选程序各跑 3 轮线程跟踪。每轮千段文档把同一短语连续输入 3 遍，万段输入 5 遍。每版 423 次输入，保存摘要一致。以下数字用于定位，不计入性能验收表。

- 六轮的千段文档在第 2 或第 3 个字符均有一次 83–100 毫秒等待。插入调用占 9–12 毫秒。该区间与 `CrGpuMain` 上约 76–78 毫秒的调度任务及约 63–65 毫秒的 `DawnPlatformImpl::RunWorkerTask` 重叠。并行任务不能相加。
- 第一遍的第 13 个字符是表情。六轮均有约 12–13 毫秒的 `InlineNode::ShapeTextIncludingFirstLine` 和约 36–39 毫秒的 `GPUTask`。这段等待有时落到下一个字。随后两遍没有再次出现相同的任务组合。
- 两版均有两次完整输入超过 150 毫秒。候选程序的两次从 `beforeinput` 到第二次帧回调分别为 18.62 和 39.52 毫秒，自动化端却等了 163.55 和 179.42 毫秒才返回。附近都有 `GpuVSyncThread` 上约 139–146 毫秒的任务。这些现象只说明时间重叠，不能用自动化端耗时直接推断画面停顿时长或显卡故障。

单独用同一批样本比较三种 WebView2 配置和原 Electron，每种 3 轮、423 次输入。每轮首次输入千段文档的 27 个字符，原 Electron、默认 WebView2、临时改用原版绘制后端的 WebView2、关闭硬件加速的 WebView2，完整输入 P95 分别为 41.68、43.10、28.62、24.59 毫秒。四组文件摘要一致。该组带线程跟踪，不能替代十轮综合对照。

- 本机原 Electron 使用 `GaneshGL`，默认 WebView2 使用 `GraphiteDawnD3D11`。在临时测试进程中切换后端后，未再观察到首次输入时耗时超过 20 毫秒的 Dawn 任务，仍有其他长间隔。关闭硬件加速的对照也有超过 150 毫秒的输入。按[微软的 WebView2 浏览器标志说明](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/webview-features-flags)，这些开关不适合用于正式版。本次未修改用户的硬件加速设置，也没有在正式版中强制切换后端。
- 额外诊断首次通过自动化向 Electron 发送 `Ctrl+S` 时没有完成保存，该次采集未完成。改用与 [bench.ts](../packages/desktop/test/parity/bench.ts) 相同的应用保存命令重新采集，校验保存回执及字节。该组仅比较输入，未比较保存耗时。Tauri 正式版的快捷键仍通过单独的原生窗口场景验证。

### 万段输入与滚动复查

限制背景绘制范围后，先测试候选程序 `3e4ff23f9d22324c6706b41ab8ccfacace975cdd1fb1571d7fd6f26625cfa3e7`。对照上一版 Tauri 各十轮，千段正文的完整输入 P95 从 63.17 降到 33.93 毫秒，万段正文从 55.98 升到 61.67 毫秒。万段正文的插入调用中位数十轮都增加了。与原 Electron 比较，16 项目标达到 15 项。合并启动改善 19.14%，空闲私有工作集减少 36.47%，万段输入 P95 降低 61.95%。独立滚动长帧占比从 4.025% 升至 4.967%，增加 0.942 个百分点。这些结果只描述该候选程序。

- **样式重算**　在万段文档内切换六种处理方式，每种方式在六个测试窗口里各占每个顺序一次。每组输入 24 个字符，共 864 次。逐组核对第一段，每个窗口保存后比较磁盘正文。浏览器性能计数器记录每组的样式重算总时间，除以该组输入次数再取六组中位数。原选择器为 7.51 毫秒，展开选择器为 3.43，仅检查变化节点为 2.08，停用新增背景为 1.96。原选择器和局部检查下的插入中位数分别为 31.92 和 26.68 毫秒。采用[局部检查](../packages/desktop/src/renderer/src/components/editorWithTabs/scrollLayer.ts)，并用[单测](../packages/desktop/test/unit/specs/editor-scroll-layer.spec.ts)检查连续输入、移除、重新插入和整篇替换。
- **事件与绘制**　原 Electron 和该候选版分别跟踪两次独立滚动，每次 480 步。从文档捕获滚动事件到编辑区末尾监听器，耗时中位数都为 0.30 毫秒，P95 均为 0.70 毫秒。两版都有约 146 毫秒的帧间隔。未在正式程序中停止大纲定位或文档视口记录。
- **独立滚动**　先对比首屏和滚动后的坐标与像素，排除会改变画面的配置。再用同一文档做 28 组各 1,200 步的滚动实验。在不同的独立窗口中轮换起始顺序，各重复 4 轮。保持原规则、隔离编辑区布局、单独分组每张表、单独分组每行的长帧数分别为 255、243、252、254 次，各组 4,800 步。三项额外设置在不同轮次表现不一致，都未加到正式规则。

进一步查看同四次滚动的 `Blink.Paint.UpdateTime`。每版 960 次，原 Electron 的中位数和 P95 分别为 4.17 和 6.61 毫秒，上述候选版为 0.30 和 5.22 毫秒。候选的单次测量中，向下滚动时大多每 8 步出现一次超过 4 毫秒的绘制。两次测量共 106 次这样的绘制，按滚动步序对齐时，其中 8 次的帧回调间隔超过两个刷新周期。实际绘制工作量与长帧占比需分别检查。

### 整篇替换和保存等待

增加[滚动样式检查](../packages/desktop/src/renderer/src/components/editorWithTabs/scrollLayer.ts)后，先用候选版 `3f8feb3535096d014ce4520f4340b4861827d4a4ac29a9221ef064b0f7d483f0` 复查。在该版中，局部编辑只查看变动节点，整篇替换也会为每次插入和删除生成记录。以下为定位数据，均保留慢样本。最终程序的数据另见[同宿主测量](#修复前后同宿主测量)和[综合对照](#修复版与原版综合对照)。

1. **复现。** 第二阶段与该候选版各十轮。在四种文档里最后打开万段含续行样本时，保存中位数为 50.59 → 60.96 毫秒，十轮均增加。另做六轮记录，保存中位数为 49.90 → 63.89 毫秒。页面内从 `FILE_SAVE` 到活动标签去掉未保存标志为 43.30 → 43.05 毫秒，检查点为 23.60 → 21.55 毫秒。按 Ctrl 至进入保存命令为 1.50 → 6.00 毫秒。分段中位数不应相加。
2. **调换顺序。** 另做三轮跟踪，把含续行样本放在普通正文前。万段含续行保存中位数为 48.42 → 47.37 毫秒，最后打开的普通万段正文为 50.55 → 60.35 毫秒。这个现象也出现在普通正文。
3. **减少通知。** [桌面入口](../packages/desktop/src/renderer/src/components/editorWithTabs/editor.vue)调用 Muya 同步替换整篇内容时，暂停滚动样式检查，结束后扫描一次，普通输入仍只检查变化的节点。恢复检查放在 `finally` 中。两轮各打开四种文档，分别记录从打开到编辑前此监听器收到的通知。累计记录从 92,020 条降到 16 条，单次回调最大条数从 21,000 降到 1。纯文字输入可以只改变文本节点，另在每次保存后增加、移除一个测试类名，确认每次都能再次收到两条通知，样式与正文恢复。
4. **线程跟踪。** 将前述候选版和已加入整篇替换优化的候选版（`ed95073e227c4f6ecd5feb5eda3e54cbe40ce8b4fefba7a91ad8dd7b30540c8e`）各测四轮，逐项核对 32 份文档的保存结果。末份文档的逐字输入与保存期间，候选版渲染主线程每轮都有 4 至 7 个 `IncrementalSweepTask`，合计 20.06 至 21.70 毫秒，其中三轮在 Ctrl 和保存命令之间有一次约 5 毫秒的清理。后一个候选版在相同区间没有这类任务。该样本的完整保存中位数为 69.40 → 48.46 毫秒。这是带跟踪的小样本，不代表所有文档和机器。

### 修复版启动与输入跟踪

另在第二阶段和修复版各启动三次。从浏览器线程跟踪中提取每次 `main-*.js` 最长的 `v8.evaluateModule`，耗时从 182.97–187.97 变为 102.85–107.86 毫秒。收集源码位置的 `CollectSourcePositions` 总耗时从 94.42–98.75 变为 16.99–19.49 毫秒。分组构建保留原有编辑器初始化顺序。页面脚本的这一段耗时不包含整个启动过程。

使用默认 WebView2 绘制配置，修复版另跟踪三轮，共 423 次逐字输入，逐轮核对保存摘要。千段文档的 243 次完整输入 P95 为 28.14 毫秒，万段文档的 180 次为 51.04 毫秒。两类文档超过 150 毫秒的完整输入分别有 0、1 次，最长分别为 64.94 和 187.16 毫秒。

用另外三个隔离资料目录，每个目录首次启动和重启两次，分别输入 27 个字符。三个阶段各有 81 个样本，完整输入 P95 依次为 29.16、28.34、28.87 毫秒。新资料首次启动后，前三个窗口各自前四次输入中的峰值为 35.66、28.78、28.31 毫秒。各阶段超过 50 毫秒的分别有 2、0、0 次。跟踪用于定位，未混入正式对照。

## Muya 第二阶段验收

2026-12-27，Windows x64，`0.24.0-dev`。代码以第一阶段 `65369d1` 为对照，`0b133bd` 只更新文档。第二阶段复核 F03、F04、F05、F06、Q01、Q02、Q03，改动范围见[架构](ARCHITECTURE.md#muya-的-rust-计算)。下方保留[第一阶段验收](#muya-rust-对照)。

### 程序与资源

本机第二阶段产物位于 `dist/muya-rust-stage2-win-x64/`，保留原版和第一阶段目录。便携 ZIP 与未签名的当前用户安装包均经过 7-Zip 完整性检查和独立解压，分别核对 203 个应用文件。安装包另含安装界面、插件和卸载程序。没有运行安装或卸载程序。

| 对象                 | SHA-256                                                            |
| -------------------- | ------------------------------------------------------------------ |
| 第一阶段 Tauri       | `46c79d103d3c0a13e83f1decfdeb543f016b3eca2b1498ae56fbb6c6f7e7e253` |
| 第二阶段 Tauri       | `f4266ab5dc061a50d169788289af3ebdcbe84383a4f54ca15f555becb10d07a9` |
| 第二阶段 WebAssembly | `3e2c13e376aee96d013c6cdd576ecbc79611cc5c7931321ee0d7e1dd50696236` |
| 便携 ZIP             | `a179b53dcd98ffa9825a017f20a6966664e6817c362a27ea86ce70fccac7f60a` |
| 当前用户安装包       | `9ed13a520d77064b62e7a7b1fcba151d97fb3c29474037c1f4de4e8b4b92c47b` |

### 自动化与界面

各套件覆盖范围有重叠，分别计数。对照方法见[构建与模块检查](../packages/desktop/src-tauri/README.md#muya-对照检查)和[发布程序验证](../packages/desktop/src-tauri/README.md#发布程序验证)。

| 检查     | 本轮结果                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rust     | `muya-text` 原生 22 项、宿主 71 项通过，包含离线词典和 Pandoc 转换。格式和 Clippy 通过。发布和测试前端各包含一份相同的无外部导入模块。                                                                                                                                                                                                                                                                                                                   |
| Muya     | `test:rust` 2,514 项通过。启用模块和仅用 TypeScript 的两轮单测各通过 4,974 项、跳过 76 项。常规规范与往返 1,347 项、实时行内 1,011 项通过。显式启用 Pandoc 3.8.3 后，两条路径的扩展列表测试各通过 172 项，均复现嵌套 `ii.` 的既有失败。                                                                                                                                                                                                                  |
| 静态检查 | Muya 类型、声明和循环依赖检查通过。全量 ESLint 没有错误，[format.ts](../packages/muya/src/block/base/format.ts) 原有 4 条正则警告。桌面类型和本次修改的测试脚本 ESLint 通过。                                                                                                                                                                                                                                                                            |
| Edge     | 在已安装的 Edge 上运行 Chromium 项目。146 个文件通过 682 项。另在 14 个涉及系统剪贴板的文件中，选取 7 个文件内无需系统剪贴板的用例，追加通过 62 项。两组共跳过 6 项 macOS 专属用例，未运行需要系统剪贴板的用例。开发服务器使用原生 `Intl.Segmenter`，未覆盖缺失的兼容库。缺少 `@axe-core/playwright`，另用本机 `axe-core` 4.13.0 扫描 6 个界面状态。两条路径均无 `critical` 项，页面稳定后的规则、级别和元素一致，仍有颜色对比度、可滚动区域焦点等提示。 |
| 桌面     | 单测 1,740 通过、39 跳过。两项文件系统用例因 Windows 不允许创建符号链接报 `EPERM`，与原有记录一致。Rust 调试程序运行 61 个文件，292 通过、1 跳过。跳过的是已标注 `test.skip` 的旧插表用例，另两个实际插入默认表格的用例通过。                                                                                                                                                                                                                            |

- **发布程序**　[muya.ts](../packages/desktop/test/parity/muya.ts)比较第二阶段正常运行、拒绝加载、编辑中异常、尚未接入模块的 Tauri 和第一阶段 Tauri。用便携 ZIP 解压出的程序复测，五种情况下三份样本文档的正文、复选状态、表格、块位置和保存内容一致。包括修改源码后立即切回所见即所得、保存、关页和重开。第二阶段正常加载时直接解析了含续行与脚注的文档，捕获到 7 次 `fence_width` 调用。相邻脚注经编辑后按原规则补一个空行，撤销文字后仍可能显示未保存，沿用旧版结果。
- **便携包回归**　另运行 [editing.ts](../packages/desktop/test/parity/editing.ts)、[clipboard.ts](../packages/desktop/test/parity/clipboard.ts) 和 [migration.ts](../packages/desktop/test/parity/migration.ts)。跨段编辑、撤销重做、合成输入后立即保存、外部变更重载、跨文件图片和 HTML 粘贴通过。使用隔离的漫游、便携及旧版样本资料，验证首次发现、草稿恢复、二次启动和独立写入，旧资料字节未变。模拟合成事件及隔离剪贴板不能代替实机输入法和跨应用测试。

### 第二阶段页面对照

[截图脚本](../packages/desktop/test/parity/capture.ts)在浅色和 Dracula 主题下各采集 21 个中文界面状态，包含窄窗口、源码、阅读、专注、大纲、命令面板和偏好。100% 与 150% 在测试页内模拟。早期试采时跨 CDP 会话截图使倍率回到 1，已排除该批次。改用设置倍率的同一会话采集高分辨率截图，逐张核对实际视口、设备像素比和 PNG 尺寸。两版 Tauri 均使用 WebView2 `159.0.4402.78`，原版使用 Electron `45.0.0` 和对应的 `app.asar`。

| 对照                             | 缩放 | 布局、焦点和选区一致 | PNG 逐字节一致 | 不同像素总数 |
| -------------------------------- | ---: | -------------------: | -------------: | -----------: |
| 第一阶段与第二阶段，首次         | 100% |              42 / 42 |        41 / 42 |            3 |
| 第一阶段与第二阶段，复测         | 100% |              42 / 42 |        41 / 42 |            3 |
| 第一阶段与第二阶段，Dracula 补测 | 100% |              21 / 21 |        21 / 21 |            0 |
| 第一阶段与第二阶段，首次         | 150% |              42 / 42 |        38 / 42 |            8 |
| 第一阶段与第二阶段，复测         | 150% |              42 / 42 |        41 / 42 |            2 |
| Electron 与第二阶段              | 100% |              42 / 42 |         0 / 42 |      358,339 |
| Electron 与第二阶段              | 150% |              42 / 42 |         0 / 42 |      375,013 |

- **同宿主**　100% 下仅 Dracula 命令面板有 3 个像素不同，单通道最大差值 8。两轮差异的方向相反，补测时完全一致。150% 下的差异在源码模式及窗口复原后的源码区右边缘，每张 2 个像素，单通道最大差值 1。在第一阶段程序自身的两次采样中也出现 3 张这样的图片，第二阶段自身有 2 张。没有观察到这些像素的变化固定出现在某一版。
- **跨宿主**　两种缩放各 42 对图片均有像素差异，分别占该组总像素的 1.105% 和 0.514%。本次比较的 `layout.json` 与 `source.json` 一致。[历史对照](#功能与页面)中首次进入源码模式曾有 3 个 CSS 像素的 CodeMirror 最小高度差，本次未复现。结论只覆盖实测状态及所选节点，不能据此保证其他显示器或运行时逐像素相同。

### 解析和导出差分

以 `f56d956` 的原始解析和导出实现为参照，比对完整文档状态、导出 Markdown 和异常。生成样本来自规范示例、编辑中间态和语法组合。Rust 返回完整索引时额外核对每一组解码结果，未发生残缺索引被当作整篇文档使用的情况。

| 输入                                              | 配置组合数 | Rust 直接处理 | 新旧正常返回且一致 | 两边抛出相同异常 |
| ------------------------------------------------- | ---------: | ------------: | -----------------: | ---------------: |
| 101,099 份文档，默认、扩展开关及混合配置          |    404,396 |        87,666 |            404,349 |               47 |
| 52,065 份追加组合，侧重嵌套、引用、脚注及 Unicode |    156,195 |        34,034 |            156,129 |               66 |

异常样本不计为通过。第一组中 5 例启用扩展列表时读取 `raw` 失败，例如 `> a. item\nb\n> c\n\nnext`。42 例在默认或关闭扩展时写入 `src` 失败，例如 `>>>\nhello\n>>>\n[^a]: A\n[^b]: B`。追加组合中 66 例均为前一种异常。两版在相同输入上均由完整解析器抛错。两类问题可分别用启用扩展列表的 `>a.\nn` 和默认配置的 `>>>\n\n>>>\n[^]:B` 复现。未修改原有错误处理或放宽测试断言。

**仓库文档复核**　用 `git ls-files` 中除 `archive/` 外的 54 份 Markdown，分别加载第一、二阶段的解析器和配套模块。默认、打开扩展、关闭扩展三种配置共 162 组，文档状态及导出均一致。能直接从 Rust 索引生成完整文档的文件数分别从 48 增至 50、48 增至 50、45 增至 47。三组新增的都是两份 `Blockquotes.md` 测试样本。默认配置下[语法说明](user/MARKDOWN_SYNTAX.md)、[HTML 测试样本](../packages/desktop/test/e2e/data/xss.md)及[桌面](../packages/desktop/test/unit/data/common/Lists.md)和 [Muya](../packages/muya/test/spec/fixtures/marktext-round-trip/common/Lists.md) 的复杂列表样本仍走完整解析器。

另以 `65369d1` 的写入器对照 6,900 份状态、4 种导出配置，共 27,600 组。启用和停用 Rust 时 Markdown 均逐字一致，原始状态未被改写。代码围栏另核对全部 65,536 个 UTF-16 单元的空白判定。生成样本仅用于差分检查，不能据此推算真实文档的命中率。

### 第二阶段同宿主测量

[muyaBench.ts](../packages/desktop/test/parity/muyaBench.ts) 在同一台 Windows x64 机器的 WebView2 `159.0.4402.78` 上交替运行第一、二阶段的发布程序。主屏 144 Hz，实测视口 1,200 × 801，`devicePixelRatio` 为 1。每版每轮依次打开千段和万段普通文档，再打开将中间一个段落换成 `- 记录 📝\n  续行` 的两份文档。每轮都使用新资料。10 轮共 1,560 次逐字输入，80 份文件按样本种类分别逐字节相同。

下表单位为毫秒，左侧为第一阶段，右侧为第二阶段。每版每行有 10 次打开和保存，千段有 270 次输入，万段有 120 次。插入列计至自动化调用返回，完整输入还等待字体和两次帧回调。末列为完整输入超过 150 毫秒的次数。

| 文档       |        打开中位数 |    保存中位数 |      插入 P95 |  完整输入 P95 | 长停顿 |
| ---------- | ----------------: | ------------: | ------------: | ------------: | -----: |
| 千段正文   |   109.19 → 108.21 | 35.10 → 35.37 | 19.15 → 18.48 | 85.12 → 64.22 |  4 → 1 |
| 万段正文   |   659.22 → 653.33 | 47.75 → 51.04 | 30.88 → 33.03 | 55.94 → 62.30 |  0 → 3 |
| 千段含续行 |   246.32 → 228.51 | 49.35 → 35.43 |   8.88 → 9.15 | 28.16 → 28.18 |  0 → 1 |
| 万段含续行 | 1,747.64 → 608.35 | 49.00 → 53.56 | 30.53 → 30.52 | 62.61 → 55.83 |  3 → 0 |

万段含续行样本的打开中位数下降 65.19%，10 轮均缩短。普通万段文档的打开中位数变化不到 1%，只有 3 轮缩短。该组完整输入中位数为 48.78 → 48.81，P95 增加 11.38%，最长一次 191.21。两种万段样本的保存中位数分别增加 3.29 和 4.56 毫秒。保留全部慢样本。

**引擎分项。** 用相同版本的 TypeScript 转译两套入口，分别加载对应的 WebAssembly。Node.js 24.24.0 中预热后交替 20 轮，每轮先后顺序互换，比较生成的文档状态与导出内容。下表为每次调用的中位耗时，单位为毫秒。样本为合成输入，开启扩展，不包含窗口、文件读写或排版。每种输入固定调用次数，长文档解析每轮每版调用一次。

| 入口和输入                           |  第一阶段 | 第二阶段 |
| ------------------------------------ | --------: | -------: |
| 解析 250 组带续行的列表              |     6.986 |    0.302 |
| 解析 250 组带续行的脚注              |     4.803 |    0.370 |
| 解析 250 组内含标题与列表的引用      |     6.970 |    0.631 |
| 解析万段正文                         |     1.678 |    1.797 |
| 解析万段正文，中间一段换成续行列表项 | 2,076.932 |    1.828 |
| 导出万段正文                         |     1.651 |    0.593 |
| 导出含续行列表项的万段正文           |     1.692 |    1.757 |
| 导出包含围栏冲突的一万行代码块       |     1.462 |    0.139 |

第一阶段遇到样本中的列表续行会整篇交回原解析器。第二阶段能给出完整索引。无法确认语法边界时仍回退，混合文档也仍经过原有块间隔处理，收益随内容而异。

### 第二阶段输入停顿定位

以下均为单独观测，未混入上表。

- **事件分段**　两版各 8 轮、312 次输入。普通万段文档从 `input` 捕获到冒泡后微任务的常规输入中位数为 5.3 → 5.2 毫秒，完整计时均为 45.4 毫秒。第二阶段一次 205.20 毫秒的输入中，前一次帧回调至本次 `beforeinput` 约 145 毫秒，事件处理 5.9 毫秒，字体等待接近零。仅凭自动化调用时间无法定位编辑器内部开销。
- **处理器采样**　每版单独采样两轮，千段共 162 次、万段共 120 次输入。万段每字平均布局时间为 7.27 → 7.11 毫秒，样式计算 2.28 → 2.19 毫秒，脚本 5.49 → 5.35 毫秒。Markdown 写入入口的包含子调用采样时间约为 1.03 → 0.68 毫秒。各指标存在重叠。
- **线程跟踪**　对两版各测 4 轮、564 次输入，分别有 4 次超过 150 毫秒。用 `performance.mark` 对齐渲染进程和浏览器跟踪后，8 次慢样本的时间窗口内均出现 `GpuVSyncThread` 上持续约 132 至 146 毫秒的 `PostTaskIfNeeded` 任务。第二阶段其中 3 次在页面标记第二帧已到达后仍有较长等待。这是时序关联，不能据此认定 GPU 故障或计算实际丢帧数。
- **开头几次输入**　上面 8 轮跟踪的千段文档各有一次在第 2 或第 3 字等待较久，总计时为 83.80 至 102.27 毫秒。等待期间均记录到 `CrGpuMain` 上持续 75.36 至 79.58 毫秒的 `TryScheduleSequence`。这 8 次与上面超过 150 毫秒的样本分开统计。
- **空白窗口对照**　再用每版 3 个全新资料目录打开空白编辑器，每次连续 7.6 秒等待字体与两帧回调，核对实际 `input` 事件为零。第一阶段 1,568 次等待中有 5 次、第二阶段 1,577 次中有 4 次外部调用超过 150 毫秒。独立的连续帧记录分别出现 5 次和 4 次超过 100 毫秒的间隔，范围 137.9 至 152.8 毫秒。说明不执行编辑也可能出现这类间隔。复测时应同时记录页面时间、外部时间及垂直同步线程活动，不改变 `flush()` 或撤销时机。

### 第二阶段与原版综合对照

在同一台 Windows x64 电脑上交替运行原 Electron 与第二阶段 Tauri 发布程序。[综合测试](../packages/desktop/test/parity/bench.ts)、[可见搜索](../packages/desktop/test/parity/search.ts)和[独立滚动](../packages/desktop/test/parity/scroll.ts)各 10 轮。主显示器 2560 × 1440、144 Hz，独立滚动视口 1200 × 802、缩放 150%，可见搜索使用 1,000 个文件。按[性能验收方法](#性能验收方法)统计，耗时单位为毫秒。变化按 Tauri 相对 Electron 的增减列出。此对照包含宿主差异，评估本次代码的影响应优先看[同宿主结果](#第二阶段同宿主测量)。

| 指标                  | 每版样本 | Electron | 第二阶段 Tauri |            变化 |   目标 | 结果     |
| --------------------- | -------: | -------: | -------------: | --------------: | -----: | -------- |
| 新资料启动            |       10 | 1,507.02 |       1,373.20 |          -8.88% | 降 15% | 未达到   |
| 重复启动              |       10 | 1,436.42 |       1,342.40 |          -6.55% | 降 15% | 未达到   |
| 合并启动              |       20 | 1,486.06 |       1,353.82 |          -8.90% | 降 15% | 未达到   |
| 空闲私有工作集（MiB） |       20 |   189.10 |         124.87 |         -33.96% | 降 20% | 达到     |
| 打开千段              |       10 |   384.85 |          91.07 |         -76.34% | 降 15% | 达到     |
| 打开万段              |       10 | 5,149.16 |         587.75 |         -88.59% | 降 15% | 达到     |
| 打开表格文档          |       10 | 2,280.53 |         817.60 |         -64.15% | 降 15% | 达到     |
| 切回普通文档          |      100 |   157.24 |          83.31 |         -47.01% | 降 15% | 达到     |
| 切回表格文档          |      100 |   727.28 |         486.60 |         -33.09% | 降 15% | 达到     |
| 万段输入 P95          |      120 |   143.87 |          56.01 |         -61.07% | 降 20% | 达到     |
| 文件名搜索首批        |       50 |    56.65 |           9.90 |         -82.52% | 降 15% | 达到     |
| 正文搜索首批          |       50 |    56.10 |          10.25 |         -81.73% | 降 15% | 达到     |
| 快速打开可见          |       40 |   406.10 |         342.20 |         -15.74% | 降 15% | 达到     |
| 侧栏搜索可见          |       40 |   141.55 |          65.10 |         -54.01% | 降 15% | 达到     |
| 综合测试长帧占比      |       10 |   8.083% |         4.583% | -3.500 个百分点 | 不增加 | 达到     |
| 独立滚动长帧占比      |   12,000 |   5.975% |         5.067% | -0.908 个百分点 | 不增加 | 达到     |
| 保存千段              |       10 |    71.19 |          43.85 |         -38.40% |      — | 补充指标 |
| 保存万段              |       10 |    84.23 |          66.04 |         -21.60% |      — | 补充指标 |
| 千段输入 P95          |      270 |    41.55 |          60.72 |         +46.16% |      — | 补充指标 |
| 快速打开可见 P95      |       40 |   453.40 |         396.80 |         -12.48% |      — | 补充指标 |

- **启动**　新资料、重复启动和合并样本均有改善，降幅都没有达到 15%。首个可编辑窗口的计时包括创建宿主与加载前端。
- **逐字输入**　千段样本的插入调用 P95 从 27.80 降至 17.13，含等待的中位数从 27.94 降至 21.31，但后者的 P95 上升。分组后，首字、表情及表情后首字的完整 P95 分别为 47.68 → 54.16、42.04 → 64.48、41.55 → 42.33，每组每版仅 10 个值。其余 240 次为 34.93 → 36.01。千段和万段中超过 150 毫秒的次数分别为 2 → 1、6 → 0。保留全部慢样本。
- **滚动**　独立测试每版 12,000 次实际滚动均符合步长和边界要求。按严格大于 `2000 / 144` 毫秒统计，长帧为 717 → 608 次。若改为严格大于 13.9 毫秒则为 542 → 482 次。超过 50 毫秒的间隔从 18 次增至 27 次，其中超过 100 毫秒的从 18 次变为 17 次。总占比下降仍需关注长停顿。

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

- 本机不能创建原生文件符号链接，仍需在已有该权限的机器上复测。目录联接和 Pandoc 3.8.3 的实际覆盖见[兼容性与测试环境](#兼容性与测试环境)。
- 两个版本的编码自动识别和拼写候选可能不同。Word 导入保留相对 `media/` 引用，未自动提取内嵌图片。开发期曾出现一次横向 PDF 导出等待超时，后续复测和交付包均通过，首次原因未确定。
- 真实输入法候选窗口、跨应用剪贴板、回收站、物理打印、在线上传及不同 DPI 多显示器仍需按场景验证。部分旧脚本依赖 Electron 私有接口。查看[调试程序说明](../packages/desktop/src-tauri/README.md#调试程序与桌面用例)后再选择用例。
- 隔离应用资料不能隔离系统剪贴板或系统对话框。旧复制用例曾可能覆盖剪贴板，另存为测试曾在测试目录外产生一个已移回的测试文件。保留复制拦截和[对话框的进程、目录及标记校验](../packages/desktop/test/parity/dialog.ps1)。原测试区含待核实的恢复记录，换用新子目录，勿直接清理旧资料。
