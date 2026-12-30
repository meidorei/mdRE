# Windows x64 测试与验收

[需求规格](REQUIREMENTS.md) · [架构与接口](ARCHITECTURE.md) · [开发命令](DEVELOPMENT.md#按改动验证) · [Rust 构建与验证](../packages/desktop/src-tauri/README.md) · [当前进度](HANDOFF.md)

## 需求与测试对照

编号对应[功能需求](REQUIREMENTS.md#功能需求)和[质量要求](REQUIREMENTS.md#质量要求)。每行给出实现或测量入口、可复用用例和需要核对的结果。手工操作与脚本结果分别记录。近期结果见[myRE 改名后的 Windows 构建](#myre-改名后的-windows-构建)、[列表项内引用](#列表项内引用)、[列表项内分段与窗口启动](#列表项内分段与窗口启动)和[长文档输入与引用解析](#长文档输入与引用解析)。历史结果见[编辑延迟与长文档](#编辑延迟与长文档)、[列表缩进与中断](#列表缩进与中断)、[第二阶段修复](#第二阶段修复复核)、[第二阶段](#myre-第二阶段验收)和[首次验收](#windows-验收快照)。

| 编号 | 实现或入口                                                                | 可复用用例                                                                                                                                            | 重点核对                                                                                |
| ---- | ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| F01  | [启动与窗口](../packages/desktop/src-tauri/src/instance.rs)               | [并发启动和只读参数](../packages/desktop/test/parity/instances.ts) · [窗口恢复](../packages/desktop/test/e2e/window-recovery-geometry.spec.ts)        | 两个启动请求都到达预期窗口，首次迁移只执行一次                                          |
| F02  | [命令与菜单](../packages/desktop/src/renderer/src/host/menuState.ts)      | [菜单归属](../packages/desktop/test/parity/native.ts) · [键盘](../packages/desktop/test/e2e/host-keybindings.spec.ts)                                 | 在设置和编辑窗口之间切换，再对照禁用项和执行次数                                        |
| F03  | [输入与选区](../packages/myre/src/editor/transactions/index.ts)           | [组合输入与粘贴](../packages/desktop/test/parity/editing.ts) · [表格操作](../packages/desktop/test/e2e/editor-context-commands.spec.ts)               | 手动补测中文候选上屏、跨块选择和表格边界撤销                                            |
| F04  | [切换模式](../packages/desktop/src/renderer/src/services/documentMode.ts) | [末次编辑](../packages/desktop/test/e2e/source-mode-flush.spec.ts) · [阅读锁定](../packages/desktop/test/e2e/reading-mode.spec.ts)                    | 连续切换正文、源码、标签和阅读模式，确认编辑仍属于原文档                                |
| F05  | [Markdown](../packages/myre/src/state/markdownToState.ts)                 | [块往返](../packages/desktop/test/e2e/all-blocks-roundtrip.spec.ts) · [锚点](../packages/desktop/test/e2e/issue-5292-anchor-links.spec.ts)            | 同样本核对源码、正文、大纲和导出，另跑静态与实时解析基线                                |
| F06  | [保存](../packages/desktop/src-tauri/src/lifecycle.rs)                    | [字节往返](../packages/desktop/src-tauri/tests/encoding.rs) · [保存前同步](../packages/desktop/test/unit/specs/flush-before-save.spec.ts)             | 覆盖 BOM、换行、旧编码和另存为期间新增编辑                                              |
| F07  | [写入冲突](../packages/desktop/src-tauri/src/storage.rs)                  | [锁与并发](../packages/desktop/src-tauri/tests/writes.rs) · [重载撤销](../packages/desktop/test/e2e/external-reload-undo.spec.ts)                     | 改动或删除外部文件后再保存，检查原字节和本地修改                                        |
| F08  | [会话](../packages/desktop/src-tauri/src/session.rs)                      | [恢复与回滚](../packages/desktop/src-tauri/tests/session.rs) · [多窗口](../packages/desktop/test/e2e/session-recovery-multi.spec.ts)                  | 注入取消、过期请求和持久化失败，检查所有窗口的草稿归属                                  |
| F09  | [工作区](../packages/desktop/src-tauri/src/projects.rs)                   | [文件树](../packages/desktop/test/parity/windows.ts) · [检索与取消](../packages/desktop/src-tauri/tests/search.rs) · [快速打开](#快速打开的结果归属) | 多根目录下快速换词，核对中文和表情的位置及旧结果是否消失                                |
| F10  | [图片](../packages/desktop/src-tauri/src/media.rs)                        | [剪贴板与预览](../packages/desktop/test/parity/clipboard.ts) · [相对路径](../packages/desktop/test/e2e/image-relative-path.spec.ts)                   | 切到同名图片的另一目录，检查预览及落盘路径。真实上传另验                                |
| F11  | [设置与帮助](../packages/desktop/src-tauri/src/settings.rs)               | [拼写](../packages/desktop/test/parity/spelling.ts) · [离线帮助](../packages/desktop/test/e2e/command-palette.spec.ts)                                | 复核主题与键位重启保留、拼写语言、自定义词典和两份帮助                                  |
| F12  | [导出](../packages/desktop/src-tauri/src/export.rs)                       | [菜单和文件](../packages/desktop/test/parity/commands.ts) · [转换库与宿主](../packages/convert/README.md#验证) · [跨格式对照](../packages/desktop/src-tauri/tests/conversion/quality.rs) · [桌面转换](../packages/desktop/test/parity/nativeConversion.ts)                                 | 核对最新正文、表格合并、公式、脚注、相对图片、原件及取消结果。实物打印另验                                  |
| F13  | [迁移](../packages/desktop/src-tauri/src/profile.rs)                      | [真实旧版样本](../packages/desktop/test/parity/migration.ts) · [迁移竞态](../packages/desktop/test/parity/instances.ts)                               | 比较旧目录前后摘要，新版偏好修改后重启不得被旧设置覆盖                                  |
| F14  | [交付](../packages/desktop/src-tauri/scripts/windows.mjs)                 | [包清单](../packages/desktop/test/parity/package.ts) · [解压版运行](../packages/desktop/test/parity/editing.ts)                                       | 同时核对两个包的摘要，再运行解压副本。安装行为单独记录                                  |
| F15  | [更新](../packages/desktop/src-tauri/src/updates/mod.rs)                  | [界面](../packages/desktop/test/unit/specs/updates.spec.ts) · [验收步骤](#github-releases-更新)                                                       | 检查签名、取消关闭、失败回滚与新版介绍                                                  |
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

表格问题先读 [ParagraphFrontMenu](../packages/myre/src/ui/paragraphFrontMenu/index.ts)、[共享行列操作](../packages/myre/src/ui/tableRowColumMenu/edit.ts) 和 [Table](../packages/myre/src/block/gfm/table/index.ts)。右键菜单先查[菜单项定义](../packages/desktop/src/main/contextMenu/editor/menuItems.ts)，再查 [Windows 菜单状态](../packages/desktop/src/renderer/src/host/menuState.ts)或 [Electron 上下文菜单](../packages/desktop/src/main/contextMenu/editor/index.ts)。对应的[引擎单测](../packages/myre/src/block/gfm/table/__tests__/removeRowColumn.spec.ts)与[桌面交互测试](../packages/desktop/test/e2e/editor-context-commands.spec.ts)应配合使用。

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
- **复核样本**。[汇总脚本](../packages/desktop/test/parity/results.ts)核对轮次、顺序与样本数。按[对照命令](../packages/desktop/src-tauri/README.md#重复性能对照)依次传入综合、搜索和独立滚动三份原始记录时，脚本会校验三组的程序摘要与轮数，按综合测试的刷新率[逐帧复算](../packages/desktop/test/parity/scrollResults.ts)独立滚动，并输出 `acceptance`。达标数仅针对 Electron 迁移性能目标。保留千段输入、快速打开 P95、保存及长停顿等补充指标。中位数改善时仍要检查慢样本。逐字注入不能证明候选输入法的体验。
- **排查输入延迟**。在 [bench.ts](../packages/desktop/test/parity/bench.ts) 生成的 `measurements.json` 中选 `launch` 为 `repeat` 的记录。对齐同一轮的 `events.inputDispatch` 与 `events.input`，区分首字、表情、表情后一个字和其余字符。万段对应 `input10kDispatch` 与 `input10k`。先按样本配对再统计，不能直接用两个 P95 相减推算绘制耗时。
- **同宿主比较**　用 [myreBench.ts](../packages/desktop/test/parity/myreBench.ts) 交替测量旧版和候选 Tauri。按组别、轮次和样本名称配对，核对 `size` 和 `wrapped`。每轮每版 4 份文档，分别统计打开和保存中位数。按样本名称分别汇总逐字 `insertMs` 与 `totalMs`，后者含字体就绪及两帧等待。`events.kind` 区分首字、表情、表情后首字和普通输入。万段短语以表情结束，缺少表情后首字样本。仅接受轮次完整、视口一致、同类文档保存摘要相同的结果。
- **打开和输入分段**　`myreBench.ts` 可用 `10 standard`、`8 lists`、`8 indent`、`8 quotes`、`8 loose`、`8 item-quotes`。组名后可单独加 `--open` 或 `--events`。前者记录同步解析、清理旧块、创建新块和挂载收尾。后者记录 `beforeinput` 捕获到冒泡、冒泡到 `input`、处理、字体就绪和两次帧回调。分别与同模式的结果配对，避免把探针开销计入正常输入。
- **窗口与长任务**　新版 `--events` 从 `beforeinput` 到第二帧记录窗口的可见性和焦点变化，用 `PerformanceObserver` 计算与页面长任务重叠的时间。`activity` 分别汇总全程可见、全程聚焦、与长任务重叠、页面耗时超过 100 毫秒、单次帧等待超过 100 毫秒的输入次数。保留所有样本。旧记录没有这些字段，汇总时不补零。帧回调不能测量实际呈现时刻。
- **按键与模式**　[myreKeys.ts](../packages/desktop/test/parity/myreKeys.ts) 和 [myreViews.ts](../packages/desktop/test/parity/myreViews.ts) 依次接收仓库外目录、旧版 Tauri、新版 Tauri 和轮数。默认 6 轮，统一使用 1,200 × 800 视口，每轮交换运行顺序。核验首段、中段的光标位置和分段结果，另测源码编辑后立即返回、撤销、重做及实际保存。每次先完成计时，再核对内容。在轮数后给 `myreKeys.ts` 加 `--arrows`，可单独测每个位置连续左右移动各 12 次。给 `myreViews.ts` 加 `--sections`，可每百段插入一个二级标题，另核对标题数和源码光标行。
- **复算统计**　在 `packages/desktop/` 中对每组记录分别运行 `node node_modules/tsx/dist/cli.mjs test/parity/myreResults.ts <measurements.json>`。[统计脚本](../packages/desktop/test/parity/myreResults.ts)校验版本摘要、轮次、文档顺序、视口及保存摘要，按同轮、同样本和同一操作序号配对。中位数在偶数个样本时取中间两项的平均值。P95 取升序第 `ceil(0.95 × n)` 项。仅当本轮严格小于上一版时计为更快。
- **综合与搜索**　[bench.ts](../packages/desktop/test/parity/bench.ts) 和 [search.ts](../packages/desktop/test/parity/search.ts) 默认对照 Electron。两边均为 Tauri 时，两个命令都在末尾加 `--tauri-baseline`。保留各自 `measurements.json` 同目录下的 `programs.json`，[汇总脚本](../packages/desktop/test/parity/results.ts)会拒绝程序摘要不一致、混用两种模式或缺少配对的记录。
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

## myRE 界面与焦点回归

2026-12-30 在 Windows x64 验证 [PR #6](https://github.com/meidorei/mdRE/pull/6) 的代码提交 `62def78`。从干净的工作区用 `pnpm run build:tauri` 离线生成 mdRE `0.24.0`，产物和 `SHA256SUMS.txt` 位于 `dist/myre-verified-win-x64/`。程序未签名，未安装或发布。本次没有增加第三阶段的性能样本。

| 文件 | 字节 | SHA-256 |
| --- | ---: | --- |
| `mdRE-Tauri-win-x64/mdre.exe` | 24,952,320 | `74b16d947d90a31d531521b3de23cdeae879bc867be7eda29f9a4f5e4925b026` |
| `mdRE-Tauri-0.24.0-win-x64-portable.zip` | 50,991,172 | `769bf5676d4ce01bc0c77ceea1092cb25e1f28565a469b048e42fab9132bd7f3` |
| `mdRE-Tauri-0.24.0-win-x64-setup.exe` | 48,190,048 | `8216fb4a2417c645cf1f7a3e17630ecf1cefdb81037bcdd44fd81463c065ac63` |

- [解包校验](../packages/desktop/test/parity/package.ts)逐文件核对了 ZIP 和 NSIS 中的 199 个应用文件，内容均与程序目录一致。NSIS 另含 4 个安装与卸载文件。两种包均未打入 Pandoc，[正式程序实测](../packages/desktop/test/parity/native.ts)确认内置转换设置没有外部命令或路径。
- **源码焦点**受点击时序影响。点击段落后立刻切换源码，myRE 可能在下一帧重设选区，把焦点从 CodeMirror 拉回隐藏的正文。Windows 实窗修复前 5 次复测有 2 次失败。新增的[引擎用例](../packages/myre/src/block/base/__tests__/formatClickCursor.spec.ts)在修复前捕获到一次多余的 `setCursor`。失去焦点时跳过延迟回调后，该文件 4 项通过，[实窗用例](../packages/desktop/test/e2e/theme-reveal.spec.ts)连续 10 次通过，覆盖源码选区替换、撤销和返回正文后的图表配色。
- **两套宿主均通过同一组回归**。Tauri 的 `parity-tests` 调试程序和 Electron 对照程序各通过 42 项。范围为 `theme-reveal`、`preferences-window`、`outline-layout-regressions`、`command-palette`、`command-palette-localization`、`issue-5832-diagram-theme`、`themes` 和 `titlebar-selection-word-count`。包含窄窗口查找替换、设置页开关的空格与回车、减少动态效果和连续切换主题。
- [设置窗口测试](../packages/desktop/test/e2e/preferences-window.spec.ts)先按实际宿主检查转换入口，再用独立用例模拟命令检测。Windows 显示内置转换且隐藏检测栏。前端内嵌的英文和简体中文与 Rust 宿主对齐，只改写转换标题、描述和详细说明，保留共享组件所需的检测消息。
- **空白页按钮**恢复使用主题的主按钮配色。除[样式与对比度单测](../packages/desktop/test/unit/specs/empty-state-button-contrast.spec.ts)外，在正式程序切换默认浅色和 32 个内置主题，核对文件栏、搜索栏和关闭最后一个标签后的新建文件按钮。对照元素放在按钮所在容器，使用主题主按钮的前景和背景变量。99 次比较的文字色、背景色和渐变均与对照一致。这项检查只比较同一主题内的按钮，不代表所有主题都满足固定对比度阈值。
- [正式程序编辑回归](../packages/desktop/test/parity/myre.ts)覆盖列表、引文、脚注、表格、保存重开及 WASM 回退。用改名前的短章节版选中“开头 📝 中英”，在新版连续重启两次，选区路径和偏移均保留，文件字节与摘要一致。会话读取 `muyaSelection`，写回 `renderedSelection`。[模式往返](../packages/desktop/test/parity/myreViews.ts)使用 `1 --sections` 在两版分别验证千段和万段文档，4 份样本的选区、输入、撤销重做和保存均通过。
- 桌面单测通过 1,839 项，跳过 41 项。myRE 单测通过 5,370 项，跳过 76 项。实际 WASM 测试通过 3,388 项，跳过 76 项。规范与行内测试分别通过 1,347 项和 1,011 项。各套件有重复覆盖。myRE 库构建、引擎和桌面类型检查通过。引擎 ESLint 通过，根目录 ESLint 报告 0 个错误、126 条警告。
- Rust 格式检查通过。离线锁定依赖运行 `myre-text` 和 `mdre-convert` 测试，分别通过 37 项和 171 项，两个库的 Clippy 均以 `-D warnings` 通过。
- 在已有 Edge 上运行[无障碍扫描](../packages/myre/e2e/tests/a11y/host-scan.spec.ts)，6 个场景均无 `critical` 结果。仍有 `serious` 级别的滚动区域键盘焦点问题和斜杠菜单颜色对比度提示，以及页面地标和标题相关的 `moderate` 提示。侧栏按钮的相对对比度测试不覆盖这些项目。
- 用已有 Edge 运行浏览器套件，首轮 804 项通过、6 项因仅适用于 macOS 而跳过、1 项连接失败。[链接后标点换行用例](../packages/myre/e2e/tests/inline/link-punctuation-wrap.spec.ts)直接访问 `http://localhost:5174/`。首轮服务器在隔离端口上，访问固定地址得到 `net::ERR_CONNECTION_REFUSED`。使用项目默认端口单独复测通过，未改动断言。

## myRE 改名后的 Windows 构建

2026-12-30 在 Windows x64 用 `pnpm run build:tauri` 离线构建 mdRE `0.24.0`。输出目录为 `dist/myre-release-win-x64/`，包含构建时工作区已有的界面改动。保留版本号，未签名、安装、推送或发布。与此前同版本的包按 SHA-256 区分。

| 文件 | 字节 | SHA-256 |
| --- | ---: | --- |
| `mdRE-Tauri-win-x64/mdre.exe` | 24,952,320 | `c9158e46277c3fc516ddce182cfbcf8df81da2538729c67fbdbc63d8541470b5` |
| `mdRE-Tauri-0.24.0-win-x64-portable.zip` | 50,990,572 | `92819369245c90f71cb849b16cb94ade7dbdd4dea64e6de325d92a039346637d` |
| `mdRE-Tauri-0.24.0-win-x64-setup.exe` | 48,189,835 | `f359be9569c932726ab21a6acd20d9c209666f76081bb553698a45c07fe1d558` |

- [解包校验](../packages/desktop/test/parity/package.ts)逐一核对 ZIP 和 NSIS 中的 199 个应用文件，与程序目录一致。安装包另有安装和卸载所需的 4 个文件。两种包均未携带 Pandoc。[正式程序设置](../packages/desktop/test/parity/native.ts)显示内置转换器，无外部命令或路径。
- [真实窗口](../packages/desktop/test/parity/myre.ts)分别验证 WebAssembly 正常加载、加载失败和运行中断。三次的正文、任务状态、表格对齐、列表、脚注、布局和保存结果一致。`myre_text.wasm` 为 99,423 字节，SHA-256 前缀为 `f15c1a78`。
- 用[短章节版](#短章节版-windows-构建)在仓库外的新资料目录打开文档副本，选中“开头 📝 中英”后关闭。改用本次程序连续启动两次，选区路径和 UTF-16 偏移均相同，文档字节及摘要未变。会话已改写为 `renderedSelection`。回归用例见 [Rust](../packages/desktop/src-tauri/src/documents.rs) 和 [Electron](../packages/desktop/test/unit/specs/startup-state-storage.spec.ts)。
- [源码模式往返](../packages/desktop/test/parity/myreViews.ts)用 `1 --sections` 在短章节版和本次程序上各测千段和万段文档。4 份样本的光标、输入、模式切换、撤销重做和保存均通过。这轮只验证功能。用 [myreResults.ts](../packages/desktop/test/parity/myreResults.ts) 重新汇总改名前的 `rename` 组 8 轮存档，结果与原摘要一致。第三阶段的进度仍为 1/12 组。
- 引擎单测通过 5,369 项，跳过 76 项。WASM 测试通过 3,388 项，跳过 76 项。规范与行内解析分别通过 1,347 和 1,011 项，各套件有重复覆盖。用已安装的 Edge 运行 61 项浏览器测试，覆盖公开 API、语言、选区、跨块输入、工具栏和选项。示例验证临时引用浏览器测试包已有的 `intl-segmenter-polyfill@0.4.4`。
- 桌面单测复测通过 1,837 项，跳过 41 项。[侧栏按钮对比度](../packages/desktop/test/unit/specs/empty-state-button-contrast.spec.ts)有 2 项失败，测试仍从 `tree.vue` 和 `search.vue` 提取 `.is-text.is-has-bg` 的局部颜色规则。改名前的工作区已移除这两处规则，这次没有改动两个组件和该测试。首次超时的窗口布局测试单独和全量复测均通过。
- 该包的文件栏与搜索栏在 33 个主题下共测 66 次。初次记录 7 个主题低于各自主按钮的对比度，复核后更正为 6 个，分别是 `ayu-dark`、`ayu-mirage`、`everforest-dark`、`palenight`、`solarized-dark` 和 `tokyo-night-light`。初测只读取 `backgroundColor`，将 `one-dark` 的渐变背景当成透明色。其主按钮白字与两个渐变端点的对比度约为 3.98 和 4.31，该包的文件栏按钮为 5.65。修复与复测见[界面与焦点回归](#myre-界面与焦点回归)。

## 长文档中的短章节

[分组实现](../packages/myre/src/block/scrollPage/paragraphGroups.ts)在文档含至少 2,048 个顶层块时，把连续 8 至 15 个普通段落也放到同一个布局容器。1,024 至 2,047 块仍从连续 16 段开始分组，更短的文档保持原树。每组初次挂载最多 96 段，标题、引用、列表、表格和分隔线仍是顶层节点。myRE 单独使用时默认关闭分组，桌面端有自定义 CSS 时保持平铺。

### 分组下限的选择

先在同一个 Windows 测试宿主（`fb696cdb`）内轮换下限 16 和 8，仅改变允许分组的连续段数。使用 1,200 × 800 的 1 倍视口，主屏 150%、144 Hz。每个规模分别每 8 或每 10 段插入一个二级标题，文档顺序轮换，每轮两种下限依次运行，相邻轮交换先后。每个窗口依次打开四份文档，以零为起点，在每份文档索引为 `段数 / 2 - 6` 的正文段落末尾输入 `第二次输入📝中英测试` 共 10 个字符，保存后重读。共核对 256 份文件、2,560 次输入，事件期间窗口均可见且有焦点。

下表单位为毫秒，取中位数。“加快”按每轮文档的逐字耗时中位数比较。单字布局取 CDP 的 `LayoutDuration` 增量除以本次输入字符数。此处开启了计时探针。

| 正文段数 | 每章 8 段逐字耗时 | 加快 | 每章 10 段逐字耗时 | 加快 | 每章 10 段的单字布局 |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1,200 | 21.01 → 21.07 | 2 / 8 | 21.06 → 21.09 | 4 / 8 | 1.34 → 0.71 |
| 1,600 | 21.71 → 20.94 | 8 / 8 | 21.30 → 20.97 | 5 / 8 | 1.67 → 0.84 |
| 1,800 | 22.37 → 21.67 | 5 / 8 | 21.94 → 21.06 | 8 / 8 | 1.77 → 0.90 |
| 2,000 | 26.19 → 22.23 | 8 / 8 | 23.63 → 21.20 | 6 / 8 | 1.96 → 0.91 |
| 2,200 | 27.62 → 25.28 | 6 / 8 | 25.80 → 22.38 | 6 / 8 | 2.10 → 1.02 |
| 2,400 | 28.32 → 26.56 | 8 / 8 | 27.78 → 26.22 | 7 / 8 | 2.38 → 1.08 |
| 4,800 | 45.45 → 39.66 | 7 / 8 | 42.25 → 36.13 | 7 / 8 | 4.13 → 1.69 |
| 9,600 | 84.75 → 73.46 | 8 / 8 | 75.61 → 66.26 | 8 / 8 | 8.30 → 3.05 |

1,200 段、每章 10 段的打开中位数从 282.61 增至 300.84，8 对中仅 1 对更快。1,600 和 1,800 段的逐字差距不到 1 毫秒。按两种标题密度计算，1,800 段共 2,025 或 1,980 个顶层块，2,000 段共 2,250 或 2,200 个顶层块。选取这个分界以保留较短文档原有的挂载方式。

- 另在万段、千标题的同一文档内先改首段再改中间段。8 轮中首段逐字中位数 70.53 → 58.92，文中 78.48 → 65.57。文中完整耗时 P95 从 87.10 升至 168.85。页面从 `beforeinput` 到第二次帧回调的 P95 则从 80.80 降至 71.20。保留驱动侧较慢的样本。
- 继续把下限从 8 调到 4 时，每章 4 段的万段文档打开 2,364.70 → 2,594.96，首段输入 P95 为 188.59 → 202.61。每章 5 段时打开较快，但首段和文中输入 P95 都升高。两种密度各试了 4 轮，未采用这个下限。

### 短章节的选区与保存

- [myRE 回归](../packages/myre/src/__tests__/paragraphGroups.spec.ts)按 2,047 和 2,048 个顶层块测试连续 7、8、9、15、16 段。跨标题反选后切换到平铺，核对逻辑路径、选区方向、顺序和整篇 Markdown。常规与 Rust WASM 两组各 46 项通过。
- [实窗对照](../packages/desktop/test/parity/myreGroups.ts)使用未分组的 `f2591382`、Windows 测试宿主 `966eb072` 及后者加自定义 CSS 的配置。12 章共 2,112 个顶层块。开启分组时每章分为 96、36、8、9、15 段的五组，另 7 段平铺。首个 8 段组内插入 `更新📝` 后撤销、重做再撤销，核对每步光标和正文。选到文末后三者都从 `[143, 0]` 到 `[2099, 25]`，选择的 38,191 个 UTF-16 单元完全相同。回到文首后按相同滚动位置逐块比较布局，收起首章隐藏 175 个块，切换标签、恢复和展开均一致。
- 引文块之间省略空行、表格单元格未补齐空格时，首次编辑会重新排版。另用这种写法对照 12 章原文。旧版撤销文字后仍保留新增的 120 个换行、引用标记及空格，标签保持未保存。当前分组和自定义样式两种配置都能撤销到原文并恢复已保存状态，重做后再次撤销也一致。三者磁盘内容都没改变。
- [文中输入](../packages/desktop/test/parity/myreBench.ts)新增 `middle` 组。千段和万段分别在索引 494 和 4,994 的段落末尾编辑，按标题间距还原段落在文件中的位置。千段样本的每一段原文相同。先用 `c8742b75` 和 `5a765f60` 两版普通程序复核 48 份文件和 936 次输入，[结果校验](../packages/desktop/test/parity/myreResults.ts)拒绝 12 份故意改错的报告，包括段落错位、缺字、顺序错误与摘要不一致。

### 大纲和粘贴的宿主测试

- [标题链接](../packages/desktop/test/e2e/copy-anchor-link.spec.ts)检查带加粗中文的改名和撤销，复制结果依次为 `#my-section-计划`、`#my-section`。Electron 下直接用 CDP 发送撤销时，标题仍保留修改。[宿主按键](../packages/desktop/test/e2e/helpers.ts)改由 Electron 的 `sendInputEvent` 传入，Windows 测试宿主仍走 WebView2 键盘路径。复测大纲、重名折叠、阅读模式和选区，Windows 39 项通过、重点重复 10 项通过，Electron 选测 13 项通过。
- [空列表粘贴](../packages/desktop/test/e2e/issue-4346.spec.ts)原样本只有标题，缺少目标段落时会跳过派发。现在先确认目标，使用与 HTML 不同的纯文本备选内容，检查粘贴事件被接收、前后两段文字留下并能继续输入。另检查单项列表选区、连续删除和[表情退格](../packages/desktop/test/e2e/issue-4926-emoji-delete.spec.ts)。Windows 和 Electron 各 6 项通过。两端的复制和粘贴都在隔离环境核对，跨应用剪贴板仍需实测。
- [段中粘贴](../packages/desktop/test/e2e/crash-range-offset.spec.ts)先用方向键把光标移到 `Edit ` 和 `here.` 之间，检查粘贴加粗、斜体、行内代码、列表和表格后的整篇 Markdown。另粘贴 20 段带格式文字，左移进入前一段再右移，核对光标和全文。两项用例在 Windows 和 Electron 各跑两轮，每端 4 项通过。

### 短章节版与标题编辑版对照

2026-12-30，Windows x64，F03、F05、F06、Q01、Q03。按[同宿主比较方法](#性能验收方法)，先传[标题编辑版](#标题编辑版-windows-构建) `5a765f60`，再传[短章节版](#短章节版-windows-构建) `ec906717`。两者均为普通程序。只完成了 [12 组中的首组](HANDOFF.md#暂停位置与恢复顺序)，暂不据此判断整体性能变化。

- **已归档**　`8 rename` 常规组。系统缩放 150%，实测页面初始尺寸 1,200 × 802，测试视口 1,200 × 800，模拟 1 倍。两版交替运行 8 轮，共 16 个窗口、32 对文档。千段与万段各有两种标题密度，每份分别输入 27 和 12 个字符，合计 1,248 次输入。64 份保存结果按样本核对摘要一致。本机记录在 `dist/muya-rust-short-chapters-win-x64/measurements/from-outline-rows/muya-rename-r8/`，保留 `measurements.json` 和 `summary.json`。
- **未计入**　此前一次只得到 61/64 条记录，另一次虽有 64 条但原始缩放混用 125% 与 150%。后续 `8 rename --open` 暂停时只得到 11/64 条。保留这些记录供排查，复测时不拼接不同批次。

**复测入口**　在 `packages/desktop/` 下使用仓库外专用目录 `$results`，将 `$reference` 和 `$windows` 分别设为上述两份 `mdre.exe` 的绝对路径。沿用[对照环境](../packages/desktop/src-tauri/README.md#重复性能对照)，仅在测试进程中设置 `MDRE_TEST_DISABLE_SHELL_HISTORY=1`、`MDRE_PARITY_IDLE_SECONDS=12`、`MDRE_PARITY_MIN_COMMIT_MIB=1500`。复测期间保持缩放一致，避免同时构建或运行其他界面测试。

```powershell
node node_modules/tsx/dist/cli.mjs test/parity/myreBench.ts $results $reference $windows 8 rename --open
```

用脚本首行输出的本次目录定位 `measurements.json`，将其绝对路径传给 [`myreResults.ts`](../packages/desktop/test/parity/myreResults.ts) 复算。每组核对两版摘要、轮次、输入位置、原始和模拟视口以及保存摘要，校验通过后再将原始记录与汇总分组归档。

### 短章节版 Windows 构建

Windows x64，`0.24.0`，本机 `dist/muya-rust-short-chapters-win-x64/`。含构建时工作区已有的界面修改。第一次编译宿主时内存不足。确认前端输出未变后复用同一份前端重编宿主，离线完成两种打包，未签名、安装或发布。

| 文件 | 字节数 | SHA-256 |
| --- | ---: | --- |
| `mdRE-Tauri-win-x64/mdre.exe` | 24,947,200 | `ec9067175380dc5f2680c1ba210cb64182ba0609229edd535b6dccf4006e9345` |
| `mdRE-Tauri-0.24.0-win-x64-portable.zip` | 50,986,288 | `70555af1c83afa792764e61131113d9264a04cb43992700256cba3e684fec449` |
| `mdRE-Tauri-0.24.0-win-x64-setup.exe` | 48,189,958 | `873f700953252d18ddcda6caaf639b21a057178fc36ef9f65bec1cf8c0b0bd02` |

- 逐一比对普通程序目录、便携 ZIP 和安装包中的 199 个应用文件。与[标题编辑版](#标题编辑版-windows-构建)相比只有 `mdre.exe` 不同，WASM 摘要仍为 `dfaf5cd3`。中英文各验证 1,152 个段落、只读图表、编辑、撤销重做和保存重开。WASM 正常、加载失败及运行中断时分别核对正文、任务状态、表格对齐、列表标记、布局和保存结果。
- 用普通程序复测[重名折叠](#折叠后改成重名标题)。分别收起待改名的章节和已有目标名称的章节，逐一检查改名、撤销、重做、保存、切换标签并重启，收起状态都留在原章节。另复测[短章节的选区与保存](#短章节的选区与保存)，含不规则引用换行和表格空格的原文也通过。隔离剪贴板、外部重载、快速打开粘贴及带括号的文件名均通过。

### 内置转换与旧版对照

- Windows 版通过[宿主](../packages/desktop/src-tauri/src/conversion.rs)直接调用 [`mdre-convert`](../packages/convert/README.md)。[兼容通道](../packages/desktop/src-tauri/src/files.rs) `mt::pandoc::command` 返回 `{ command: null, native: true }`。普通程序和两种分发包均没有 `pandoc.exe`。[旧版读写对照](../packages/desktop/src-tauri/tests/conversion/quality.rs)可在测试子进程中另行指定参考程序。
- 以下两组都没有设置 `MARKTEXT_PANDOC`，系统搜索路径中也没有 Pandoc。Windows 测试宿主（`966eb072`）通过[真实拖放和菜单](../packages/desktop/test/parity/nativeConversion.ts)的 9 种导出、14 种导入、两种编辑模式、取消、缺图、损坏文件及复杂文档往返检查。另解开 DOCX、ODT、EPUB 各两份，直接解析 10 个正文 XML 或 XHTML 文件，核对 51 处文字，包括尚未保存的修改。
- 普通程序从文件副本拖入 17 份样本，覆盖 14 种扩展名。3 份复杂文档另核对合并单元格、图片内容与环绕、组合图形、文字框、公式、分节和页眉页脚。全部生成未保存的新标签，底稿及源文件字节不变。初测脚本漏了图片数据常量，退出时又因未处理保存提示而超时。复测仅在独立测试进程的提示中放弃测试草稿，程序正常退出。结果见本机 `measurements/native-imports.json`。
- [普通程序的设置窗口](../packages/desktop/test/parity/native.ts)从“图片与导出”进入，复核内置转换说明、开关和宿主返回值。另按[14 种语言](../packages/desktop/src-tauri/conversion-locales.json)在独立资料目录逐个复测，7 组使用新资料默认值，另 7 组沿用关闭菜单的配置。切换两次、切走再返回后，选择与宿主一致，未显示外部程序路径或检测按钮。记录见本机 `measurements/conversion-labels.json`。共享控件测试里的 `/test/pandoc` 是模拟返回值。

## 折叠后改成重名标题

用两个同级章节 B 和 C，B 下面有两层标题，C 下面有一层。分别收起 B 或 C，再把 B 改名为 C。两个同名标题的折叠键按文档顺序为 `["c",0]` 和 `["c",1]`。

- 原先收起 B 时，改名会展开 B，会话文件仍保存 `["b",0]`。原先收起 C 时，折叠会转给前面的新 C。用[标题编辑版](#标题编辑版-windows-构建)普通程序复现，另用修改前的 Windows 测试宿主确认[两条回归用例](../packages/desktop/test/e2e/toc-tab-state-4914.spec.ts)都在改名后失败。
- [大纲面板](../packages/desktop/src/renderer/src/components/sideBar/toc.vue)在同一标签内按标题块识别原来的分支，从同一份旧记录一次换算全部受影响的键。文档、标签与会话中的键格式不变。没有受影响的折叠时，保留原记录。
- 相关单元测试 35 项通过。Windows 测试宿主复测两项通过，含这两项的 13 份大纲与滚动测试共 47 项通过。另在两个隔离资料目录实测改名、撤销重做、保存、切到同内容的另一标签再返回、关窗和重启。磁盘正文与预期一致，两份会话区分第一个 C 和第二个 C，恢复后仍只收起原来选择的章节。

## 修改标题时更新大纲

在大纲面板打开时编辑二级标题。旧版按标题文字识别树节点。每次改名都会重建这个节点，树控件还会重新遍历整个大纲并处理其他行的 HTML。万段正文含 1,000 个标题时，连续输入四个字后只有 999 个原标签仍在树中。

[大纲行](../packages/desktop/src/renderer/src/components/sideBar/tocRows.ts)在同一标签页内按 myRE 的块标识 `slug` 复用。标题数量、顺序、层级或标识变化时重新生成树。只改文字或行内格式时更新对应行，HTML 仍经原有清理函数处理。会话中的折叠键继续由 `githubSlug` 和出现次序组成，重名时重新计算后续键。切换标签后按各自的折叠记录恢复。

- [单元测试](../packages/desktop/test/unit/specs/toc-rows.spec.ts)检查格式、同名标题、层级调整、移动、删除和缺失标识。标题及锚点相关测试共 33 项通过。Windows 测试宿主的大纲与滚动测试共 45 项通过。[改名用例](../packages/desktop/test/e2e/toc-tab-state-4914.spec.ts)在旧版发现原标签脱离文档，改后核对加粗、提示、撤销重做、折叠和换页恢复。
- [上版的 10 对面板场景](#大纲折叠和方向键)复测时，PNG、折叠键、标签、布局和可见性逐对相同。两版各 6 组键盘往返通过，新版另查当前树中的块标识无重复。详见 `measurements/outline-rows.json`。
- 分别用普通程序在首个标题末尾输入 `新章📝四`，检验每个字出现后大纲中的文字、全部标题的块标识、正文、撤销、重做和磁盘文件。4 种文档分别测带加粗和表情的标题 4 轮、纯文本标题 2 轮。24 对文件逐字节相同，两版各 96 个输入事件均在前台且有焦点。万段千标题样本中，加粗标题的逐字耗时中位数从 338.84 降至 84.73 毫秒，纯文本从 239.07 降至 80.70 毫秒。两种标题的 1,000 个原标签都保留。详见 `measurements/heading-details.json`。这组按版本先后测，下面另做交替对照。

### 标题与正文的交替对照

用[大纲折叠版](#大纲折叠版-windows-构建)和[标题编辑版](#标题编辑版-windows-构建)的普通程序交替启动。按[原有标题密度](#不同标题密度下的输入)运行 [myreBench.ts](../packages/desktop/test/parity/myreBench.ts) 的 `8 rename` 和 `8 outline`，分别在首个二级标题和首段正文末尾输入。千段每次追加 27 个字符，万段每次追加 12 个字符。两种位置各测普通、`--open`、`--events` 和 `--save`，共 256 对文件。保存内容逐对一致。新场景还检查大纲文字、加粗、定位标识和导出锚点。

单位为毫秒。输入和打开取普通组，处理取事件组，保存取保存分段组。除标明 P95 外均为中位数。“加快”按每对文档各自的输入中位数比较。逐字耗时含驱动、字体就绪和两次帧回调，不代表物理屏幕呈现时刻。

| 输入处 | 正文段数 | 标题数 | 加快 | 逐字输入 | 输入 P95 | 事件处理 | 打开 | 保存 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 标题 | 1,000 | 10 | 8 / 8 | 27.76 → 21.00 | 38.47 → 28.18 | 7.70 → 4.40 | 193.95 → 187.20 | 35.66 → 36.12 |
| 标题 | 1,000 | 100 | 8 / 8 | 48.89 → 27.76 | 69.14 → 35.54 | 30.45 → 5.50 | 293.11 → 239.80 | 38.15 → 34.35 |
| 标题 | 10,000 | 100 | 8 / 8 | 69.60 → 42.33 | 86.02 → 50.80 | 37.45 → 12.70 | 544.34 → 528.66 | 50.34 → 48.29 |
| 标题 | 10,000 | 1,000 | 8 / 8 | 364.53 → 96.89 | 487.83 → 122.95 | 290.25 → 24.45 | 1,588.10 → 1,320.21 | 41.63 → 53.81 |
| 正文 | 1,000 | 10 | 4 / 8 | 20.91 → 20.88 | 27.94 → 28.25 | 1.80 → 1.80 | 194.59 → 187.26 | 34.59 → 33.84 |
| 正文 | 1,000 | 100 | 6 / 8 | 21.09 → 20.94 | 28.19 → 28.15 | 2.00 → 2.00 | 258.94 → 237.71 | 35.90 → 33.55 |
| 正文 | 10,000 | 100 | 5 / 8 | 35.54 → 35.34 | 49.24 → 48.52 | 3.90 → 4.00 | 552.31 → 520.79 | 47.83 → 49.31 |
| 正文 | 10,000 | 1,000 | 5 / 8 | 82.79 → 77.02 | 90.51 → 103.05 | 5.60 → 5.50 | 1,607.96 → 1,353.92 | 56.24 → 62.19 |

- 普通组修改标题时，每种文档的 8 对逐篇中位数均降低。万段千标题的 96 对逐字输入都加快。事件组每版 624 次输入，均在前台且有焦点。与长任务重叠的次数由 182 降到 94，页面内超过 100 毫秒的由 100 降到 8。新版 94 次长任务重叠都出现在万段千标题样本，浏览器编辑中位数为 31.40 → 29.45 毫秒。
- 千标题文档的普通打开在两组中分别有 8/8 对加快。改名组另测打开分段，打开为 1,697.78 → 1,354.01，解析 5.25 → 5.15，编辑树挂载 198.15 → 203.85。打开总耗时包含大纲等后续工作。
- 改万段千标题的首个标题后立即保存，普通组为 38.19 → 55.24，分段保存组为 41.63 → 53.81，两组的 8 对都变慢。分段组中从送出恢复数据检查点到确认是 8.85 → 23.95，从提交保存到回执是 17.85 → 19.10。新版两次超过 200 毫秒的保存在不同环节等待，分别为检查点 174.10 和保存回执 185.00，帧回调最大间隔各为 145.90 和 146.10。两次都纳入统计。
- 改正文时万段千标题的逐字中位数有 5/8 对降低，P95 升高。事件组两版各 624 次输入全部在前台且有焦点。新版万段正文含 100 和 1,000 个标题时，浏览器编辑分别为 13.10 和 29.20，页面处理为 4.00 和 5.50。正文的逐字输入仍受标题密度影响。
- 记录位于 `measurements/from-outline-branches/`。各组由 [myreResults.ts](../packages/desktop/test/parity/myreResults.ts) 复算，另按测试原文及输入位置重新生成预期字节，回读 128 个窗口的 512 份文件，全部一致。汇总见 `paired.json` 和 `saved-bytes.json`。

### 保存快捷键与后台检查点

为复核上表的保存差异，用相同两版普通程序在 10,000 段、1,000 个标题的文档中追加 12 个字符，最后一个字符出现并核对内容后按 `Ctrl+S`，另测多等 500 毫秒再按。每种组合各 8 轮，交替启动版本并轮换文档顺序。系统缩放 150%，页面按 1 倍、1,200 × 800 测量。共用 16 个独立窗口，保存时全部可见且有焦点。

“提前”统计快捷键按下前已发出包含最终正文的检查点次数，每份文档最多计一次。“随保存”统计按键后、提交保存前的最后一个检查点携带最终正文的次数。其他列为毫秒中位数。“按键前”从最后一个 `input` 事件算到页面收到快捷键，“检查点”和“保存回执”各自包含请求与响应，“快捷键”从驱动发键算到确认标签已保存，“输入至保存”从最后一个 `input` 算到页面检测到该状态。各列独立统计。

| 输入处 | 保存时机 | 提前 | 随保存 | 按键前 | 检查点 | 保存回执 | 快捷键 | 输入至保存 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 标题 | 立即 | 8 → 0 | 0 → 8 | 365.30 → 116.15 | 9.45 → 22.80 | 18.00 → 18.00 | 38.73 → 51.43 | 399.95 → 165.45 |
| 标题 | 停 500 毫秒 | 8 → 8 | 0 → 0 | 858.85 → 625.30 | 10.55 → 9.45 | 18.45 → 18.65 | 42.09 → 38.92 | 899.00 → 660.55 |
| 正文 | 立即 | 1 → 0 | 7 → 8 | 80.80 → 79.95 | 23.25 → 21.65 | 17.90 → 17.80 | 56.99 → 51.75 | 132.80 → 133.40 |
| 正文 | 停 500 毫秒 | 8 → 8 | 0 → 0 | 587.65 → 584.35 | 10.95 → 10.80 | 18.50 → 19.25 | 43.07 → 42.75 | 627.55 → 624.15 |

- [窗口会话](../packages/desktop/src/renderer/src/services/windowSession.ts)在连续变化暂停 250 毫秒后提交恢复数据。立即保存标题改动时，旧版每份文档在快捷键之前已经发出 12 次检查点，新版为 0 次。新版的 8 次保存都需带上最终正文，检查点中位数增加 13.35 毫秒，保存回执中位数相同。多等半秒后，两版都提前提交了最终正文。保留原来的恢复与保存顺序。
- [保存计时](../packages/desktop/test/parity/saveTimings.ts)在页面核对正文，`saving.activeContent` 只记检查点是否携带当前正文。[汇总](../packages/desktop/test/parity/myreResults.ts)同时兼容没有此字段的旧数据。另跑 `2 standard --save`、`4 rename --save` 和 `4 outline --save`，回读 80 份文件核对摘要。仅万段千标题改名组从 0/4 次随保存提交变为 4/4 次。8 份旧记录和 3 份新记录均能复算，14 份损坏或缺项样本均被拒绝。见 `measurements/save-content/`。
- 独立计时还核对所有请求的响应、发出时的输入次数、当前正文是否已是最终内容及磁盘字节。一次采集结束时仍有后续请求在途，等待返回后核验通过。64 份文件均与按输入位置重建的预期内容一致。两次未完成的试跑分别遇到系统缩放改变、采集早于在途请求返回，未并入上述结果。完整记录在 `measurements/rename-save.json`。

### 标题编辑版 Windows 构建

Windows x64，`0.24.0`，本机 `dist/muya-rust-outline-rows-win-x64/`。含工作区原有的界面修改。离线构建，未签名、安装或发布。

| 文件 | 字节数 | SHA-256 |
| --- | ---: | --- |
| `mdRE-Tauri-win-x64/mdre.exe` | 24,942,080 | `5a765f6096877ec84310426943f8d4c08658d83085623f1f8acb3e903e5b90fa` |
| `mdRE-Tauri-0.24.0-win-x64-portable.zip` | 50,982,550 | `74aece9b2df88417760f800d803ae79fa6425753e540903330f6e58e8f84bda2` |
| `mdRE-Tauri-0.24.0-win-x64-setup.exe` | 48,188,220 | `bb4133aeb867a79d705dca26fc69ddc893b87ebc69c0b1f9f6148bcfd5d5439b` |

两包分别解出并核对 199 个应用文件。与大纲折叠版相比仅普通程序变化，WASM 仍为 `dfaf5cd3`。中英文各验证 1,152 个段落、只读图表、编辑、撤销重做和保存重开。隔离剪贴板、外部重载、跨段选区、自定义样式、快速打开粘贴与含括号的文件名通过。WASM 正常、加载失败和运行中断时分别核对 LF 与带 BOM 的 CRLF。

## 大纲折叠和方向键

[大纲面板](../packages/desktop/src/renderer/src/components/sideBar/toc.vue)只把有子标题的节点交给树控件展开。标题降级或升级时重新判断层级。标题折叠时保留内部各级的展开选择。焦点和当前章节高亮都沿父级查找到可见的标题，避免方向键停在隐藏的后代上。文档、偏好和会话中的折叠键格式不变。

- 旧版在没有子标题的节点上也设置了 `aria-expanded="true"`，创建空子组。含三级标题时，收起第一章后按 ↓ 仍停在第一章，从第二章按 ↑ 也回不去。[实窗用例](../packages/desktop/test/e2e/toc-bulk-toggle-5796.spec.ts)在旧版复现以上问题，另核对标题升降级、重新展开后进入子标题及递归展开、折叠。改后 Windows 测试宿主的 13 份大纲和滚动测试共 44 项通过，包含标题修改、换行、主题、标签切换、阅读与源码模式。
- 用大纲文本版和本版的普通程序，实测 1,000 个同级标题及含重复小节的 40 章文档。分别模拟 100% 和 150% 缩放，视口宽 1,200 和 850 像素。每个缩放核对两种宽度的同级标题、窄窗口的多级大纲和收起第一章、宽窗口重新展开这五个状态。
- 10 对面板 PNG 字节完全一致，标签、位置、可见性、滚动高度及分支展开数相同。截图实际为 220 × 768 和 330 × 1,152 像素。同级标题的空子组和错误展开数均为 1,000 → 0，多级大纲均为 80 → 0。两种缩放下，上下键各双向检查同级标题、收起和重新展开三种情况，能往返正确节点的场景为 4/6 → 6/6。摘要见 `measurements/outline-branches.json`。

### 大纲折叠前后的打开与输入

[大纲文本版](#大纲文本版-windows-构建)与[大纲折叠版](#大纲折叠版-windows-构建)按[相同标题密度和输入顺序](#不同标题密度下的输入)交替启动，普通、打开分段、事件分段和保存分段各 8 轮。128 对文档保存的字节一致。下表列出各组的中位数，单位为毫秒，逐字输入取普通组。每次只输入第一段正文。

| 正文段数 | 标题数 | 打开加快对数 | 普通打开 | 打开（分段计时） | 逐字输入 | 保存（分段计时） |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1,000 | 10 | 3 / 8 | 187.34 → 192.03 | 189.78 → 188.83 | 20.92 → 20.85 | 34.49 → 33.54 |
| 1,000 | 100 | 6 / 8 | 269.19 → 256.24 | 270.02 → 258.76 | 20.88 → 20.94 | 33.55 → 33.16 |
| 10,000 | 100 | 3 / 8 | 509.20 → 531.22 | 545.33 → 535.67 | 35.68 → 35.46 | 46.83 → 46.93 |
| 10,000 | 1,000 | 7 / 8 | 1,575.90 → 1,498.36 | 1,572.97 → 1,472.54 | 76.64 → 77.00 | 55.25 → 53.10 |

- 万段正文含千个标题时，普通打开 7/8 对加快，分段计时 8/8 对加快。后者的编辑树挂载为 186.70 → 193.40。只有 100 个标题时普通与分段组的打开方向相反。事件组每版 624 个字全部可见且有焦点，每版各 2 个字与长任务重叠。千标题样本的事件处理均为 5.25，浏览器编辑为 28.20 → 27.90。
- 千段、100 个标题有一次保存用时 310.35。其中页面从按下 Control 到发现标签已保存用时 169.10，检查点往返 149.60，发起实际保存到回执为 12.70。窗口可见且有焦点，最大帧间隔 8.30。页面计时以外的 141.25 无法从这组记录归因。保留全部样本，见 `measurements/from-outline-text/`。

### 大纲折叠版 Windows 构建

Windows x64，`0.24.0`，本机 `dist/muya-rust-outline-branches-win-x64/`。含工作区原有的界面修改。离线构建，未签名、安装或发布。

| 文件 | 字节数 | SHA-256 |
| --- | ---: | --- |
| `mdRE-Tauri-win-x64/mdre.exe` | 24,942,080 | `c8742b7521b745f6b8f88fd5c0c26e3a7bbe217507270152a2ffdc26b19fbb1b` |
| `mdRE-Tauri-0.24.0-win-x64-portable.zip` | 50,982,775 | `0bf79121e3559f5a32dcfd3aff506724045daf2262fb28334ecc41ff0f1d95a1` |
| `mdRE-Tauri-0.24.0-win-x64-setup.exe` | 48,186,772 | `68b8f3f8290e009a541509142bfeedda0fc5843dcd8ddef2fe3038fd827a9a5c` |

两包分别解出并核对 199 个应用文件，和大纲文本版相比只有程序变化，WASM 仍为 `dfaf5cd3`。中英文实窗分别检查 1,152 个段落、图表、撤销重做和保存重开。另验隔离剪贴板、外部重载、跨组选区和自定义样式。WASM 正常、加载失败、运行中断三条路径均核对 LF 及带 BOM 的 CRLF。快速打开的 56 组查询、4 次带方括号文件的实际打开及另 4 个窗口的粘贴、清空和输入通过。

## 正文输入时更新大纲

Windows x64，2026-12-30，F03、F05 和 Q03。正文编辑触发 [getTOC](../packages/myre/src/state/getTOC.ts) 时，原实现会重新解析每个标题。[回归用例](../packages/myre/src/__tests__/getTOC.spec.ts)只改正文，旧版仍生成两次标题 HTML。新版按标题块复用原文、标题类型和行内语法选项都未改变的结果。标题含 `[` 时，其他段落里的定义可能影响它，始终按当前事务解析。每次返回独立条目，保留块的定位键，按可见文字计算导出锚点。

- 先用旧版复现，修复后大纲、替换文档、事务和引用定义共 130 项通过。补充对照 42 个 ATX 和 Setext 标题，遍历 9 个行内语法开关的 512 种组合。分别在修改定义前、事务中及提交后对照 `dbe46e6` 的提取逻辑，并改写返回对象后重读。3,072 份快照共 129,024 项，文字、HTML、层级与锚点完全一致。
- 9 份大纲、滚动和锚点测试共 31 项在 Windows 测试宿主通过。[编辑实测](../packages/desktop/test/e2e/document-outline.spec.ts)经键盘修改正文、标题和链接定义，检查大纲中的可见文字及格式，撤销后再次核对。
- 在独立的测试窗口计时，每版各 8 个新窗口，每窗在保存前后各输入相同的 11 个字符，输入前后核对完整大纲，每次保存核对回执和磁盘字节，最后关闭重开。每种规模每版 44 字。万段正文有 1,000 个标题时，读取大纲的中位数从 11.00 降到 0.60 毫秒，整个输入事件处理从 15.90 降至 5.50。100 个标题时，大纲读取从 2.50 降至 0.40。无标题时均为 0.30。这里在输入前读过一次大纲，两版分开运行，结果只用于分解耗时。见 `measurements/outline-probe.json`。

### 不同标题密度下的输入

用[引文后正文版](#引文后正文版-windows-构建)（`c9268739`）和[大纲文本版](#大纲文本版-windows-构建)（`cbf3d370`）做同一宿主对照。运行 [myreBench.ts](../packages/desktop/test/parity/myreBench.ts) 的 `8 outline`，每隔 10 或 100 段插入一个有粗体与表情的二级标题。交替启动程序并轮换文档次序。输入期间只编辑第一段。保存后再调用大纲接口，核对文本、HTML、层级、定位键的唯一性和导出锚点。普通、`--open`、`--events`、`--save` 各 32 对，合计 128 对文档的保存字节全部一致。

时间单位为毫秒。普通组逐字配对，输入耗时包含插入请求、字体及两帧回调。末列另取 `--events` 的页面输入事件处理时间。

| 正文段数 | 标题数 | 加快字数 / 配对数 | 输入中位数 | 输入 P95 | 事件处理中位数 |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1,000 | 10 | 101 / 216 | 20.88 → 20.91 | 27.87 → 28.13 | 2.00 → 1.70 |
| 1,000 | 100 | 119 / 216 | 21.12 → 20.98 | 28.39 → 28.76 | 3.10 → 1.90 |
| 10,000 | 100 | 59 / 96 | 37.43 → 36.03 | 49.12 → 48.78 | 5.50 → 3.80 |
| 10,000 | 1,000 | 88 / 96 | 89.20 → 76.56 | 119.55 → 90.51 | 16.65 → 5.20 |

- 输入收益集中在标题密集的长文档。事件组两版各 624 字，全部可见且有焦点。与页面长任务重叠的输入从 61 次降至 2 次。1,000 个标题的文档中，96 对事件处理全部加快，浏览器编辑阶段的中位数为 28.75 → 28.40。
- 同一份文档的普通打开中位数为 1,615.61 → 1,596.83，仅 2/8 对加快。打开分段组中新版解析为 5.00，创建编辑树为 193.35。保存分段组的两种万段文档共 16 对，保存中位数 49.14 → 50.98，配对差中位数 +1.42，7/16 对加快。保留所有慢样本。复算记录位于新版的 `measurements/from-quote-reply/`。

### 大纲文本版 Windows 构建

Windows x64，`0.24.0`，本机 `dist/muya-rust-outline-text-win-x64/`。使用已有离线工具。含工作区原有界面改动，未签名、安装或发布。

| 文件 | 字节数 | SHA-256 |
| --- | ---: | --- |
| `mdRE-Tauri-win-x64/mdre.exe` | 24,941,568 | `cbf3d3702b9e87260283bced821a3e818e5858634f91abf57232f2bd7368ff10` |
| `mdRE-Tauri-0.24.0-win-x64-portable.zip` | 50,982,054 | `14423a021c0c08da91c909f46f3fc5a9ba5a2f09bf6768364b982679bcddb452` |
| `mdRE-Tauri-0.24.0-win-x64-setup.exe` | 48,184,954 | `25664b17db6e9afdd48491047c74d8ade582f9cdecf76c4b6838068694bbb37d` |

两包各 199 个应用文件按清单核对通过，与引文后正文版相比仅程序变化，嵌入的 WASM 保持 `dfaf5cd3`。正常、模块加载失败和中途异常三条路径均检查两种文件格式的列表编辑和保存。另核对中英文窗口、阅读模式、图表、外部重载、跨组选区、隔离剪贴板及自定义样式。快速打开的 56 组查询、4 次带方括号的实际文件打开和另 4 个窗口的粘贴、清空与直接输入均符合预期。

- 普通宿主离线测试 98 项通过，另跑 1 项词典检查和 21 项 Pandoc 3.8.3 对照。开启 `parity-tests` 后的程序测试 34 项通过。`mdre-convert` 171 项通过。格式检查和三个配置的 Clippy 均通过。
- myRE 常规 5,443 项、Rust 路径 3,462 项、规范 1,347 项、行内规范 1,011 项分别通过。桌面单元 1,830 项通过，38 项跳过。myRE lint、声明生成及桌面类型检查均通过。根目录 lint 无错误，保留 126 条既有警告。依赖检查无循环，有 27 条警告。

## 长文档选区颜色与样式计算

2026-12-30，Windows x64，F02、Q02、Q03。[选区样式](../packages/myre/src/assets/styles/index.css)用 `::selection` 读取各元素的局部颜色。`.mu-hide::selection` 仍将折叠的语法标记设为透明。`.mu-selection` 的排版和外观不变。

先在普通程序 `cfc1ca8a` 的 8 个隔离窗口中轮换四种样式，每种打开 32 份万段缩进文档。用 DevTools 的 `RecalcStyleDuration` 差值统计样式计算，和打开总耗时分别记录。用通用选择器替代 `*:not(.mu-hide)::selection` 后，样式计算中位数从 154.68 降至 97.98 毫秒，32 对全部减少。打开中位数从 438.75 降至 379.21 毫秒，27 对更快。抽查开头、中间和末尾的文字、元素位置与选区颜色，四组一致。此处只切换测试页面中的规则，普通构建另测。

[局部主题回归](../packages/myre/e2e/tests/inline/format-toolbar.spec.ts)给段落单独设置前景色和选区背景色，核对粗体正文、隐藏标记，以及光标进入粗体后重新显示的两个标记。仅在 `:root` 设置选区颜色时，粗体使用了根元素的默认颜色，未采用。原规则和通用规则都通过。Edge 单独运行格式工具栏、键盘选区和跨块拖选的 12 项用例，全部通过。myRE 全部样式、浏览器类型和桌面类型检查通过。myRE 的 ESLint 配置排除浏览器测试，额外用 `--no-ignore` 检查该文件，修改前后均在第 46、49 行报告 `antfu/curly`。

另测 16 对旧树清理。提前读取每个段落的 `classList` 用时中位数 2.10 毫秒，清理阶段的配对中位差为 −2.05 毫秒。第一次移除块时一次断开整棵树可节省 11.75 毫秒，但移除钩子抛错时仍需保留后续兄弟节点及折叠状态，见[中断回归](../packages/myre/src/block/scrollPage/__tests__/documentRebuild.spec.ts)。应用继续逐块清理。实验数据保存在本次构建的 `measurements/experiments/`。

### 同宿主复测选区样式

用 [myreBench.ts](../packages/desktop/test/parity/myreBench.ts) 交替运行 `cfc1ca8a` 和 `a556bd09`。普通和 `--open` 分别测 8 轮万段缩进、10 轮标准样本。因首批千段打开出现两次慢样本，两种模式分别再测 30 轮标准样本。合计 384 对文档、7,008 对逐字输入，保存字节及程序摘要已逐对核对。原始记录在 `measurements/from-paragraphs/` 和 `measurements/standard-recheck/`。

下表单位为毫秒。普通打开含字体就绪和两次帧回调。创建节点中位数取另一次开启 `--open` 的测量。“更快”按同文档的普通打开计数。

| 文档 | 每种模式对数 | 普通打开中位数 | 普通打开 P95 | 配对中位差 | 更快 | 创建节点中位数 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 万段缩进 | 32 | 484.06 → 427.68 | 604.06 → 492.77 | −61.71 | 32 | 59.30 → 60.25 |
| 万段正文与续行 | 80 | 435.62 → 368.82 | 475.28 → 405.42 | −63.34 | 78 | 59.40 → 59.00 |
| 千段正文与续行 | 80 | 137.78 → 128.48 | 154.99 → 152.79 | −6.77 | 64 | 6.80 → 6.80 |

- 万段正文与续行逐次剔除整轮，普通打开配对中位差为 −63.62 至 −63.16，P95 差为 −72.09 至 −68.97。开探针时 75/80 对更快，解析和挂载配对中位差为 0 和 −0.10。普通模式的输入 P95 为 42.11 → 42.00，保存中位数 43.26 → 43.84。
- 千段首批 20 对的 P95 为 149.27 → 264.22。旧版首批无样本超过 200，新版第 2 轮正文为 264.22，第 8 轮续行为 279.00（从 0 编号）。追加 60 对有 47 对加快，超过 200 的为 3 → 1 次。合并后两版各有 3 次超过 200，逐次剔除整轮的 P95 差仍在 −8.06 至 +40.84 之间。现有数据不足以判断千段慢打开是否改善。普通模式的输入 P95 为 27.98 → 28.15，保存中位数为 35.36 → 34.88。
- 万段缩进开启探针后 32 对均更快，打开中位数为 490.19 → 423.67，挂载配对中位差为 −0.05。两种模式所有文档均在一秒内打开。

### 普通程序的样式与帧等待

交替启动普通程序 `cfc1ca8a` 和 `a556bd09` 各 40 个新窗口。每窗按顺序打开千段正文、万段正文、千段列表续行和万段列表续行。固定 1,200 × 800 视口，320 次请求发起时窗口均有焦点、页面可见。核对文件路径、正文、磁盘内容、段落及列表项数、编辑器未修改状态、全部时点和区间之和。原始记录和独立复算在 `measurements/render-r40/`。本次使用独立脚本，按相同的页面时点补充了[可复测的入口](../packages/desktop/src-tauri/README.md#重复性能对照)。

下表单位为毫秒，页面总耗时从发起打开算到 DOM 更新后第二次帧回调。样式和布局是浏览器计数器差值，可以与其他阶段重叠。“更快”按同轮、同文档配对计数，每行 80 对。

| 文档 | 测量项 | 中位数 | P95 | 配对中位差 | 更快 |
| --- | --- | ---: | ---: | ---: | ---: |
| 千段 | 样式计算 | 17.78 → 12.02 | 18.99 → 12.51 | −5.79 | 80 |
| 千段 | 布局 | 17.96 → 17.54 | 24.46 → 23.48 | −0.23 | 48 |
| 千段 | 页面总耗时 | 140.35 → 133.60 | 153.60 → 162.30 | −7.90 | 64 |
| 万段 | 样式计算 | 158.32 → 96.39 | 167.11 → 99.20 | −61.14 | 80 |
| 万段 | 布局 | 90.75 → 93.51 | 98.09 → 103.23 | +2.05 | 24 |
| 万段 | 页面总耗时 | 432.60 → 372.30 | 454.40 → 392.80 | −62.90 | 77 |

万段同步挂载中位数 70.60 → 70.35，挂载结束到观察到 DOM 更新为 256.95 → 202.50。逐轮剔除一整轮后重算，万段页面总耗时的 P95 差在 −62.10 到 −61.30 之间，千段在 +8.50 到 +89.70 之间。千段的测试端总耗时 P95 也从 165.75 增至 174.91。

千段页面总耗时超过 200 毫秒的样本，旧版 0 次，新版 4 次。下面的轮次从 0 开始。定时器和帧回调在读取高度后同时安排。

| 轮次 | 文档 | 页面总耗时 | 发起至编辑器更新 | 样式 | 布局 | 至首帧 | 两帧间隔 | 定时器 |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 4 | 续行 | 268.0 | 28.8 | 11.66 | 23.48 | 6.3 | 132.1 | 9.2 |
| 23 | 续行 | 263.8 | 29.6 | 11.60 | 21.67 | 6.0 | 130.3 | 8.9 |
| 24 | 续行 | 300.4 | 173.4 | 13.51 | 24.84 | 8.4 | 3.3 | 11.4 |
| 30 | 正文 | 243.3 | 184.6 | 12.37 | 13.13 | 8.8 | 4.1 | 12.1 |

前两次主要等第二次帧回调，后两次在编辑器开始更新前已经过了 170 毫秒。普通程序不记录 Rust 分段，不能据此认定是磁盘、消息传递或样式修改引起。也无法反推[上一批千段慢打开](#扩大段落样本后的复核)的原因。

### 文档打开前后的等待

普通程序 `a556bd09` 跑 `render 40`，与它共用生产前端的诊断程序 `2017f793` 跑 `render-host 40`。两批各打开 160 份文档，发起请求时窗口均可见且聚焦。每批独立复核时间顺序、分段之和、程序摘要、文档与视口。诊断版两端时钟的不确定度最大为 ±2.04 毫秒。两批分开运行，不能相减推算诊断开销。

时间单位为毫秒。“请求至更新”从页面发起打开到编辑器开始接收文档。“页面总计”到 DOM 更新后的第二次帧回调，“测试端总计”到段落计数、字体及两帧等待结束。前两列时间取中位数，后两列给出中位数与 P95。明细在普通程序的 `measurements/render-cli-r40/` 和诊断程序的 `measurements/render-host-r40/`。

| 程序与段数 | 请求至更新 | 挂载结束至 DOM 通知 | 页面总计 | 测试端总计 |
| --- | ---: | ---: | ---: | ---: |
| 普通，千段 | 32.70 | 36.95 | 133.40 / 147.60 | 142.84 / 160.54 |
| 普通，万段 | 37.20 | 194.85 | 371.85 / 389.80 | 380.11 / 397.40 |
| 诊断，千段 | 32.40 | 38.25 | 137.25 / 149.20 | 146.55 / 166.45 |
| 诊断，万段 | 37.40 | 194.15 | 365.85 / 391.50 | 372.39 / 398.61 |

- **编辑器更新前**　诊断版第 26 轮千段正文等待 103.60，其中 [Document::open](../packages/desktop/src-tauri/src/documents.rs) 用了 81.11，同类样本中位数为 13.33。该函数包括路径处理、文件读取、解码和构造文档。不能用这次的分段解释此前其他窗口的慢打开。
- **连续帧之间**　普通程序第 30 轮千段续行、诊断版第 5、11 轮千段正文，两帧间隔分别为 138.30、119.10、142.10。同期零延时定时器的等待分别为 8.90、10.90、12.60。
- **测试端等待**　普通程序第 7 轮万段续行页面总计 335.60，测试端总计 492.65，其中等段落数的调用持续 467.66。诊断版第 20 轮千段续行分别为 144.40、297.24 和 277.70。等段落数的调用与页面更新重叠。两组时长之差不能当成额外的解析或绘制用时。

另对四种万段缩进文档分别跑 `open 8` 和 `layout 8`。每种方式 32 次，页面总计中位数为 398.25 和 399.30。后者在编辑树替换到 DOM 通知之间观察首次 `anchorNode` 读取。32 次均返回空节点，焦点与可见性正常，读取中位数 167.30，P95 为 192.50。[此前同一入口](#万段文档的选区读取)的中位数是 230.75。两个批次的程序和桌面状态不同。保留选区通知及[中断恢复](../packages/myre/src/block/scrollPage/__tests__/documentRebuild.spec.ts)。

诊断程序单独保存在 `dist/muya-rust-render-probe-win-x64/`，未打包。重建普通程序后，逐字节比较发现只有 PE 文件头时间戳与校验和共 5 个字节不同，两个校验和均通过独立复算。本批对照及本地包使用 `a556bd09` 原件。

### 主题与跨段选区对照

在 [themePaint.ts](../packages/desktop/test/parity/themePaint.ts) 中加入键盘选区。光标到第一段开头，按两次 `Shift+ArrowDown`，核对选区包含粗体、行内代码和下一段多语言正文。切换主题后再次将指针移出正文，等段首悬浮按钮收起。截图前后都检查窗口激活、按钮、选区和坐标。调试连接中断时，只有完成全部比较才能返回成功。

原先在 `60fc0101` 与 `cfc1ca8a` 的任务列表样本中出现过一处 14 × 12 像素差异。原图显示是表格左侧段首按钮。该次 150% 组在系统内存不足期间失去响应，调试连接断开，未计为通过。复查 `cfc1ca8a` 与 `a556bd09` 的选区时，两主题预检的浅色截图有 8 个像素相差一级灰度，均位于行内代码四角。交换启动顺序再测 4 对，2 对完全相同，另 2 对在同一位置出现相同的两种图像摘要。两个版本都出现过两种摘要，未放宽 PNG 比较。

完整复测 `cfc1ca8a` 和 `a556bd09`。每版在各自的 WebView2 测试进程中设置 1,200 × 802 视口，分别使用 100% 和 150% 像素比。行内代码、普通正文、任务列表、跨段选择各测 33 个主题。264 对的文字、选区、元素位置和整窗 PNG 逐项一致。另从磁盘读取 528 张 PNG 复算摘要，并核对全部 66 对跨段选区，见 `measurements/paint-checked.json`。截图保留在仓库外。未切换系统显示设置。

### 选区样式版 Windows 构建

在 `dist/muya-rust-selection-styles-win-x64/` 下生成普通程序 `mdRE-Tauri-win-x64/mdre.exe`，SHA-256 为 `a556bd09afea5c08a0562cd2e267880d53e1cd9bc807ef0effb782c7f42ff97e`。WASM 摘要前缀仍为 `8e210009`。保留工作区原有界面修改。首次编译与测试并行，PowerShell 异常退出，同期 Windows 有内存不足记录。检查已完成的前端后，单独用一个作业、锁定依赖离线编译，耗时 6 分 58 秒。两包分别解包比对 199 个应用文件，见 `measurements/stage.json` 和 `measurements/verified.json`。未签名、安装或发布。

| 文件 | 字节 | SHA-256 |
| --- | ---: | --- |
| `mdRE-Tauri-0.24.0-win-x64-portable.zip` | 50,981,735 | `fe24e787cb272488a9e188429d119be4b487015e10540dba021527e65ecc46d9` |
| `mdRE-Tauri-0.24.0-win-x64-setup.exe` | 48,187,423 | `355805f7c56feb22bc480e40a9ae95c8654e2ab1d2cf46a999aacbd0285151db` |

用普通程序复跑[中英文 1,152 段切换、撤销和保存重开](#创建段落时复用空元素)、[六种解析与换行组合](../packages/desktop/test/parity/myre.ts)、[组合输入与外部重载](../packages/desktop/test/parity/editing.ts)、[分组边界和自定义样式](../packages/desktop/test/parity/myreGroups.ts)，均通过。[剪贴板用例](../packages/desktop/test/parity/clipboard.ts)验证 Markdown、HTML、富文本、图像、行内选区、预览及保存。该脚本使用隔离的写入端、`DataTransfer` 和回环地址，未读写系统剪贴板。组合输入仍为 CDP 事件。

### 选区样式版与原 Electron 对照

当前普通程序 `a556bd09` 与原 Electron `51e0ba86`（`resources/app.asar` 为 `5c4989b5`）交替运行 10 轮。按[性能验收方法](#性能验收方法)核对 40 份综合记录、160 次搜索和 20 组独立滚动。各组使用同一对程序。每版搜索 1,000 个文件，独立滚动使用 1,200 × 802 视口和模拟 150% 缩放，每轮移动 1,200 次。长帧按回调间隔超过 144 Hz 下的两个刷新周期计算。每版各保存千段和万段文档 10 次，逐份核对字节。

**16 项中 15 项达标。** 快速打开等待从 300 毫秒改成 100 毫秒，[评分脚本](../packages/desktop/test/parity/results.ts)保留可见耗时，标记 `different-quick-waits`，该项不计为通过。其余 15 项每次剔除同一轮的两版记录再算，10 次均达标。重复启动降幅为 20.56% 至 22.40%。原始记录、评分和独立复算在 `measurements/migration/`。本表比较整套程序，选区样式本身的影响见[同宿主对照](#普通程序的样式与帧等待)。

除内存和占比外，单位为毫秒。输入列 P95，其余耗时和内存列中位数。变化按未舍入值计算。

| 指标 | 每版样本 | Electron | Tauri | 变化 | 目标 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 新资料启动 | 10 | 1,572.29 | 1,200.81 | −23.63% | 降 15% |
| 重复启动 | 10 | 1,451.63 | 1,139.78 | −21.48% | 降 15% |
| 合并启动 | 20 | 1,554.73 | 1,178.91 | −24.17% | 降 15% |
| 空闲私有工作集（MiB） | 20 | 189.52 | 123.61 | −34.78% | 降 20% |
| 打开千段正文 | 10 | 372.98 | 136.12 | −63.50% | 降 15% |
| 打开万段正文 | 10 | 5,122.24 | 343.74 | −93.29% | 降 15% |
| 打开表格文档 | 10 | 2,244.32 | 771.34 | −65.63% | 降 15% |
| 切回千段正文 | 100 | 154.12 | 69.77 | −54.73% | 降 15% |
| 切回表格文档 | 100 | 718.83 | 471.75 | −34.37% | 降 15% |
| 万段输入 P95 | 120 | 139.82 | 42.19 | −69.82% | 降 20% |
| 文件名搜索首批 | 50 | 63.90 | 8.80 | −86.23% | 降 15% |
| 正文搜索首批 | 50 | 64.95 | 9.80 | −84.91% | 降 15% |
| 快速打开可见 | 40 | 413.45 | 141.30 | −65.82% | 等待不同，单列 |
| 侧栏搜索可见 | 40 | 146.40 | 61.20 | −58.20% | 降 15% |
| 综合测试长帧占比 | 1,200 | 6.083% | 2.083% | −4.000 个百分点 | 不增加 |
| 独立滚动长帧占比 | 12,000 | 4.367% | 2.242% | −2.125 个百分点 | 不增加 |

**补充指标**　均以毫秒计，保留全部慢样本。

- 千段输入每版 270 字，中位数 27.83 → 20.93，P95 为 41.42 → 43.06。逐轮剔除后 P95 仍增加 0.64 至 1.98。逐字对齐两次计时，插入请求的 P95 为 28.01 → 14.17，返回后等字体和两帧的 P95 为 17.39 → 35.37。这两项 P95 不能相加。
- 千段输入超过 42 的有 8 → 17 次。新版 17 次中，10 次为首字，6 次为表情后一字，另 1 次普通输入耗时 160.16。两版各 240 个普通字的 P95 为 34.63 → 26.18。万段输入超过 150 的有 4 → 1 次。均由自动化逐字插入，未操作真实输入法候选框。
- 千段保存中位数 64.91 → 44.33，最大值 259.14 → 199.16。万段保存中位数 85.55 → 57.04，最大值 227.73 → 65.93。快速打开和侧栏搜索的 P95 分别为 532.50 → 326.50 和 205.00 → 105.90。

**两版 Tauri 均等待 100 毫秒**　另用 `9e5d24ec` 和 `a556bd09` 交替测 10 轮、1,000 个文件。核对命中、无结果、达到上限及替换查询的条数与文件名。每种模式每版 40 次。快速打开可见时间中位数 139.90 → 141.65，P95 为 310.70 → 323.00，配对中位差 +2.40，12/40 对加快。每窗首个查询都是 8 个命中，中位数 236.50 → 317.90，仅 2/10 对加快。固定顺序无法区分首次请求和特定查询的影响。侧栏中位数为 62.95 → 59.20，27/40 对加快。此组保存在 `measurements/search100/`，不计入 Electron 迁移评分。

## 创建段落时复用空元素

2026-12-30，Windows x64，`codex/t`。每个编辑器保留一个空的[段落](../packages/myre/src/block/commonMark/paragraph/index.ts)和一个空的[正文容器](../packages/myre/src/block/content/paragraphContent/index.ts)。新段落通过浅克隆取得独立元素，[关联块实例](../packages/myre/src/block/base/treeNode.ts)后才生成行内内容。缓存不含正文、光标、事件监听器、当前块或历史记录。只读状态或插入提示变化时重建正文容器模板。同名语言包更新翻译也生效。

- [节点回归](../packages/myre/src/inline/__tests__/initialMarkup.spec.ts)检查普通段落与列表、两个编辑器、重复切换文档、旧元素的属性和监听器、只读再解锁、中英文及同名语言包。与替换文档、选区、只读和图表一起跑，131 项通过。
- 在中英文普通程序中各打开一份 1,152 段文档。每份均为 12 组、1,152 个独立块。核对每段的块引用、父子关系、文本元素、可编辑属性和提示语。编辑第 576 段，撤销再重做，保留未保存内容，切到另一篇文档，在只读状态下查看 Mermaid 和时序图。返回原标签，保存、关闭再打开。逐字节核对两份文件，渲染器没有报错。
- 重跑 [myRE 实窗用例](../packages/desktop/test/parity/myre.ts)，WASM 正常、加载失败和运行中断各测 LF 及带 BOM 的 CRLF。六次的编辑、撤销重做、源码往返和保存内容一致。[组合输入事件、视口与外部重载](../packages/desktop/test/parity/editing.ts)、[跨段选区、分组边界与自定义样式](../packages/desktop/test/parity/myreGroups.ts)通过。组合事件使用 CDP，分组比较仍用 `f2591382`。

myRE 全量通过 5,440 项。单独复测 WASM 3,458 项、Markdown 规范 1,347 项、行内规范 1,011 项，均通过，覆盖范围有重叠。myRE 和浏览器测试的类型检查、重新生成声明后的桌面类型检查及 myRE ESLint 通过。Madge 扫描 373 个文件，报告 27 条警告，未检出循环依赖。根 ESLint 无错误，126 条既有警告。

桌面单测使用已核对摘要的本机 Pandoc 3.8.3。三个工作进程下 `window-layout-storage.spec.ts` 超过 5 秒，单独复跑用时 1.692 秒。保持用例和超时不变，用两个工作进程重跑全套，1,827 项通过，38 项跳过。

### 同一宿主下的段落创建对照

用普通程序 `60fc0101` 和 `cfc1ca8a` 交替运行 [myreBench.ts](../packages/desktop/test/parity/myreBench.ts)，各跑 `8 indent` 和 `10 standard`，再分别加 `--open`。两版的 WASM 摘要相同，均为 `8e210009`。两版还包含图表预览修复前后的差异，本组文档不含图表。按同轮同文档配对，144 对均核对保存字节和程序摘要。数据在 `measurements/from-headings/`。表中耗时为毫秒，配对差取每对新版减旧版后的中位数。每行的普通打开和节点创建取自分开的运行。

| 文档 | 每组对数 | 普通打开中位数 | 普通打开 P95 | 普通打开配对差 | 打开更快 | 节点创建中位数 | 创建更快 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 千段正文与续行 | 20 | 128.37 → 141.98 | 149.96 → 230.62 | +0.29 | 10 | 9.75 → 6.85 | 20 |
| 万段正文与续行 | 20 | 457.25 → 428.24 | 486.45 → 451.28 | −33.03 | 20 | 87.50 → 58.95 | 20 |
| 万段缩进 | 32 | 505.97 → 496.91 | 612.21 → 642.26 | −27.58 | 23 | 88.75 → 60.75 | 32 |

万段缩进样本在 `--open` 下的同步挂载中位数为 139.30 → 120.50，P95 为 167.40 → 141.30。新版最慢的两次完整打开为 640.2、590.1，对应旧版 554.8、498.3。其中同步挂载从 153.0、139.1 降至 119.0、117.0。额外等待发生在同步解析与挂载之外。这里无法从端到端时间推算磁盘或渲染各自的影响。

### 扩大段落样本后的复核

继续交替运行相同的 `60fc0101` 和 `cfc1ca8a`。普通打开和 `--open` 各补测 30 轮正文及续行、24 轮缩进。连同首轮，各模式有 40 轮正文及续行、32 轮缩进。保留原始慢样本。逐项核对 [myreResults.ts](../packages/desktop/test/parity/myreResults.ts) 的输出、每份文档的按键数、保存摘要和两版程序摘要。576 对文档共 9,312 对逐字输入，保存后的字节全部一致。两批合并结果分别见 `measurements/standard-recheck/combined.json` 和 `measurements/indent-recheck/combined.json`。

下表单位为毫秒。“每组对数”分别适用于普通打开和带计时的节点创建。配对差先在同轮、同文档内相减再取中位数，和两列独立中位数之差可能不同。

| 文档 | 每组对数 | 普通打开中位数 | 普通打开 P95 | 普通打开配对差 | 打开更快 | 节点创建中位数 | 创建更快 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 万段正文与续行 | 80 | 466.29 → 429.16 | 510.26 → 451.60 | −33.21 | 78 | 87.20 → 59.30 | 80 |
| 千段正文与续行 | 80 | 137.78 → 139.61 | 161.78 → 199.75 | −1.51 | 48 | 9.75 → 6.90 | 80 |
| 万段缩进 | 128 | 507.96 → 493.20 | 590.31 → 585.66 | −27.45 | 93 | 89.00 → 60.55 | 128 |

- 万段正文与续行分开看，普通打开分别有 40/40 和 38/40 对更快。逐次去掉任一整轮重算，合并后的配对中位差在 −33.34 到 −33.12 之间，P95 差在 −126.09 到 −58.63 之间。
- 千段的普通打开 P95 上升 37.97。80 个样本中，P95 取第五慢的耗时。旧版 4 次超过 190 毫秒，新版 5 次。去掉任一轮后的 P95 差在 −58.66 到 +68.05 之间。单看新增的 60 对，P95 为 161.78 → 159.34。合并后的正文和续行分开计算为 123.13 → 141.81 和 276.92 → 199.75。普通运行没有分段记录，无法追溯其中每个慢样本的具体原因。
- 万段缩进去掉任一轮后，普通打开的配对中位差在 −27.58 到 −27.37 之间，P95 差在 −10.57 到 +7.49 之间。另测的 `--open` 中，旧树清理配对中位数增加 1.35，同步挂载整体减少 28.30。打开总耗时 P95 从 576.03 增至 585.05，扣除解析、挂载后的其余时间 P95 从 437.21 增至 467.15。此值包含宿主和页面等待。不能将不同阶段的 P95 直接相加。

### 段落版 Windows 构建

普通程序位于 `dist/muya-rust-paragraph-nodes-win-x64/mdRE-Tauri-win-x64/mdre.exe`，SHA-256 前缀为 `cfc1ca8aa148c34e`。沿用工作区已有界面修改，包含[图表预览修复](#切换文档时的图表预览)。前端使用与测试相同的 WASM。宿主使用单作业、锁定版本、离线编译。核对清单和全部资源后制作本地包，分别解包比对 199 个应用文件。完整摘要见同目录上一级的 `measurements/stage.json`、`verified.json`。未签名、运行安装器或发布。

| 文件 | 字节 | SHA-256 前缀 |
| --- | ---: | --- |
| `mdRE-Tauri-0.24.0-win-x64-portable.zip` | 50,981,803 | `a51ef7cf898efabe` |
| `mdRE-Tauri-0.24.0-win-x64-setup.exe` | 48,183,557 | `b9011bed18c51d8a` |

## 万段文档的选区读取

2026-12-30，Windows x64。针对[替换编辑树之后的等待](#万段文档从读取到布局)，在诊断程序 `1a808239` 上按相同顺序分别运行 [hostTimings.ts](../packages/desktop/test/parity/hostTimings.ts) 的 `layout 8` 和 `open 8`。每组 8 个独立窗口，每窗打开四份万段缩进样本。两组分别核对路径、全文、未保存标记、段落及列表项数。下表单位为毫秒。

| 项目 | 观察选区读取，中位数 | 观察选区读取，P95 | 原始打开，中位数 | 原始打开，P95 |
| --- | ---: | ---: | ---: | ---: |
| 同步替换编辑树 | 140.80 | 152.60 | 140.85 | 160.30 |
| 替换结束至观察到 DOM 更新 | 257.50 | 301.80 | 259.15 | 313.90 |
| 期间首次读取 `Selection.anchorNode` | 230.75 | 256.90 | 未观察 | 未观察 |
| 累计样式重算 | 157.95 | 165.81 | 157.22 | 165.43 |
| 累计布局 | 82.24 | 114.64 | 78.92 | 114.52 |
| 页面发起至第二次帧回调 | 500.40 | 560.50 | 499.05 | 606.10 |

32 次首次读取都发生在同步替换结束后 0.20 毫秒内，页面均可见、有焦点，返回值均为空。调用来自 [setContent](../packages/myre/src/editor/index.ts) 结束时的[选区通知](../packages/myre/src/selection/index.ts)，经 [TextSelection.getSelection](../packages/myre/src/selection/TextSelection.ts) 读取浏览器选区。读取耗时包含浏览器同步完成样式和布局的等待，与累计值重叠。原始记录保存在 `dist/muya-rust-save-probe-win-x64/measurements/anchor-layout-*.json`，另以 `search 1` 和 `save 1` 检查其余入口。

在隔离测试窗口中另做两次试验，每次 8 份文档。先读 `rangeCount` 仍需等待，中位数 238.25 毫秒。临时在清空和恢复原生选区之间省去读取后，完整打开中位数仍为 504.95 毫秒，累计样式和布局分别为 157.08 和 90.00 毫秒。没有证据表明跳过读取能省去这部分布局工作，保留原有通知和光标恢复逻辑。

## 切换文档时的图表预览

2026-12-30，Windows x64。打开含 Mermaid 和时序图的文档后切到阅读模式，当前两张图都能打开查看器，渲染器仍报告 `Cannot read properties of null (reading 'getAttribute')`。在 [Mermaid 实窗测试](../packages/myre/e2e/tests/diagrams/mermaid.spec.ts)中连续两次替换正文，第一张图未加载完就移出文档，第二张图显示正确，同时复现这条错误。

[预览块](../packages/myre/src/block/extra/diagram/diagramPreview.ts)在上次绘制尚未完成时给新任务单独的节点，防止旧任务直接改写新预览。已完成的预览复用节点。异步返回时检查目标仍属于当前文档和当前请求。[Mermaid 队列](../packages/myre/src/utils/diagram/mermaid.ts)在加载、解析、绘图和事件绑定之间检查请求是否仍有效。当前图表的语法错误继续显示，导出不依赖编辑器的当前文档。

- 新增[四项回归](../packages/myre/src/block/extra/diagram/__tests__/diagramPreview.spec.ts)，覆盖队列中移除文档、渲染中清空代码、旧加载失败晚于新图完成、时序图等字体时被替换。四项在修改前均失败。修改后连同主题、无障碍名称、错误详情和导出测试共 50 项通过。
- Edge 159 通过 32 项图表及围栏测试，包括 12 张 Mermaid 图在同一文档中排队绘制。PlantUML 使用本地模拟响应。[桌面阅读模式](../packages/desktop/test/e2e/reading-mode.spec.ts)新增渲染器错误断言。原 Windows 测试程序连续失败 3 次，重新构建前端和宿主后连续通过 5 次。两类图表都能查看，关闭查看器后仍为只读，原文件未改变。
- 同一 Windows 测试程序通过[原生转换实窗验证](../packages/desktop/test/parity/nativeConversion.ts)，覆盖 9 种导出、14 种导入、两个编辑模式、取消、缺图、拖放、损坏文件和富文档往返。使用本机旧版清单已核对的 Pandoc 3.8.3 作独立对照。Rust 的 21 项可选转换测试、桌面读取测试 3 项、myRE 列表测试在常规和 WASM 路径下各 205 项通过。两套列表用例有重叠。程序和新包均未引入 Pandoc。

## 项内标题版验收与构建

2026-12-30，Windows x64，`codex/t`。普通版对应[项内标题](#列表项内-atx-标题)阶段，包含工作区原有界面修改。后续的[页面和宿主计时](#宿主处理和保存回执)使用独立诊断版。全部测试沿用本机已有工具，采用仓库外独立资料目录和文档副本。

- 生成 myRE 声明后，桌面类型检查通过。根目录 ESLint 报告 0 个错误、126 条警告。桌面单测 1,824 项通过、41 项跳过。单独复查侧栏移动，15 项通过，1 项因本机创建文件符号链接返回 `EPERM` 跳过。目录联接测试通过。
- 用带 `parity-tests` 的调试程序串行运行 79 个桌面用例文件。实窗 377 项通过，项目原有的 macOS 专用快捷键和旧版插表对话框用例跳过。范围包括跨块选区、快速打开、外部重载、阅读模式、源码切换、恢复、未保存内容和大纲跳转。未运行依赖系统剪贴板或 Electron 主进程专用接口的用例。阅读模式图表虽然可见，仍有一条 Mermaid 的 `getAttribute` 错误。给该用例增加渲染器错误检查后，原调试程序连续 3 次失败。
- Rust 宿主 `cargo test --locked --offline` 通过 98 项、忽略 22 项。转换测试的子进程另打印 1 项通过，不重复计数。单独运行全部词典测试通过。`mdre-convert` 通过 171 项。Rust 格式检查和 Clippy 通过，宿主另查了 `parity-tests` 特性。

在 `dist/muya-rust-item-headings-win-x64/` 使用已有普通程序和资源制作以下两包。分别解包，按[包校验脚本](../packages/desktop/test/parity/package.ts)核对应用清单、文件内容及额外文件。每包 199 个文件均匹配。完整摘要在同目录的 `measurements/stage.json` 和 `measurements/verified.json`。本地包沿用版本号，未签名、运行安装器或发布。

| 文件 | 字节 | SHA-256 前缀 |
| --- | ---: | --- |
| `mdRE-Tauri-0.24.0-win-x64-portable.zip` | 50,981,772 | `3abeef751d3388bd` |
| `mdRE-Tauri-0.24.0-win-x64-setup.exe` | 48,185,387 | `ff1bad402f805e2e` |

## 保存请求和页面更新

2026-12-30，Windows x64。为排查[列表围栏对照](#万段正文中的列表围栏)中较慢的保存，给 [myreBench.ts](../packages/desktop/test/parity/myreBench.ts) 增加独立的 `--save` 选项。普通、`--open` 和 `--events` 都不接入[保存计时](../packages/desktop/test/parity/saveTimings.ts)。每组交替运行两版程序，各 8 轮，每轮四份万段文档。输入 12 个字符后用 `Ctrl+S` 保存，检查标签状态、页面收到的保存回执和磁盘上的完整内容。测试使用独立资料目录，记录中不保存回执正文。

- 外部计时从发送快捷键前到测试脚本检测到活动标签已保存。快捷键处理器会停止 `KeyS` 事件传播，页面计时从收到 `Control` 按键开始。依次记录到最后一次检查点请求、等待检查点返回、到发送保存请求、等待 `document-saved`、页面去掉未保存标记、脚本检测到这一变更的用时。检查点包含序列化、可能的压缩、进程间传递与宿主处理。保存回执耗时也包含传输和页面事件分发。
- 同时观察帧回调、16 毫秒定时器和检测脚本的最大间隔。三者都包含在总时间内，不能与分段用时相加。诊断时额外的回调也会影响调度，数据不计入迁移评分。
- [复算](../packages/desktop/test/parity/myreResults.ts)检查分段非负、总和与页面计时一致、间隔不超过页面时长，并按同轮同文档配对。本机对一轮新记录分别改动时间、可见性、焦点、字段、样本顺序和文件摘要，12 组损坏记录均被拒绝。原围栏对照的普通、打开、输入三份汇总均可复现。

两组都以 `9e5d24ec` 作对照，分别比较围栏版 `2441ece1` 和标题版 `60fc0101`。共 128 次保存，页面全程可见且有焦点，所有回执和字节核对通过。下表每格为对照 → 对应阶段的毫秒数。

| 样本 | 保存中位数 | 保存 P95 | 检查点中位数 | 保存请求到回执中位数 | 去掉未保存标记到脚本检测中位数 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 列表围栏 | 47.39 → 48.99 | 53.18 → 196.30 | 20.20 → 20.70 | 17.10 → 17.00 | 2.85 → 4.35 |
| 项内标题 | 48.15 → 47.06 | 67.15 → 58.72 | 20.35 → 20.15 | 17.40 → 17.15 | 2.55 → 2.80 |

围栏版有两次超过 100 毫秒，分别发生在同一窗口的第二份和第一份文档。总耗时 231.26 和 196.30 毫秒，检查点占 173.00 和 161.30 毫秒，帧回调最大间隔为 145.50 和 138.70 毫秒。同期定时器最大间隔为 19.10 和 17.00 毫秒，标签更新后脚本只等了 1.50 和 1.60 毫秒。每版 32 次保存的 P95 就是第二慢的记录。标题组没有超过 100 毫秒的保存。仅凭这些样本无法归因于某一类文档、标签顺序或宿主写盘。

### 宿主处理和保存回执

2026-12-30，Windows x64。[宿主计时](../packages/desktop/test/parity/hostTimings.ts)使用带 `parity-tests` 的优化构建 `1a808239`。它和普通程序 `60fc0101` 使用同一前端及 WASM，应用目录 199 个文件中仅可执行程序有差别。测试进程通过 `MDRE_TEST_TIMINGS` 开启[计时标记](../packages/desktop/src-tauri/src/test_timing.rs)，不输出文档、文件路径或查询内容。普通程序不编译这些标记。

每个窗口用 16 次请求核对 Rust 和 WebView2 时钟。在保存前单独识别最后一次检查点，验证原生请求起止均在页面对应区间以内，允许本窗时钟误差。检查点计时包括普通 JSON 和大文档压缩传输两条入口。检查点进入 Rust 前的用时包含页面准备数据和跨进程传输，宿主处理包含解码、等待会话和更新记录。原子写入计时只覆盖 `atomic_write`，之后的文件信息和会话持久化另计。

`save 32` 在 32 个新窗口各保存四份万段文档。128 次均有焦点、可见且写回字节与普通版一致。时钟不确定度的中位数为 ±1.88 毫秒，最大 ±2.10 毫秒。外部保存中位数 45.49 毫秒、P95 为 54.26 毫秒、最大 60.79 毫秒。其中页面检查点往返中位数 19.00 毫秒，Rust 检查点处理 8.32 毫秒。保存请求到页面回执中位数 17.05 毫秒，Rust 保存处理 9.55 毫秒，其中原子写入 3.20 毫秒，更新文件信息和会话 5.38 毫秒。帧回调最大间隔 14.80 毫秒。本组没有复现普通程序上的两次长等待。

`save 8 16` 在 8 个窗口各打开四份文档，每份保存 16 次。首轮输入 12 个字符后保存，留在原光标处继续输入中文、英文和表情，每增加一个字符就保存一次。512 次保存全程可见且有焦点，每次校验编辑器、保存回执、磁盘字节，另用普通版文件和追加的字符独立重算 512 个摘要。最后 32 份文件关闭重开后首段、全文和列表内代码块全部符合预期。

连续保存的外部计时中位数为 42.78 毫秒，P95 为 51.03 毫秒。下表保留全部超过 100 毫秒的记录，时间单位为毫秒。表中的回传从 Rust 命令结束计到页面收到检查点结果。送达从页面发出保存请求计到 Rust 命令入口。该批跨进程计时的不确定度最大约 ±2.18 毫秒。

| 窗口及样本 | 本文档第几次保存 | 完整保存 | 检查点回传 | 保存请求送达 | 原子写入 | 最大帧间隔 | 定时器最大间隔 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 第 3 窗，任务项代码 | 10 | 193.9 | 141.3 | 4.6 | 4.0 | 134.2 | 17.3 |
| 第 4 窗，引用内子项代码 | 12 | 195.1 | 140.0 | 2.3 | 9.0 | 140.6 | 17.6 |
| 第 5 窗，任务项代码 | 12 | 194.8 | 2.1 | 145.4 | 3.4 | 138.6 | 17.0 |

三次主要等待都在页面与 Rust 命令之间，其中两次是检查点回传，一次是保存请求送达。帧回调同时出现长间隔，定时器仍有回调。未能分开 WebView2、系统调度和合成器各自的影响，也不能据此给普通版的历史慢样本归因。保留 `flush()`、检查点回执、磁盘冲突检查和原子写入顺序。

带 `parity-tests` 的 Rust 二进制测试 34 项通过，格式、Clippy、相关脚本 ESLint 及桌面类型检查通过。用同一优化程序复核原搜索和打开计时，每窗分别得到 12 次查询及 4 份万段文档的记录。诊断配置及复测命令见[构建说明](../packages/desktop/src-tauri/README.md#重复性能对照)。

## 列表项内引文后接正文

2026-12-30，Windows x64，F03 至 F06、Q01 和 Q03。以前遇到 `- > 原文`、空行、缩进两格的 `说明` 时整篇改用完整解析器。[Rust 扫描器](../packages/myre/rust/src/blocks/containers.rs)现在用 `ITEM_PARAGRAPH` 记录说明。[窗口端](../packages/myre/src/state/containerSpans.ts)把引文和说明还原为同一列表项下相邻的两个块。正文可再接引文或子列表。没有空行、缩进不确定、引文直接接另一个块或超过嵌套深度时仍回退。

- 修复前，[原生测试](../packages/myre/rust/src/blocks/containers.rs)和[前端边界用例](../packages/myre/test/rust/blockBoundaries.spec.ts)重现索引缺失。修复后分别通过 37 和 20 项。测试把引文与说明之间的空行删掉，同时校正全部偏移并保留同级项间的空行，确认旧索引也会被拒绝。另核对错列、错误块类型、嵌套子项和任务项。
- 15 份小样本各用 3 组解析选项和 6 种列表缩进，共 270 次往返。两批补充生成用例分别为 51,507 和 51,938 份，各用 3 组选项，轮换缩进。Rust 分别接手 72,831 和 11,965 次。逐次对照完整解析器的块树、写回、重开和再次写回，没有差异。两批含重复输入。仓库 55 份 Markdown 在三组设置下分别使用索引 54、54、51 次，全部对照一致。
- 直接以[实窗脚本](../packages/desktop/test/parity/myre.ts)中的混合列表为输入，逐一组合 6 个语法开关。旧 WASM（`8e210009`）64 次均回退，新 WASM（`dfaf5cd3`）64 次都命中，核对了引文标记、表情及后续正文的 UTF-16 范围。
- 普通程序 `c9268739` 分别正常加载 WASM、模拟加载失败和运行中断，各打开 LF、带 BOM 的 CRLF 文件。六次都单独编辑了引文后的正文，完成撤销、重做、立即保存、关闭重开以及源码往返。逐次核对引文和 Markdown 字节。正常路径两份文件均命中索引，两种回退路径没有命中。Rust 格式和 Clippy、myRE 和桌面相关脚本的 ESLint 及两端类型检查均通过。

### 万段正文中的引文后续段落

用[文件名修复版](#文件名修复版-windows-构建)（`b6996bb6`）和[引文后正文版](#引文后正文版-windows-构建)（`c9268739`）在同一台 Windows x64 上交替 8 轮。运行 [myreBench.ts](../packages/desktop/test/parity/myreBench.ts) 的 `after-quote` 组，覆盖项首引文、两次引文、任务项及外层引用中的子项。每次核对引文后的段落位置和文本。普通、`--open`、`--events`、`--save` 各 32 对，合计 128 对保存字节一致。以下单位均为毫秒。

- 普通打开中位数 448.31 → 408.71，29/32 对加快，配对差中位数 −30.66。P95 为 506.62 → 536.09，最慢一次达到 600.58。每次去掉同一轮两版样本再算，配对差中位数在 −33.42 至 −28.40 之间。
- 单独测打开步骤，解析中位数 29.50 → 5.45，32/32 对加快。创建编辑树中位数 117.70 → 114.15，24/32 对加快。完整打开耗时还包含取文件、样式与布局。
- 逐字对照每版 384 字，全部可见且有焦点。输入总时长中位数 34.84 → 34.82，P95 为 42.34 → 42.08。新版有一次帧间隔超过 100。另测保存中位数 44.13 → 44.38，15/32 对加快，未见稳定改善。原始记录与复算见新版的 `measurements/from-quick-paths/`。

### 引文后正文版 Windows 构建

Windows x64，`0.24.0`，本机 `dist/muya-rust-quote-reply-win-x64/`。含工作区原有界面改动，未签名、安装或发布。

| 文件 | 字节数 | SHA-256 |
| --- | ---: | --- |
| `mdRE-Tauri-win-x64/mdre.exe` | 24,941,568 | `c92687390c1a2e19710fab7cc7ab09e2cdd0e389a79c844566bb11f3d3a15282` |
| `mdRE-Tauri-0.24.0-win-x64-portable.zip` | 50,982,965 | `1a308fd30b7626a5ea3f15f465fdb03ae89ce4ba5fb54a0a9814e55d189c3769` |
| `mdRE-Tauri-0.24.0-win-x64-setup.exe` | 48,184,699 | `29e0c4bb4689cd65a5241dea83d8729595f33931387c016e945e314ae892ed53` |

两包各解出 199 个应用文件，按清单逐项比对通过。另核对中英文窗口各 1,152 个独立段落、编辑和阅读模式下的图表、隔离剪贴板、跨组选区、外部重载、折叠与自定义样式。4 个窗口的 56 组文件名匹配和 4 次实际打开均正确，另 4 个窗口核对粘贴、清空、直接插入中文和回车打开。见同目录的 `measurements/`。

## 列表项内 ATX 标题

2026-12-30，Windows x64，F03 至 F06、Q01 和 Q03。过去在列表项内遇到 `## 标题` 时整篇交给完整解析器。[Rust](../packages/myre/rust/src/blocks/containers.rs) 现在保留标题原文及可选的结尾井号。项首沿用列表项范围，其他位置使用独立的 `ITEM_HEADING` 范围。标题后的正文即使没有空行也另起一段。复选框后紧接标题、标题缩进不明确、含 Tab 或行尾空白，以及 Setext 写法仍回退。

- [列表项测试](../packages/myre/test/rust/listItemBlocks.spec.ts)对照两种扩展列表设置与六种写回缩进，检查空标题、相邻标题、段后标题、任务项、引用内子项、围栏和非 BMP 字符。错用旧标题、段落和续行索引时整篇回退。[大纲测试](../packages/myre/src/__tests__/getTOC.spec.ts)确认项内标题不进入文档大纲。
- 本机将 34,348 份定向样本分别交给围栏版及标题版 WASM。默认设置下能直接还原的输入从 704 份增至 11,634 份。另两组开关组合分别从 746、704 份增至 12,427、11,634 份。另测 67,644 份混合标记及缩进样本，三组分别直接还原 17,382、19,290、17,382 份。对每次命中都比较完整解析器的块树、写回、重开与再次写回，无差异。重新核对 36,078 份围栏样本及 55 份仓库文档也无差异。样本为定向组合，数量不能换算为实际用户文档的覆盖率。

- myRE 原生 36 项通过。WASM 3,380 项通过、76 项跳过，常规套件 5,358 项通过、76 项跳过，两套有重叠。语法和行内套件分别通过 1,347 和 1,011 项。Rust 格式、Clippy、myRE 的 ESLint 与类型检查、桌面类型检查及相关实窗脚本的 ESLint 通过。Madge 扫描 373 个文件，报告 27 条警告，未发现循环依赖。
- 首次并行构建和测试时 PowerShell 内存不足退出。保留已完成的前端，等测试结束后用单作业离线编译得到 `dist/muya-rust-item-headings-win-x64/`（`60fc0101`），校验 199 个应用文件。前端包含已测试的 WASM（`8e210009`）。[实窗验证](../packages/desktop/test/parity/myre.ts)分别走正常、加载失败和运行中断，在 LF、带 BOM 的 CRLF 文件中检查列表内标题及文档大纲，编辑命令和标题，撤销、重做、立即保存、关闭重开，再切到源码模式逐字核对。六次都通过，正常路径两份文档均使用 Rust 索引，两种回退路径均未使用。切回所见即所得后再次核对标题、代码和磁盘字节。

- [实窗编辑](../packages/desktop/test/parity/editing.ts)和[跨段分组](../packages/desktop/test/parity/myreGroups.ts)通过。分组测试首次误用已分组的 `9e5d24ec` 作旧版，旧版零分组断言实际得到 13。换回未分组的 `f2591382` 后，旧版、标题版及其自定义样式下的布局、跨段选区、折叠与保存对照一致。保留原断言，构建说明单列了该脚本的对照程序。合成输入经 CDP 驱动，复制粘贴使用内存数据。

## 列表项内围栏

2026-12-30，Windows x64，F03 至 F06、Q01 和 Q03。用[现有序列化样本](../packages/myre/src/state/__tests__/listSerialization.spec.ts)中的运行命令、代码后正文和项首图表复现整篇回退。[Rust 扫描器](../packages/myre/rust/src/blocks/containers.rs)为起止标记相同、缩进明确的围栏保留完整 UTF-16 范围。[窗口端](../packages/myre/src/state/containerSpans.ts)核对标记、引用前缀与正文列。代码内部的空行不改变列表松紧，代码后的普通段落可以没有空行。

- [针对性回归](../packages/myre/test/rust/listItemBlocks.spec.ts)使用两种扩展列表配置、两种代码空行修剪设置、六种列表缩进，核对文档树、写回、重开和二次保存。另改动旧索引的结束位置、块类型、正文缩进和外层引用标记，均拒用整篇索引。把已有的列表序列化用例加入 WASM 套件。
- 复选框后直接接围栏时，完整解析器可能把首行解析为普通文字。嵌套项的标记后紧接 Tab 时，按实际列还原的代码可能多出前导空格。两种写法都交回完整解析器。保留任务项正文后另起一行的围栏。组合测试还检出了[图表与 GFM 数学围栏的写回问题](#图表与-gfm-数学围栏)。
- 第一批组合输入去重后 36,078 份。默认配置、启用扩展及修剪、关闭相关扩展三组中，旧 WASM `ea154647` 全部回退。新 WASM `f0fdd904` 分别直接还原 11,693、12,172、11,693 份。另生成 79,718 份侧重 Tab、缩进和引用的输入，分别直接还原 12,212、13,820、12,212 份。两批分别统计，命中数不代表实际文档覆盖率。直接还原的输入逐份与完整解析器比较，两次解析和写回都相同。55 份非归档 Markdown 也通过三种设置的对照，直接还原数分别为 54、54、51。
- myRE 原生 35 项通过。WASM 3,376 项通过、76 项跳过。常规语法套件通过 1,347 项，行内套件通过 1,011 项。Rust 格式、Clippy、myRE 和桌面类型检查及涉及文件的 ESLint 通过。
- 在本机 `dist/muya-rust-item-fences-win-x64/` 的阶段程序 `2441ece1` 上[实窗验证](../packages/desktop/test/parity/myre.ts)。正常加载、拒绝加载和编辑时中断分别测试 LF 与带 BOM 的 CRLF，检查引文及子列表后，编辑列表项内的 shell 命令、撤销、重做、立即保存和关闭重开。三种路径均保留第二个围栏的四个波浪号和代码自身的前后空格。初测预期多写了一个空行，按原有的不同标记列表相邻写回规则核对后，三条路径均通过。正常加载时两份文档都核对了 Rust 索引，另外两条路径未使用该索引。199 个应用文件已核对。该次前端构建早于列表标记验证函数的提取，后续整体验证使用重新构建的程序。

### 万段正文中的列表围栏

Windows x64，`9e5d24ec` 对 `2441ece1`。用 [myreBench.ts](../packages/desktop/test/parity/myreBench.ts) 的 `8 item-fences` 交替运行两份程序。每轮各打开项首围栏、段后围栏、任务项代码和引用内子项代码四份万段文档。普通、`--open` 和 `--events` 各自独立运行。共 192 次保存，均按预期字节写回。[复算工具](../packages/desktop/test/parity/myreResults.ts)核对每组程序摘要和配对记录。时间单位为毫秒。

| 模式及指标 | 中位数 | P95 | 围栏版更快 | 配对差值中位数 |
| --- | ---: | ---: | ---: | ---: |
| 普通，完整打开 | 533.21 → 513.73 | 597.78 → 582.76 | 27 / 32 | −27.69 |
| 普通，单字输入 | 35.21 → 35.20 | 51.35 → 46.33 | 210 / 384 | −0.13 |
| 普通，保存 | 48.05 → 46.26 | 52.20 → 72.94 | 15 / 32 | +0.76 |
| `--open`，解析 | 33.30 → 5.70 | 49.30 → 12.00 | 32 / 32 | −28.50 |
| `--open`，挂载 | 142.70 → 144.70 | 159.10 → 167.60 | 17 / 32 | −0.80 |

两列分布各自计算中位数，配对差值按同轮同文档先相减再取中位数。逐轮留出一轮后，完整打开的配对中位数仍缩短 26.12 至 29.74 毫秒。`--events` 两边各 384 次输入均有焦点。保存 P95 在 `--open` 下为 53.03 → 73.65，在 `--events` 下为 52.00 → 61.47。保存计时包含快捷键、检查点、写盘、页面更新和观测等待，单凭这三组结果无法定位变慢的环节。

## 图表与 GFM 数学围栏

2026-12-30，F03、F05。正文含独占一行的三个反引号时，用波浪号或更长围栏导入图表，再编辑其他段落并写回。原序列化器固定输出三个反引号，重开会把正文提前截断并拆出新块。在列表项组合对照中，17 份 Mermaid 输入共 47 组配置出现了这种变化。完整解析和 Rust 解析得到同样的错误写回。

[写回逻辑](../packages/myre/src/state/stateToMarkdown.ts)现在给图表和 GFM 数学块复用代码块的围栏长度计算。闭合标记必须长于正文中独立成行的同类标记，普通代码、行内标记和美元符号数学块仍遵守各自原有规则。[回归](../packages/myre/src/state/__tests__/blockSerialization.spec.ts)覆盖 Mermaid、PlantUML、Vega-Lite、Flowchart、Sequence 和 GFM 数学，分别检查顶层和列表项、三个和五个反引号、重开与二次写回。修改前六个类型均失败。修改后普通测试 63 项、旧版 WASM 下的块序列化测试 57 项通过，47 组原样本重开都保持文档树。

## 新窗口与重复输入

2026-12-29，Windows x64，普通程序 `9e5d24ec`。用[实窗输入诊断](../packages/desktop/test/parity/inputTimings.ts)复查[首个表情前后的输入](#首个表情前后的输入)。千段、万段各 8 个新窗口，每窗连续输入四遍相同的 81 个字符。每遍以“测”开始，在“参考”和“文字”之间轮换汉、📝、𠮷、✎，每种四次，按窗口轮换起始位置。每遍都实际按 `Ctrl+S`。共 5,184 次输入和 64 次保存，逐次核对回执正文与 UTF-8 文件字节，16 次关闭重开都与预期一致。视口固定为 1,200 × 800、设备像素比 1，窗口全程可见且聚焦，没有收到网页字体加载事件。

下表取每窗第一遍的对应字符（每组 8 次），对比同窗后三遍相同位置的字符（每组 24 次）。数字为中位数，单位为毫秒。浏览器编辑从 `beforeinput` 冒泡计至 `input` 捕获，事件处理计至其后微任务，首帧等待从字体就绪起算。完整输入包括自动化往返和两次帧回调。

| 段落 | 位置 | 浏览器编辑 | 事件处理 | 首帧等待 | 完整输入 |
| ---: | --- | ---: | ---: | ---: | ---: |
| 1,000 | 首字“测” | 2.80 → 2.60 | 9.40 → 1.70 | 1.05 → 1.00 | 29.97 → 18.48 |
| 1,000 | 第一个 📝 | 9.20 → 2.50 | 1.90 → 1.40 | 0.90 → 2.05 | 42.72 → 20.76 |
| 1,000 | 其后的“文” | 2.25 → 2.50 | 2.20 → 1.60 | 21.70 → 1.30 | 34.84 → 20.95 |
| 10,000 | 首字“测” | 12.00 → 11.55 | 12.00 → 3.50 | 0.85 → 0.70 | 44.61 → 32.93 |
| 10,000 | 第一个 📝 | 18.55 → 11.60 | 3.70 → 3.20 | 0.65 → 0.60 | 50.86 → 31.18 |
| 10,000 | 其后的“文” | 11.30 → 11.60 | 3.95 → 3.40 | 6.25 → 0.70 | 37.12 → 34.96 |

16 个窗口中首字处理都比同窗后三次的中位数慢，差值在 7.60 到 9.70 之间。第一个 📝 之后的首帧等待没有逐窗一致变慢。先输入 ✎ 时，首个 📝 的浏览器编辑中位数较低，千段为 3.75 对 14.95，万段为 13.00 对 23.50。每种次序只有 4 个窗口，其他字符的位置也发生了变化，不能据此判定是系统字体首次使用导致。

两组的完整输入中位数分别为 20.90 和 34.66，P95 为 28.02 和 42.26。保存请求发出到收到页面保存事件的中位数为 12.45 和 16.95，从按下快捷键到未保存标记消失的中位数为 35.08 和 45.59。两组原始记录和汇总分别在本机 `dist/muya-rust-quick-local-win-x64/measurements/input-1000/` 与 `input-10000/`。

持续记录的帧回调中分别有 12 和 20 次间隔超过 100。同一窗口内，相邻两次长间隔的起点相距 4,979.30 至 5,012.50。并行的 16 毫秒定时器最大间隔分别为 34.10 和 54.40。两组各仅一次页面输入从字体就绪到第二次帧回调超过 100。本机只枚举到一块逻辑屏幕，本次没有切换显示设备。自动化文本插入未覆盖真实输入法候选。

### 短章节版的首次输入与脚本编译

2026-12-30，[短章节版](#短章节版-windows-构建)普通程序 `ec906717`，Windows x64，主屏 150%、144 Hz，测试视口 1,200 × 800，模拟 1 倍。用[连续输入](../packages/desktop/test/parity/inputTimings.ts)分别跑常规和 `--compile` 两组。每组在千段和万段规模各用 8 个新窗口，每窗 4 遍同一序列，每遍 81 次输入后保存。共 32 个窗口、10,368 次输入、128 次保存和 32 次重开。每次保存回执、文件字节与独立构造的预期结果一致，全部摘要与[粘贴修复版](#粘贴修复版连续输入)相同。两组均保持窗口可见且有焦点。测试使用自动化文本插入。

下表为常规组，单位为毫秒。箭头左边取每窗第一遍，右边合并同窗后三遍的相同位置，均为中位数。“首字差值”先在每窗用第一次减去后三次的中位数，再取 8 窗中位数。表情列取每遍首次出现的 📝，“文”是紧随其后的字符。最后两列各统计 2,592 次完整输入。

| 段数 | 首字“测”的事件处理 | 首字差值 | 📝 的浏览器编辑 | “文”等待首帧 | 完整输入中位数 | P95 |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1,000 | 9.40 → 1.60 | 7.75 | 9.05 → 2.50 | 12.35 → 1.60 | 20.85 | 27.93 |
| 10,000 | 12.20 → 3.55 | 8.60 | 18.70 → 12.20 | 0.60 → 0.60 | 34.63 | 55.35 |

常规组千段的首字处理在 8 个窗口中均多用 7.60–8.30 毫秒，万段多用 5.20–8.80 毫秒。帧间隔超过 100 毫秒的次数分别为 9 和 15，同窗相邻两次的起点相距约 4,986–5,015 毫秒。页面定时器最大间隔分别为 43.90 和 86.30 毫秒。

再用[编译追踪](../packages/desktop/test/parity/inputCompilation.ts)单独测量。只统计页面所属渲染线程的 `V8.CompileCode`，裁到 `input` 捕获至处理后微任务之间，重叠部分只计一次，不另加解析及生成字节码的时间。页面与追踪时钟在首尾标记处的偏移变化最大为 0.135 毫秒。下表的占比和剩余处理时间都先按单次事件计算，再取中位数。

| 段数 | 首字处理 | 其中与编译重合 | 首次编译占比 | 其余首字处理 | 第二字与编译重合 |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1,000 | 10.55 → 1.70 | 5.09 → 0.00 | 48.21% | 5.46 → 1.70 | 0.88 → 0.00 |
| 10,000 | 12.60 → 3.55 | 5.06 → 0.00 | 39.94% | 7.59 → 3.55 | 0.85 → 0.00 |

16 个窗口的首字处理分别涉及 163 或 164 次编译事件，后面三遍的首字均为零次。首字后的浏览器编辑、帧等待应单独分析。追踪本身会增加开销，不能把重合时间直接当作可缩短的输入时间。未提前触发编辑、改写历史或移动光标来预热代码。记录保存在本机构建目录下的 `measurements/input-{1000,10000}/` 和 `measurements/input-compile-{1000,10000}/`。

### 帧间隔与垂直同步查询

2026-12-30，Windows x64，同一块 144 Hz 屏幕，系统缩放 150%。[追踪助手](../packages/desktop/test/parity/webviewTrace.ts)用首尾两次页面标记将浏览器时间换算到页面时钟，只取 `GpuVSyncThread` 上的 `WinVSyncProvider::GetVSyncIntervalIfAvailable`。线程 CPU 时间和经过时间分列。浏览器报告丢失事件、缺少查询或时钟偏移变化达到 1 毫秒，整组不用于统计。运行方法见[性能对照](../packages/desktop/src-tauri/README.md#重复性能对照)。

**不输入也可复现。** 普通程序 `ec906717` 打开仅含标题和首段的文档，连续记录 `requestAnimationFrame`、16 毫秒定时器和页面长任务。每种条件 4 个可见且有焦点的窗口，每窗 12.5 秒。原始视口 1,200 × 802，固定视口 1,200 × 800、模拟 1 倍。下表长间隔均指帧回调相距超过 100 毫秒。

| 条件 | 长间隔次数 | 间隔中位数（毫秒） | 与查询重合超过 100 毫秒的次数 |
| --- | ---: | ---: | ---: |
| 原始视口，静止 | 11 | 138.6 | 11 |
| 固定视口，静止 | 9 | 131.3 | 9 |
| 固定视口，每帧平移 8 × 8 像素色块 | 8 | 135.8 | 8 |
| 固定视口，静止，不启用追踪 | 10 | 125.3 | 未追踪 |

前三组 28 次重合最短 102.34 毫秒，单次查询消耗的线程 CPU 时间最多 0.277 毫秒。四组均无页面长任务与长间隔重合，定时器最大间隔为 45.9 毫秒。固定视口中相邻长间隔的起点相距约 5 秒。原始视口有一窗出现 5 次长间隔，最短只相隔 388 毫秒。

**连续输入。** [输入测试](../packages/desktop/test/parity/inputTimings.ts)加 `--vsync`，千段和万段各 8 窗，分别输入 2,592 次。逐次核对 64 个保存回执和文件，16 次关闭重开均通过。千段 14 次、万段 19 次长间隔都与垂直同步查询重合至少 127.14 毫秒。但从 `beforeinput` 到第二帧的页面计时区间，只与其中 4 次和 2 次相交。

两组自动化计时分别有 26 和 15 次超过 100 毫秒，页面计时却只有千段的 1 次超过 100 毫秒。这次处理 `input` 用了 1.6 毫秒，首帧到第二帧相距 144.7 毫秒。千段有 16 次慢记录集中在最后一个窗口，最慢一次自动化耗时 890.1 毫秒，页面计时 8.7 毫秒。自动化另含输入命令往返，以及命令返回后再次等待字体就绪和两帧的时间。未按这些异常值删除窗口。

**保存。** [保存诊断程序](#宿主处理和保存回执) `1a808239` 在当前显示环境重跑 `save 8 16`，另跑一组 `save 8 16 --vsync`。每组 8 个窗口、每窗 4 份万段文档，每份连续保存 16 次，32 份文件均关闭并重开。两组各 512 次的文件摘要、样本顺序及序号均与此前 100% 缩放的记录一致。所有新记录中，页面可见、有焦点，检查点均带有当前正文。按整窗追踪的首轮在第 5 窗未取得完整记录，整轮排除。[保存测试](../packages/desktop/test/parity/hostTimings.ts)改为每份文档单独追踪，首尾标记的最大偏移变化为 0.147 毫秒。

| 系统缩放和追踪条件 | 保存中位数（毫秒） | P95（毫秒） | 原子写入中位数（毫秒） | 保存超过 100 毫秒 | 其中页面内超过 100 毫秒 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 100%，历史对照 | 42.78 | 51.03 | 3.15 | 3 | 3 |
| 150%，常规 | 43.40 | 58.22 | 3.07 | 5 | 4 |
| 150%，追踪 | 44.25 | 76.87 | 3.16 | 3 | 1 |

追踪组最慢一次用时 219.58 毫秒。页面从收到 Control 键到检测出已保存占 215.20 毫秒，其中帧间隔 148.40 毫秒。计入时钟误差后，从 Control 到发出检查点请求仍有至少 137.74 毫秒与一次垂直同步查询重合。该次原子写入为 3.26 毫秒。另两次页面内只有 43.10 和 66.50 毫秒，页面测量区间以外各有约 140 毫秒，不能全部归到保存逻辑。

追踪有额外开销，不计入迁移成绩。时间重合只能定位等待发生的区间，未区分 WebView2、驱动或其他系统因素。未更改屏幕和图形设置。输入与空闲记录在本机 `dist/muya-rust-short-chapters-win-x64/measurements/frame-gap-*-v1.json`，保存对照在 `dist/muya-rust-save-probe-win-x64/measurements/save-loop-vsync150-checks.json`。

## 宿主与页面分段计时

2026-12-29，Windows x64。[单独构建](../packages/desktop/src-tauri/README.md#重复性能对照)带 `parity-tests` 的优化程序 `f8b70505`，使用普通前端。每组启动 8 个独立窗口，视口均为 1,200 × 800、设备像素比 1。每个窗口用 16 个串行请求约束 Rust 单调时钟与页面时钟的偏移。跨端间隔采用区间中点，最大半宽分别为 1.81 和 2.16 毫秒以内。以下时间单位为毫秒，分段可以重叠。原始记录和汇总在本机 `dist/muya-rust-host-probe-win-x64/measurements/` 下的 `search/` 和 `open/`。

### 目录搜索到可见结果

[搜索计时](../packages/desktop/test/parity/hostTimings.ts)复用[可见结果校验](../packages/desktop/test/parity/search.ts)。每窗对 1,000 个文件进行 3 组查询，每组包含少量匹配、无结果、达到上限和换词。按最终请求的 `searchId` 区分开始回执、结果批次与结束事件。达到 30 条上限的查询还核对第 31 条触发截断和取消。96 次均通过。

| 同一查询内的间隔 | 中位数 | P95 | 最大值 |
| --- | ---: | ---: | ---: |
| 末键松开至发起请求 | 103.30 | 106.90 | 108.40 |
| 页面发起至 Rust 命令入口 | 2.23 | 2.74 | 89.51 |
| 路径授权 | 0.35 | 0.48 | 0.61 |
| 发起线程至进入工作函数 | 1.10 | 5.01 | 12.70 |
| 页面发起至收到开始回执 | 5.25 | 14.40 | 95.20 |
| Rust 准备目录扫描至发出结束事件前 | 11.36 | 15.52 | 23.42 |
| 页面发起至收到结束事件 | 17.35 | 26.40 | 111.90 |
| 结果列表更新至两帧后确认可见 | 16.90 | 111.90 | 176.00 |
| 末键按下至确认可见 | 142.35 | 241.30 | 312.70 |

完整时间超过 200 的有 11 次，其中 6 次在列表更新后等了 100 以上。开始回执最慢的那次，进 Rust 前已用约 89.51。扫描计时包含生成参数、执行、结果传送和回收。两次帧回调只用于复核可见状态，不能据此计算 GPU 绘制时间。本组与[不同等待的对照](#两种等待时间的实窗对照)分开运行。

### 万段文档从读取到布局

轮换[四种缩进样本](#缩进样本的慢打开)的打开顺序，32 次都核对当前路径、全文、保存状态、段落和列表项数量。编辑器订阅可能在探针的 `document-opened` 监听器之前同步完成挂载。用 Pinia 的 `UPDATE_CURRENT_FILE` 开始时间标记页面接手，另取浏览器的累计样式与布局计数。

| 同一文档内的间隔 | 中位数 | P95 | 最大值 |
| --- | ---: | ---: | ---: |
| Rust 打开和读取文档 | 16.30 | 17.95 | 21.42 |
| 提交当前窗口的待处理编辑 | 7.44 | 9.70 | 36.69 |
| 宿主开始发送至页面开始更新 | 7.44 | 11.60 | 13.88 |
| 解析 | 5.70 | 13.70 | 16.80 |
| 同步替换编辑树 | 141.90 | 152.30 | 154.10 |
| 替换结束至观察到 DOM 更新 | 262.70 | 306.50 | 319.80 |
| 累计样式计算 | 156.50 | 166.23 | 200.39 |
| 累计布局 | 78.91 | 115.11 | 118.03 |
| 页面发起至第二次帧回调 | 502.00 | 554.60 | 566.00 |

观察到 DOM 更新后，读取 `scrollHeight` 的剩余等待最大仅 0.60，无法用这一次读取代替累计布局。最长一次打开的累计样式计算为 200.39，布局 89.60。本组未复现秒级停顿。后续排查优先看编辑树替换和触发样式重算的位置，保留跨段选择、全文跳转和光标可见性。

## 快速打开的本地结果

2026-12-29，Windows x64，F02、F09、Q03。接手时工作区已经将最近文件和已开标签改为立即匹配，工作区查询改为停输 100 毫秒后发起。旧程序 `4313184a` 的等待仍为 300 毫秒。无工作区或空查询不发起目录搜索。换词和关闭取消上一次等待或搜索，工作区结果按路径去重，已移除的最近记录不能由旧结果补回。

在 [快速打开实窗用例](../packages/desktop/test/e2e/quick-open-recent.spec.ts)中，选中第二个本地匹配项，等工作区补入第三项，再移除第一条最近记录。修改前键盘选中项移到工作区文件，修改后仍为原文件。选择按路径保留，只有移除选中项本身才回到相邻行。覆盖换词立即回车、无按键松开的输入、关闭后重开和结果合并前回车。测试不操作系统剪贴板。

- 11 项快速打开单测通过。桌面全量首次运行时 `window-layout-storage.spec.ts` 在 5 秒处超时。原用例单独复测通过，原超时下用 4 个工作进程复测全量通过 1,824 项、跳过 41 项。Vue 类型检查通过。根 ESLint 无错误，126 条既有警告。
- 用 `parity-tests` 调试程序运行快速打开、命令面板、语言切换、多根目录和搜索 IPC，11 项通过。myRE 原生 34 项、WASM 3,313 项通过，后者跳过 76 项。myRE 的类型检查、ESLint、Rust 格式与 Clippy 通过。
- [可见结果](../packages/desktop/test/parity/search.ts)按每个程序单独校验等待，零命中在两帧后还要看见空结果提示。[复算](../packages/desktop/test/parity/results.ts)拒绝混合或缺失等待值。旧记录两版都没有该字段时按 300 毫秒复核。等待不同时保留实测时延，快速打开一项不计入迁移达标数。历史 10 轮记录复算仍为 16 / 16。

### 快速打开的粘贴与输入法选词

2026-12-30，Windows x64，F02、F09。普通程序 `a556bd09` 的两个全新测试窗口分别打开同一个包含 100 个文件的目录。快速打开先输入 `commonz`，再直接填入 `rarez`。等待 1.2 秒后两次仍显示旧查询的 30 项，补一次退格再键入 `z` 才显示正确的 8 项。清空后直接插入 `笔记-10-rarez` 均未出现目标。之前的换词用例在填入后还按过回车，能防止误开旧项，未检查输入后列表能否自行刷新。

[命令面板](../packages/desktop/src/renderer/src/components/commandPalette/index.vue)现在跟随输入框已确认的值过滤命令、最近记录、已开标签和目录。如果只是改变首尾空格，保留选中项和当前搜索。组合期间将方向键留给输入法。若按下回车时正在选词，即使松开前已结束组合，也不执行命令。工作区等待仍为 100 毫秒。

- 首次使用旧调试程序时未找到测试驱动。重建配套前端与宿主后，原实现的中文过滤仍列出“保存”等无关命令，换词用例缺少目标，选词方向键遭拦截。核对中文资源后，[语言切换用例](../packages/desktop/test/e2e/command-palette-localization.spec.ts)要求完整结果恰为“快速打开”和“快速打开最近使用”。
- [快速打开](../packages/desktop/test/e2e/quick-open-recent.spec.ts)在旧查询等待期间整段换词、清空、直接插入中文，再按回车核对实际打开的内容。模拟组合输入时保留两个候选文件，提交中文后收窄到一个。第一次回车松开时面板仍聚焦，第二次打开目标文件。[命令面板](../packages/desktop/test/e2e/command-palette.spec.ts)获取焦点后收到迟到的 `Ctrl+Shift+P` 松键事件，首项仍未选中，按向下键才选中。
- 三个文件的 10 项实窗检查连续 3 轮通过。另有 16 项快速打开与最近记录的单元用例通过。
- 增加由 WebView2 处理组合文本的路径。通过 `Input.imeSetComposition` 输入 `zhong` 后取消，确认恢复原查询和两条结果。再组合 `zhongwen`，用 `Input.insertText` 提交“中文”。选词、无松键换词和命令语言切换各重复 5 轮，15 项通过。方向键和确认键的事件由测试发送，未操作 Windows 候选窗口或系统剪贴板。

### 粘贴修复版 Windows 构建

普通程序在 `dist/muya-rust-palette-input-win-x64/` 下。使用已核对的本地工具、锁文件和离线依赖构建。此包包含构建时工作区的界面修改，版本号保持 `0.24.0`。未签名、安装或发布。

| 文件 | 字节数 | SHA-256 |
| --- | ---: | --- |
| `mdRE-Tauri-win-x64/mdre.exe` | 24,940,544 | `477225428169f1ea0e1b590e43f715f5f52f884c39df0f906b8c59e58cef8451` |
| `mdRE-Tauri-0.24.0-win-x64-portable.zip` | 50,981,722 | `aae7e1930131c3c5dda276be00fd7924e9a8c7dd6d4d7ade8f0f2e6b6f68462a` |
| `mdRE-Tauri-0.24.0-win-x64-setup.exe` | 48,185,506 | `8632ae1faa7ff0cf30d447975004fb0b437ddbd0409e1511bda43a0f1a126e18` |

- 解开两种包后，各自与普通程序目录核对 199 个文件。检查资源清单、生产前端内嵌 WASM（`8e210009`）与测试标记，记录在 `measurements/stage.json` 及 `verified.json`。安装程序额外包含卸载文件和三个安装界面资源。
- 英文、中文普通窗口各核对 1,152 个段落的块实例与提示，完成编辑、撤销重做、只读图表切换、保存和重开。另测隔离剪贴板、组合事件、外部重载、跨段选区、分组边界和自定义样式。WASM 正常、回退和运行中断分别验证 LF 与带 BOM 的 CRLF，保存结果一致。
- 对照前述 100 个文件的[粘贴问题](#快速打开的粘贴与输入法选词)，普通程序复测 4 个新窗口。每次整段替换后均为 8 项，清空后无旧项残留，直接插入中文文件名后恰好剩 1 项。按回车后核对打开的路径和完整正文，4 次均正确。

### 粘贴修复版连续输入

普通程序 `47722542` 复用[新窗口与重复输入](#新窗口与重复输入)的顺序、视口和计时方法。每种规模各 8 个窗口，每窗 4 遍，共 5,184 次输入。64 次保存的回执、文件字节以及 16 次重开均正确。逐次核对，保存摘要均与 `9e5d24ec` 一致。原始记录在本次构建的 `measurements/input-1000/` 和 `input-10000/`。

下表中箭头从第一遍指向同窗后三遍的同一位置，均为中位数。最后两列取每种规模全部 2,592 次输入，单位为毫秒。

| 段落 | 首字“测”的事件处理 | 第一个 📝 的浏览器编辑 | 紧接的“文”等待首帧 | 完整输入中位数 | 完整输入 P95 |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1,000 | 9.35 → 1.65 | 9.05 → 2.40 | 13.75 → 1.45 | 20.84 | 27.35 |
| 10,000 | 12.00 → 3.50 | 19.10 → 12.00 | 0.65 → 0.65 | 34.61 | 41.83 |

逐窗与后三遍的中位数相减，16 个窗口首字处理都多用 7.40 至 9.30 毫秒。两种规模各只有 4 个窗口在首次 📝 后更晚等到首帧。23 次完整输入超过 100 毫秒，其中 20 次主要耗时在页面 `beforeinput` 至第二次帧回调之外，另外 3 次均为万段样本的两次帧回调相隔超过 100 毫秒。窗口全程可见且聚焦。

### 粘贴修复前后首个目录查询

两版普通程序均使用 100 毫秒等待。在 1,000 个文件里按[原顺序](#两种等待时间的实窗对照)交替运行 10 轮，核对名称、数量和换词后的稳定性。快速打开 40 对中有 27 对加快，中位数从 142.10 变为 139.30 毫秒，P95 从 316.40 变为 320.60。排在首位的少量匹配中位数仍为 311.95 → 306.25。侧栏 40 对的中位数为 64.00 → 62.15。实测记录在 `measurements/search100/`，与 Electron 的迁移评分分开。

在[分段诊断](../packages/desktop/test/parity/hostTimings.ts)中轮换四种查询，保证每种各有 4 次排在首位。每版 16 个新窗口、每窗 3 遍，共 192 次。两版均从末键按下计总时长，分别从松键或文字提交校验搜索等待。下表对比首条 16 次和同窗另两遍同一位置的 32 次，单位为毫秒，中位数分开计算。

| 对应普通程序 | 诊断程序 | 等待起点 | 到两次帧回调结束 | Rust 接收至发出末条 | 列表更新后至计时结束 |
| --- | --- | --- | ---: | ---: | ---: |
| `a556bd09` | `2017f793` | `keyup` | 301.20 → 139.15 | 15.20 → 14.01 | 162.60 → 15.60 |
| `47722542` | `a4c5ddc3` | `input` | 274.00 → 136.95 | 15.08 → 13.52 | 147.70 → 16.85 |

新版 16 次首条查询全部超过 200 毫秒，四类查询都能复现。另有 7 次后续查询超过 200 毫秒，其中 5 次从页面发出到 Rust 收到就用了 79.77 至 141.80 毫秒。时钟对齐误差上界为 ±1.70 毫秒。诊断目录下的 `measurements/search-keyup-r16/` 和 `search-input-r16/` 分别保留两版原始时间点与复算结果。恢复普通构建时，只有 PE 链接时间和校验和不同，归档程序未替换。

另在两版普通程序各 32 个独立窗口中使用相同的少量匹配。打开面板即查询时，中位数分别为 300.45 和 227.90 毫秒。先等 800 毫秒再打开面板时为 232.50 和 239.90。先打开面板、等 800 毫秒再输入时为 150.25 和 144.70。额外等待未计入耗时。仅在测试页面关闭面板动效，仍有 6/8 和 5/8 次超过 200 毫秒。保留原动效和等待设置，帧回调不等于像素呈现时间。

### 首次打开搜索面板时的图形线程

普通程序 `47722542`，另做 52 次带跟踪的启动。用页面标记对齐末键、8 个目标文件进入列表的时刻及最终的两次帧回调。每组新建一个隔离资料目录并连续启动 3 次，共 8 组。三次启动中，从末键到列表更新的中位数分别为 129.55、131.05、135.65 毫秒，计至两帧回调结束为 301.25、294.70、223.30 毫秒。24 次查询中 21 次超过 200 毫秒。

24 次都与 `CrGpuMain` 上的 `RasterDecoderImpl::DoEndRasterCHROMIUM::Flush` 重叠，完整任务历时 214.45 至 236.41 毫秒，部分在末键之前已开始。另在 28 个窗口轮换 7 种条件，每种 4 次。仅关闭动效、隐藏加载提示、去掉遮罩色或换字体时仍可复现。临时去掉阴影时，重叠任务的中位数从 220.72 降为 165.70 毫秒，4 次查询仍都超过 200 毫秒。先打开面板再等 800 毫秒的 4 次查询中，未见超过 2 毫秒的同名任务重叠。记录在 `measurements/search-render/`。这些重叠区间不能相加，也不足以认定硬件故障。界面和正式测试步骤均未改变。

### 快速打开含括号的文件名

2026-12-30，Windows x64，F09。在 `47722542` 的两个独立测试窗口中，输入 `记录/录音[01].md` 并按回车，两次都打开了 `录音0.md`。路径和正文都与目标不符。工作区将方括号当成字符集合、花括号当成备选项。最近文件还把 `{2}` 当成重复次数。

[快速打开命令](../packages/desktop/src/renderer/src/commands/quickOpen.ts)对本地正则和工作区文件筛选分别转义方括号和花括号。Windows 最近文件接受正斜杠和反斜杠，打开时保留原路径。输入 `周报.m` 同时查找 `周报.md` 和 `周报.m2.md`，扩展名范围仍取自宿主。保留 `*` 通配、搜索上限与 100 毫秒等待，侧栏的筛选语法不变。

[单元回归](../packages/desktop/test/unit/specs/quick-open-without-folder.spec.ts)新增 3 项，[实窗回归](../packages/desktop/test/e2e/quick-open-recent.spec.ts)新增 1 项，修改前均失败。修改后该单元文件 14 项通过，快速打开、命令面板与语言切换 11 项连续 3 轮通过。桌面类型通过，相关 ESLint 无错误，命令文件第 103 行原有两处非空断言警告保留。

### 文件名修复版 Windows 构建

Windows x64，`dist/muya-rust-quick-paths-win-x64/`。使用已有离线工具链和工作区界面，版本号保持 `0.24.0`。未签名、安装或发布。

| 文件 | 字节数 | SHA-256 |
| --- | ---: | --- |
| `mdRE-Tauri-win-x64/mdre.exe` | 24,940,544 | `b6996bb6cd1e6b9cc8b9f3b6dadf5a6afb57186bcb5080d2f171ad0eecf4b030` |
| `mdRE-Tauri-0.24.0-win-x64-portable.zip` | 50,981,151 | `85639d754c10be9485bb869bb65596fa6b2ced68dce91b427a79e851706a5091` |
| `mdRE-Tauri-0.24.0-win-x64-setup.exe` | 48,186,356 | `451cbd5656fcecc6e908b28b5db0ff5319f781143c65bb0a14a5bbc7c2c67188` |

两包分别解出 199 个应用文件，与程序目录逐一核对。生产包内嵌 `8e210009` 对应的 WASM。正常加载、回退与运行中断分别核对 LF 和带 BOM 的 CRLF，列表、标题、脚注、几何与保存字节一致。另测中文、英文窗口的编辑与只读图表切换、隔离剪贴板、外部改写、撤销重做、跨段选区、分组边界及自定义样式。

在 4 个新窗口分别检查 14 次查询，包含单独的 `[`、成对括号、中文、空格、部分扩展名、两种路径分隔符及 `*`。56 组名称全部正确。每窗最后按回车打开 `记录/录音[01].md`，4 次实际路径和正文均正确。用旧版两个窗口中打开的 `录音0.md` 作对照，记录在 `measurements/filename-queries.json`。另有 4 个窗口通过换词、清空及直接插入中文后的打开检查。

### 两种等待时间的实窗对照

用 `4313184a` 与 `9e5d24ec` 交替运行 10 轮，每轮每版在 1,000 个文件中分别测少量匹配、无结果、达到上限和连续换词，快速打开与侧栏共 160 次。核对最终名称和数量，换词再等 400 毫秒检查。以下从末键按下计至可见结果经过两次帧回调，单位为毫秒。

| 场景 | 等待设置 | 中位数 | P95 | 同轮同查询更快 |
| --- | --- | ---: | ---: | ---: |
| 快速打开 | 300 → 100 | 342.00 → 142.85 | 458.70 → 311.80 | 40 / 40 |
| 侧栏搜索 | 未改动 | 65.40 → 68.15 | 114.90 → 116.70 | 17 / 40 |

快速打开的配对差值中位数为 −197.95 毫秒，接近设置相差的 200 毫秒，不能据此推断 Rust 扫描加速。新程序的 199 个应用文件已核对，WASM 仍为 `ea154647`。程序和记录分别保存在本机 `dist/muya-rust-quick-local-win-x64/` 的 `mdRE-Tauri-win-x64/` 和 `measurements/search/`。

## 快速打开的结果归属

2026-12-29，Windows x64，F02 与 F09。在列表项内引用版（`64291cbc`）中，用 [search.ts](../packages/desktop/test/parity/search.ts) 的 1,000 份测试文档复现。输入 `rarez` 得到 8 项，换成无匹配查询并在约 39 毫秒内按 Enter，窗口打开了上一次选中的文件。另一路径是在搜索中按 Esc，重新打开时仍显示加载动画。

[命令面板](../packages/desktop/src/renderer/src/components/commandPalette/index.vue)从发起查询起就清除旧选中项，并用当前请求控制加载和结果更新。查询期间按 Enter 不执行旧选项，也不预约打开未来的第一项。输入框已变而未触发 `keyup` 时，按 Enter 只开始匹配当前文字。关闭后重新打开应恢复最近文件。未改变等待时长、匹配算法、快捷键或布局。

- [两项新增回归](../packages/desktop/test/e2e/quick-open-recent.spec.ts)在修改前均失败。修改后用 Windows 调试版跑快速打开、命令面板、语言切换和多根目录侧栏，共 8 项通过。其中 `fill` 模拟输入框内容变化但没有按键松开事件，不读取系统剪贴板。
- 桌面单测通过 1,822 项，跳过 41 项。Vue 类型检查通过。根 ESLint 无错误，126 条警告与修复前一致。

程序位于本机 `dist/muya-rust-quick-open-win-x64/mdRE-Tauri-win-x64/`，版本号仍为 `0.24.0`，未签名、安装或发布。程序 SHA-256 为 `4313184a1ecd2fbf8b70bfd050f269edefc927d95006201f34b0e04487cd71f4`。核对了 199 个应用文件，清单所列文件中只有 `mdre.exe` 与[项内引用版](#项内引用版验证与构建)不同。正式前端包含同一份 WASM，未包含测试驱动。校验摘要在同级的 `measurements/stage.json`。

### 快速打开的分段计时

在修复前的项内引用版（`64291cbc`）上另取 4 个独立窗口，每个窗口按少量匹配、无匹配、达到上限和替换查询的次序重复 3 次。记录最后一个字符按下与松开、发出请求、同一 `searchId` 的回执和结束事件、列表更新及其后两次帧回调。时间包含页面和宿主之间的消息传递。全部 48 次均核对可见结果。替换查询再等 400 毫秒复查，旧结果未覆盖新列表。原始记录与汇总在本机 `dist/muya-rust-quick-open-win-x64/measurements/before/`。

从按键到结果可见的中位数为 342.40 毫秒，松开按键到发起请求为 302.65 毫秒，从请求到结束事件为 18.35 毫秒。3 次超过 450 毫秒。两次达到上限时，列表更新到确认可见分别用了 132.20 和 139.70 毫秒。一次替换查询从发出到收到开始回执用了 122.20 毫秒。没有观察到与这 3 次重叠的页面长任务。现有数据不足以确定停顿发生在 Rust 搜索、消息传递还是显示调度，未据此调整搜索算法或等待时间。

## 列表项内引用

2026-12-29，Windows x64，`codex/t` 基于 `v0.24.0` 的工作区。范围为 F03 至 F06 与 Q01、Q03。应用结构见[系统边界与设计决策](ARCHITECTURE.md#系统边界与设计决策)。本轮沿用前一轮的列表项分段版作为同宿主对照，比较时用程序和 WASM 的 SHA-256 区分。

### 引文边界与往返

取[仓库样本](../packages/myre/test/spec/fixtures/marktext-round-trip/common/Blockquotes.md)末尾代码围栏内的列表作为 Markdown 输入。第一项先写普通段落，中间留一空行，随后两行引文各有一个 `> `。旧模块遇到这种结构会放弃整篇索引。新模块支持项首引用和项内最后一个显式引用段落，保留同级项、父项及外层引用的归属。没有明确标记的续行、歧义缩进和引文中的新块仍用完整解析器。

- [原生测试](../packages/myre/rust/src/blocks/containers.rs)检查每一行标记和正文的原始 UTF-16 坐标、松紧列表及索引上限。[WASM 回归](../packages/myre/test/rust/blockBoundaries.spec.ts)用启用和关闭扩展列表两种配置，逐份比较文档树和六种缩进设置的保存、重开、二次写回。另检查旧索引缺行、引用标记被替换、缩进改变或把引文误标为软换行时，整篇拒用该索引。
- 在仓库外组合普通列表、任务、不同编号、空行、Tab、引用前缀、内联语法和中断行，去重后有 19,116 份输入。每份分别使用默认、扩展和关闭相关扩展的三组配置。旧模块全部回退。新模块分别直接还原 2,944、3,154 和 2,944 份，合计 9,042 组。与完整解析器逐份核对树、写回、重开和二次保存，未发现差异。这里的命中数只代表定向组合样本。
- 另对 55 份已纳入版本控制的非归档 Markdown 做同样的语义对照。两版默认和启用扩展时均直接还原 54 份，关闭时均为 51 份。默认配置下的[混合 HTML 样本](../packages/desktop/test/e2e/data/xss.md)继续回退。正文、字数、保存和重开结果一致。

### 万段正文中的列表引用

两版应用在 Windows x64 上使用独立资料目录，初始内容区为 1,200 × 802，缩放为 150%。[万段对照](../packages/desktop/test/parity/myreBench.ts)将两版页面固定为 1,200 × 800、模拟 100% 缩放，把中间一段替换成列表。每轮交替启动两版，每两轮轮换文档次序。各执行 8 轮，普通模式、`--open` 和 `--events` 独立计时。当前工作区构建也包含已有的偏好控件与样式改动，因此完整打开时间反映两份程序的差别。

普通模式下的中位数如下，单位为毫秒。箭头左侧为上一版，右侧为本轮。完整打开包括发出文件请求、显示目标段落、等待字体及两次帧回调。

| 万段样本 | 完整打开 | 打开更快的配对 | 保存 |
| --- | ---: | ---: | ---: |
| 项首直接引用 | 673.54 → 637.01 | 8 / 8 | 44.06 → 44.96 |
| 段后多行引用 | 654.86 → 628.96 | 7 / 8 | 46.27 → 44.54 |
| 任务项引用 | 673.54 → 641.17 | 7 / 8 | 47.60 → 46.75 |
| 外层引用中的列表引文 | 663.28 → 633.28 | 8 / 8 | 44.61 → 46.16 |
| 合并全部配对 | 665.57 → 632.36 | 30 / 32 | 45.00 → 45.60 |

打开中位数降低 4.99%，逐轮留出一轮复算，降幅在 30.97 至 35.79 毫秒之间。逐字输入每版各 384 次，P95 为 48.53 → 48.08 毫秒，最大值 179.18 → 190.70 毫秒。保存中位数增加 0.60 毫秒。以上结果仅适用于这四类样本。

另用 `--open` 分段计时。32 组的解析都更快，中位数从 33.10 降到 5.60 毫秒，P95 从 50.20 降到 12.20 毫秒。挂载中位数为 140.35 → 144.30 毫秒，17 组更快。该模式完整打开中位数为 673.62 → 642.09 毫秒。各阶段分别取中位数，不能相加推算总耗时。

`--events` 中两版各 384 次输入，页面均可见且有焦点，没有记录到重叠的长任务。事件处理的中位数为 4.60 → 4.55 毫秒，测试端逐字操作总耗时中位数为 34.93 → 34.94 毫秒。上一版有两次页面内等待帧回调超过 100 毫秒，本轮未复现，但两版从注入字符到测试端确认的最长耗时仍有 191.46 与 184.60 毫秒。不能据此认定长停顿已解决。

三种模式共保存 192 份文档，逐份与预期字节一致。原始记录在本机 `dist/muya-rust-item-quotes-win-x64/measurements/item-quotes-{normal,open,events}/`。用 [myreResults.ts](../packages/desktop/test/parity/myreResults.ts) 读取各目录的 `measurements.json` 可复算按样本分组的 `summary.json`。`paired-all.json` 另列合并四种样本后的配对和逐轮留出结果。

### 项内引用版验证与构建

程序在 `dist/muya-rust-item-quotes-win-x64/mdRE-Tauri-win-x64/`，未签名、安装或发布。用已有隔离工具运行 `node packages/desktop/src-tauri/scripts/windows.mjs --no-installer --no-zip`，指定独立的 `MDRE_TAURI_DIST`。核对目录内全部 199 个文件及清单，正式前端包含测试过的 WASM，未包含调试驱动。对照程序和本轮程序都使用版本号 `0.24.0`。

| 校验对象 | SHA-256 |
| --- | --- |
| 上一版程序 | `1fce0606df0574d8b85e863d1546a5a0d66328776bdb828507d278af241494cc` |
| 本轮程序 | `64291cbc9c3e542370997eb1d16048be8eac82726ffcd7142e6a6f8a8b2326fe` |
| 本轮 WASM | `ea154647e2aa56d6b7b4c5c5837d1ff418bbd826008e440d3c005d79261630d2` |

- `myre-text` 的 34 项 Rust 测试、格式检查和 Clippy 通过。myRE 常规 5,351 项通过，实际 WASM 3,313 项通过，两组各跳过 76 项。另跑规范与实时行内测试，分别 1,347 和 1,011 项通过。各组有重叠。myRE ESLint、类型检查和声明生成通过。
- 桌面单测 1,822 项通过，41 项跳过。Vue 类型检查通过。根 ESLint 无错误，126 条警告与前次逐条相同。
- [正式程序](../packages/desktop/test/parity/myre.ts)分别启用 WASM、模拟模块加载被拒、模拟编辑中模块异常。只在第一种情况下收到两份目标文档的原始引文范围。三组均核对列表、任务、引用与缩进，实际编辑项内引文后立即保存、关闭、重开，检查 LF 和 BOM + CRLF 的磁盘字节。[编辑回归](../packages/desktop/test/parity/editing.ts)另测组合输入事件、跨段删除、撤销重做、粘贴、源码交接、视口变化及外部重载。
- [Windows 调试程序](../packages/desktop/src-tauri/README.md#调试程序与桌面用例)首次使用带盘符的绝对前端路径，页面停在 `about:blank`，中止该次运行。改用相对目录重建后，先通过一次源码切换检查，再跑全部 8 个选定文件。块往返、编辑输入、扩展列表、列表缩进、松紧切换、源码撤销与保存、即时切换和任务联动共 33 项通过。未操作系统输入法候选窗口或跨应用剪贴板。

### 首个表情前后的输入

以下是对列表项分段版 `1fce0606` 的单独诊断。8 个独立窗口各打开一份千段文档，固定视口 1,200 × 800，模拟 100% 缩放。每窗先插入一个汉字，再轮换普通汉字、📝、𠮷、✎，各出现 6 次，每次紧接着输入“文”。共 968 次输入。窗口全程可见且聚焦，各窗保存结果与预期字节一致。

下表为中位数，单位为毫秒。完整输入从自动化插入请求计到字体就绪和两次帧回调完成。浏览器编辑、输入处理和等待首帧分别按[页面探针](#性能验收方法)计时。分段中位数不可直接相加。

| 所测字符 | 次数 | 完整输入 | 浏览器编辑 | 输入处理 | 等待首帧 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 每窗首字 | 8 | 30.43 | 2.80 | 9.90 | 1.25 |
| 每组开头的普通汉字 | 384 | 20.90 | 2.40 | 1.80 | 1.00 |
| 首次 📝 后的“文” | 8 | 36.46 | 2.45 | 2.20 | 25.55 |
| 随后五次 📝 后的“文” | 40 | 20.87 | 2.40 | 1.80 | 1.05 |
| 首次普通汉字后的“文” | 8 | 20.90 | 2.20 | 2.10 | 1.10 |
| 首次 𠮷 后的“文” | 8 | 20.96 | 2.45 | 2.15 | 1.00 |
| 首次 ✎ 后的“文” | 8 | 21.18 | 2.35 | 2.05 | 0.90 |

第一次 📝 后的“文”有 6 次等待首帧超过 20 毫秒，后面 40 次均未超过。首字主要多花在输入事件处理阶段，首次表情后首字则集中在等待首帧。样本量较小，帧回调时间也不能直接说明实际呈现时刻。

同一对照版另做万段正文样式实验。只在专用窗口内临时停用规则，按正反顺序各测 3 轮。全部样式下重建一次的样式重算中位数为 273.19 毫秒，停用浮动大纲相关的一条规则为 271.79 毫秒，停用匹配 Element Plus 的 2,711 条规则为 251.61 毫秒。后者会影响控件外观，只用于观察开销。本轮保留原样式和编辑区域。

## 列表项内分段与窗口启动

2026-12-29，Windows x64，`codex/t` 基于 `v0.24.0`（`0eb0238`）的工作区。重点核对 F01、F03 至 F06。基线为 `dist/releases/v0.24.0/` 中的程序，试验版沿用版本号。下文用 SHA-256 前缀区分，程序为 `0e266d18` → `1fce0606`，嵌入的 myRE 模块为 `d112f6d8` → `a716dd68`。测试资料、草稿和待编辑文档副本均在仓库外。

### 列表项内的段落与子列表

此前一个列表项内多出一段就可能使万段文档整篇回退。[边界回归](../packages/myre/test/rust/blockBoundaries.spec.ts)同时核对 Rust 的原文范围和完整解析器的文档树，区分同段软换行、项内分段、子项分段、回到父项及同级新项。覆盖任务、Tab、引用、GitHub 提示块和非 BMP 字符，按六种缩进设置检查写回与重开。空行或引用标记缺失、范围截断、缩进不明、空标记后隔行起段等情况下保留完整解析。

另在仓库外用新旧模块与各自的解码器配对。固定 19 种开头、5 种空行、4 种前缀和 20 种结尾，另用种子 `21791` 生成列表标记、缩进、子项、续行和块边界的组合。两组都分别运行两套扩展选项。对新版直接还原的输入，核对完整解析器的文档树、写回内容、重开结果及再次写回。

| 合成样本 | 输入及选项组合 | 旧版直接还原 | 新版直接还原 | 新增 | 失去 | 树、写回或重开不一致 |
| -------- | -------------: | -----------: | -----------: | ---: | ---: | ------------------: |
| 固定组合 |         15,200 |            0 |        5,148 | 5,148 |    0 |                   0 |
| 随机组合 |        200,000 |        1,771 |       64,307 | 62,536 |   0 |                   0 |

样本刻意集中在项内分段，不能用来推算真实文档的命中率。另取仓库跟踪的 55 份非归档 Markdown，在默认、打开扩展、关闭扩展三种配置下，两版分别直接还原 54、54、51 份。165 组对照的文档树、字数、保存标识、写回和重开均与完整解析一致。默认配置下的[混合 HTML 样本](../packages/desktop/test/e2e/data/xss.md)仍走完整解析。

[真实窗口回归](../packages/desktop/test/parity/myre.ts)在同一篇文档内检查三级列表、引用内任务、子项的第二段及回到父项。分别用 LF 和带 BOM 的 CRLF 编辑、撤销、重做、立即保存、关闭和重开，逐字节核对磁盘文件。已载入的原文可能含有不同缩进或两条相邻脚注。当前版撤销到载入位置时必须恢复原文并清除未保存标记。迁移前及第一阶段的两个历史程序撤销时在内存中给相邻脚注补了空行，单独检查两者的旧行为。三种版本都要求保存前磁盘内容保持原样。

正常执行、拒绝加载 WASM、模拟编辑中异常三种模式均通过。正常模式还核对三个 UTF-16 范围及样式表就绪状态。两份旧程序参与共同场景，五组的布局、任务状态、表格、续行、脚注和最终保存内容一致。

### 万段正文中的多段列表项

用 [myreBench.ts](../packages/desktop/test/parity/myreBench.ts) 的 `8 loose` 轮换四种文档的位置和两个程序的启动顺序。每版每轮在万段正文中间插入一处列表，在文首输入 11 个汉字和一个表情，再保存。视口 1,200 × 800，像素比 1。下表均为毫秒，中位数按基线 → 工作区排列。解析来自 `--open` 分段测量，整篇打开、逐字输入与保存来自独立的普通对照。

| 样本 | 解析 | 整篇打开 | 打开更快 | 逐字输入 P95 | 保存 |
| ---- | ---: | -------: | -------: | -----------: | ---: |
| 普通项多段与软换行 | 32.90 → 5.45 | 534.86 → 516.93 | 6/8 | 49.00 → 48.71 | 45.39 → 45.19 |
| 任务项多段 | 33.40 → 5.30 | 555.28 → 521.88 | 7/8 | 46.33 → 48.61 | 46.21 → 47.85 |
| 嵌套子项多段 | 31.30 → 5.40 | 531.41 → 507.00 | 8/8 | 53.11 → 48.76 | 45.61 → 45.67 |
| 引用内有序项多段 | 32.25 → 5.95 | 534.87 → 513.92 | 8/8 | 48.32 → 42.34 | 45.15 → 46.00 |
| 合并全部样本 | 32.90 → 5.40 | 539.12 → 512.80 | 29/32 | 48.70 → 45.85 | 45.64 → 46.16 |

32 对解析全部缩短，合并中位数降低 83.59%。挂载中位数为 144.30 → 144.10。关闭探针时，完整打开降低 4.88%，每次留出一轮重算，仍缩短 25.13 至 28.51。保存增加 0.52，留出一轮后仍增加 0.07 至 0.79。

普通对照每版 384 次逐字输入，P99 为 58.86 → 72.40，两版各有 3 次超过 150。每次留出一轮重算，P95 降低 0.12 至 6.10，P99 增加 1.36 至 18.35。保留慢样本，继续检查编辑和帧等待。

独立的 `8 loose --events` 诊断中，两版各 384 次输入都全程可见且聚焦。从 `beforeinput` 冒泡到 `input` 捕获的中位数为 11.60 → 11.70，输入处理均为 4.30。完整计时超过 150 毫秒的有 4 → 2 次，其中页面内两帧等待合计超过 100 毫秒的有 1 → 0 次。页面内计时最长 156.30 → 40.30，没有观测到重叠的页面长任务。页面探针从输入事件开始等待两帧，测试进程在输入请求返回后才另等两帧，两组帧可能不同。这三种测量各有 32 对文档，保存内容均与预期及对应版本匹配。

### 普通正文与帧回调

另跑 `10 standard` 及 `10 standard --events` 两组。每组 40 对文档，分别包含千段和万段正文、相同规模的正文中插入一个带续行的列表项。普通对照中万段纯正文打开中位数 472.84 → 479.19 毫秒，带续行时 435.25 → 439.03 毫秒。合并同规模逐字输入，千段每版 540 次，P95 为 28.04 → 28.20 毫秒。万段每版 240 次，P95 为 42.23 → 42.24 毫秒，P99 为 49.08 → 48.78 毫秒。项内分段样本的打开收益不能外推到普通正文。

分段诊断中，万段正文的浏览器编辑中位数为 11.40 → 11.50 毫秒，输入处理均为 3.80 毫秒。两种规模共 1,560 次输入都全程可见且聚焦，未观测到重叠的页面长任务。两版各有 3 次完整计时超过 150 毫秒。

千段样本每版各有 20 次首字、20 次表情、20 次表情后首字和 480 次普通输入。无探针时，四类的完整耗时 P95 分别为 41.24 → 34.20、27.94 → 61.72、41.92 → 43.29 和 27.45 → 27.63 毫秒。单独开探针时，表情后首字的浏览器编辑 P95 为 2.60 → 2.80 毫秒，页面两帧等待 P95 都是 35.40 毫秒。普通输入的两帧等待 P95 为 13.50 → 13.00 毫秒。首字在[综合测试](#列表项分段版与原-electron-对照)中还经历了先前的表格切换与搜索，后续需区分这两种操作顺序。

另在仓库外用同一测试入口打开含多段子项的万段文档。固定视口 1,200 × 800，在 100% 和模拟 150% 下各跑 2 轮，两版交换顺序。每窗逐字插入 240 个汉字和表情，逐次等待字体与两帧回调，另外连续记录页面帧、页面定时器、测试进程定时器和窗口状态。每窗前后各对时 16 次，时钟偏移取值范围最宽为 1.33 毫秒。8 个窗口一直可见且聚焦，保存文件的 SHA-256 相同。

| 缩放 | 每版输入 | 完整耗时超过 150 毫秒 | 与超过 100 毫秒的帧间隔重叠 | 与页面长任务重叠 |
| ---- | -------: | --------------------: | --------------------------: | ---------------: |
| 100% | 480 | 4 → 3 | 4 → 3 | 0 → 0 |
| 模拟 150% | 480 | 3 → 4 | 3 → 4 | 0 → 0 |

共 14 次慢输入，按上述偏移范围逐次取下界，与长帧重叠至少 126.29 毫秒。其间浏览器编辑 11.00–13.00 毫秒，输入处理 3.60–5.00 毫秒。页面和测试进程的定时器均未出现超过 100 毫秒的停顿。6 个窗口各出现两次长帧，间隔 4,993.00–5,014.30 毫秒。慢输入中 10 次在页面处理完输入到测试进程收到插入回执之间等待超过 100 毫秒，另 4 次分别发生在事件派发前、进入等待脚本前或脚本返回途中。只有 3 次从输入事件起算的页面两帧等待超过 100 毫秒。观察到的时间重叠与[历史桌面计时](#帧回调与-windows-桌面计时)相似，尚不能据此定位到某个进程或推断实际丢帧数。

### 原有列表、缩进和引用回归

与 `v0.24.0` 各跑 8 轮，每组每版打开 32 份万段文档，逐字输入 384 次。各组内按顺序配对，192 份文件保存后与预期字节一致。初始缩放以程序实际报告为准，测量视口统一为 1,200 × 800，目标像素比 1。原始 150% 下实际模拟像素比为 1.0000000298。只在同组内比较两版，时间单位为毫秒。

| 普通对照 | 初始缩放 | 打开中位数 | 打开更快 | 保存中位数 | 输入 P95 | 超过 150 毫秒的输入 |
| -------- | -------: | ---------: | -------: | ---------: | -------: | ------------------: |
| `lists` | 100% | 492.29 → 492.01 | 17/32 | 46.94 → 47.01 | 48.35 → 51.58 | 1 → 4 |
| `indent` | 150% | 636.64 → 634.79 | 18/32 | 48.00 → 46.37 | 48.43 → 49.65 | 1 → 3 |
| `quotes` | 150% | 645.12 → 635.79 | 21/32 | 47.07 → 47.20 | 48.78 → 48.80 | 4 → 4 |

每次留出一轮，`lists` 的输入 P95 增加 0.36 至 9.35 毫秒，`indent` 与 `quotes` 增减方向不固定。另测初始 150% 的 `8 lists --events`。两版各 384 次输入全程可见且聚焦，浏览器编辑中位数均为 11.60 毫秒，输入处理均为 4.40 毫秒。完整计时超过 150 毫秒的有 4 → 1 次。旧版最长一次为 1,771.2 毫秒，页面内为 29.3 毫秒。只有旧版另一次输入与页面长任务重叠，该次完整计时为 71.9 毫秒。不同缩放和探针配置的样本分开保留。

缩进组首批保存全部通过，最后一窗的初始缩放从 100% 变为 150%，汇总拒绝合并。引用组首批在第 6 轮的旧版中断，已完成 45 份。测试文件仍为生成的原文，恢复草稿中前 9 个输入字符在首段，余下 3 个在第 29 行。将后三个字符移回首段后，草稿与预期保存文本一致。光标移动的原因未确定。未保存窗口的关闭错误会覆盖先前的测试错误，现已同时保留两者，分别模拟编辑和关闭成功、失败的 4 种组合核对。两批原始数据在 `measurements/excluded/` 下，均不计入表格。两组都换全新目录重跑 8 轮，引用组重跑时未再出现光标移动，其中一次保存耗时 1,507.51 毫秒。

#### 缩进样本的慢打开

普通缩进对照中，工作区程序一次打开含 Tab 子项的万段文档耗时 3,983.07 毫秒，其余 15 个同类样本在 586.85 至 660.15 毫秒之间。另跑 `8 indent --open`，工作区捕获到一次 2,794.5 毫秒的同类打开。其中解析 14.1 毫秒、同步挂载 120.2 毫秒。这批测试后来在旧版空窗读取初始视口时停滞，尚未创建该窗的测试文档。检查时该窗的 WebView2 主进程全部线程均为 `Suspended`。关闭请求无效后只结束了该空窗及其已挂起的测试 WebView2 主进程，确认无关联进程残留。44 份记录仅作个案排查。

在仓库外给同一组打开测试增加页面时间标记和 WebView2 的 `Performance.getMetrics` 采样，记录发出打开请求、解析、挂载、检测到目标段落数、等待字体就绪和两次帧回调。首批完成 60 份后，旧版最后一窗等待可编辑区超过 30 秒。同一时段系统查询报内存不足，未确定两者的因果关系。这两批不完整的打开记录都单独放在 `measurements/excluded/` 下，不拼接轮次。

换新目录重跑完整 8 轮，64 份样本在打开期间始终可见且聚焦，保存内容全部匹配。初始缩放 150%。下表为 `measurements/indent-trace/` 的中位数，单位为毫秒。页面内分段之和逐份与页面总时间一致。各阶段的中位数不可直接相加。

| 阶段 | v0.24.0 | 工作区 |
| ---- | ------: | -----: |
| 测试进程发起打开至两帧结束 | 685.52 | 656.11 |
| 页面发出打开请求至进入解析 | 45.80 | 43.60 |
| 同步解析 | 5.70 | 5.60 |
| 同步挂载 | 151.45 | 142.30 |
| 挂载返回至脚本检测到目标段落数 | 447.65 | 420.85 |
| 检测到目标段落数至进入等待脚本 | 16.95 | 15.75 |

整个打开区间内，浏览器样式重算用时 302.89 → 295.85 毫秒，布局 87.57 → 80.45 毫秒。这两个计数器可能与表内多个阶段重叠，尚不能归到某条样式规则。

两版各有 2 次打开超过 1 秒。旧版最慢一次是子项含 Tab 的文档，完整耗时 2,898.91 毫秒，进入解析前等待 1,683.70 毫秒，解析 15.70 毫秒。工作区最慢一次是空项续行，完整耗时 2,287.73 毫秒，进入解析前等待 641.30 毫秒，解析 6.00 毫秒，检测到目标段落数到进入等待脚本间隔 1,039.40 毫秒。后者包含测试进程与页面间的调度，不能当成实际绘制时间。下一次可用同一请求标识对齐宿主读取、消息返回、页面挂载和首次布局。

### 同宿主启动复测

Tauri [桥接入口](../packages/desktop/src/renderer/src/host/tauri-entry.ts)可以在样式表加载时请求宿主信息，主界面仍等样式和页面就绪后加载。将两个程序的绝对路径作为 `$reference` 和 `$windows`，执行 `node node_modules/tsx/dist/cli.mjs test/parity/bench.ts $results $reference $windows 10 144 --tauri-baseline --startup-only`。WebView2 159、100% 系统缩放、144 Hz，逐轮交替先后顺序，40 次采样均在前台且可见。下表为中位数，单位为毫秒。最后一列每次移除同一轮的两版记录，用剩余 9 轮的中位数作差。

| 从启动到可编辑 | v0.24.0 | 工作区 | 变化 | 工作区更快 | 留出一轮后的差值 |
| -------------- | ------: | -----: | ---: | ---------: | ---------------: |
| 新资料 | 1,207.41 | 1,185.26 | −1.83% | 8/10 | −36.55 至 −7.75 |
| 重复 | 1,177.43 | 1,165.45 | −1.02% | 6/10 | −22.62 至 −1.34 |
| 合并 | 1,198.17 | 1,179.80 | −1.53% | 14/20 | — |

重复启动时，从导航开始到发出 `desktop_boot` 的时间从 153.30 降至 98.65，响应结束时刻从 170.25 提前至 146.75。请求与资源加载有重叠，请求本身的耗时从 18.00 增至 48.85。导航到可编辑从 487.81 降至 478.66。启动到导航从 685.09 增至 689.46。端到端收益有限，不能把 DOM 就绪时刻提前的幅度当成启动收益。独立的[并发启动回归](../packages/desktop/test/parity/instances.ts)检查页面重载时转交文档、草稿恢复、只读路径和多个窗口。

另在临时测试窗口中延迟一个本机回环资源的响应。页面仍为 `interactive` 时已能访问桥接接口，宿主请求已返回，Vue 尚未挂载。放行后页面进入 `complete`，编辑和保存通过。临时模拟短暂失焦和阻塞约 105 毫秒的事件处理，输入探针在该次记录到失焦和长任务重叠，下一次恢复聚焦且重叠为零。以上人工干预均未计入性能对照。

### 列表项分段版与原 Electron 对照

在同一台 Windows x64 电脑上交替运行 10 轮。主屏 2,560 × 1,440、144 Hz、系统缩放 100%。用原 Electron 便携版 `51e0ba86`（`resources/app.asar` 为 `5c4989b5`）与本轮程序 `1fce0606`，两版各自使用新资料和生成文档。综合、搜索和滚动分开运行。搜索含 1,000 个文件，保留快速打开的 300 毫秒等待。独立滚动使用相同的 55 张表格、1,200 × 802 视口和模拟 150% 缩放。每轮每版实际移动 1,200 次。

按[原有目标](#性能验收方法)复算，**本批 16 项均达到**。除内存和占比外，单位为毫秒。输入列 P95，其余耗时和内存列中位数。长帧按超过两个刷新周期的回调间隔数除以总间隔数。变化及结果按未舍入值计算。两版的千段和万段文档各保存 10 次，40 份文件的 UTF-8 字节全部与各自预期匹配。

| 指标 | 每版样本 | Electron | Tauri | 变化 | 目标 |
| ---- | -------: | -------: | ----: | ---: | ---: |
| 新资料启动 | 10 | 1,576.75 | 1,259.97 | −20.09% | 降 15% |
| 重复启动 | 10 | 1,478.22 | 1,231.92 | −16.66% | 降 15% |
| 合并启动 | 20 | 1,542.48 | 1,255.04 | −18.64% | 降 15% |
| 空闲私有工作集（MiB） | 20 | 190.17 | 122.76 | −35.44% | 降 20% |
| 打开千段正文 | 10 | 376.91 | 97.33 | −74.18% | 降 15% |
| 打开万段正文 | 10 | 5,151.63 | 398.99 | −92.26% | 降 15% |
| 打开表格文档 | 10 | 2,277.57 | 836.90 | −63.25% | 降 15% |
| 切回千段正文 | 100 | 157.10 | 80.53 | −48.74% | 降 15% |
| 切回表格文档 | 100 | 731.73 | 528.49 | −27.78% | 降 15% |
| 万段输入 P95 | 120 | 140.33 | 42.15 | −69.96% | 降 20% |
| 文件名搜索首批 | 50 | 58.50 | 9.45 | −83.85% | 降 15% |
| 正文搜索首批 | 50 | 57.10 | 10.25 | −82.05% | 降 15% |
| 快速打开可见 | 40 | 406.85 | 343.65 | −15.53% | 降 15% |
| 侧栏搜索可见 | 40 | 143.75 | 65.05 | −54.75% | 降 15% |
| 综合测试长帧占比 | 1,200 | 19.083% | 4.750% | −14.333 个百分点 | 不增加 |
| 独立滚动长帧占比 | 12,000 | 14.967% | 3.883% | −11.083 个百分点 | 不增加 |

每次去掉同一轮的两版样本再算，10 次都达到 16 项。重复启动降幅为 16.42% 至 16.90%，单轮达标 8 次。快速打开降幅为 15.40% 至 15.76%，单轮达标仅 4 次。不同批次的宿主、构建和桌面状态会影响数值。[历史综合对照](#本轮与原-electron-对照)的重复启动降幅只有 11.94%。另用同一 Electron 与 `v0.24.0` 做 10 轮仅启动对照，重复启动降幅为 17.11%。本轮代码带来的增量需看[两版 Tauri 同批对照](#同宿主启动复测)。

**补充指标与慢样本**　以下时间也以毫秒计。保留所有样本。

- 千段输入每版 270 字，中位数 28.06 → 21.05，P95 为 41.94 → 47.07，最大值 181.27 → 62.78。逐字配对后，插入请求 P95 为 28.33 → 14.60，从请求返回到字体与两帧等待结束的 P95 为 18.32 → 35.48。完整耗时超过 42 的有 13 → 20 次，Tauri 中 10 次是首字，5 次是表情后首字。排除首字、表情和表情后首字单看其余 240 字，完整耗时 P95 为 35.76 → 28.00。
- 快速打开 P95 为 454.90 → 472.80，侧栏搜索 P95 为 200.60 → 123.50。每次留出一轮，快速打开 P95 增加 16.60 至 19.50，千段输入 P95 增加 2.63 至 5.19。万段输入 P95 仍缩短 96.90 至 98.89。
- 千段、万段保存中位数分别为 71.65 → 44.55、85.43 → 65.46。万段输入超过 150 的有 3 → 1 次，万段保存最大值 92.30 → 92.62。
- 综合测试中，超过双刷新周期的间隔 229 → 57 次，超过 33.34 的为 2 → 7 次。独立滚动中，超过双刷新周期的间隔 1,796 → 466 次，超过 33.34 的为 21 → 26 次，超过 100 的为 21 → 19 次。长帧占比下降时仍会遇到明显停顿。

### 列表项分段版页面对照

使用 [capture.ts](../packages/desktop/test/parity/capture.ts) 比较 `v0.24.0` 和本轮 Tauri，分别启动全新资料目录，使用相同的中文样本。打开状态和偏好设置检查，指定浅色或 Dracula 主题及精确缩放。每组检查 21 个页面状态，另截取命令面板打开和悬停两个状态。布局、焦点、选区、源码和命令面板的状态记录逐字节一致。下表统计整窗 PNG 逐字节相同的对数。

| 主题 | 100% | 150% |
| ---- | ---: | ---: |
| 浅色 | 23/23 | 23/23 |
| Dracula | 20/23 | 22/23 |
| Dracula 另用新资料复测 | 20/23 | 23/23 |

Dracula 100% 下，复测时三张命令面板截图都只在面板外的任务勾选图标处有 3 个像素的差别，最大通道差为 8。首次悬停时还观察到段落左侧操作手柄的显示差异，旧版两次运行之间也有该差异。150% 下首次仅图片偏好页相差 1 个像素，最大通道差为 2。这里的缩放由测试窗口指定，未测试实际跨屏移动。

### 列表项分段版验证与构建

- 复用已有 Node.js 24.24.0、Rust 1.100.1 和离线依赖，按 [Windows 检查](../packages/desktop/src-tauri/README.md#格式测试和-clippy)运行格式、锁定离线测试及 Clippy。myRE Rust 库通过 33 项，桌面宿主常规测试通过 98 项、忽略 22 项。两个目标的 Clippy 均以警告作为错误。
- myRE 常规测试 5,351 项通过、76 项跳过。加载编译后模块的测试 3,310 项通过、76 项跳过。另跑块及行内规范测试，分别通过 1,347、1,011 项。各套件覆盖范围有重叠。桌面单元测试 1,822 项通过、41 项跳过。myRE 类型、声明生成、桌面类型和 myRE lint 通过。桌面 lint 零错误、126 条警告，均在本次改动以外。
- 已有 Edge 加载当前 WASM，10 个列表、引用和跨段输入测试文件共 60 项通过。跳过需要真实系统剪贴板的 HTML 粘贴场景。Windows `parity-tests` 调试版运行 9 个文件，34 项通过，含全部块写回、列表缩进、外部重载、源码撤销及末次编辑同步。真实窗口另跑 `editing.ts`，含合成输入和外部换行变更。
- [性能汇总](../packages/desktop/test/parity/results.ts)新入口在仓库外通过 22 项复核。三组原始记录得到的 16 项统计量及结论与独立计算一致。检查了恰好过线、未舍入时未过线、长帧比例从零增加、历史双文件兼容，以及程序摘要、刷新率、轮数、顺序、视口、逐帧记录和命中数异常。提取公共滚动校验后，真实窗口另测一轮共 2,400 个间隔，重算和原记录完全一致，未计入上述 10 轮。
- 首次检查期间一个桌面用例超时。多项检查并行时还出现内存不足、WebView2 调试端口未就绪和两个浏览器用例超时。分别串行重跑均通过，没有放宽断言或超时。真实候选输入法、跨应用剪贴板、多屏缩放和安装升级未测。

本地目录 `dist/muya-rust-paragraphs-win-x64/`，沿用版本号，未执行安装、签名或发布。对已测程序执行 `windows.mjs --stage-only`，核对暂存清单及程序摘要。用 [package.ts](../packages/desktop/test/parity/package.ts) 解开 ZIP 与 NSIS，两个包中的 199 个应用文件均与清单相符。解压后的便携程序用独立资料目录重跑 [myre.ts](../packages/desktop/test/parity/myre.ts)，正常加载、模拟模块不可用、模拟调用异常三组编辑和保存检查通过。

| 文件 | SHA-256 |
| ---- | ------- |
| `mdre.exe` | `1fce0606df0574d8b85e863d1546a5a0d66328776bdb828507d278af241494cc` |
| myRE WASM（94,656 字节） | `a716dd680bf48b42704b1edaaf71472f24c0cd1828407823e4e161b36a11e1ba` |
| `mdRE-Tauri-0.24.0-win-x64-portable.zip` | `e8fc7b5bbbbef89e9bc6bdc100ff9c50ed6af796e6724e7cdfc182e2c1623845` |
| `mdRE-Tauri-0.24.0-win-x64-setup.exe` | `be5ecb6af88f3466c05f9c2fa31f55a21fc93e9354183451910023beec0ee1d1` |

同目录的 `measurements/` 保留本机记录。用 [results.ts](../packages/desktop/test/parity/results.ts) 依次读取 `electron-bench/`、`electron-search/`、`electron-scroll/` 中的 `measurements.json`，可重算 `progress/summary.json`。`startup/` 是两版 Tauri 的启动对照，`startup-electron-release/` 是 Electron 和 `v0.24.0` 的独立启动对照。列表与正文组可分别用 [myreResults.ts](../packages/desktop/test/parity/myreResults.ts) 复算。截图、测试资料和日志与程序分开存放，不随构建分发。

## 长文档输入与引用解析

本轮在 `ab09602` 上继续开发，保留工作区原有的 GitHub 更新功能。Windows x64 的同宿主对照用 `dist/update-validation/mdRE-Tauri-win-x64/mdre.exe`，SHA-256 前缀为 `f2591382`。所有测试使用仓库外的新资料目录和文档副本。[构建与对照命令](../packages/desktop/src-tauri/README.md#重复性能对照)沿用已有工具及离线缓存。普通对照关闭自动检查更新。

### 跨段编辑与撤销

旧版在跨段选区上输入或粘贴时，会先删除选区，按一次撤销只能去掉刚插入的字符。用 Chromium 的合成输入接口先输入 `nihao` 再提交“你好”，还复现了“你好ao”。[浏览器回归](../packages/myre/e2e/tests/typing/cross-block-input.spec.ts)检查两个选区方向、临时文本、取消、提交、撤销和重做，以及切换文档、强制重绘和只读切换时丢失结束事件的情形。全文、列表、引用、表格和粗体正文均核对导出结果和文档树，撤销后核对原选区。表格内的两个汉字占四个显示列。

[异步编辑回归](../packages/myre/src/editor/__tests__/asyncBlockTarget.spec.ts)在图片查找、剪贴板读取和 HTML 转换期间移动光标、修改选区内文字、勾选任务或更换文档。勾选操作只改任务状态，旧的选中文字检查会漏掉这次修改。现在选区覆盖的顶层块有改动就丢弃过期结果，其他顶层段落的编辑仍允许粘贴。空转换和转换失败都不留下半次剪切。

[段落分组对照](../packages/desktop/test/parity/myreGroups.ts)在旧版、新版和加自定义样式的新版中打开 1,200 段正文，核对 1,200 × 800、100% 及 720 × 550、150% 的所有段落位置、尺寸与滚动高度。用真实浏览器键鼠事件跨越第 96、97 段，检查双向选区、行间移动、文首文末跳转、专注模式、两次全选、复制、合并、分段、保存及重开。新版另检查跨段替换、标题与列表转换。复制与粘贴使用内存中的 `DataTransfer`，测试替换图片文件路径查询。合成输入由 CDP 驱动，未验证系统输入法候选窗。

另用 8 节共 1,088 个顶层块的混合文档核对标题、列表、折叠和切回标签后的布局。组合输入到一半时启用自定义样式，分别验证单段与跨段的提交和取消。旧实现立即拆组会丢失合成结束事件，临时拼音留在页面上且未写入文档。

### 空文件和源码换行

[真实编辑入口](../packages/desktop/test/parity/editing.ts)覆盖零字节、仅 UTF-8 BOM、单个 LF、单个 CRLF、连续换行、空格与空行、带首尾空行的正文，以及带或不带末尾 CRLF 的普通正文。每例输入后撤销，先核对未保存标记消失和磁盘未变。重做并保存编辑，再撤销和保存，回读文件与原始字节逐一比较。另在源码中删除唯一的 CRLF，先做源码撤销和重做，再切回正文撤销和重做。

旧版会把零字节文件还原为一个换行，把仅有一个换行的文件还原为空串。连续空行和纯空白也可能丢失。[历史位置测试](../packages/myre/src/history/__tests__/preEditSelection.spec.ts)覆盖输入合并、从同一位置另起编辑、重建和标签历史移交。[桌面单元测试](../packages/desktop/test/unit/specs/source-mode-dirty.spec.ts)区分源码中的实际换行、正文序列化补出的换行和撤销要恢复的原文。

外部重载另测五组变化，包括增加或删除文末换行、清空连续空行、替换纯空白，以及同时改动正文和末尾换行。文件监听器重载后先撤销，核对旧内容和未保存状态。切入源码逐字核对，返回正文后重做，核对新内容、已保存状态和磁盘原文。

### 启动与窗口重载

[窗口桥接单元测试](../packages/desktop/test/unit/specs/windows-transport.spec.ts)检查首次会话只读取一次、消息抵达时丢弃结果、失败后重新读取和重挂载。[多进程用例](../packages/desktop/test/parity/instances.ts)用同一资料目录的第二次启动切换到只读标签，保留第一份文档的未保存草稿。重载页面并等候新上下文发出原生请求，再启动一次打开第一份文档。核对两个标签、草稿内容、未保存状态及保存结果，只读文件须保持原样。

### 引用内的相邻块

[边界回归](../packages/myre/test/rust/blockBoundaries.spec.ts)覆盖普通引用、GitHub 提示块、标题、任务、子列表、分隔符切换和缺少空行的有序列表。Rust 返回原文中的 UTF-16 范围。前端检查范围、标记及间隔，任一项不符就交给完整解析器。相邻的非 1 起始序号、含糊的嵌套层次和缺少前缀的复杂续行继续回退。提示标记后的显式空行单独保留。

另在仓库外配对运行旧版和新版 WebAssembly 及各自的块索引解码器。固定 41 种片段两两组合，搭配 2 种间隔、3 种前缀和 2 组扩展开关。再用种子 `21791` 生成长短不同的多段组合，每组开关 50,000 份。两组都开启 GitHub 提示块。每份可直接还原的文档与关闭 WebAssembly 的解析结果逐树比较，再导出、重开复核。

| 合成样本 | 输入及选项组合 | 旧版直接还原 | 新版直接还原 | 新增 | 失去 | 树或重开不一致 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 两个片段 | 20,172 | 4,278 | 11,018 | 6,740 | 0 | 0 |
| 多个片段 | 100,000 | 3,288 | 24,088 | 20,800 | 0 | 0 |

这组数据用来寻找解析边界，不能据此估计实际文档的命中率。两版模块的 SHA-256 前缀依次为 `9f574edf`、`d112f6d8`。

## 编辑延迟与长文档

2026-12-27 至 28 日，Windows x64，`codex/456`，基于 `674d6ce` 的工作区。以[列表阶段](#windows-列表验证)的 Tauri 发布程序为基线，复用现有离线工具和仓库外的独立资料目录。检查 F03 至 F06 及 F08，保留 Electron 入口、Markdown 语义、历史边界和实际保存校验。本节先比较两版 Tauri，再按[原 Electron 与本轮](#本轮与原-electron-对照)的独立 10 轮结果验收迁移目标。先前的[修复版对照](#修复版与原版综合对照)另列。各次测试单独统计。

[验证与程序摘要](#本轮验证) · [按键与模式](#实际按键与源码切换) · [文档与逐字输入](#文档打开逐字输入与保存) · [连续输入](#连续输入与光标位置) · [保存](#保存标记与按键计时) · [滚动](#表格滚动与帧间隔) · [桌面计时](#打开文档后输入与桌面计时) · [启动与搜索](#启动切换标签和搜索) · [多标签内存](#多标签内存复测) · [对照原版](#本轮与原-electron-对照)

### 编辑与恢复边界

- [内容替换](../packages/myre/src/__tests__/replaceContent.spec.ts)同时检查正文、撤销和重做。普通段落间可有未折叠的简单 ATX 标题。只改正文一段时，保留其他普通段落、标题节点和目录标识。块次序、文本、挂载节点、引用或语法选项不符合时改用整篇重建。[迟到的剪贴板或图片结果](../packages/myre/src/editor/__tests__/asyncBlockTarget.spec.ts)不能写回已经替换的文档。另在剪贴板返回前改选同一段的文字，检查粘贴不会覆盖新选区。另测拖住[段落手柄](../packages/myre/src/ui/paragraphFrontButton/__tests__/drag.spec.ts)后替换、撤销和重做。原拖拽应取消，下一次拖动仍能移动段落并撤销。
- [重建](../packages/myre/src/block/scrollPage/__tests__/documentRebuild.spec.ts)覆盖大批量挂载、折叠和文档替换。检查卸载块与旧相邻块的连接已断开，移除钩子抛错时，剩余在屏幕上的块仍可正常遍历。行内测试检查高亮、HTML 实体、空白、参考链接及特性开关。Rust 和 WASM 另核对混合文本、代理项跨分段、连续换行与保存标识。
- 仓库 54 份 Markdown 分别使用默认选项、启用扩展和禁用扩展三组配置，共 162 种组合。对比列表版 WASM、本轮 WASM 和完整 TypeScript 回退，核对文档树、保存、重开、再次保存和字数统计。三种路径的结果相同。三组分别有 53、53 和 50 份文档直接由索引还原。
- [Tab 列表写回](../packages/myre/src/state/__tests__/tabIndentation.spec.ts)覆盖引用中省略前缀的续行和脚注内的列表。此前在 `674d6ce` 和断开旧块连接后的中间版本都能重现多写空格、同级项变成子项或脚注正文变成缩进代码。用 3,744 组引用、提示、脚注与嵌套列表对照，修复前 1,530 组重开后有差异，修复后文档树和第二次写回均一致。另检查[紧凑列表中的字面 CR](../packages/myre/src/state/__tests__/listBlockBoundaries.spec.ts)和分隔线之间不多写空行。新增 15 项回归，修复前其中 13 项失败，修复后所在两个文件的 242 项全部通过。
- 补充合成 8,142 份输入，包括 3,072 份列表及上下文，750 份引用和嵌套列表，2,160 份含注释、分隔线、标题等相邻块的文档及其 CRLF 变体。分别按默认、启用和禁用扩展测试。在 24,426 组输入和选项下对照本轮 WASM 与完整 TypeScript，首次与重开时的树、写回和字数均一致，首次直接使用索引的分别有 1,277、1,393、1,277 份。经[桌面读取](../packages/desktop/src-tauri/src/markdown.rs)同样的 CRLF 转 LF 后，6 种列表缩进合计 146,556 组，保存后重开的文档树和再次保存字节全部一致。
- 另保留未转换换行的底层直接调用。相同输入在 `674d6ce` 的解析和写回实现中有 3,579 组差异，本轮为 3,240 组，未新增差异。剩余各例中原始 CR 会让关闭围栏按代码内容解析，首次保存为保护正文把波浪号围栏从 3 个加长到 4 个。逐项核实只有围栏长度字段变化，代码正文相同，再次保存字节不再变化。独立调用者传入 Windows 文档时应像桌面一样先统一行尾。
- [长源码](../packages/desktop/test/e2e/source-viewport.spec.ts)覆盖鼠标滚动、外层滚动条、行号、首尾导航、短文档和长文档之间切换、全选删除与撤销。用内存中的 `DataTransfer` 在第 200 行粘贴 2,048 行，核对撤销回 800 行和重做至 2,848 行时的正文、光标可见性和滚动范围。同一帧内用快捷键跳到文末或拖动外层滚动条后立即切走，返回时分别核对光标和显示范围。另将保留多余末尾换行的源码往返一次，核对中段光标、后续输入和撤销。
- [重启与目录](../packages/desktop/test/e2e/startup-review-regressions.spec.ts)检查普通源码从 480 CSS 像素恢复。长中文用例把自动换行的正文放在目标标题前，经过目录跳转、缩窄窗口和重启后，标题仍应距视口顶部约 50 CSS 像素。旧记录只含像素位置时继续可用。
- [文件变化](../packages/desktop/test/unit/specs/file-change-content-check.spec.ts)覆盖待提交的正文、预览标签和三种保存格式。收尾期间变更格式须[取消关闭](../packages/desktop/test/unit/specs/window-session-checkpoint.spec.ts)。[外部只改 BOM 和 CRLF](../packages/desktop/test/e2e/external-reload-undo.spec.ts)时，无本地改动的文档保留原有节点，下一次编辑、保存后保留新格式。在保存新版本后让磁盘恢复到相同的旧字节，拒绝重载再保存，必须重新询问是否覆盖。取消要同时保留原文件和本地草稿，明确确认才写入。

### 本轮验证

- Rust 引擎 31 项、宿主 80 项通过，宿主包含词典、搜索和 Pandoc。格式检查及两个包的 Clippy 通过。初次单独调用 Cargo 没找到已有的 `dlltool.exe`，使用项目 Windows 构建脚本的离线工具路径后复测通过。
- myRE 常规单测 5,402 项、CommonMark 与 GFM 规范用例 1,347 项、行内用例 1,011 项、实际 WASM 套件 3,359 项通过。各套件有重叠。规范检查沿用既有预期失败清单。此前与多组实窗测试并行时，Mermaid 语言转换一项两次超过 5 秒。保留原超时，单文件 8 项和后续全量复测通过。发布版另用 `mermaid title=x` 核对图中两个节点、保存字节和切换模式后的预览。
- 桌面单测 1,805 项通过，38 项按项目配置跳过。并行实窗期间有一次旧布局存储测试超过 5 秒。保留默认超时，单文件及随后两进程的全量复测通过。[控件样式](../packages/desktop/test/unit/specs/renderer-control-selectors.spec.ts)核对原有选择器与收窄后匹配的声明及顺序。myRE 的声明、类型、行内规范类型、循环依赖和 ESLint 检查以及桌面 `vue-tsc` 通过。仓库 ESLint 有 126 个既有警告、0 个错误。
- 复查发现 `acceptedDiskSha256` 会随每次检查点重复发送。修复前在隔离文档中两次重现跳过覆盖提示，第二次还核对到磁盘已被改写。修复后相关单测 26 项通过，覆盖确认失效、失败重试和收到新版本后旧回执到达。调试版连续三次用实际保存命令及模拟的系统弹窗选择验证取消和确认，逐次核对文件字节。发布版另在拒绝重载后继续输入，检查恢复记录仍以最近实际保存的版本为基线，草稿为最新编辑，磁盘原件未改动。
- [批量关闭](../packages/desktop/test/e2e/close-tabs-view-regressions.spec.ts)在恢复记录和元数据写入阶段各有一次等待新草稿超时。使用调试版暂停恢复记录、元数据写入或清理，移动光标，分别等 30 和 500 毫秒再输入。调整前，等 500 毫秒的 3 次都先发出只含视图的检查点，后来的草稿在 5 秒内未送达。3 次均已取消关闭，释放写入后草稿也都完整。调整后每种等待各测 6 次，12 次均在解除暂停前取消关闭并收到新草稿，解除后草稿与原文件逐次核对一致。`beforeinput` 到发出草稿请求为 257–277 毫秒，含原有的 250 毫秒防抖。此项计时包含草稿请求排队时间。在单测中复核新编辑打断、结束监听后补发和销毁时取消这三种情况。保留原测试和超时，另将批量关闭及组合输入期间取消关闭的 7 项实窗用例重复 3 轮，21 项都通过。
- 复用已有 Edge 跑 myRE 的 157 个浏览器测试文件，755 项通过，5 项 macOS 专用快捷键跳过。其中 9 个文件按用例选择了 64 项，覆盖折叠标题、选区和嵌套块等。复制粘贴使用内存数据，未运行会读写系统剪贴板的用例。
- Tauri 调试版实窗回归覆盖 85 个文件、442 项，441 项通过，两组均无失败。首组覆盖 53 个文件，另 32 个文件补测外部文件变化、图片相对路径、源码同步、预览标签和目录等。1 项未将焦点移至确认按钮就按回车的表格弹窗旧用例按原配置跳过。此前冷启动测试在首次写入会话文件前便读取该文件，出现一次 `ENOENT`。[冷启动测试](../packages/desktop/test/e2e/startup-open-close-regressions.spec.ts)改为等到文件出现后再核对窗口数、各文档归属与保存状态，保留原有断言。另对冷启动、外部格式改变、源码同步切换标签和多余文末空行共 6 项连跑两轮，12 项全部通过。注入恢复目录不可用的场景出现 9 条预期的存储错误。[网址标题](../packages/desktop/test/e2e/paste-url-title.spec.ts)测试按预期拦截页面直接请求本地服务，随后由宿主取得标题。[错误采集](../packages/desktop/test/e2e/crash-range-offset.spec.ts)测试主动抛出 `intentional-sanity-error` 并核对已收到。重载页面及关闭最后一个标签时，Tauri 另有 3 条已找不到回调编号的警告，对应的恢复和窗口断言均通过。
- 此前两项拖拽测试误用 Electron 的 `browserWindow`。改用 WebView2 的编辑器 `blur` 事件和宿主关闭接口后，[拖拽取消、切换和关闭](../packages/desktop/test/e2e/text-drag-scenarios.spec.ts)7 项通过。两版发布程序还检查了失焦后预览消失、关闭窗口后原文件字节不变。这里验证编辑器失焦，拖拽取消后编辑器可以重新获得焦点。发布版另测按住段落手柄时由外部文件更新首段，确认旧拖拽清理、节点留在原位，再次拖动和撤销都成功。
- [主题对照](../packages/desktop/test/parity/themePaint.ts)固定 1,200 × 802 视口，分别设置 100% 和 150% 像素比。33 个主题各测行内代码、正文和任务列表，198 对文档的布局、选区、文本和整窗 PNG 都一致。此前一次有 15 对 PNG 的差异只落在标题栏路径区域。失焦会改变文字颜色和保存圆点的占位，复测时在截图前后都核对标题栏为激活状态。中间版本有 3 轮因窗口失焦在截图前中止，保留焦点检查后，当前便携版完整通过。未实际切换显示器。
- [发布程序对照](../packages/desktop/test/parity/myre.ts)检查实际 WASM、加载失败后的完整解析、首版和第一阶段，核对正文、列表、表格、布局和保存结果。[编辑路径](../packages/desktop/test/parity/editing.ts)覆盖合成事件模拟、跨段选区、HTML 粘贴、表情整字符删除、撤销重做、立即切换模式、外部修改与缩放后重开。在重新解压的本轮程序中为 Tab 缩进另开一份带 BOM 和 CRLF 的文档，同时包含引用续行、代码围栏和脚注内的两级列表。编辑子项后撤销、重做、保存、关闭和重开。正常加载、加载失败、编辑时中断三种情况都保留了文档结构与磁盘字节格式。中间版本的恢复记录能复现结构缩进被错误替换成 Tab。未操作真实输入法候选或跨应用剪贴板。
- 万段正文中加入 100 个二级标题，编辑中间一段、切回、撤销及重做，逐次检查标题节点、目录标识、选区和文件内容。另在读取剪贴板期间将同段光标改为选中 `BCD`，旧版将 `ABCDE` 改写为 `AxE`，本轮保留原文、选区及版本号。使用可控的延迟读取，未访问系统剪贴板。
- 两版用 `Ctrl+Shift+T` 打开表格对话框，将 4 × 3 调为 5 × 2 并确认，核对焦点、行列数和保存。37 组控件尺寸和间距相同，包含输入框调节按钮、图标旁文字和上传操作图标。
- Windows x64 便携版 `dist/muya-rust-latency-win-x64/mdRE-Tauri-0.24.0-dev-win-x64-portable.zip` 共 88,703,626 字节，重新解压后按清单核对 203 个文件。未生成安装程序。同名旧包中，SHA-256 以 `5e32d14c` 开头的版本可能在拒绝重载后直接覆盖恢复到旧字节的文件。以 `702f1c5f` 开头的版本仍有关闭期间视图请求阻塞后续草稿的问题。以 `7b5be8ae` 开头的版本仍可能在编辑后切走时保留旧段落链。以 `e58f0fbb` 开头的版本用 Tab 缩进保存脚注列表或引用续行时仍可能改变原有结构。请按下表核对当前版本。
- 便携包旁的 `measurements/` 共 81 份 JSON，14,930,858 字节。其中 57 份为本轮数据，共 9,961,871 字节。根目录的 25 份为主记录，共 4,605,260 字节。用[引擎对照汇总](../packages/desktop/test/parity/myreResults.ts)独立复算 12 组的 354 项指标，另核对 50 轮按键与连续移动、两批综合测试和搜索。8 组完整记录可正常汇总。另制作 17 份包含缺失样本、错误顺序、不同视口、无效耗时或摘要不符等问题的副本，均被拒绝。`native-100/` 保存另一次系统缩放下的 7 份完整记录，共 368,260 字节。`before-unlink/` 的 24 份记录属于断开旧段落连接前的中间版本 `00dd8988`，不纳入本轮统计。按各节标明的子目录查看补测数据。

| 产物                     | SHA-256                                                            |
| ------------------------ | ------------------------------------------------------------------ |
| 上一版程序               | `4b5e836d2b76dc36a028142196c8bf96697c186fb6e8373612075b44cd99e912` |
| 本轮程序                 | `059980348d600fe9d24a8245a570f7979baa9579729017b7cb6a06ccf63ba481` |
| 本轮 ZIP                 | `37d48ded19157b47a40de7242722f4de6b0b1d6098f84da746b1a7437a6fb4ed` |
| 本轮 WASM（93,756 字节） | `9f574edfc155e7b2c1927e0e56715032032b927f6fa6a467ccec06edb1214319` |

### 实际按键与源码切换

以下比较均按列表阶段 → 本轮排列，耗时单位为毫秒。在同一台 Windows x64 机器上按轮次交换先后顺序，每次使用独立资料目录。按键、模式和 myRE 文档对照固定 1,200 × 800 视口，目标像素比 1。本轮完整测试的原生像素比为 1.5，WebView2 模拟目标 1 时实际返回 `1.0000000298023224`。按原生像素比乘以单精度的缩放因子逐项精确核对。完整输入耗时包含自动化调用、字体就绪和两次帧回调，无法直接换算为硬件按键到屏幕显示的延迟。

前 7 组完成后，首次测 `--open` 缩进样本时，系统缩放从 100% 变为 150%。[视口校验](../packages/desktop/test/parity/myreBench.ts)发现同一窗口的像素比改变，立即中止。已写入的 17 条记录未纳入结果。在 150% 原生缩放稳定后从第 1 组重新运行，表内数字均按完整复测。此前 100% 原生缩放下的 7 组完整记录另存在 `measurements/native-100/`。其中 84 对万段文档全部打开更快，中位数 682.10 → 505.20 毫秒，保存 46.82 → 46.56 毫秒。每版 1,008 次万段逐字输入，P95 为 56.90 → 62.20 毫秒，P99 为 70.99 → 169.88 毫秒，超过 150 毫秒的次数为 7 → 12。万段正文切入源码 5350.63 → 127.45 毫秒，改一段切回 1692.68 → 192.23 毫秒。

[按键](../packages/desktop/test/parity/myreKeys.ts)每版 6 轮，每种文档规模都测首段和中段。共 48 组、384 次操作。每次核对光标和当前段落，分段和合并还检查整篇。中文用 `insertText`，其他操作用实际按键。每项操作每种规模只有 12 对样本，P95 与最大值相同。

| 操作       |    千段中位数 | 千段更快 |     万段中位数 | 万段更快 |     万段最大值 |
| ---------- | ------------: | -------: | -------------: | -------: | -------------: |
| 输入 a     | 28.90 → 28.96 |     6/12 |  53.34 → 53.00 |     8/12 |  61.06 → 61.11 |
| 删除 a     | 21.52 → 22.38 |     7/12 |  46.16 → 43.05 |     6/12 |  54.00 → 53.98 |
| 插入「中」 | 21.24 → 25.13 |     5/12 |  52.67 → 47.09 |     7/12 |  53.90 → 64.93 |
| 删除「中」 | 25.75 → 24.99 |    10/12 |  50.61 → 50.11 |     6/12 |  54.77 → 67.21 |
| 左移       | 18.77 → 18.70 |     6/12 |  22.22 → 25.14 |     7/12 |  32.79 → 27.64 |
| 右移       | 18.65 → 18.81 |     5/12 |  22.46 → 25.26 |     5/12 |  26.57 → 33.43 |
| 回车分段   | 46.78 → 25.83 |    12/12 | 255.02 → 60.39 |    12/12 | 262.39 → 73.31 |
| 退格合并   | 45.88 → 25.46 |    12/12 | 262.52 → 63.77 |    12/12 | 274.68 → 66.25 |

修复文件冲突前的一次短测中，万段文档删除 a 曾达到 219 毫秒。为复核慢按键，在本轮程序上用相同脚本和顺序另测 50 轮。下表每项操作、每种规模均有 100 对配对记录，未与 6 轮结果合并。

| 操作       |    千段中位数 |      千段 P95 |     万段中位数 |       万段 P95 | 万段更快 |      万段最大值 |
| ---------- | ------------: | ------------: | -------------: | -------------: | -------: | --------------: |
| 输入 a     | 31.91 → 31.56 | 39.13 → 44.98 |  52.86 → 52.89 |  54.46 → 60.92 |   51/100 |  60.13 → 186.58 |
| 删除 a     | 25.93 → 25.96 | 32.72 → 34.22 |  40.33 → 45.70 |  48.11 → 81.31 |   41/100 | 216.15 → 213.09 |
| 插入「中」 | 23.89 → 19.80 | 28.09 → 32.51 |  47.92 → 48.67 |  54.39 → 57.67 |   46/100 |   60.84 → 69.65 |
| 删除「中」 | 25.93 → 26.01 | 32.92 → 49.09 |  52.30 → 49.84 |  55.64 → 81.66 |   59/100 |  60.92 → 212.28 |
| 左移       | 19.30 → 19.13 | 26.78 → 42.22 |  25.28 → 25.48 |  27.30 → 64.22 |   41/100 |  32.80 → 187.22 |
| 右移       | 19.04 → 19.37 | 26.54 → 29.99 |  25.39 → 25.39 |  32.50 → 56.49 |   47/100 |  38.47 → 171.55 |
| 回车分段   | 46.80 → 26.35 | 54.36 → 44.20 | 255.40 → 61.35 | 275.14 → 78.91 |  100/100 | 416.34 → 105.43 |
| 退格合并   | 46.08 → 25.62 | 53.37 → 32.64 | 259.13 → 64.47 | 286.60 → 78.97 |  100/100 | 389.63 → 195.92 |

50 轮中，万段回车和退格合并的中位耗时分别缩短 75.98% 和 75.12%。首段回车 255.93 → 67.67，中段 248.76 → 55.33。万段删除 a 的中位数在 6 轮内为 46.16 → 43.05，50 轮内为 40.33 → 45.70，复测 P95 为 48.11 → 81.31，最大值为 213.09 毫秒。

另加 `--arrows` 区分按键序列中的单次移动和连续移动。每个规模、每个方向各测 144 对，逐次核对光标。千段左移中位数 19.25 → 19.27，右移 19.08 → 19.11。万段左移 25.51 → 25.62，右移 25.56 → 25.52，P95 分别为 32.75 → 31.99 和 32.78 → 31.74。

100% 系统缩放下，6 轮万段右移的中位数为 20.13 → 24.83 毫秒，配对差值中位数为 +0.14 毫秒。150% 系统缩放下，6 轮万段右移的两版中位数之差为 -0.04 毫秒。按同轮、同位置、同次序逐对相减后，差值中位数为 -0.12 毫秒。为复核这一差异，用 `50 --arrows` 独立复测。每个位置重复左移再右移 12 次，逐次核对光标。往返耗时取相邻两次按键耗时之和，不含两次之间的检查。按轮计数时先在同一轮内计算各版本的中位数。

| 操作          | 配对数 |        中位数 |           P95 | 配对差值中位数 | 本轮更快的配对 | 中位数更低的轮次 |
| ------------- | -----: | ------------: | ------------: | -------------: | -------------: | ---------------: |
| 千段 左移     |   1200 | 19.28 → 19.23 | 26.43 → 26.66 |          +0.01 |       594/1200 |            30/50 |
| 千段 右移     |   1200 | 19.30 → 19.23 | 26.51 → 26.61 |          -0.07 |       624/1200 |            29/50 |
| 千段 往返     |   1200 | 38.79 → 38.69 | 51.77 → 51.91 |          +0.09 |       583/1200 |            32/50 |
| 万段首段 左移 |    600 | 25.44 → 25.49 | 32.79 → 33.28 |          +0.01 |        299/600 |            24/50 |
| 万段首段 右移 |    600 | 25.61 → 25.57 | 32.83 → 33.68 |          +0.09 |        293/600 |            22/50 |
| 万段首段 往返 |    600 | 51.02 → 51.00 | 59.03 → 65.96 |          +0.06 |        297/600 |            24/50 |
| 万段中段 左移 |    600 | 25.61 → 25.62 | 32.92 → 32.79 |          +0.06 |        294/600 |            28/50 |
| 万段中段 右移 |    600 | 25.58 → 25.71 | 32.47 → 33.12 |          +0.28 |        266/600 |            20/50 |
| 万段中段 往返 |    600 | 51.29 → 51.36 | 59.62 → 64.08 |          +0.26 |        276/600 |            23/50 |
| 万段合计 左移 |   1200 | 25.49 → 25.55 | 32.87 → 33.04 |          +0.03 |       593/1200 |            24/50 |
| 万段合计 右移 |   1200 | 25.59 → 25.65 | 32.80 → 33.28 |          +0.15 |       559/1200 |            19/50 |
| 万段合计 往返 |   1200 | 51.13 → 51.17 | 59.55 → 64.60 |          +0.15 |       573/1200 |            25/50 |

50 轮中，万段右移的两组中位数之差为 +0.06 毫秒，配对差值中位数为 +0.15 毫秒。复测的中位数差距小于 1 毫秒。以上时间均包括字体与帧等待。

将左右方向合并计算单次移动，每版、每种规模 2,400 次，共核对 9,600 次。下表加列长停顿，最后一列每次留出一轮，用另外 49 轮计算。

| 规模及版本    |    P99 |  最大值 | 超过 150 毫秒 | 超过 500 毫秒 | 出现慢移动的轮次 | 一轮最多慢移动 | 留出一轮后的 P99 范围 |
| ------------- | -----: | ------: | ------------: | ------------: | ---------------: | -------------: | --------------------: |
| 千段 列表阶段 |  69.10 |  807.06 |            19 |             4 |                8 |             12 |           33.97–72.54 |
| 千段 本轮     |  86.97 | 3600.51 |            18 |             1 |               10 |              9 |           39.42–87.22 |
| 万段 列表阶段 |  43.57 |  191.61 |            10 |             0 |               10 |              1 |           40.23–45.49 |
| 万段 本轮     | 162.14 | 4564.75 |            28 |             2 |               16 |             13 |          54.47–165.50 |

慢移动按超过 150 毫秒计。万段样本中，本轮最慢的两次都发生在第 22 轮首段右移，分别约 1.33 和 4.56 秒。该轮共有 13 次慢移动。全部样本保留在统计中，原始对照未记录每次移动时窗口是否持续处于前台。

另做 6 轮诊断。沿用相同的起点、按键和逐次位置断言，每个位置连续左右移动各 50 次。每版、每种规模各 1,200 次，共 4,800 次。每组记录窗口焦点、页面可见性、按键按下及释放、帧到达和两侧定时器。按前后各 10 次对时和各按键事件应落在请求内的条件计算时钟偏移，范围最宽为 1.376 毫秒。表中从慢移动开始的各列均为次数。后 5 列仅统计慢移动与超过 100 毫秒的间隔或任务重合的情况。帧重叠要求在每种允许的时钟偏移下都重合。

| 规模及版本    | 中位数 |   P95 |   P99 | 最大值 | 慢移动 | 帧重叠 | 帧不确定 | 页面定时器 | 测试端定时器 | 长任务 |
| ------------- | -----: | ----: | ----: | -----: | -----: | -----: | -------: | ---------: | -----------: | -----: |
| 千段 列表阶段 |  19.25 | 26.34 | 35.72 | 191.58 |      6 |      6 |        0 |          0 |            0 |      0 |
| 千段 本轮     |  19.28 | 26.03 | 44.97 | 185.03 |      6 |      6 |        0 |          0 |            0 |      0 |
| 万段 列表阶段 |  25.50 | 32.66 | 39.13 | 182.47 |      5 |      5 |        0 |          0 |            0 |      0 |
| 万段 本轮     |  25.44 | 32.48 | 41.39 | 187.01 |      6 |      6 |        0 |          0 |            0 |      0 |

48 组都保持前台和可见。23 次慢移动中，有 5 次按键调用超过 100 毫秒，页面捕获到按下和释放之间超过 100 毫秒的有 4 次。本次只用于诊断，不能倒推此前第 22 轮的原因。记录位于 `measurements/navigation/`。

[模式](../packages/desktop/test/parity/myreViews.ts)每种文档各测 6 对。普通正文每两段间有一个空行，合计约 2,000 或 20,000 行。带标题时每 100 段前加一个二级标题。在中段按 `Ctrl+E`，核对行列位置，插入文本后立即切回。插入只计到调用返回，紧接着的切换包含提交待处理改动的时间。除插入外，其余各项包含对应的界面状态检查和等待页面稳定的时间。切换时等待源码区域出现或移除，保存时等待未保存标记消失，随后等待字体和两次帧回调。逐步核对正文、未保存状态和磁盘字节。各列为中位数。

| 操作         |         千段正文 | 千段含 10 个标题 |         万段正文 | 万段含 100 个标题 |
| ------------ | ---------------: | ---------------: | ---------------: | ----------------: |
| 打开         |  177.68 → 169.07 |  216.42 → 189.23 |  833.78 → 610.68 |   836.38 → 735.69 |
| 切入源码     | 1106.92 → 145.44 | 1062.28 → 159.81 | 7365.42 → 125.00 |  7030.49 → 134.20 |
| 源码插入返回 |    46.08 → 33.56 |    43.63 → 34.21 |    90.72 → 11.86 |     82.48 → 13.12 |
| 立即切回     |   278.46 → 94.56 |  284.76 → 122.73 | 2048.43 → 195.49 |  2368.95 → 230.86 |
| 撤销         |   111.33 → 34.89 |   114.73 → 37.82 |   741.74 → 65.46 |    844.93 → 77.16 |
| 重做         |   106.79 → 31.97 |   131.88 → 35.24 |   768.27 → 66.27 |    802.17 → 70.40 |
| 保存         |    51.23 → 51.59 |    51.17 → 48.53 |    64.48 → 61.31 |     88.21 → 57.26 |

万段纯正文切入源码缩短 98.30%，立即返回缩短 90.46%。带 100 个标题时分别缩短 98.09% 和 90.25%。切入、切回、撤销及重做合计，普通正文有 24/24 对更快，带标题正文有 24/24 对更快。普通正文切入源码的最大值为 7586.13 → 145.66，返回的最大值为 2290.62 → 342.53。此处只改中间一个普通段落，多处更改、复杂列表或折叠状态可能触发整篇重建。

另一次 150% 缩放下的模式测试中，第 5 轮列表阶段程序切入源码后，预期第 10,001 行第 15 个字符之后，实际在第一行行首。这次中止前有 17 条记录，未纳入计时。中止时桌面存在输入活动，不能确定光标错位的原因。用当前便携版单测万段首段、中段和末段，在普通正文及含 100 个标题的正文中各测直接切换和额外等待两帧再切换，共 24 次往返。每次检查切换前后光标位置、焦点、未保存状态和原文件字节，均通过。两版的计时对照保留原断言，换用新资料目录整组重跑。

带标题的首组样本中，两版打开文档的最大耗时都超过 1.5 秒。保留所有样本，另用相同视口、命令和顺序测 6 轮。两组逐篇核对程序、轮次、视口和保存摘要。小样本中的最大值受单次停顿影响，复测记录位于 `measurements/recheck/sections.json`。

| 万段含 100 个标题 |       首组中位数 |        首组最大值 |       复测中位数 |       复测最大值 | 复测更快 |
| ----------------- | ---------------: | ----------------: | ---------------: | ---------------: | -------: |
| 打开              |  836.38 → 735.69 | 2134.32 → 1696.66 |  833.71 → 759.12 |  967.07 → 780.09 |      6/6 |
| 切入源码          | 7030.49 → 134.20 | 17908.29 → 153.57 | 7103.54 → 139.04 | 8311.11 → 140.02 |      6/6 |
| 立即切回          | 2368.95 → 230.86 |  5321.53 → 372.69 | 2535.78 → 200.65 | 4266.92 → 303.80 |      6/6 |
| 撤销              |   844.93 → 77.16 |  1892.40 → 239.44 |   866.98 → 74.74 |  1053.85 → 83.60 |      6/6 |
| 重做              |   802.17 → 70.40 |  2006.28 → 120.25 |   863.99 → 73.80 |  1972.43 → 86.13 |      6/6 |
| 保存              |    88.21 → 57.26 |  2093.16 → 122.47 |    68.55 → 62.69 |   192.49 → 78.86 |      5/6 |

50 轮删除 a 的首段中位数为 40.08 → 46.16，中段为 40.87 → 40.51。固定每轮先测首段。按同轮和同一位置相减，100 个耗时差值的中位数为 0.22 毫秒。列表程序先运行的 25 轮中，删除 a 的中位数为 40.49 → 45.79，本轮程序先运行时为 40.22 → 40.88。

另用万段文档做 8 轮连续输入和退格。每两轮轮换先测首段或先测中段。光标放在最后一个字符前，每个位置重复 12 组，顺序为输入 a、退格、插入「中」、退格。两版共 1,536 次操作。逐次检查正文与光标，每个位置测完核对完整文档、已保存状态及磁盘字节。

| 操作       |    首段中位数 |    中段中位数 | 插入或按键调用中位数 |    完整中位数 |      完整 P95 | 更快的配对 |
| ---------- | ------------: | ------------: | -------------------: | ------------: | ------------: | ---------: |
| 输入 a     | 40.41 → 40.48 | 46.18 → 46.54 |        30.06 → 30.19 | 41.17 → 44.94 | 55.57 → 55.45 |     92/192 |
| 删除 a     | 40.50 → 40.42 | 40.51 → 40.53 |        29.28 → 29.24 | 40.50 → 40.48 | 47.35 → 47.38 |    101/192 |
| 插入「中」 | 45.93 → 42.05 | 48.33 → 47.94 |        29.04 → 28.28 | 47.28 → 46.81 | 54.34 → 54.75 |    111/192 |
| 删除「中」 | 50.76 → 47.29 | 50.81 → 47.52 |        38.08 → 37.31 | 50.81 → 47.38 | 59.19 → 54.69 |    116/192 |

按位置先后分组，删除 a 在每轮先测位置的完整耗时中位数为 40.70 → 40.53，后测位置为 40.27 → 40.42。此处同位置重复操作，未与上面的 50 轮交叉测量合并。记录位于 `measurements/deletion/`。

### 文档打开、逐字输入与保存

运行 [myreBench.ts](../packages/desktop/test/parity/myreBench.ts) 的 `10 standard`、`8 lists` 和 `8 indent`，不加诊断参数。共 104 对、208 份文档，每版 1,548 次逐字插入。前四种样本各 10 对，其余各 8 对。八类列表都在万段正文中插入对应结构。每类保存摘要在所有轮次和两个版本间相同，整套对照有 102/104 对打开更快。打开和保存取中位数。保存从按下 `Ctrl+S` 到未保存标记消失为止，之后再核对字节。输入从调用 `insertText` 到两次帧回调结束。慢输入按每次超过 150 毫秒计。

| 样本             |            打开 | 打开更快 |          保存 |    输入中位数 |      输入 P95 | 慢输入次数 |
| ---------------- | --------------: | -------: | ------------: | ------------: | ------------: | ---------: |
| 1000-正文        | 126.14 → 122.15 |     8/10 | 35.52 → 34.07 | 20.97 → 20.92 | 34.46 → 34.86 |      1 → 1 |
| 1000-续行        | 194.14 → 163.27 |    10/10 | 35.14 → 34.72 | 20.96 → 20.94 | 28.14 → 27.78 |      3 → 2 |
| 10000-正文       | 773.25 → 612.76 |    10/10 | 48.43 → 48.91 | 44.96 → 46.57 | 55.93 → 55.70 |      0 → 1 |
| 10000-续行       | 731.59 → 579.36 |    10/10 | 51.93 → 47.43 | 47.03 → 48.05 | 55.30 → 56.23 |      0 → 3 |
| 10000-子项制表符 | 836.73 → 648.01 |      8/8 | 46.20 → 45.32 | 48.14 → 45.55 | 61.58 → 55.99 |      1 → 0 |
| 10000-空项续行   | 832.09 → 647.25 |      8/8 | 46.82 → 47.11 | 48.50 → 45.49 | 60.51 → 55.47 |      2 → 0 |
| 10000-空行子项   | 823.73 → 636.69 |      8/8 | 45.28 → 47.05 | 46.58 → 47.85 | 56.56 → 62.36 |      0 → 2 |
| 10000-段落中断   | 883.86 → 704.29 |      8/8 | 43.35 → 47.68 | 47.87 → 47.65 | 55.91 → 62.05 |      0 → 1 |
| 10000-空项       | 806.23 → 626.29 |      8/8 | 47.27 → 47.64 | 47.64 → 47.32 | 62.48 → 60.46 |      1 → 1 |
| 10000-子项分段   | 800.40 → 629.99 |      8/8 | 46.54 → 46.09 | 48.15 → 48.27 | 61.46 → 62.33 |      1 → 3 |
| 10000-制表符     | 826.74 → 639.68 |      8/8 | 47.13 → 47.23 | 47.70 → 47.91 | 56.28 → 57.19 |      0 → 0 |
| 10000-相邻列表   | 819.78 → 634.96 |      8/8 | 47.21 → 46.46 | 47.09 → 46.27 | 62.38 → 60.18 |      2 → 2 |
| 万段合并         | 813.00 → 631.77 |    84/84 | 47.11 → 47.37 | 47.63 → 47.44 | 57.33 → 56.85 |     7 → 13 |

缩进与中断组打开中位数 838.71 → 654.64，原有列表组 811.24 → 631.77。八类列表合并的输入 P95 为 61.31 → 59.53。缩进与中断组在每轮第四份文档完成后读取进程树私有工作集，每版 8 次，中位数 521.63 → 513.89 MiB。万段正文的插入调用 P95 为 28.82 → 29.78，完整输入 P95 为 55.93 → 55.70。这两个分位数可能来自不同按键。

万段合计 84 对文档，每版 1,008 次插入，完整输入 P99 为 67.81 → 181.71 毫秒，最大值为 200.43 → 196.35 毫秒。按每份文档的 12 次输入先求中位数，本轮有 43 对更快。同一份文档的输入连续采集，相邻按键的耗时可能互相影响。

千段纯正文打开中位数 126.14 → 122.15，有 2 对未加快。万段样本分开看，首字、普通字、末尾表情的完整输入 P95 分别为 67.37 → 66.84、55.83 → 55.75、49.37 → 48.48，超过 150 毫秒的次数分别为 0 → 1、7 → 12、0 → 0。在这些慢输入中，插入调用本身超过 100 毫秒的有 2 → 8 次，调用返回到两次帧回调结束超过 100 毫秒的有 5 → 5 次。

按组和轮次检查慢输入。对每种系统缩放，分 26 轮采集，包含 10 轮普通样本和两类列表各 8 轮。以下只统计万段文档。每版 1,008 项的 P99 为第 11 个最大的耗时。所有超过 100 毫秒的记录都超过 150 毫秒，同一篇文档最多出现一次。

| 系统缩放 |     版本 | 超过 150 毫秒 | 出现慢输入的轮次 | 其余输入最大值 | 慢输入最小值 | 留出一轮后的 P99 范围 |
| -------- | -------: | ------------: | ---------------: | -------------: | -----------: | --------------------: |
| 100%     | 列表阶段 |     7 / 1,008 |           7 / 26 |          83.19 |       176.95 |           67.69–75.87 |
| 100%     |     本轮 |    12 / 1,008 |          12 / 26 |          73.75 |       167.25 |         169.88–178.84 |
| 150%     | 列表阶段 |     7 / 1,008 |           5 / 26 |          75.46 |       172.56 |           67.41–67.90 |
| 150%     |     本轮 |    13 / 1,008 |          13 / 26 |          69.81 |       175.18 |         181.71–183.84 |

逐次留出同一轮两版的全部样本，按剩余 25 轮复算，覆盖所有 26 种留法。本轮在两种缩放下的 P99 均高于列表阶段。结果不由某一轮单独决定。上表的留出范围用于检查单轮影响，不能当作置信区间。

### 编辑区重建与输入分段

另测 `--open` 共 104 对。计时覆盖 [ScrollPage.updateState](../packages/myre/src/block/scrollPage/index.ts) 中的旧块清理、新块创建和挂载收尾。编辑区重建包含这三个环节和少量其他操作。每项分别取中位数，不能相加推算总数。清理的是上一个文档的块。普通组按千段正文、万段正文、千段续行、万段续行依次打开，因此千段续行也有清理万段文档的成本。两组列表每两轮轮换一次打开顺序。

| 样本       |        解析 |          清理 |           创建 |      挂载收尾 |      编辑区重建 | 重建更快 |
| ---------- | ----------: | ------------: | -------------: | ------------: | --------------: | -------: |
| 1000-正文  | 1.95 → 1.90 |   0.25 → 0.30 |  11.40 → 10.15 |   1.30 → 1.25 |   13.00 → 11.85 |    10/10 |
| 1000-续行  | 2.10 → 2.20 | 71.10 → 51.90 |   10.00 → 9.60 |   1.20 → 1.20 |   82.55 → 63.05 |    10/10 |
| 10000-正文 | 3.70 → 3.75 |  12.00 → 8.30 | 251.70 → 83.85 |   9.55 → 9.60 | 273.55 → 101.85 |    10/10 |
| 10000-续行 | 4.30 → 4.75 | 14.85 → 10.15 | 244.75 → 86.50 |   9.35 → 9.65 | 269.25 → 106.30 |    10/10 |
| 缩进与中断 | 5.20 → 5.70 | 71.75 → 52.85 | 247.45 → 90.10 | 10.50 → 10.30 | 327.75 → 146.60 |    32/32 |
| 原有列表   | 3.80 → 3.95 | 71.50 → 51.50 | 234.60 → 81.70 |  10.00 → 9.90 | 312.65 → 138.75 |    32/32 |
| 万段合并   | 4.30 → 4.80 | 70.25 → 50.10 | 244.75 → 85.35 | 10.05 → 10.00 | 307.55 → 135.80 |    84/84 |

万段样本按每份文档先算占比，解析占完整打开时间的中位数为 0.55 → 0.75%，编辑区同步重建为 38.65 → 22.54%。其余还包括宿主读取、样式布局和等待页面稳定等。

再用 `--events` 测正文、续行和缩进中断三组，共 72 对，每版 1,164 次逐字插入。以下为页面内配对间隔的中位数。浏览器编辑间隔从 `beforeinput` 冒泡到 `input` 捕获，处理间隔到输入回调后的微任务。每次从字体就绪到第二次帧回调先求和，再取中位数。页面总时间从 `beforeinput` 捕获开始。

| 样本       | beforeinput 传播 |    浏览器编辑 |    输入处理 |        字体 |      两帧等待 |    页面总时间 |
| ---------- | ---------------: | ------------: | ----------: | ----------: | ------------: | ------------: |
| 1000-正文  |      0.20 → 0.10 |   2.50 → 2.40 | 2.20 → 2.00 | 0.80 → 0.80 |   6.10 → 6.40 | 12.00 → 12.00 |
| 1000-续行  |      0.20 → 0.10 |   2.30 → 2.20 | 2.10 → 1.90 | 0.80 → 0.80 |   6.60 → 7.00 | 12.10 → 12.10 |
| 10000-正文 |      0.20 → 0.10 | 17.40 → 17.10 | 4.00 → 3.80 | 2.30 → 2.20 | 14.70 → 14.50 | 38.65 → 38.10 |
| 10000-续行 |      0.20 → 0.10 | 17.00 → 17.15 | 4.20 → 4.00 | 2.50 → 2.40 | 14.20 → 14.40 | 38.25 → 38.30 |
| 缩进与中断 |      0.20 → 0.10 | 17.30 → 17.20 | 4.80 → 4.60 | 2.50 → 2.40 | 14.65 → 14.60 | 39.90 → 39.15 |
| 万段合并   |      0.20 → 0.10 | 17.30 → 17.20 | 4.50 → 4.20 | 2.50 → 2.40 | 14.60 → 14.50 | 39.30 → 38.70 |

按万段样本合并，浏览器编辑间隔 P95 为 20.00 → 20.10，事件处理 P95 为 6.30 → 6.10，两帧等待 P95 为 17.30 → 16.90。上述记录不能直接得出 GPU 提交时间或输入法候选延迟。

万段输入诊断每版 624 次。完整输入超过 150 毫秒的有 5 → 9 次。仅在这些慢输入中，输入处理超过 100 毫秒的有 0 → 0 次，两帧等待合计超过 100 毫秒的有 2 → 3 次，其中第一帧到第二帧间隔超过 100 毫秒的有 2 → 3 次。页面探针和外部调用可能同时计时，不能把两者简单相加。诊断使用新一轮样本，不能据此归因普通计时中的每次停顿。另有 3 → 6 次慢输入在页面内的两帧等待合计不超过 100 毫秒。本轮这部分样本从页面收到 `beforeinput` 到第二次帧回调为 31.7–46.8 毫秒。外部计时还包含事件抵达前和页面内探针结束后的等待。

### 限制可编辑区域的实验

只在本轮程序的临时窗口中，将根元素的 `contenteditable` 从 `true` 改为 `false`，段落内容保持可编辑。对照窗口维持默认行为。交换顺序测 4 轮，每种配置 4 个窗口。用 10,000 个等长段落，在第 5,001 段末尾插入中文和表情，每种配置 48 次。中位数分别为浏览器编辑 21.80 → 6.35 毫秒，插入调用 31.56 → 15.59 毫秒，含字体和两帧的完整耗时 49.95 → 27.94 毫秒。8 份保存文件逐字节一致。

以下列出每次操作的选区焦点。按键从第 5,001 段对应的行首或行尾出发。偏移从 0 开始，长度取窗口选区字符串的 UTF-16 长度，包含浏览器添加的换行。每种配置的 4 次结果均相同。

| 操作               |              默认焦点 |   按段可编辑时的焦点 | 选区长度 |
| ------------------ | --------------------: | -------------------: | -------: |
| 向右跨段           |   第 5,002 段，偏移 0 |  第 5,002 段，偏移 0 |    0 → 0 |
| 向左跨段           |  第 5,000 段，偏移 15 | 第 5,000 段，偏移 15 |    0 → 0 |
| Shift+右两次       |   第 5,002 段，偏移 1 | 第 5,001 段，偏移 15 |    2 → 0 |
| Shift+左两次       |  第 5,000 段，偏移 14 |  第 5,001 段，偏移 0 |    3 → 0 |
| Shift+下           |   第 5,002 段，偏移 0 | 第 5,001 段，偏移 15 |  17 → 15 |
| Ctrl+End           | 第 10,000 段，偏移 15 | 第 5,001 段，偏移 15 |    0 → 0 |
| Ctrl+Home          |       第 1 段，偏移 0 |  第 5,001 段，偏移 0 |    0 → 0 |
| 从第一段拖到第二段 |       第 2 段，偏移 6 |      第 1 段，偏移 6 |   22 → 5 |

单段可编辑时，普通左右键仍能跨段。扩选、鼠标跨段选择和文首文末快捷键被限制在当前段落。这组改动未进入产品，便携版保留原有编辑范围。记录在 `measurements/editing-scope/`。

### 连续输入与光标位置

另用相同的两版 Tauri 程序交替做 12 轮。在万段普通正文的首段、第 5,001 段和末段分别追加 12 个字符，前 11 个为中文，最后是一个表情。每组开始前静置 400 毫秒。逐字等帧组在每次 `insertText` 返回后等待字体和两次帧回调，连续插入组在每次返回后立即发下一次请求，仅在末尾等帧。每轮两版用相同的段落顺序，三种起始位置轮换，前后 6 轮交换两种输入方式的顺序。

| 方式和位置    | 配对数 |      整组中位数 |        整组 P95 | 整组更快 |    插入中位数 |      插入 P95 |   首字插入 P95 |
| ------------- | -----: | --------------: | --------------: | -------: | ------------: | ------------: | -------------: |
| 逐字等帧 首段 |     12 | 575.95 → 553.39 | 725.65 → 707.71 |     8/12 | 27.16 → 26.53 | 36.35 → 33.90 |  43.02 → 38.13 |
| 逐字等帧 中段 |     12 | 620.62 → 617.49 | 664.20 → 743.12 |     7/12 | 31.40 → 31.07 | 36.11 → 38.33 | 44.19 → 166.66 |
| 逐字等帧 末段 |     12 | 675.38 → 692.40 | 864.99 → 814.92 |     6/12 | 35.97 → 35.02 | 42.59 → 46.78 |  50.92 → 64.75 |
| 逐字等帧 合并 |     36 | 625.01 → 623.27 | 801.07 → 805.10 |    21/36 | 31.96 → 31.39 | 41.59 → 40.72 |  47.32 → 64.75 |
| 连续插入 首段 |     12 | 510.83 → 490.14 | 663.59 → 531.16 |    10/12 | 39.93 → 38.60 | 47.74 → 45.99 |  78.52 → 44.34 |
| 连续插入 中段 |     12 | 560.62 → 539.64 | 674.50 → 583.34 |     9/12 | 44.46 → 43.00 | 52.67 → 51.63 |  47.24 → 46.67 |
| 连续插入 末段 |     12 | 597.99 → 586.46 | 719.63 → 622.83 |    10/12 | 48.23 → 46.82 | 57.73 → 55.18 | 159.78 → 48.94 |
| 连续插入 合并 |     36 | 567.03 → 539.64 | 705.39 → 614.45 |    29/36 | 45.03 → 43.34 | 55.54 → 52.71 |  78.52 → 46.67 |

整组耗时从发起第一个字符的插入到最后两帧结束，插入耗时仅计到单次返回。每版共 72 组、864 次插入。逐字等帧时，单字完整耗时 P95 为 62.90 → 62.85，超过 150 毫秒的次数为 4 → 6。连续插入时，单次调用超过 100 毫秒的次数为 6 → 0。每组结束后核对光标、正文、未保存标记，再保存并复核字节。24 份文档的最终摘要一致。此处没有模拟候选输入，也没有按固定间隔注入字符。原始数据与汇总在 `measurements/typing/`。

### 保存标记与按键计时

另做 8 轮交替测试。用含空列表项或空行子项的万段文档，每次在首段输入一个字符，再按 `Ctrl+S`。每轮、每版 36 次，共 576 次保存。每次都先检查正文和未保存状态，保存完成后检查界面标记、正文及完整文件字节。页面通过 `MutationObserver` 记录标签的未保存标记消失时刻。页面计时从发送按键前的一次调用开始，自动化计时从发出按键命令开始。表中各段有重叠，不能将它们相加。

| 区间                   |        中位数 |           P95 |            最大值 | 超过 100 毫秒次数 |
| ---------------------- | ------------: | ------------: | ----------------: | ----------------: |
| 发出按键至确认已保存   | 47.04 → 46.32 | 86.56 → 62.99 | 6092.92 → 1977.50 |            10 → 6 |
| 发送按键调用           | 14.55 → 13.68 | 27.64 → 19.56 |   651.08 → 164.89 |             4 → 3 |
| 页面开始记录至标记消失 | 42.65 → 41.30 | 81.20 → 57.00 | 6082.60 → 1850.20 |            10 → 6 |
| 标记消失至页面检查读到 |   3.15 → 3.70 |   6.70 → 7.10 |     11.00 → 13.00 |             0 → 0 |

完整耗时超过 150 毫秒的次数为 7 → 6。其中，页面开始记录到标记消失超过 100 毫秒的有 7 → 6 次，标记消失到检查读到超过 100 毫秒的有 0 → 0 次。每个窗口用 16 组请求和应答限制时钟偏移，区间宽度最大为 1.312 毫秒。在整个允许区间内与超过 100 毫秒的帧到达间隔重叠的慢保存有 4 → 4 次，另有 0 → 0 次无法确定。与超过 100 毫秒的页面定时器间隔或长任务重叠的分别为 0 → 0 次和 0 → 0 次。此处测量界面状态与观察延迟，未单独测量文件系统写入耗时。样本保存在 `measurements/saving/`。

页面的 `keydown` 监听器未捕获到 `Ctrl+S`，表中按键调用时间来自自动化进程。完整耗时超过 300 毫秒的有 6 → 3 次。以下逐次列出，最后一列依据窗口时钟偏移的上下界计算。第 8 轮第 4 次页面比自动化提前约 269 毫秒开始记录，因此页面间隔比完整命令耗时更长。

| 版本     | 轮次 / 轮内序号 | 完整耗时 | 按键调用 | 页面开始记录至标记消失 | 标记消失至页面读到 | 页面读到至自动化收到结果 |
| -------- | --------------: | -------: | -------: | ---------------------: | -----------------: | -----------------------: |
| 列表阶段 |          5 / 25 |  2071.31 |    63.95 |                2045.80 |               3.10 |              65.69–66.99 |
| 列表阶段 |          5 / 26 |   782.88 |   413.11 |                 731.60 |               2.50 |              50.76–52.06 |
| 列表阶段 |          5 / 27 |  6092.92 |   148.33 |                6082.60 |               3.80 |              12.20–13.50 |
| 列表阶段 |           7 / 5 |   599.55 |    33.15 |                 561.30 |               5.40 |              38.13–39.19 |
| 列表阶段 |           7 / 6 |  2738.39 |   651.08 |                2720.40 |               3.50 |              58.12–59.17 |
| 列表阶段 |           7 / 7 |  5514.14 |   134.24 |                 263.90 |               5.10 |          5254.16–5255.21 |
| 本轮     |           8 / 2 |  1977.50 |    21.09 |                1850.20 |               6.20 |            121.56–122.87 |
| 本轮     |           8 / 3 |   862.62 |    99.36 |                 836.30 |               6.10 |              51.22–52.53 |
| 本轮     |           8 / 4 |  1183.85 |   164.89 |                1449.00 |               2.20 |                1.02–2.33 |

两次最长的列表阶段记录等待在不同环节。第 5 轮第 27 次，标记在 6082.60 毫秒后消失。第 7 轮第 7 次，标记在 263.90 毫秒后就消失，页面检查也已读到，但测试进程又等了至少 5254.16 毫秒才收到结果。两次磁盘字节都正确。不能从这两条记录推断文件写入需要数秒，或断言本轮已消除这种等待。

### 表格滚动与帧间隔

系统当前主屏为 2,560 × 1,440、144 Hz 的虚拟显示器，WebView2 版本为 159.0.4402.78。[独立滚动](../packages/desktop/test/parity/scroll.ts)按 1,200 × 802、150% 窗口比较，两版各 10 轮，每轮在 55 张表格中滚动 1,200 帧。按未取整的两个刷新周期（约 13.89 毫秒）统计长帧。每版共 12,000 个帧间隔，长帧占比变化 -0.425 个百分点。逐轮比较，本轮长帧数减少 5 轮、持平 0 轮、增加 5 轮。

| 版本     | 帧间隔中位数 |   P95 |   P99 | 最大值 |          长帧 | 超过 33.34 毫秒 | 超过 100 毫秒 |
| -------- | -----------: | ----: | ----: | -----: | ------------: | --------------: | ------------: |
| 列表阶段 |         7.00 | 13.80 | 14.30 | 187.60 | 557（4.642%） |              27 |            19 |
| 本轮     |         7.00 | 13.70 | 14.30 | 152.90 | 506（4.217%） |              18 |            18 |

各轮的间隔数如下。作为敏感性检查，依次留出同一轮的两版记录，用另外 9 轮复算长帧占比变化，范围为 -0.639 至 +0.065 个百分点。部分结果会改变方向，不能认定长帧稳定减少。总表保留全部 10 轮。

| 轮次 |    长帧 | 严格超过 13.9 毫秒 | 超过 100 毫秒 |
| ---- | ------: | -----------------: | ------------: |
| 1    | 58 → 47 |            49 → 34 |         5 → 2 |
| 2    | 38 → 56 |            28 → 38 |         2 → 1 |
| 3    | 51 → 63 |            39 → 52 |         2 → 2 |
| 4    | 59 → 54 |            46 → 44 |         1 → 2 |
| 5    | 68 → 51 |            60 → 45 |         2 → 2 |
| 6    |  62 → 4 |             51 → 4 |         2 → 1 |
| 7    | 41 → 48 |            33 → 41 |         0 → 2 |
| 8    | 71 → 51 |            61 → 43 |         2 → 2 |
| 9    | 55 → 67 |            40 → 53 |         1 → 2 |
| 10   | 54 → 65 |            40 → 50 |         2 → 2 |

两版编辑区均为 972 × 742，每轮向下、向上各滚动 600 步，每步 100 个 CSS 像素，逐帧核对位置。若把统计门槛向上取整到 13.9 毫秒，仅计严格超过它的间隔，结果变为 447 → 404 次。两个门槛非常接近，处于边界的样本会影响比较结果。

另用[发布程序入口](../packages/desktop/test/parity/webview.ts)分别模拟 150% 和 100% 像素比，各对照两轮。在同一窗口静止、滚动各 1,200 帧，第二轮交换顺序。随后在带嵌套列表的万段正文首段输入 240 个中文字符和表情，检查磁盘字节。下表列出严格超过 100 毫秒的次数，按列表阶段 → 本轮排列。时间戳来自帧回调参数，到达时间在回调开始时读取。页面和测试进程各用 8 毫秒定时器记录间隔。

| 场景          | 帧时间戳 | 帧到达 | 页面定时器 | 测试进程定时器 | 页面长任务 |
| ------------- | -------: | -----: | ---------: | -------------: | ---------: |
| 150% 表格静止 |    4 → 4 |  4 → 4 |      0 → 0 |          0 → 0 |      0 → 0 |
| 150% 表格滚动 |    2 → 4 |  2 → 4 |      0 → 0 |          0 → 0 |      0 → 0 |
| 150% 连续输入 |    5 → 4 |  5 → 4 |      0 → 0 |          0 → 0 |      0 → 0 |
| 100% 表格静止 |    3 → 4 |  3 → 4 |      0 → 0 |          0 → 0 |      0 → 0 |
| 100% 表格滚动 |    4 → 8 |  4 → 8 |      0 → 0 |          0 → 0 |      0 → 0 |
| 100% 连续输入 |    5 → 4 |  5 → 4 |      1 → 1 |          0 → 0 |      0 → 0 |

连续输入每次等待字体和两个帧回调，处理时间从输入事件捕获到对应微任务。最后三列只计超过 150 毫秒的完整输入，分别核对是否与超过 100 毫秒的帧回调到达间隔、超过 100 毫秒的页面定时器间隔及浏览器上报的长任务重叠。重叠表示时间相关，不能据此判断卡顿原因。

| 版本          | 次数 | 完整输入 P95 | 输入处理 P95 | 超过 150 毫秒 | 帧间隔重叠 | 定时器重叠 | 长任务重叠 |
| ------------- | ---: | -----------: | -----------: | ------------: | ---------: | ---------: | ---------: |
| 150% 列表阶段 |  480 |        62.01 |         5.20 |             5 |          5 |          0 |          0 |
| 150% 本轮     |  480 |        59.09 |         4.70 |             4 |          4 |          0 |          0 |
| 100% 列表阶段 |  480 |        75.62 |         6.60 |             5 |          5 |          0 |          0 |
| 100% 本轮     |  480 |        74.38 |         6.60 |             3 |          3 |          0 |          0 |

按每条命令应包含对应输入事件的条件，逐窗口求时钟偏移范围。在整个允许范围内，17 次慢输入中有 17 次与帧到达间隔重叠，另有 0 次无法确定是否重叠。慢输入完整耗时 165.40–209.38 毫秒，输入处理 3.4–7.8 毫秒。每段记录中，相邻两次超过 100 毫秒的帧回调到达间隔，其结束时间之差共 27 个，范围为 381.9–5046.3 毫秒。

其中 23 个间隔在 4.9–5.1 秒之间，另有 4 个为 381.9–533.3 毫秒。连续输入每组都在同一个位置追加文字，普通计时则频繁打开不同文档。两个测试中超过 150 毫秒的次数变化方向不同，应按场景分别判断。

### 帧回调与 Windows 桌面计时

另用本轮程序和专用资料目录，在未模拟缩放的窗口各测 2,400 个帧间隔。视口宽度、高度及像素比为 1200 × 802 × 1.5。空白编辑器保持静止，表格往返滚动两次，每步 100 个 CSS 像素，逐帧核对位置。另一个进程只读调用 Windows 的 `DwmGetCompositionTimingInfo`。测试开始前和结束后各向页面和计时进程读时钟 12 次，以请求发出和应答收到的时间约束时钟偏移。在整个偏移范围内都落在帧采样区间的桌面读数才计入下表。单位为毫秒。此表按帧回调到达间隔超过 100 毫秒计长帧。

| 场景           | 桌面读数 | 长帧次数 |  帧间隔范围 | 时间戳停留次数 | 停留时长范围 | 对时区间宽度 |
| -------------- | -------: | -------: | ----------: | -------------: | -----------: | -----------: |
| 空白编辑器     |     1133 |        3 | 130.8–149.7 |              3 |  138.8–140.6 |        1.179 |
| 滚动 55 张表格 |     1225 |        4 | 132.0–146.2 |              4 |  123.6–125.1 |        1.185 |

按连续查询中 `qpcVBlank` 与 `qpcCompose` 两项读数同时不变超过 100 毫秒，记录一次时间戳停留。用第一次查询结束到最后一次查询开始的时长作为下界。共 7 段，7 次长帧中有 7 次与停留重叠。其中 7 段停留前后的垂直同步时间戳都有变化，停留期间 `cRefresh` 计数仍递增。页面同时测得超过 100 毫秒的定时器间隔 0 次、长任务 0 次。桌面接口的刷新率读数未用于重设阈值。以上只反映时间重合，不能判断物理屏幕是否停止刷新或确定具体原因。

### 打开文档后输入与桌面计时

另用相同的三组文档和打开顺序复测 26 轮。沿用 [myreBench.ts](../packages/desktop/test/parity/myreBench.ts) 的输入、计时与保存检查，在测试进程额外保留每次操作的起始时间。每个窗口打开第一份文档前开始采样，保存完第四份文档后停止，页面内未加入探针。两版共 52 个独立窗口、208 份文档、3,096 次插入，逐份核对保存字节及普通计时的摘要，复算检查通过。该组未并入前述两次普通计时。

按上节定义检查桌面时间戳停留。采样前后各对时 12 次，每个窗口内的时钟偏移范围最宽为 0.064 毫秒。记录到 12,151 → 10,695 次桌面读数，共 33 → 31 段停留。慢输入指完整耗时超过 150 毫秒。确定重叠指在整个偏移范围内输入区间和停留区间都有交集。不确定指只有部分偏移量满足。按未取整的时间值计算，耗时单位为毫秒。

| 样本          | 插入次数 |   P95 |   P99 | 慢输入 | 确定重叠 | 不确定 | 慢输入重叠超过 100 毫秒 | 其余输入确定重叠 |
| ------------- | -------: | ----: | ----: | -----: | -------: | -----: | ----------------------: | ---------------: |
| 千段 列表阶段 |      540 | 28.08 | 47.18 |      2 |        2 |      0 |                       2 |                0 |
| 千段 本轮     |      540 | 28.18 | 48.90 |      4 |        4 |      0 |                       4 |                1 |
| 万段 列表阶段 |     1008 | 55.95 | 66.89 |      4 |        4 |      0 |                       4 |                0 |
| 万段 本轮     |     1008 | 56.07 | 67.46 |      7 |        7 |      0 |                       7 |                2 |

这 17 次慢输入与前述连续输入的 17 次来自不同的测试。此处逐次与桌面时间戳停留求交集，即使取最保守的时钟偏移，重叠时长仍有 113.29–155.98 毫秒。本轮有 7 次万段输入超过 150 毫秒，少于普通计时的 13 次，因此 P99 没有落在这组慢样本内。本次结果不改变普通计时的判定。

万段文档的慢输入中，插入调用超过 100 毫秒的次数为 3 → 6，其中调用本身与停留确定重叠的为 3 → 6。从调用返回到等待字体和两帧结束超过 100 毫秒的为 1 → 1，其中确定重叠的为 1 → 1。此处未剔除停留或从耗时中扣除重叠时间，重叠也不能用来判定具体原因。原始记录与汇总在 `measurements/input-windows/`。

### 启动、切换标签和搜索

按轮次交替启动两版 Tauri，[综合脚本](../packages/desktop/test/parity/bench.ts)和[可见搜索](../packages/desktop/test/parity/search.ts)各跑 10 轮，使用 [results.ts](../packages/desktop/test/parity/results.ts) 复算。新资料启动指新建测试资料目录，未清除操作系统缓存。先等到编辑器就绪，再在相同资料目录重启并操作。时间单位为毫秒，私有工作集按进程树合计。变化为本轮相对于列表阶段的增减。

| 项目                    | 每版样本 | 统计量 | 列表阶段 |    本轮 |    变化 |
| ----------------------- | -------: | -----: | -------: | ------: | ------: |
| 新资料启动              |       10 | 中位数 |  1351.08 | 1293.82 |  −4.24% |
| 再次启动                |       10 | 中位数 |  1343.97 | 1314.04 |  −2.23% |
| 两种启动合并            |       20 | 中位数 |  1351.08 | 1308.69 |  −3.14% |
| 空闲私有工作集（MiB）   |       20 | 中位数 |   120.70 |  122.04 |  +1.11% |
| 多标签私有工作集（MiB） |       10 | 中位数 |   268.18 |  267.08 |  −0.41% |
| 万段私有工作集（MiB）   |       10 | 中位数 |   663.34 |  614.50 |  −7.36% |
| 打开千段正文            |       10 | 中位数 |   106.01 |  104.35 |  −1.56% |
| 打开 55 张表格          |       10 | 中位数 |   934.82 |  935.73 |  +0.10% |
| 打开万段正文            |       10 | 中位数 |   708.47 |  535.62 | −24.40% |
| 切回千段正文            |      100 | 中位数 |    97.53 |   93.04 |  −4.61% |
| 切回表格和原位置        |      100 | 中位数 |   616.96 |  616.08 |  −0.14% |
| 保存千段正文            |       10 | 中位数 |    44.94 |   43.53 |  −3.15% |
| 保存万段正文            |       10 | 中位数 |    58.96 |   63.18 |  +7.15% |
| 千段完整输入            |      270 |    P95 |    52.30 |   42.84 | −18.08% |
| 万段完整输入            |      120 |    P95 |    56.49 |   56.53 |  +0.08% |
| 千段插入调用            |      270 |    P95 |    18.17 |   16.90 |  −6.98% |
| 万段插入调用            |      120 |    P95 |    31.52 |   29.95 |  −4.97% |
| 文件名搜索首批          |       50 | 中位数 |     9.95 |    9.70 |  −2.51% |
| 文件名搜索完成          |       50 | 中位数 |    17.55 |   13.10 | −25.36% |
| 全文搜索首批            |       50 | 中位数 |    11.60 |   10.35 | −10.78% |
| 全文搜索完成            |       50 | 中位数 |    35.50 |   32.65 |  −8.03% |
| 快速打开可见结果        |       40 | 中位数 |   343.15 |  344.20 |  +0.31% |
| 侧栏搜索可见结果        |       40 | 中位数 |    77.65 |   78.15 |  +0.64% |

文件名和全文搜索都在 500 份文件上测量。时间从发出请求算到首批结果或完成事件，全文共有 4,000 个匹配。可见结果在 1,000 份文件上覆盖命中、无结果、达到上限和更换查询，包含输入等待及绘制。快速打开保留原有约 300 毫秒防抖。补充 P95 为快速打开可见结果 464.60 → 391.00，侧栏搜索可见结果 139.00 → 155.70，切回千段正文 184.25 → 179.66，切回表格和原位置 754.52 → 798.64。

一次综合测试只有 10 对文档，单轮的万段输入占该组样本的 10%，可能影响 P95。保留全部轮次，按相同程序、样本和交替顺序独立复测 10 轮。下表并列两批结果，分别计算，顺序均为列表阶段 → 本轮。可见搜索只使用原 10 轮。

| 复核项目                | 统计量 |        首批 10 轮 |        复测 10 轮 |
| ----------------------- | -----: | ----------------: | ----------------: |
| 新资料启动              | 中位数 | 1351.08 → 1293.82 | 1349.68 → 1294.74 |
| 再次启动                | 中位数 | 1343.97 → 1314.04 | 1338.57 → 1277.41 |
| 合并启动                | 中位数 | 1351.08 → 1308.69 | 1346.41 → 1286.62 |
| 多标签私有工作集（MiB） | 中位数 |   268.18 → 267.08 |   270.36 → 267.07 |
| 万段私有工作集（MiB）   | 中位数 |   663.34 → 614.50 |   658.47 → 596.20 |
| 打开千段正文            | 中位数 |   106.01 → 104.35 |   104.73 → 105.98 |
| 打开表格                | 中位数 |   934.82 → 935.73 |   937.45 → 934.84 |
| 打开万段正文            | 中位数 |   708.47 → 535.62 |   716.97 → 537.42 |
| 切回千段正文            | 中位数 |     97.53 → 93.04 |     96.93 → 96.49 |
| 切回表格                | 中位数 |   616.96 → 616.08 |   603.94 → 620.07 |
| 保存千段正文            | 中位数 |     44.94 → 43.53 |     44.11 → 43.84 |
| 保存万段正文            | 中位数 |     58.96 → 63.18 |     69.67 → 63.64 |
| 千段完整输入            |    P95 |     52.30 → 42.84 |     42.11 → 48.34 |
| 万段完整输入            |    P95 |     56.49 → 56.53 |     60.79 → 76.05 |
| 万段插入调用            |    P95 |     31.52 → 29.95 |     31.01 → 46.41 |

复测 10 轮的万段输入中，每版共 120 次插入，完整输入中位数为 48.58 → 48.00 毫秒。超过 150 毫秒的次数为 2 → 0。新版超过 70 毫秒的 8 次输入都在第 8 轮，该轮 12 次输入的中位数约为 79 毫秒。保留全部轮次时 P95 升高。逐次留出一整轮，用剩余 9 轮复算，列表阶段和本轮的 P95 范围分别为 56.31–62.32 和 56.23–82.79 毫秒。

### 多标签内存复测

另跑 4 对综合测试。各自编辑并保存万段正文，静置 5 秒并用 DevTools 请求回收，然后在千段正文、55 张表格和万段正文之间切换 4 轮，再次静置和回收。每次请求回收分两次执行，中间等界面稳定。逐轮检查编辑区段数、首尾内容、保存标志，最后核对 3 份文件字节。下表在万段文档仍打开时采集，按列表阶段 → 本轮列出中位数。前三列数值单位为 MiB。

| 采样时点     | 进程树私有工作集 | JavaScript 已用堆 |   嵌入器已用堆 |         页面 DOM 节点 |
| ------------ | ---------------: | ----------------: | -------------: | --------------------: |
| 保存万段后   |  591.29 → 609.91 |     47.84 → 46.52 | 74.58 → 119.62 |       45,062 → 73,010 |
| 静置 5 秒    |  589.92 → 609.13 |     47.85 → 46.53 | 74.73 → 119.78 |       45,062 → 73,010 |
| 第一次回收后 |  248.81 → 258.79 |     23.28 → 22.66 |  47.72 → 47.87 |       45,031 → 41,035 |
| 4 轮切换后   |  643.81 → 605.16 |     33.80 → 44.99 | 86.97 → 317.32 | 137,234.5 → 241,474.5 |
| 再静置 5 秒  |  642.54 → 603.88 |     33.80 → 44.98 | 87.30 → 317.47 | 137,234.5 → 241,474.5 |
| 第二次回收后 |  284.94 → 265.87 |     28.51 → 21.96 |  57.05 → 46.47 |       85,031 → 41,039 |

同一窗口第二次回收后与第一次相比，列表阶段 4 次节点数变化分别为 40,000、40,000、40,000、40,000，本轮为 4、4、4、4。工作集包含宿主、WebView2 和其他进程，回收后也可能保留已申请的内存。页面节点减少的比例不能直接换算成进程内存降幅。

### 连续切换 12 轮

另跑 4 对。沿用综合测试的单次操作和上节的三份样本，从编辑并保存的万段正文开始，在千段正文、55 张表格和万段正文之间依次切换，连续 12 轮。中途不向浏览器请求回收。每次切换计到目标文档就绪、字体和两次帧回调结束，另核对编辑内容、表格数、未保存标志、视口和最终磁盘字节。合计 288 次切换。按列表阶段 → 本轮列出，每个四轮区间每版各有 16 次，按整次测试计数时先取单个窗口的中位数。

| 切换方向     |    1–4 轮中位数 |    5–8 轮中位数 |   9–12 轮中位数 |      全部中位数 |             P95 | 更快的配对 | 中位数更低的测试 |
| ------------ | --------------: | --------------: | --------------: | --------------: | --------------: | ---------: | ---------------: |
| 万段切到千段 | 132.49 → 111.72 | 125.46 → 114.99 | 127.21 → 117.96 | 127.32 → 117.01 | 152.18 → 170.55 |      40/48 |              4/4 |
| 千段切到表格 | 606.32 → 600.90 | 595.42 → 593.87 | 585.25 → 601.80 | 595.42 → 600.59 | 661.26 → 656.67 |      20/48 |              1/4 |
| 表格切回万段 | 684.60 → 532.50 | 685.37 → 540.95 | 690.50 → 531.82 | 685.60 → 533.56 | 747.08 → 608.50 |      48/48 |              4/4 |

回到万段正文后读取节点和堆，另在第 4、8、12 轮后采集进程树内存。下表为各时点的中位数，前 3 个数值列为 MiB。切换结束、静置 5 秒再采样后，才额外请求回收两次。

| 采样时点       | 进程树私有工作集 | JavaScript 已用堆 |    嵌入器已用堆 |     页面 DOM 节点 |
| -------------- | ---------------: | ----------------: | --------------: | ----------------: |
| 开始切换前     |  618.16 → 630.31 |     47.85 → 50.54 |  74.73 → 173.58 |    45062 → 100966 |
| 4 轮后         |  661.92 → 630.52 |     41.43 → 44.96 | 146.13 → 146.77 |    148996 → 95987 |
| 8 轮后         |  722.38 → 654.32 |     41.62 → 40.01 | 146.14 → 197.77 | 148996 → 145475.5 |
| 12 轮后        |  762.05 → 750.68 |     49.50 → 44.81 | 278.50 → 147.15 |  254238 → 95525.5 |
| 再静置 5 秒    |  760.71 → 743.41 |     49.50 → 44.81 | 278.63 → 147.42 |  254238 → 95525.5 |
| 最后请求回收后 |  294.06 → 274.99 |     28.31 → 22.39 |   58.11 → 47.50 |     85031 → 41039 |

在同一窗口内比较相邻两轮的节点数，共有 11 次比较。4 对测试各自出现节点数下降的次数为 5、5、5、3 → 6、7、6、6。节点总数包含未回收的内容，不能用单次快照判定泄漏。保持打开的万段编辑区每轮都含 30,001 个元素。记录位于 `measurements/tab-cycles/`。

### 切换标签后保留的段落

用万段英文正文和一行短文反复切换 7 轮。每次输入一个字母，保存后切到短文，等布局稳定。通过 DevTools 请求两次垃圾回收，读取页面的 DOM 节点总数和 JavaScript 已用堆。另测只切换文档。每组均用独立资料目录，左右依次为列表阶段和本轮程序。应用本身不主动触发垃圾回收。

| 场景                |  第 1 轮节点数 |   第 7 轮节点数 | 第 7 轮已用堆（MiB） |
| ------------------- | -------------: | --------------: | -------------------: |
| 首段末尾输入        | 41,003 → 1,007 | 281,021 → 1,049 |        56.45 → 14.72 |
| 第 5,001 段末尾输入 | 21,003 → 1,007 | 141,021 → 1,049 |        35.79 → 14.70 |
| 只切换，不编辑      |      993 → 993 |       993 → 993 |        13.25 → 13.11 |

每轮给首段、中段和末段各留一个弱引用。列表阶段和中间版本 `00dd8988` 中，编辑首段后 3 个块均可访问，编辑中段后中段和末段仍可访问。仅在中间版本的诊断窗口中断开已卸载块的相邻连接，结果与本轮一致。两种编辑场景都只有对应的已编辑块仍可访问，每多一轮增加 7 个节点。这个结果验证了相邻块可以释放，浏览器仍可能保留编辑过的局部内容。

每轮核对文本和保存字节，返回长文后再核对撤销、重做和两份文件。[发布版回归](../packages/desktop/test/parity/myre.ts)还直接检查切走后原段落已脱离文档且两侧连接均为空。该检查在修复前的程序上能复现失败。

### 本轮与原 Electron 对照

按[性能验收方法](#性能验收方法)另做 10 轮交替测试。Windows x64 同机，2560 × 1440、144 Hz。沿用[原版](#修复版与原版综合对照)便携程序 `51e0ba86`，本轮 Tauri 程序为 `05998034`。分别使用独立资料、相同生成样本和[综合测试](../packages/desktop/test/parity/bench.ts)、[可见搜索](../packages/desktop/test/parity/search.ts)与[独立滚动](../packages/desktop/test/parity/scroll.ts)。原版 `resources/app.asar` 的 SHA-256 为 `5c4989b5d04cfe01cef5e4152e51e76ddb840ee97372c113b9aa120e6bd68ada`。

本次 16 项对照中有 15 项达到目标。只有重复启动未达到目标。除占比、内存和 P95 外，各项为中位数，时间单位为毫秒。按未舍入值判断目标，两个滚动场景分别列出，补充指标不计入达标数。

| 指标                  | 每版样本 | Electron | 本轮 Tauri |            变化 |   目标 |   结果 |
| --------------------- | -------: | -------: | ---------: | --------------: | -----: | -----: |
| 新资料启动            |       10 | 1,575.61 |   1,330.40 |         −15.56% | 降 15% |   达到 |
| 重复启动              |       10 | 1,485.46 |   1,308.14 |         −11.94% | 降 15% | 未达到 |
| 合并启动              |       20 | 1,540.59 |   1,308.14 |         −15.09% | 降 15% |   达到 |
| 空闲私有工作集（MiB） |       20 |   191.56 |     120.92 |         −36.87% | 降 20% |   达到 |
| 打开千段正文          |       10 |   425.51 |     102.68 |         −75.87% | 降 15% |   达到 |
| 打开万段正文          |       10 | 5,640.66 |     532.97 |         −90.55% | 降 15% |   达到 |
| 打开表格文档          |       10 | 2,611.93 |     953.95 |         −63.48% | 降 15% |   达到 |
| 切回千段正文          |      100 |   172.79 |      90.46 |         −47.65% | 降 15% |   达到 |
| 切回表格文档          |      100 |   846.34 |     611.21 |         −27.78% | 降 15% |   达到 |
| 万段输入 P95          |      120 |   141.94 |      55.82 |         −60.67% | 降 20% |   达到 |
| 文件名搜索首批        |       50 |    57.90 |       9.60 |         −83.42% | 降 15% |   达到 |
| 正文搜索首批          |       50 |    57.80 |      10.25 |         −82.27% | 降 15% |   达到 |
| 快速打开可见          |       40 |   406.55 |     342.25 |         −15.82% | 降 15% |   达到 |
| 侧栏搜索可见          |       40 |   145.05 |      72.00 |         −50.36% | 降 15% |   达到 |
| 综合测试长帧占比      |    1,200 |   4.583% |     3.917% | −0.667 个百分点 | 不增加 |   达到 |
| 独立滚动长帧占比      |   12,000 |   5.558% |     4.150% | −1.408 个百分点 | 不增加 |   达到 |
| 千段输入 P95          |      270 |    41.74 |      42.07 |          +0.78% |      — |   补充 |
| 千段输入中位数        |      270 |    28.21 |      20.98 |         −25.63% |      — |   补充 |
| 千段插入 P95          |      270 |    28.20 |      15.62 |         −44.61% |      — |   补充 |
| 万段插入 P95          |      120 |   109.42 |      30.10 |         −72.49% |      — |   补充 |
| 保存千段              |       10 |    71.07 |      43.64 |         −38.59% |      — |   补充 |
| 保存万段              |       10 |    88.90 |      57.86 |         −34.91% |      — |   补充 |
| 快速打开可见 P95      |       40 |   496.00 |     376.60 |         −24.07% |      — |   补充 |
| 侧栏搜索可见 P95      |       40 |   222.70 |     121.70 |         −45.35% |      — |   补充 |

千段和万段文档在两版保存后的字节分别一致。千段输入中，逐字插入返回后到字体和两帧就绪的等待 P95 为 18.14 → 33.25 毫秒，完整输入超过 50 毫秒的次数为 0 → 7，超过 150 毫秒的为 0 → 1。万段完整输入超过 150 毫秒的次数为 4 → 0。快速打开保留原有 300 毫秒等待。

综合测试每轮 120 个间隔，独立滚动每轮 1,200 个。独立滚动用 1,200 × 802、150% 的相同视口，每版共 12,000 次实际移动。超过两个刷新周期的间隔有 667 → 498 次，超过 13.9 毫秒的有 508 → 401 次，超过 50 和 100 毫秒的分别为 15 → 16 和 15 → 16 次。原始样本和汇总另存于 `measurements/electron/`。

#### 启动分段复测

主对照的重复启动中位数距降低 15% 的目标还差 45.50 毫秒。另做 10 轮，仅测新资料启动及同一份资料的第二次启动。两版均用原来的[启动入口](../packages/desktop/test/parity/webview.ts)，沿用视口、初始化设置、文档样本和交替顺序。先按原条件等到可编辑区出现，结束计时。等 1.4 秒后读取浏览器已有的导航和绘制记录。主对照和分段复测分开计算，表中变化为 Tauri 相对 Electron 的增减。

| 计时与启动方式 | Electron | 本轮 Tauri |    变化 | 更快的配对 | 留出一轮后的变化范围 | 留出一轮后达到目标 |
| -------------- | -------: | ---------: | ------: | ---------: | -------------------: | -----------------: |
| 综合 新资料    |  1575.61 |    1330.40 | -15.56% |       9/10 |   -18.41% 至 -12.68% |               5/10 |
| 分段 新资料    |  1625.69 |    1347.82 | -17.09% |      10/10 |   -17.44% 至 -16.75% |              10/10 |
| 综合 重复      |  1485.46 |    1308.14 | -11.94% |       8/10 |   -12.90% 至 -10.97% |               0/10 |
| 分段 重复      |  1528.85 |    1317.23 | -13.84% |      10/10 |   -14.01% 至 -13.68% |               0/10 |
| 综合 合并      |  1540.59 |    1308.14 | -15.09% |      17/20 |   -16.06% 至 -12.72% |               6/10 |
| 分段 合并      |  1569.27 |    1330.18 | -15.24% |      20/20 |   -16.82% 至 -13.59% |               6/10 |

时间单位为毫秒。每种启动方式每版各测 10 次。每个窗口通过 16 次请求和回应约束页面与自动化进程之间的时钟偏移，取上下界的中点，最宽区间为 1.985 毫秒。启动起点按启动调用返回时刻减去调用报告的启动耗时估计，包含创建宿主和浏览器进程。DOM 就绪取 `domContentLoadedEventEnd`，可编辑取自动化观察到编辑节点的时刻。分段有重叠且独立取中位数，不可直接求和。首次内容绘制取浏览器的 `first-contentful-paint`，不能作为可编辑的判据。

| 启动方式          | 启动至导航开始 | 导航至首字节 | 导航至 HTML 响应结束 | HTML 响应结束至 DOM 就绪 | DOM 就绪至可编辑 | 导航至可编辑 | 启动至首次内容绘制 |
| ----------------- | -------------: | -----------: | -------------------: | -----------------------: | ---------------: | -----------: | -----------------: |
| 新资料 Electron   |         731.25 |        10.35 |                26.85 |                   581.45 |           256.09 |       859.76 |            1534.53 |
| 新资料 本轮 Tauri |         751.75 |        97.15 |                97.25 |                    76.50 |           412.01 |       586.80 |            1347.75 |
| 重复 Electron     |         718.43 |         9.55 |                16.45 |                   538.90 |           235.10 |       808.80 |            1423.63 |
| 重复 本轮 Tauri   |         679.07 |        94.05 |                94.10 |                    77.25 |           451.13 |       630.75 |            1272.70 |

分段复测的 40 个窗口在采样时均处于前台且可见。本轮重复启动时，主脚本及主样式表的资源计时间隔中位数分别为 26.60 和 33.10 毫秒。页面在[收到宿主信息前预取资源](../packages/desktop/tauri.vite.config.ts)，脚本的资源计时不包括全部编译和执行成本。两版入口执行顺序不同，DOM 就绪至可编辑的差异不能等同于编辑器初始化耗时。分段复测不改变上表 16 项主对照的判定。记录在 `measurements/startup/`。

## 列表缩进与中断

2026-12-27，Windows x64，`codex/456`，基于 `674d6ce` 的工作区。重点复核 F03 至 F06。对照程序是[第二阶段修复版](#修复版程序与验证)。保留两套解析路径，直接处理要求 Rust 返回完整索引，并且前端能用原文和索引还原正确的文档树。

### 列表解析与保存重开

- [列表往返样本](../packages/myre/test/spec/fixtures/marktext-round-trip/common/Lists.md)以单独一行的 `---` 及前后空行分段。原来 17 段中有 14 段能直接处理，整份文件回退。本轮 17 段和整份文件均能直接处理。这个数字只表示该样本的覆盖范围。
- [索引对照](../packages/myre/test/rust/blockBoundaries.spec.ts)在开关扩展列表时检查分段和全文，覆盖 Tab、空标记后续行、子列表前空行、段落中断、HTML 注释和 UTF-16 偏移。另直接解码四份万段计时样本。[索引完整性](../packages/myre/test/rust/text.spec.ts)检查输入到一半、替换标记、缩进变化及残缺索引。正文中的 Tab、可能构成 Setext 标题或代码的缩进仍交给完整解析器。
- [写回边界](../packages/myre/src/state/__tests__/listBlockBoundaries.spec.ts)和[代码空白](../packages/myre/src/state/__tests__/tabIndentation.spec.ts)检查空标记后的字面复选框、续行中的 Tab、同级列表、全角空格、不换行空格、代码末尾空白行及行尾空格。针对桌面与代码复核发现的问题，另检查父标记与 Tab 子项不合行、经过正文后恢复列表缩进偏好、独立空白段不并入空项、缩进代码 `--` 或 `**` 不变成分隔线。读取与写回使用一致的语法选项，先比较文档树，再比较重新打开后的结构和第二次写出的内容。
- 对 `git ls-files` 中除 `archive/` 外的 54 份 Markdown，分别用 `674d6ce` 的解析与写回实现、当前版及停用模块的当前版读取。默认、扩展开和扩展关共 162 组，文档树、导出、重开及再次导出均一致。三种配置可由 Rust 直接解码的文件数分别由 50、50、47 增至 53、53、50，新增[语法说明](user/MARKDOWN_SYNTAX.md)以及[桌面](../packages/desktop/test/unit/data/common/Lists.md)和 [myRE](../packages/myre/test/spec/fixtures/marktext-round-trip/common/Lists.md) 两份列表样本。
- [语法说明](user/MARKDOWN_SYNTAX.md)中，带单引号标题的链接定义与行首 `:heart:` 各自会使旧版回退。新版在上述三种配置下都从 307 条索引还原 200 个顶层块。标题界符错配、含转义或跨行的定义、未写完的短码和可能是表格对齐行的 `:---:` 留给完整解析器。默认配置仍回退的[混合 HTML 样本](../packages/desktop/test/e2e/data/xss.md)含原始 HTML 标签，以及带特殊字符的围栏信息。此次只解析文本。
- 仓库外的补充差分将 17,444 份输入分别套用两组扩展选项和六种缩进（1、2、3、4、`dfm`、`tab`），共 209,328 组。首次直接处理 46,248 组，写回后直接处理 67,238 组。启用模块和禁用模块在首次解析、写回、重开和再次写回时均一致。重开相对首读有 96 组多出一个 `<!-- -->`，逐项确认全部来自同样式的相邻扩展有序列表，去掉该节点后文档树一致。保留[已有分隔规则](../packages/myre/src/state/__tests__/fancyLists.spec.ts)，防止 Pandoc 将两个列表合并。全部样本二次写回稳定。该组合刻意包含大量回退输入，不能用来估计真实使用中的命中率。
- 仓库外另建四份各有 10,000 项的密集列表，分别为普通列表、任务列表、Tab 三级嵌套列表和两种标记交替的列表。直接解码、完整解析和写回重开结果一致。单个普通列表含 32,767 项时连同容器共 32,768 条索引，增加一项后整篇交回完整解析器。两种长度均完整重开且再次写回稳定。

### Windows 列表验证

复用本机 Rust 1.100.1、Windows GNU x64、`wasm32-unknown-unknown`、Node.js 和工作区的 JS 依赖。直接调用现有工具，Cargo 使用 `--locked --offline`。调试与发布前端分别重建。程序只使用仓库外的专用测试资料和文档副本。本轮没有安装软件、下载依赖或更改锁文件。

- Rust 格式、宿主及引擎 Clippy 均通过。引擎 31 项、宿主 79 项测试通过，宿主包含 `--include-ignored` 下的词典与 Pandoc 检查。
- myRE 常规单测 5,297 项通过。单独运行 Markdown 规范和行内规范，分别通过 1,347、1,011 项。加载 [Windows 实际编译的 WASM](../packages/myre/vitest.rust.config.ts) 后通过 3,176 项，包含前述两组规范。计数有重叠，规范以项目已有基线判定。
- 复用 Edge 的 Chromium 内核运行 myRE 的 19 个浏览器测试文件，共 72 项通过。覆盖列表缩进、松紧切换、罗马数字、引用链接与图片、表情、输入、撤销重做和选区。组合输入使用模拟事件。
- 桌面单测以两个工作进程运行，1,764 项通过、38 项跳过。myRE 的 ESLint、类型检查和声明生成、桌面的 `vue-tsc` 与两个改动脚本的 ESLint 通过。仓库级 ESLint 为 0 个错误，其他文件仍有 126 个警告。
- 用 `parity-tests` 调试版在 Windows 上串行执行 12 个文件的 35 项桌面用例，均通过。覆盖多种块的写回、列表缩进与松紧、任务勾选、源码切换前提交、标签选区与视口、撤销和外部重载。
- 在 150% 缩放下用 [myre.ts](../packages/desktop/test/parity/myre.ts) 对照本版的正常加载、禁用模块、编辑中模拟异常，以及未引入 WASM 的版本和第一阶段。五组共同场景的正文、任务状态、表格、列表、脚注、布局采样及保存结果一致。本版三种状态另测原始 Tab 三级列表、空标记与中断、表情与带单引号标题的链接。三级列表分别使用 UTF-8 无 BOM 的 LF 文件和带 BOM 的 CRLF 文件。正常加载时两份文件各自核对送入模块的全文和末级项的 UTF-16 范围，其他两种状态验证回退。撤销后确认磁盘文件仍为原文，保存时按字节核对 BOM、换行和正文，再关闭重开。首次编辑会规范化结构缩进，撤销回到原树时文本仍与原文件不同，故保留未保存状态。另用完整解析路径确认在其他段落编辑、转源码后立即切回、保存重开时，字面 `[x]`、正文 Tab 和代码空白都保留。
- [editing.ts](../packages/desktop/test/parity/editing.ts) 与 [clipboard.ts](../packages/desktop/test/parity/clipboard.ts) 均通过。检查跨段选区、组合输入后立即保存、格式粘贴、窗口变化时保留编辑和撤销、整块复制、图片预览及相对路径跨文档粘贴。使用内存剪贴板和回环图片服务。真实输入法候选、跨应用剪贴板、多屏重连、安装和升级未在本轮验证。

沿用[已有打包脚本](../packages/desktop/src-tauri/scripts/windows.mjs)的离线流程，使用仓库外的脚本副本将输出定向到 `dist/muya-rust-lists-win-x64/`，不覆盖旧对照程序。只生成便携目录和未签名 ZIP，未运行安装器。版本入口返回 `0.24.0-dev`、Windows x86_64、WebView2 `159.0.4402.78`。7-Zip 校验后独立解压，203 个文件与便携目录逐项一致，其中 202 个文件另与资源清单中的 SHA-256 对照。WASM 的独立构建与前端实际使用的文件摘要一致。

| 对象                                         |       字节 | SHA-256                                                            |
| -------------------------------------------- | ---------: | ------------------------------------------------------------------ |
| `mdre.exe`                                   | 20,711,936 | `4b5e836d2b76dc36a028142196c8bf96697c186fb6e8373612075b44cd99e912` |
| `myre_text.wasm`                             |     92,311 | `894719dd797ab3794ad0b5096b1ec84592cc0b63d47be24425b630a681d94c25` |
| `mdRE-Tauri-0.24.0-dev-win-x64-portable.zip` | 88,697,608 | `ecde9151a4a8d88b2d8a9609fa3db4d96e50ac00f89d0212c8cd119ee8f4b5cf` |

### 两版 Tauri 的列表性能对照

同一台 Windows x64 电脑、同一 WebView2，分别使用[第二阶段修复版](#修复版程序与验证)与本轮便携程序。在 `packages/desktop` 中运行 [myreBench.ts](../packages/desktop/test/parity/myreBench.ts)，程序参数依次为仓库外测试目录、修复版和本轮版 `mdre.exe` 的绝对路径。三组末尾参数为 `8 indent`、`8 lists`、`10 standard`。每轮互换版本先后，每版使用新资料目录。两组列表样本每两轮轮换第一份文档。每份万段文档仅替换第 5,001 段。

视口设为 1200 × 800、100%。打开从发送命令到段落数符合预期且字体就绪后再等两个帧回调。完整输入含自动化插入、字体就绪和两个帧回调。保存从按下 `Ctrl+S` 到未保存标记消失，之后逐字节检查文件。计时不注入模块探针。中位数在偶数样本时取中间两项平均，P95 取有序序列第 `ceil(0.95 × n)` 项。表格为修复版 → 本轮版，单位毫秒。

#### 本轮新增的列表样本

| 场景       |      打开中位数 | 打开缩短 |      插入 P95 |  完整输入 P95 |    保存中位数 | 保存缩短 |
| ---------- | --------------: | -------: | ------------: | ------------: | ------------: | -------: |
| 子项含 Tab | 851.85 → 826.34 |    8 / 8 | 31.02 → 31.37 | 60.22 → 60.37 | 45.05 → 46.60 |    3 / 8 |
| 空项后续写 | 854.02 → 831.57 |    8 / 8 | 33.01 → 35.14 | 62.31 → 55.71 | 45.74 → 46.51 |    3 / 8 |
| 子项前空行 | 848.56 → 820.52 |    6 / 8 | 33.06 → 34.50 | 56.15 → 60.02 | 46.71 → 47.02 |    2 / 8 |
| 段落中断   | 911.92 → 871.32 |    7 / 8 | 33.10 → 36.55 | 60.55 → 66.41 | 47.47 → 45.69 |    5 / 8 |
| 合并       | 870.81 → 837.02 |  29 / 32 | 32.20 → 34.34 | 60.02 → 60.37 | 46.99 → 46.79 |  13 / 32 |

新增的四种样本有 29 / 32 对打开更快，打开中位数降低 3.88%。按同轮同样本先取差值，再取中位数，每份缩短 34.28 毫秒。本轮版先启动时有 15 / 16 对缩短，后启动时为 14 / 16 对。

单独在 Node 中测量万段文档的文档树构造，用同一份代码开启和关闭模块，交替运行各 10 次。四种结构的中位时间为 3.38–3.58 毫秒，关闭模块为 27.44–31.15 毫秒。此项不包括页面挂载和排版。

每个进程打开并保存第四份文档后等待 450 毫秒，再用 [memory.ps1](../packages/desktop/test/parity/memory.ps1) 读取进程树。两版各 8 次，均包含 7 个进程，私有工作集中位数为 527.27 → 524.01 MiB。这是不同文档共用一个窗口时的采样值，不能推算峰值。

每版 384 次输入中，完整等待超过 150 毫秒的次数为 2 → 7。修复版的两次、当前版的四次主要耗在插入调用返回后的等待。当前版另三次插入调用就耗时约 147–165 毫秒。调用包含自动化通信，需另看页面事件分段。

#### 原有列表样本

| 场景       |      打开中位数 | 打开缩短 |      插入 P95 |  完整输入 P95 |    保存中位数 | 保存缩短 |
| ---------- | --------------: | -------: | ------------: | ------------: | ------------: | -------: |
| 空项       | 792.37 → 809.93 |    4 / 8 | 36.16 → 32.59 | 61.70 → 55.54 | 46.58 → 45.99 |    4 / 8 |
| 子项分段   | 802.84 → 808.79 |    2 / 8 | 32.09 → 30.90 | 55.96 → 56.54 | 45.72 → 46.87 |    2 / 8 |
| Tab 分隔行 | 838.36 → 811.01 |    7 / 8 | 32.91 → 32.35 | 55.67 → 56.27 | 46.62 → 44.55 |    6 / 8 |
| 相邻列表   | 807.46 → 825.67 |    3 / 8 | 35.76 → 33.60 | 56.35 → 61.01 | 46.92 → 46.59 |    4 / 8 |
| 合并       | 813.58 → 814.00 |  16 / 32 | 34.29 → 32.35 | 56.17 → 56.04 | 46.26 → 46.31 |  16 / 32 |

两组列表各打开并保存 64 份文档，逐字输入各 768 次。原有样本的 Tab 分隔行现可用 Rust 解析，8 轮有 7 轮打开时间缩短。其余三类的打开中位数上升 0.74%–2.26%，原有样本合并后变化为 +0.05%。两版完整输入超过 150 毫秒的次数为 2 → 0。

#### 正文和续行列表

| 场景     |      打开中位数 | 打开缩短 |      插入 P95 |  完整输入 P95 |    保存中位数 | 保存缩短 |
| -------- | --------------: | -------: | ------------: | ------------: | ------------: | -------: |
| 千段正文 | 120.44 → 122.14 |   4 / 10 | 17.18 → 17.03 | 35.50 → 32.56 | 34.27 → 32.97 |   6 / 10 |
| 万段正文 | 772.30 → 775.15 |   5 / 10 | 29.62 → 29.02 | 55.63 → 55.64 | 47.12 → 45.15 |   6 / 10 |
| 千段续行 | 190.59 → 190.40 |   7 / 10 |   8.81 → 8.32 | 28.24 → 27.86 | 35.37 → 32.98 |   6 / 10 |
| 万段续行 | 735.05 → 744.53 |   4 / 10 | 30.85 → 28.95 | 55.92 → 54.73 | 52.31 → 51.68 |   6 / 10 |

千段文档每份输入 27 个字符，万段文档每份输入 12 个字符。四种场景共 80 份文档、1,560 次输入，超过 150 毫秒的次数为 7 → 2。普通正文打开中位数略有增加。四种场景的保存中位数均下降，每种有 6 / 10 轮缩短。

三组合计 104 对文档、3,096 次输入。每份文件都按固定预期校验字符串与末尾换行，并回读磁盘文件核对 SHA-256。同类样本跨程序和轮次的保存内容全部一致。每版各 1,548 次完整输入中，超过 150 毫秒的次数为 11 → 9。

按字符位置分组，两版千段正文和续行合计每版 20 份。完整输入 P95 在首个中文字符为 34.79 → 34.72 毫秒，表情为 65.00 → 64.28 毫秒，表情后首字为 42.74 → 42.95 毫秒，其余字符为 28.21 → 27.72 毫秒。新增列表的首字为 66.89 → 66.97 毫秒，表情为 48.53 → 48.45 毫秒。输入由自动化逐字发送，未经过真实输入法候选框。

#### 打开时的解析和编辑区重建

另在三组命令末尾加 `--open`。只在测试窗口打开文件的过程中，记录 [JSONState.markdownToState](../packages/myre/src/state/index.ts) 和 [ScrollPage.updateState](../packages/myre/src/block/scrollPage/index.ts) 的同步调用。前者把 Markdown 转成文档树，后者清空原有编辑区、创建新块并挂载。每份文件要求两个方法按顺序各调用一次，输入前恢复原方法。后续布局、字体和帧回调不计入这两项。完整打开还包括文件读入、状态切换和页面等待。各列独立取中位数。 统计解析缩短的对数时，时间差须大于 `0.000001` 毫秒，以排除浮点舍入误差。

| 样本         | 每版份数 |   解析中位数 | 解析缩短 | 编辑区重建中位数 |  完整打开中位数 |
| ------------ | -------: | -----------: | -------: | ---------------: | --------------: |
| 本轮新增列表 |       32 | 36.55 → 5.20 |  32 / 32 |  322.55 → 322.15 | 862.23 → 839.41 |
| 原有列表     |       32 |  5.70 → 3.90 |  14 / 32 |  305.25 → 304.85 | 807.61 → 805.66 |
| 千段正文     |       10 |  1.70 → 1.90 |   1 / 10 |    13.15 → 13.10 | 119.86 → 121.61 |
| 千段续行     |       10 |  1.95 → 2.10 |   0 / 10 |    81.70 → 82.40 | 190.29 → 195.39 |
| 万段正文     |       10 |  3.50 → 3.75 |   1 / 10 |  271.35 → 274.40 | 779.66 → 780.88 |
| 万段续行     |       10 |  4.10 → 4.30 |   3 / 10 |  265.00 → 266.10 | 738.78 → 740.27 |

新增列表的 32 对文档中，解析全部缩短。每一对先取耗时差值，再取中位数，解析缩短 31.75 毫秒，编辑区重建增加 5.50 毫秒，完整打开缩短 27.45 毫秒。编辑区重建有 24 对用时增加。分组中位数接近，无法据此认定重建变快。每轮第一份文档单独统计，两版各 8 份首开样本的解析中位数是 49.25 → 10.85 毫秒，其余各 24 份是 33.70 → 4.95 毫秒。

本轮版在新增列表中，逐份计算解析和编辑区重建各自占完整打开的时间比例，再取中位数，分别为 0.64% 和 39.44%。其余耗时包含读取、状态同步、样式和页面等待，现有记录未把这些部分逐一分开。

原有列表中，Tab 分隔行的解析中位数为 44.25 → 3.90 毫秒，8 轮均缩短。空项为 3.50 → 4.00 毫秒，子项分段为 3.70 → 3.95 毫秒，相邻列表为 5.70 → 3.80 毫秒。该组按同轮同类配对后，解析耗时差值的中位数为增加 0.05 毫秒。

正文和续行共 40 对，解析耗时差值的中位数为增加 0.20 毫秒，完整打开增加 3.39 毫秒。三组共 104 对文档，保存的文件与普通计时组逐字节一致。

#### 输入事件与帧回调

另在 `8 indent` 和 `10 standard` 后加 `--events`，在专用窗口里记录时间，不采集输入内容。窗口捕获 `beforeinput` 和 `input` 后，编辑区域的冒泡监听器在微任务中记时，随后等待字体就绪和两次帧回调。每份文档结束时才读取样本，避免增加逐字通信。每个字符必须有完整且有序的六个时间点，前一字符的第二次帧回调不得晚于下一字符的 `beforeinput`。

下表单独统计这两组诊断结果。页面时间从 `beforeinput` 到诊断监听器安排的第二次帧回调，处理时间从 `input` 捕获到冒泡后的微任务。自动化端的完整输入另有一次等待，终点与页面内记时不同。两者都不能直接衡量屏幕实际显示的时刻。

| 样本           | 每版输入次数 | 输入处理 P95 |      页面 P95 |  完整输入 P95 | 页面超过 150 ms | 完整输入超过 150 ms |
| -------------- | -----------: | -----------: | ------------: | ------------: | --------------: | ------------------: |
| 新增列表       |          384 |  7.10 → 7.10 | 48.20 → 48.30 | 58.35 → 58.18 |           1 → 4 |               4 → 4 |
| 千段正文与续行 |          540 |  3.10 → 2.80 | 19.20 → 19.20 | 32.13 → 28.30 |           0 → 0 |               5 → 1 |
| 万段正文与续行 |          240 |  5.00 → 4.90 | 43.60 → 43.00 | 53.66 → 53.40 |           1 → 0 |               1 → 1 |

两组诊断共 144 份文档、2,328 次输入，保存结果与普通计时组一致。新增列表中，本轮版页面超过 150 毫秒的四次，输入事件处理仅用 4.6–5.4 毫秒，两次帧回调相隔 131.3–138.2 毫秒。修复版有一次相隔 121.6 毫秒。另三次完整等待超过 150 毫秒时，页面只用 37.9–46.6 毫秒，第二次帧回调到下一字符到达相隔 143.9–152.1 毫秒。正文和续行样本中，本轮版的两次完整等待超过 150 毫秒，页面用时为 39.7 和 11.5 毫秒。现有数据不足以把等待归因于解析、绘制或进程间通信。

千段正文与续行每版各有 20 次首字、20 次表情、20 次表情后的首字和 480 次其余字符。首字的输入处理 P95 为 11.1 → 10.3 毫秒，其余字符为 2.9 → 2.7 毫秒。输入表情时，`beforeinput` 到 `input` 的 P95 为 14.8 → 15.4 毫秒。表情后的首字在字体就绪到首个帧回调之间的 P95 为 28.0 → 31.9 毫秒。万段样本以表情结尾，未覆盖表情后的首字。

#### 本轮长表格滚动

在 2560 × 1440、144 Hz 主屏上运行 [scroll.ts](../packages/desktop/test/parity/scroll.ts)，程序路径后传入 `10 144 --tauri-baseline`。两版交替启动，视口同为 1200 × 802、缩放 150%，编辑区为 972 × 742。每轮对 55 张表格向下、向上各滚动 600 步，每步 100 个 CSS 像素，逐步核对位置。以相邻帧回调时间戳之差统计，长帧沿用严格超过 `2000 / 144` 毫秒的标准。

| 版本           | 帧间隔数 | 中位数 |   P95 |   P99 | 最大值 | 长帧次数及占比 | 超过 50 ms | 超过 100 ms |
| -------------- | -------: | -----: | ----: | ----: | -----: | -------------: | ---------: | ----------: |
| 第二阶段修复版 |   12,000 |   7.00 | 13.80 | 14.30 | 152.60 |   554 / 4.617% |         19 |          19 |
| 本轮版         |   12,000 |   7.00 | 13.80 | 14.20 | 147.70 |   518 / 4.317% |         19 |          19 |

十轮中，长帧次数减少 6 轮、持平 0 轮、增加 4 轮。合并后长帧占比降低 0.300 个百分点。若将门槛上取整到 13.9 毫秒，仅计严格高于该值的间隔，则有 440 → 409 次。本次仅比较两版 Tauri，未重测与 Electron 的差距。

每轮按时间顺序计算两次相邻、均超过 100 毫秒的帧间隔结束时刻之差。共 18 个差值，17 个在 4,993.1–5,014.0 毫秒之间，另一个为 2,479.3 毫秒。与[上轮空白窗口](#屏幕绘制与输入对照)中的约五秒间隔接近。所有长帧均计入统计，尚不能确定等待来源。

#### 静止、滚动和连续输入

另在仓库外用 [WebView2 测试入口](../packages/desktop/test/parity/webview.ts) 和相同的两份发布程序做两轮对照。每轮互换程序顺序，各用一个独立窗口。保持 1200 × 802、150% 和 144 Hz。在同一份 55 张表格的文档上分别静止和滚动，各读 1,200 个帧间隔，第二轮互换静止和滚动的顺序。随后在同一窗口打开子项含 Tab 的万段文档，在首段末尾连续输入 20 组中文和表情，每组 12 个字符。每版共 480 次输入，逐次等待字体和两个帧回调，最后核对保存字节。

页面同时记录帧回调时间戳、回调实际到达时间、8 毫秒定时器和浏览器报告的长任务。自动化进程另开同频率定时器。下表合并两轮，各列统计严格超过 100 毫秒的次数。页面定时器列按两次实际触发的间隔计数。

| 场景     | 版本   | 帧时间戳间隔 | 帧回调到达间隔 | 页面定时器间隔 | 超过 100 ms 的长任务 |
| -------- | ------ | -----------: | -------------: | -------------: | -------------------: |
| 表格静止 | 修复版 |            2 |              2 |              0 |                    0 |
| 表格静止 | 本轮版 |            4 |              4 |              0 |                    0 |
| 表格滚动 | 修复版 |            4 |              4 |              0 |                    0 |
| 表格滚动 | 本轮版 |            4 |              4 |              0 |                    0 |
| 连续输入 | 修复版 |            5 |              5 |              0 |                    0 |
| 连续输入 | 本轮版 |            5 |              5 |              0 |                    0 |

8 段表格记录均能在连续帧记录中唯一匹配全部 1,200 个间隔。第二轮静止测试中，两版各有两个回调在首个正式样本前共用一个时间戳。保留原始记录，匹配范围内所有间隔均大于零。自动化进程的定时器也没有超过 100 毫秒的间隔。

连续输入期间，修复版与本轮版分别记录 1,631、1,622 个帧间隔。完整输入 P95 为 64.27 → 59.32 毫秒，输入事件处理 P95 为 5.30 → 5.20 毫秒。每版各有 5 次完整输入耗时超过 150 毫秒。这 10 次都与超过 100 毫秒的帧回调到达间隔重叠，输入事件处理耗时为 4.0–5.2 毫秒。对齐时以每次自动化命令必须包含对应的页面输入事件为约束，逐窗口求两时钟偏移范围。在整个允许范围内，重叠结论一致。

本次静止、滚动和连续输入均有长时间未收到帧回调的情况。页面没有同时出现超过 100 毫秒的定时器间隔或长任务。数据能区分帧回调和普通定时器，无法确定具体的系统或渲染原因。两轮诊断样本独立于十轮滚动和普通输入计时。

原始测量文件保存在便携 ZIP 旁的 `dist/muya-rust-lists-win-x64/measurements/`，未打入 ZIP。`indent.json`、`lists.json`、`standard.json` 为普通计时，三组对应的 `-open.json` 为打开诊断，`indent-events.json` 和 `standard-events.json` 为输入诊断。`scroll.json` 保存十轮滚动，`cadence.json` 保存静止、滚动和连续输入的对照。文件只含程序摘要、测试条件和测量结果。

## 第二阶段修复复核

2026-12-27，Windows x64，`0.24.0-dev`。使用[第二阶段程序](#程序与资源)和它对应的源码快照复现问题，再与修复版逐项对照。两版都基于 `0b133bd` 后的工作区。第一阶段和 Electron 的历史测试保留在下方。重点复核 F01 至 F08、Q01 至 Q04。迁移、导出和安装包等仅覆盖下文列出的场景。

本轮修复 113 次解析异常和 39,213 组保存重开不稳定，另修复多窗口恢复到错误草稿、分数缩放下重启后窗口增长以及大纲缩放时的浏览器通知错误。保留原有编辑器、布局和快捷键。通过的对照只代表所列样本。

[程序摘要与自动化](#修复版程序与验证) · [页面对照](#修复版页面对照) · [同宿主测量](#修复前后同宿主测量) · [原版对照](#修复版与原版综合对照)

### 解析异常与重开

[扩展列表](../packages/myre/src/utils/marked/extensions/fancyLists.ts)在引用内按内容列恢复列表。[引用扩展](../packages/myre/src/utils/marked/extensions/multilineBlockquote.ts)隔离嵌套解析状态，给字面量 `>>>` 使用独立的行内队列。[之前的两类异常](#解析和导出差分)分别涉及读取 `raw` 与写入 `src`。使用相同输入与开关重放，92 份不同输入的 113 次异常全部修复。这些组合都走完整解析器。每次都检查结果非空、启用与停用模块的状态和导出一致、保存后重开状态相同、第二次导出字节稳定。

| 样本                  | 解析次数 | Rust 直接构造状态 | 旧异常已修复 | 旧版重开不稳定且本次恢复 | 仅围栏长度变化 | 新增重开差异 |
| --------------------- | -------: | ----------------: | -----------: | -----------------------: | -------------: | -----------: |
| 101,099 份 × 4 组开关 |  404,396 |            88,941 |           47 |                   28,041 |              8 |            0 |
| 52,065 份 × 3 组开关  |  156,195 |            34,267 |           66 |                   11,172 |              3 |            0 |
| 合计                  |  560,591 |           123,208 |          113 |                   39,213 |             11 |            0 |

- 对每组输入使用与读取一致的 `fancyLists`、`frontMatter` 写入选项。核对完整文档树和 Markdown，再用相同配置重开并重新导出。全部 Rust 索引与完整解析结果相符。11 组仍有元数据变化，逐字段核对只涉及 `fenceLength` 从默认 3 增至 4 或从 4 增至 5。原有规则会加长围栏以保护正文，语言、正文和再次导出均稳定。
- 旧版能打开的输入中，44,851 组的导出与修复前不同。其中 10,209 组首次解析状态也不同。44,800 组仅涉及空白或引用符号，34 组修正任务表头的重复复选框及列宽，17 组不再插入多余的空注释。这里统计样本差异，不代表实际文档的命中率。兼容性检查包含原始内容和结构，不以导出字符串相同作为唯一条件。
- [可重复的专项检查](../packages/myre/test/rust/text.spec.ts)组合引用、列表标记、脚注、任务表格和语法选项，共 484 组。另对 1、2、3、4、`dfm` 和 `tab` 六种列表缩进逐项检查。每种覆盖 2,880 组提示块、252 组混合换行引用，共 18,792 组。核对两条解析路径的结构、保存结果、重开结构及二次导出。另见[列表及表格](../packages/myre/src/state/__tests__/listBlockBoundaries.spec.ts)、[块序列化](../packages/myre/src/state/__tests__/blockSerialization.spec.ts)及[多行引用](../packages/myre/src/state/__tests__/multilineBlockquote.spec.ts)。维护时保留针对首遍结构的断言，避免两套实现同时发生相同错误。

**提示块开关。** 旧版会丢掉 GitHub 提示标记与正文之间单独成行的空引用。保留分隔行之后，一度在启用提示时输出 `> `，禁用时输出 `>`，仅切换渲染也会改变保存字节。[写入器](../packages/myre/src/state/stateToMarkdown.ts)现与普通引用使用同一种空行写法，不给 `>` 追加空格。[五种提示](../packages/myre/src/state/__tests__/githubAlerts.spec.ts)分别检查有无分隔行，关闭并重新启用后 Markdown 与文档树一致。两批样本对照修复这一处前后有 920 个写入结果变化，逐条核对只涉及该行的行尾空格。另有[从 HTML 粘贴再切换渲染](../packages/myre/e2e/tests/typing/github-alerts.spec.ts)的浏览器回归用例。

**Unicode 脚注。** 对 5,640 份脚注样本分别使用默认及全部打开的扩展，覆盖中文、阿拉伯文、组合字符、表情、空定义、连续定义、LF 与 CRLF。11,280 组中模块与完整解析器结果一致，全部重开稳定。开启扩展后，2,160 组由 Rust 直接生成索引。原来重开有差异的 1,500 组已通过。

**换行兼容。** 独立复核 960 组中英文提示块、列表、脚注和空行组合，含 480 组 CRLF。启用和停用模块时，文档树、导出和重开结果相同。50 组由 Rust 直接生成索引。按 [Windows 文件读取](../packages/desktop/src-tauri/src/markdown.rs)的规则先将 CRLF 转为 LF，用原始输入和 `9fd0558` 的实际导出分别往返，共 1,920 组通过，其中 160 组还切换了提示块渲染。直接给独立 myRE 传未经转换的 CRLF，30 组提示块会被识别为普通引用，与 `9fd0558` 的结构和输出一致。嵌入方需区分原始文件换行和编辑器内的换行。

**规范输入的编辑往返。** 另外将 1,324 份 CommonMark 和 GFM 样本与 11 份[项目往返样本](../packages/myre/test/spec/fixtures/marktext-round-trip/)分别按默认、关闭及打开扩展读写。4,005 组均核对启用与停用 Rust 模块时的首遍结构、导出与重开结果。第二阶段原有 44 组重开变化，修复后剩 6 组，没有新增。6 组来自两套规范共有的一份代码块样本，只有 `fenceLength` 从默认 3 增至 4，正文和二次导出相同。另有三份两套规范共有的续行样本在首遍解析时保留了原来被去掉的四个空格，避免重开时误识别为新列表项。这项检查和 HTML 规范测试分别计数。

**重读旧版本的输出。** 从上述样本中取导出有变化的 44,851 组和仅围栏长度变化的 11 组。每组以修复前的第二阶段写入器实际生成的文本为输入，比较修复版两条解析路径，再导出、重开、导出。新增的检查曾发现 16 组不稳定，其中 14 组涉及引用内的混合换行，2 组涉及提示块中以 `0.` 开头的列表。修复后 44,862 组均能稳定重开，第二次导出完全一致。

| 旧版自身的保存重开结果 | 复查组数 | 修复版读取旧版输出后的结果                                                                                                                            |
| ---------------------- | -------: | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| 稳定                   |    5,638 | 文档树全部保持一致。1,964 组再次导出仅改变空白或引用符号。                                                                                            |
| 不稳定                 |   39,224 | 旧版输出本身可能已改变语义，无法从错误的文本反推原稿。修复版重新保存后均稳定。16,812 组导出文本有变化，其中 543 组还涉及围栏字符，26 组涉及表格格式。 |

### 长列表与完整解析器

任务列表、无序列表与有序列表共用[容器扫描](../packages/myre/rust/src/blocks/containers.rs)。空项保留原始标记，嵌套列表的松紧度按空行所属层级确定。按分隔线拆开[列表往返样本](../packages/myre/test/spec/fixtures/marktext-round-trip/common/Lists.md)，17 段中可由 Rust 直接处理的从 3 段增至 14 段。整份样本仍走完整解析器。把 13 种片段分别放在万段文档的中间，Rust 能处理全文的从 4 种增至 11 种。[解析与重开](#解析异常与重开)统计的 560,591 组中，Rust 直接处理的由 121,700 组增至 123,208 组。与增加这些规则前的中间构建对照，文档树、导出和重开结果不变。

额外生成 21,870 份包含空项或嵌套列表的输入、50,400 份含相邻标记的输入，分别检查两组选项。又以固定种子枚举 320,000 个候选，复查其中 60,049 组，另对 2,792 个长输入核对嵌套和 4,096 字符缓存边界。均未发现新增差异。回归入口见[索引与原文校验](../packages/myre/test/rust/text.spec.ts)和[长文档解析](../packages/myre/src/state/__tests__/markdownToState.spec.ts)。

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
- **提示块粘贴和保存**　[成品回归](../packages/desktop/test/parity/myre.ts)在 Rust 模块正常、加载失败和编辑中断后回退三种情况下粘贴 GitHub HTML，分别使用空文件与已有 LF 的文件。关闭再重新开启渲染，检查编辑器导出、未保存状态和磁盘原件。新空文件按 Windows 默认使用 CRLF，已有 LF 保留 LF。六次保存重开均逐字节核验。
- **剪贴板补测**　[GitHub HTML 粘贴](../packages/myre/e2e/tests/typing/github-alerts.spec.ts)、[跨块复制](../packages/myre/e2e/tests/editing/copy-list-5753.spec.ts)、[表格矩形选区](../packages/myre/e2e/tests/editing/table-rect-clipboard.spec.ts)等共 34 项在隔离页面单独复测。临时测试夹具把浏览器剪贴板及系统快捷键的剪贴板操作改由内存中的 `DataTransfer` 和合成事件完成。原始断言保留，不向浏览器授予读写系统剪贴板的权限。首次复现了切换提示块渲染造成的空行差异，修复后全部通过。与直接执行的用例分别计数，不能替代真实的跨应用粘贴测试。
- **浏览器分词**　测试宿主原先把 UMD 格式的分词库排除在 Vite 预构建之外。在隔离页面中移除 `Intl.Segmenter` 后，页面因 `createIntlSegmenterPolyfill is not a function` 无法启动。显式预构建该入口，宿主只在浏览器缺少构造函数时动态加载。[组合字符测试](../packages/myre/e2e/tests/editing/segmenter.spec.ts)覆盖普通启动和强制兼容路径，搜索、替换与撤销都保留组合附加符号和零宽连接符组成的表情。另核对英语分词和中英文混排的 UTF-16 边界，原生路径未请求兼容库。
- **无障碍检查**　使用相同的测试宿主、同一 Edge 和 axe-core 4.14.0，分别载入 `9fd0558` 的 myRE 源码及本次实现。对初始页、行内工具、斜杠菜单、链接、图片和表格逐项比较。六个状态报告的规则、严重程度和元素选择器一致，均无 `critical` 项。`serious` 项包括快速插入面板滚动区的键盘焦点、快捷键文字和图片工具的对比度。页面地标、标题层级另有 `moderate` 提示。这里是测试宿主的对照，不代表桌面程序通过无障碍认证。
- [扩展列表对照](../packages/myre/src/state/__tests__/fancyLists.spec.ts)分别断言 myRE 与外部转换器的结果。对 `- x\n  ii. foo`，myRE 仍把第二行保留为段落续行，旧版 Pandoc 3.8.3 则读成罗马数字子列表。显式使用 `MARKTEXT_PANDOC` 校验版本和子列表结构。Windows Tauri 版内置的转换器按编辑器开关读取列表。[Electron HTML 导出](../packages/desktop/test/unit/specs/pandoc-reader.spec.ts)使用应用实际解析出的程序路径。[Word 往返](../packages/desktop/src-tauri/tests/pandoc.rs)用三组输入分别核对关闭扩展时的普通续行、关闭和开启扩展时的两项罗马数字列表。
- [侧栏移动](../packages/desktop/test/unit/specs/sidebar-move.spec.ts)在 Windows 上用真实目录联接检查源、目标、祖先和随目录移动的内部链接，并核对原件与目标。另有文件链接标志的模拟用例。原生文件符号链接单独实测，只有创建首个测试链接时遇到 Windows `EPERM` 才明确跳过。该机器缺少此权限，未调整系统策略。
- [Windows 保存路径](ARCHITECTURE.md#保存恢复与外部修改)只对合适大小的检查点尝试压缩。测试包含压缩失败、过大、截断、损坏、尾随数据、保存冲突与事件次数。[原生窗口用例](../packages/desktop/test/parity/myre.ts)校验最后一次输入、磁盘原件、恢复摘要和任务表格的四个单元格。[窗口关闭](../packages/desktop/test/e2e/session-recovery-single.spec.ts)中两份未命名草稿同时请求保存，第一份保存成功，第二份取消。检查第一份收到一次成功通知、磁盘文件及路径正确，第二份仍显示未保存且恢复正文完整。

### 修复版程序与验证

本机修复版单独放在 `dist/muya-rust-fixes-win-x64/`。保留原版及两个先前阶段的程序和配套资源。使用 Rust 1.100.1、Windows GNU x64 和 `wasm32-unknown-unknown`。应用依赖和锁文件未变。仅为 myRE 的浏览器测试补齐锁文件中已有的 `@axe-core/playwright`、`axe-core` 4.14.0、`intl-segmenter-polyfill` 0.4.4 和 `fast-text-encoding` 1.0.6。复用本机 Edge 和 Playwright 1.64.1，未下载浏览器或执行安装脚本。用 7-Zip 分别校验便携包和当前用户安装包，独立解压后逐项核对 203 个应用文件。安装程序另含自身插件和卸载程序。本次未签名，未执行安装或改动文件关联。

另留一份可直接运行的试用目录 `dist/muya-rust-preview-win-x64/`。逐一核对交付时的 203 个文件，内容与解压后的便携版相同。用试用版的 `--version` 和 `--help` 验证版本和命令行说明，此路径不加载用户资料。WebView2 版本为 `159.0.4402.78`。真实启动时，同一版本的多份副本可能共享 Tauri 资料。

| 对象                    |       字节 | SHA-256                                                            |
| ----------------------- | ---------: | ------------------------------------------------------------------ |
| `mdre.exe`              | 20,708,864 | `7ba5aa9cab2f86c5ea24d746d98bb0c0dc86531de7fed27e2283d9dc85036080` |
| 嵌入的 `myre_text.wasm` |     89,317 | `5b6947942c4326b147b9584feb912f402041491e1997f79fca492e700fceb4d6` |
| x64 便携 ZIP            | 88,694,808 | `0fdd736fa7e81c38ef61ad9d6a49f81fe41803c9cbd43d06e947d2bde0e7c6b8` |
| x64 NSIS 安装包         | 71,191,358 | `f024d32be58e81db378e58bb1eeec895e6e2a2dab7bbf286e16dc11801934b44` |

各套件覆盖重叠，分别计数。使用隔离测试资料和文档副本，不读取个人草稿或写入系统剪贴板。

| 检查             | 结果                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rust             | myRE 25 项、桌面 79 项通过，含显式运行的词典及 Pandoc 检查。格式和 Clippy 通过。发布及调试页面各嵌入同一份模块一次，模块没有外部导入。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| myRE             | 完整解析器、启用模块两轮各 5,210 项通过。编译模块专项 3,057 项，常规规范与往返 1,347 项，实时行内 1,011 项通过。未改已知失败清单。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 样式与库构建     | Stylelint 原有 7 个错误、6 条警告已清零。与 `9fd0558` 对照两个语法样式表的 1,219 个选择器属性及同优先级声明的覆盖顺序，另核对时序图字体。Edge 的 8 组样本共 1,680 个元素，几何、计算样式和截图字节一致。独立库的 ES、UMD 和 CommonJS 构建及声明生成通过。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 仓库文档         | 对 54 份 Markdown 分别按默认、开启及关闭扩展复查。修复前后首遍状态和导出相同，启用与停用模块结果相同。两次导出稳定。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 静态检查         | 桌面 Vue、myRE 源码、实时行内用例和浏览器测试的类型检查通过。myRE 未发现循环依赖。myRE ESLint 通过，根目录 ESLint 0 错误、126 条警告，均在未改动的行。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 桌面单测         | 1,764 项通过、38 项跳过。含[大纲更新](../packages/desktop/test/unit/specs/editor-store-anchor.spec.ts)、[恢复宽度](../packages/desktop/test/unit/specs/window-recovery-outline.spec.ts)、[保存传输](../packages/desktop/test/unit/specs/windows-transport.spec.ts)和[实际 Pandoc 导出](../packages/desktop/test/unit/specs/pandoc-reader.spec.ts)。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 编辑器浏览器测试 | 在本机 Edge 加载本次 WebAssembly。完整运行 148 个测试文件，另从 8 个涉及系统剪贴板的文件选取不接触真实剪贴板的用例。共 754 项通过、6 项 macOS 专属用例跳过。另有 34 项在内存剪贴板下通过。按文件、行号和标题与 `--list` 核对，162 个文件中的 794 条记录无重复和遗漏。包括[搜索时隐藏标记与换行高亮](../packages/myre/e2e/tests/editing/search-replace.spec.ts)、[分词兼容](../packages/myre/e2e/tests/editing/segmenter.spec.ts)和[无障碍扫描](../packages/myre/e2e/tests/a11y/host-scan.spec.ts)。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Tauri 调试程序   | 从 155 个文件的 753 项桌面用例中，选取 112 个文件的 526 项。524 项通过、2 项跳过。按文件、行列和完整标题逐条比对，无重复或遗漏。[旧表格用例](../packages/desktop/test/e2e/paragraph-blocks.spec.ts)预期弹窗一打开就能按回车提交，原有跳过保留。Tab 移到确认按钮再按回车的实际路径通过。另一个跳过项为 [macOS 行内代码快捷键](../packages/desktop/test/e2e/host-keybindings.spec.ts)的专属用例。覆盖[带草稿关窗](../packages/desktop/test/e2e/issue-5596-unsaved-close.spec.ts)、[关闭途中收到输入](../packages/desktop/test/e2e/close-tabs-view-regressions.spec.ts)、[多窗口恢复](../packages/desktop/test/e2e/session-recovery-multi.spec.ts)及[标签操作](../packages/desktop/test/e2e/tabs.spec.ts)。另含[只读启动](../packages/desktop/test/e2e/cli-read-only.spec.ts)、[启动及恢复视图](../packages/desktop/test/e2e/startup-review-regressions.spec.ts)、[表格上下文菜单](../packages/desktop/test/e2e/editor-context-commands.spec.ts)与[键盘和无障碍名称](../packages/desktop/test/e2e/issue-4997-icon-button-names.spec.ts)。 |

- **桌面补测**　原有 98 个文件的 461 项中，460 项通过，1 项跳过。补测 14 个文件的 65 项，64 项通过，1 项跳过。覆盖[界面语言](../packages/desktop/test/e2e/i18n-shell.spec.ts)、[段落菜单勾选](../packages/desktop/test/e2e/parity-pg1-menu-state.spec.ts)、[偏好设置与重开](../packages/desktop/test/e2e/preferences-window.spec.ts)、自定义快捷键、[文件及正文搜索](../packages/desktop/test/e2e/ripgrep-search.spec.ts)等。[PDF 导出](../packages/desktop/test/e2e/export-pdf.spec.ts)在隔离目录实际生成文件，并验证取消时没有新文件和成功事件。另核对[时序图箭头引用](../packages/desktop/test/e2e/issue-2423-sequence-arrows.spec.ts)及[导出容器不改变页面尺寸](../packages/desktop/test/e2e/issue-5541-export-render-container.spec.ts)。
- **执行与日志**　正式计数取同一桌面参数下完整结束的组，每组一个 Playwright 工作进程。双进程试跑多次触发前台保护，未计入结果。修正测试命令中 PowerShell 对单文件数组的展开后，重新按实际清单核对。测试日志没有图片 404、Element Plus 插槽弃用或 `ResizeObserver` 循环错误。保留 3 条刷新时旧通道回调警告、9 条故意触发的恢复失败和 1 条主动抛出的渲染错误。
- **发布程序**　解压出的便携程序分别检查正常加载、拒绝加载、编辑中模块异常三种模式，再与未接入 WebAssembly 和第一阶段的 Tauri 做公共场景对照。核对实际模块调用、表格、脚注、提示块中的有序列表、用制表符缩进的子列表及同级正文、代码高亮、选区、源码及正文切换、撤销重做、立即保存和重开。[相邻列表](../packages/desktop/test/parity/myre.ts)用同一文档核对八个列表项中的两个嵌套项、子项间空行、空项和不同序号分隔符，编辑嵌套项后检查历史、层级、位置及重开文件。新增异常输入仅在修复版运行。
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

使用 [myreBench.ts](../packages/desktop/test/parity/myreBench.ts) 在同一 WebView2 上交替运行第二阶段与修复版各 10 轮。每轮换新资料，四种文档按表中顺序打开，每次只替换中间一个段落来构造列表续行。记录各自原始视口后，将两版测量视口固定为 1200 × 800，在 150% 桌面模拟 100%（实测像素比 `1.0000000298023224`）。真实窗口初始尺寸另用 [frames.ts](../packages/desktop/test/parity/frames.ts) 比较。每种千段样本输入 27 个字符，万段样本输入 12 个字符。两版合计打开并保存 80 份文档，逐字输入 1,560 次。正文、未保存状态和回读检查通过，同类样本的磁盘文件摘要全部相同。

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

单独运行 [`myreBench.ts`](../packages/desktop/test/parity/myreBench.ts) 的 `lists` 组，共 8 轮。与上表使用相同的两版程序和视口。每轮每版打开四份万段文档，替换第 5,001 段，每两轮轮换第一份文档。打开时间从发送打开命令到段落数达到预期并等待两帧。每份在首段逐字输入 12 次，再按 `Ctrl+S`。核对 64 份测试文件、768 次输入，保存字节在同类样本间相同。制表符分隔行按原有规则写成空行。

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
3. **减少通知。** [桌面入口](../packages/desktop/src/renderer/src/components/editorWithTabs/editor.vue)调用 myRE 同步替换整篇内容时，暂停滚动样式检查，结束后扫描一次，普通输入仍只检查变化的节点。恢复检查放在 `finally` 中。两轮各打开四种文档，分别记录从打开到编辑前此监听器收到的通知。累计记录从 92,020 条降到 16 条，单次回调最大条数从 21,000 降到 1。纯文字输入可以只改变文本节点，另在每次保存后增加、移除一个测试类名，确认每次都能再次收到两条通知，样式与正文恢复。
4. **线程跟踪。** 将前述候选版和已加入整篇替换优化的候选版（`ed95073e227c4f6ecd5feb5eda3e54cbe40ce8b4fefba7a91ad8dd7b30540c8e`）各测四轮，逐项核对 32 份文档的保存结果。末份文档的逐字输入与保存期间，候选版渲染主线程每轮都有 4 至 7 个 `IncrementalSweepTask`，合计 20.06 至 21.70 毫秒，其中三轮在 Ctrl 和保存命令之间有一次约 5 毫秒的清理。后一个候选版在相同区间没有这类任务。该样本的完整保存中位数为 69.40 → 48.46 毫秒。这是带跟踪的小样本，不代表所有文档和机器。

### 修复版启动与输入跟踪

另在第二阶段和修复版各启动三次。从浏览器线程跟踪中提取每次 `main-*.js` 最长的 `v8.evaluateModule`，耗时从 182.97–187.97 变为 102.85–107.86 毫秒。收集源码位置的 `CollectSourcePositions` 总耗时从 94.42–98.75 变为 16.99–19.49 毫秒。分组构建保留原有编辑器初始化顺序。页面脚本的这一段耗时不包含整个启动过程。

使用默认 WebView2 绘制配置，修复版另跟踪三轮，共 423 次逐字输入，逐轮核对保存摘要。千段文档的 243 次完整输入 P95 为 28.14 毫秒，万段文档的 180 次为 51.04 毫秒。两类文档超过 150 毫秒的完整输入分别有 0、1 次，最长分别为 64.94 和 187.16 毫秒。

用另外三个隔离资料目录，每个目录首次启动和重启两次，分别输入 27 个字符。三个阶段各有 81 个样本，完整输入 P95 依次为 29.16、28.34、28.87 毫秒。新资料首次启动后，前三个窗口各自前四次输入中的峰值为 35.66、28.78、28.31 毫秒。各阶段超过 50 毫秒的分别有 2、0、0 次。跟踪用于定位，未混入正式对照。

<a id="muya-第二阶段验收"></a>

## myRE 第二阶段验收

2026-12-27，Windows x64，`0.24.0-dev`。代码以第一阶段 `65369d1` 为对照，`0b133bd` 只更新文档。第二阶段复核 F03、F04、F05、F06、Q01、Q02、Q03，改动范围见[架构](ARCHITECTURE.md#myre-的-rust-计算)。下方保留[第一阶段验收](#myre-rust-对照)。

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

各套件覆盖范围有重叠，分别计数。对照方法见[构建与模块检查](../packages/desktop/src-tauri/README.md#myre-对照检查)和[发布程序验证](../packages/desktop/src-tauri/README.md#发布程序验证)。

| 检查     | 本轮结果                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rust     | `myre-text` 原生 22 项、宿主 71 项通过，包含离线词典和 Pandoc 转换。格式和 Clippy 通过。发布和测试前端各包含一份相同的无外部导入模块。                                                                                                                                                                                                                                                                                                                   |
| myRE     | `test:rust` 2,514 项通过。启用模块和仅用 TypeScript 的两轮单测各通过 4,974 项、跳过 76 项。常规规范与往返 1,347 项、实时行内 1,011 项通过。显式启用 Pandoc 3.8.3 后，两条路径的扩展列表测试各通过 172 项，均复现嵌套 `ii.` 的既有失败。                                                                                                                                                                                                                  |
| 静态检查 | myRE 类型、声明和循环依赖检查通过。全量 ESLint 没有错误，[format.ts](../packages/myre/src/block/base/format.ts) 原有 4 条正则警告。桌面类型和本次修改的测试脚本 ESLint 通过。                                                                                                                                                                                                                                                                            |
| Edge     | 在已安装的 Edge 上运行 Chromium 项目。146 个文件通过 682 项。另在 14 个涉及系统剪贴板的文件中，选取 7 个文件内无需系统剪贴板的用例，追加通过 62 项。两组共跳过 6 项 macOS 专属用例，未运行需要系统剪贴板的用例。开发服务器使用原生 `Intl.Segmenter`，未覆盖缺失的兼容库。缺少 `@axe-core/playwright`，另用本机 `axe-core` 4.13.0 扫描 6 个界面状态。两条路径均无 `critical` 项，页面稳定后的规则、级别和元素一致，仍有颜色对比度、可滚动区域焦点等提示。 |
| 桌面     | 单测 1,740 通过、39 跳过。两项文件系统用例因 Windows 不允许创建符号链接报 `EPERM`，与原有记录一致。Rust 调试程序运行 61 个文件，292 通过、1 跳过。跳过的是已标注 `test.skip` 的旧插表用例，另两个实际插入默认表格的用例通过。                                                                                                                                                                                                                            |

- **发布程序**　[myre.ts](../packages/desktop/test/parity/myre.ts)比较第二阶段正常运行、拒绝加载、编辑中异常、尚未接入模块的 Tauri 和第一阶段 Tauri。用便携 ZIP 解压出的程序复测，五种情况下三份样本文档的正文、复选状态、表格、块位置和保存内容一致。包括修改源码后立即切回所见即所得、保存、关页和重开。第二阶段正常加载时直接解析了含续行与脚注的文档，捕获到 7 次 `fence_width` 调用。相邻脚注经编辑后按原规则补一个空行，撤销文字后仍可能显示未保存，沿用旧版结果。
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

**仓库文档复核**　用 `git ls-files` 中除 `archive/` 外的 54 份 Markdown，分别加载第一、二阶段的解析器和配套模块。默认、打开扩展、关闭扩展三种配置共 162 组，文档状态及导出均一致。能直接从 Rust 索引生成完整文档的文件数分别从 48 增至 50、48 增至 50、45 增至 47。三组新增的都是两份 `Blockquotes.md` 测试样本。默认配置下[语法说明](user/MARKDOWN_SYNTAX.md)、[HTML 测试样本](../packages/desktop/test/e2e/data/xss.md)及[桌面](../packages/desktop/test/unit/data/common/Lists.md)和 [myRE](../packages/myre/test/spec/fixtures/marktext-round-trip/common/Lists.md) 的复杂列表样本仍走完整解析器。

另以 `65369d1` 的写入器对照 6,900 份状态、4 种导出配置，共 27,600 组。启用和停用 Rust 时 Markdown 均逐字一致，原始状态未被改写。代码围栏另核对全部 65,536 个 UTF-16 单元的空白判定。生成样本仅用于差分检查，不能据此推算真实文档的命中率。

### 第二阶段同宿主测量

[myreBench.ts](../packages/desktop/test/parity/myreBench.ts) 在同一台 Windows x64 机器的 WebView2 `159.0.4402.78` 上交替运行第一、二阶段的发布程序。主屏 144 Hz，实测视口 1,200 × 801，`devicePixelRatio` 为 1。每版每轮依次打开千段和万段普通文档，再打开将中间一个段落换成 `- 记录 📝\n  续行` 的两份文档。每轮都使用新资料。10 轮共 1,560 次逐字输入，80 份文件按样本种类分别逐字节相同。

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

<a id="muya-rust-对照"></a>

## myRE Rust 对照

2026-12-26，Windows x64，`0.24.0-dev`。本轮验收的代码已提交为 `65369d1`，包含[编辑与恢复优化](#编辑与恢复优化复核)和 [myRE 第一阶段的 Rust 计算](ARCHITECTURE.md#myre-的-rust-计算)。下列测试在提交前完成。

[同一宿主的输入与打开](#同一宿主的输入与打开)使用 [Tauri 中间构建](#发布版输入对照)作为基线。该版本没有独立提交。`f56d956` 到 `65369d1` 的代码差异包含两项序列化优化，测速时两版都已启用。复查时按下表核对 SHA-256。

本机保留首次交付的文件，第一阶段产物另存至 `dist/muya-rust-win-x64/`。ZIP 与安装包解出的主程序均与本轮 Tauri 程序逐字节一致。

| 对象           | SHA-256                                                            |
| -------------- | ------------------------------------------------------------------ |
| 迁移前的 Tauri | `0abf44b60c0c8a936fee0cddb0aab4bf1ead3d3cfb46bc90b29d20bb637a089e` |
| 本轮 Tauri     | `46c79d103d3c0a13e83f1decfdeb543f016b3eca2b1498ae56fbb6c6f7e7e253` |
| 便携 ZIP       | `05ffbc7a025435d45e9427723fc8f42728375f166603a95d428c76bb685323ad` |
| 当前用户安装包 | `e9b37dea9204d047a48d3bffa2d08d1cd5b38933698d27773a66d2d627321baf` |

### 功能与页面

按[构建和测试说明](../packages/desktop/src-tauri/README.md#myre-对照检查)编译实际模块，再运行 `pnpm -C packages/myre test:rust` 和 [myre.ts](../packages/desktop/test/parity/myre.ts)。单独执行常规测试只覆盖默认路径。下列套件有重叠，计数分别列出。

| 检查                 | 结果                                                                                                                                                                                                                                               |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rust 原生            | `myre-text` 17 项和宿主 71 项通过，格式及 Clippy 检查通过                                                                                                                                                                                          |
| 编译后的 WebAssembly | 2,507 项通过，包含 CommonMark、GFM、实时行内规则和[迁移对照用例](../packages/myre/test/rust/text.spec.ts)。未改已知失败清单                                                                                                                        |
| myRE 常规套件        | 开启与关闭 WebAssembly 各通过 4,973 项，各跳过 76 项。单独指定 Pandoc 3.8.3 后，两条路径均出现已有的嵌套 `ii.` 断言差异                                                                                                                            |
| 真实浏览器与桌面     | 已有 Edge 运行 myRE 用例，通过 682 项、跳过 5 项。Windows 测试宿主按 61 个文件去重，通过 292 项、跳过 1 项。桌面单测通过 1,740 项、跳过 39 项，两项文件符号链接遇到已有的 `EPERM`                                                                  |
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

三组启动改善幅度均不到 15%，两次滚动对照也未达到长帧占比不增加的目标。跨宿主的差异还涉及 Web 引擎、启动和存储策略等因素。仅评估本轮 myRE 改动时使用[同宿主对照](#同一宿主的输入与打开)。

## 编辑与恢复优化复核

2026-12-26，在 `f56d956` 之后、迁移 myRE 计算之前，复核 F03、F04、F05、F06、F08、Q01 和 Q03。本节只比较首次交付和完成两项序列化优化后的 Windows x64 Tauri 程序。两项优化随后一并提交到 `65369d1`。

### 变更与兼容性

- [myRE 输出](../packages/myre/src/state/stateToMarkdown.ts)对无缩进文本直接保留原串，嵌套内容逐行插入前缀。[段落回归](../packages/myre/src/state/__tests__/blockSerialization.spec.ts)覆盖软换行、空段、末尾空白、分隔线、中文、表情和引用内的 Setext 标题。
- [草稿写入](../packages/desktop/src-tauri/src/documents.rs)借用正文，直接序列化到预留容量的字节缓冲区。`draft_and_tombstone_bytes_match_version_one` 用旧格式逐字节核对未命名草稿、磁盘文件、空文档和丢弃记录，再从磁盘读取校验。检查点摘要算法和原子替换流程沿用原实现。
- Rust 离线测试 70 项、myRE 定向单测 310 项、规范与往返 1,347 项、实时行内 1,011 项通过。Rust 格式及 Clippy、myRE 类型检查和改动文件 ESLint 通过。此处是定向复核，未重新执行全部桌面和 myRE 单测，见[已知问题](#已知问题与测试边界)。
- Edge 无窗口模式下，16 个 myRE 浏览器测试文件共 77 项通过。Rust 调试程序的 35 项桌面测试通过，包括[混合块保存](../packages/desktop/test/e2e/all-blocks-roundtrip.spec.ts)、[源码切换](../packages/desktop/test/e2e/source-mode-flush.spec.ts)、[撤销与已保存状态](../packages/desktop/test/e2e/parity-source-undo-saved.spec.ts)、[会话恢复](../packages/desktop/test/e2e/session-recovery-single.spec.ts)和[离线帮助](../packages/desktop/test/e2e/command-palette.spec.ts)。重载用例出现一次 Tauri 回调找不到的警告，文档恢复断言通过。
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
- **文件复核**。逐字节比较三组试验保留的 60 份文件，同一试验、相同段落数下的两版文件全部一致。下一轮检查长停顿时应保留逐字时间线，分别核实浏览器原生编辑、myRE 处理、布局与自动化等待。

## GitHub Releases 更新

- 在仓库根目录运行 `node --test packages/desktop/src-tauri/scripts/release.test.mjs`，在宿主目录运行 `cargo test --locked --offline --bin mdre updates::`，在桌面端运行 `test/unit/specs/updates.spec.ts`。核对 Node.js 与 Windows CNG 的签名互通、错误密钥、内容篡改、版本比较、目录边界、自动检查开关和首次升级提示。覆盖前台单窗提示、“稍后”及下次启动复验、拒绝退出安装、取消重启、内置帮助备份、文件占用回滚及日志归集。
- 在桌面目录运行 `node node_modules/tsx/dist/cli.mjs test/parity/updates.ts $results $windows --signed`。使用带正式公钥的候选版、仓库外的独立资料和文档，实际点击“帮助 → 检查更新”，在线检查 GitHub，验证新版亮点仅展示一次且自动更新关闭状态在重启后保留。旧版无公钥场景去掉 `--signed`，另测开关和手动下载提示。该用例不下载或运行安装程序。
- [发版命令](../packages/desktop/src-tauri/README.md#每次发版)的 `--prepare` 运行签名、版本、草稿校验、界面、宿主更新、解包和窗口测试。正式发布后再核对 Latest 及标签指向，下载清单并用该版本公钥验证，比较两个公开附件和本机构建的 SHA-256。
- 用同一 `MDRE_TAURI_DIST` 构建并运行 `test/parity/package.ts`，验证 ZIP 与 NSIS 内每个文件的摘要。此步骤只解包，不验证安装效果。
- 真实升级需另行验证。使用专用测试机、独立资料目录、测试文档和两个同密钥签名的正式版本。安装版核对原路径、卸载项版本和快捷方式，便携版核对未新增系统登记。覆盖手动检查、计费网络、断网重试、关闭自动检查、取消未保存提示和多窗口退出。选择“稍后”再退出，确认未生成安装计划、未运行安装程序。重新打开时选择“重启并安装”，核对文档内容、偏好、内置帮助备份、`updates.log` 和新版亮点只弹一次。无密钥版本只应打开固定发行页。

## Windows 验收快照

这是 2026-12-26 整理的既有 Windows x64 构建记录，后续版本须另行验证。程序为 `0.24.0-dev`，当时的 `mdre.exe` SHA-256 为 `aee8d43ab46e083aaed8e29116ae9e591a50a14bccab5dca41cdd0a3028d5a0e`。本地报告位于 `dist/mdRE-Tauri-0.24.0-dev-win-x64-验收报告.md`。报告、截图与构建产物不纳入 Git。重新构建后核对程序及整包摘要，帮助文件变更也会改变包摘要。

| 范围       | 该构建的结果与边界                                                                                                                                                           |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 构建与分发 | Windows 11 x64，Rust GNU 1.100.1、GCC 16.2.0、Tauri 2.13.1、NSIS 3.0.4.1。ZIP 和安装包各核对 203 个应用文件。安装包未签名，未执行安装、升级或卸载                            |
| Rust       | 格式、常规和测试构建 Clippy 通过。含需本地资源的测试共 69 项通过                                                                                                             |
| 前端及引擎 | 类型检查通过。桌面单测 1,739 通过、39 跳过、2 失败。myRE 单测 5,046 通过、1 失败。静态规范与往返 1,347 通过，实时行内 1,011 通过                                             |
| 实机       | 开发期 Rust 调试版分批去重 690 通过、5 跳过。155 个文件中 139 个有通过记录。发布包另验迁移、编辑、保存、窗口、菜单、搜索、拼写、图片及导出。myRE 浏览器测试 682 通过、5 跳过 |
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

- [静态 HTML 解析](../packages/myre/test/spec/conformance.md)中，CommonMark 通过 593/652，GFM 通过 600/672。
- [实时行内解析](../packages/myre/test/inline-spec/README.md)单独统计。当前基线的 722 个示例中，690 个匹配，6 个为扩展差异，9 个为版本差异，17 个尚未覆盖。

修改行内逻辑时运行 `pnpm -C packages/myre test:inline-spec`，按示例编号核对差异报告。修复后若出现意外通过，先核对样例，再更新对应基线及统计。

## 已知问题与测试边界

- 本机不能创建原生文件符号链接，仍需在已有该权限的机器上复测。目录联接和 Pandoc 3.8.3 的实际覆盖见[兼容性与测试环境](#兼容性与测试环境)。
- 两个版本的编码自动识别和拼写候选可能不同。Word 导入保留相对 `media/` 引用，未自动提取内嵌图片。开发期曾出现一次横向 PDF 导出等待超时，后续复测和交付包均通过，首次原因未确定。
- 真实输入法候选窗口、跨应用剪贴板、回收站、物理打印、在线上传及不同 DPI 多显示器仍需按场景验证。部分旧脚本依赖 Electron 私有接口。查看[调试程序说明](../packages/desktop/src-tauri/README.md#调试程序与桌面用例)后再选择用例。
- 隔离应用资料不能隔离系统剪贴板或系统对话框。旧复制用例曾可能覆盖剪贴板，另存为测试曾在测试目录外产生一个已移回的测试文件。保留复制拦截和[对话框的进程、目录及标记校验](../packages/desktop/test/parity/dialog.ps1)。原测试区含待核实的恢复记录，换用新子目录，勿直接清理旧资料。
