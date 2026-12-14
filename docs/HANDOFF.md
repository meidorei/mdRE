# mdRE 项目交接

**2026-12-14 核对，代码基线为 `0d84da4`，桌面版本为 `0.24.0-dev`。** 这次交接更新了项目入口、离线帮助、开发与架构说明、Muya 接入和测试文档。应用源码、依赖、测试用例和兼容性基线均未改动。

[项目首页](../README.md) · [开发指南](DEVELOPMENT.md) · [架构与数据流](ARCHITECTURE.md) · [用户指南](user/README.md)

## 接手先看

1. 从仓库根目录查看 `git status --short --branch` 和 `git log -5 --oneline`。本次核对在 `codex/123` 上进行。开始前已有两份未提交的约定修改，分别在 [AGENTS.md](../AGENTS.md) 与 [packages/muya/AGENTS.md](../packages/muya/AGENTS.md)。本次保留了这两份文件的原样。
2. 如果当前提交比上述基线更新，用 `git diff --stat 0d84da4..HEAD` 了解之后的提交，再看工作区差异。`archive/marktext/` 只供追溯历史。
3. 对照[环境与依赖](DEVELOPMENT.md#环境与依赖)检查已有工具、Electron 和构建产物。桌面 E2E 直接使用 `packages/desktop/out/`，切换代码版本后注意旧产物。复现保存或恢复问题时使用独立测试目录和文档副本。
4. 先按[现象定位入口](ARCHITECTURE.md#从现象定位入口)，再挑下面的路径复现。通用编辑问题在 Muya 处理，窗口、标签、文件和操作系统行为在桌面层处理。

## 最近的产品改动

| 提交      | 改动                                                                        | 回归检查                                                                                                                                                                                    |
| --------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0d84da4` | 更新应用图标、窗口资源、打包图标和[离线帮助图片](user/assets/mdre-icon.png) | 核对 [static](../packages/desktop/static/)、[渲染进程图片](../packages/desktop/src/renderer/src/assets/images/)和[打包资源](../packages/desktop/build/icons/)。平台安装后的图标需要单独验收 |
| `997decc` | 修正整表删除后的光标位置，避免已关闭菜单执行旧操作                          | 删除唯一列后继续输入，验证相邻段落和空文档的光标。关闭菜单后旧按钮不能再修改表格                                                                                                            |
| `6cb0bf0` | 在表格左侧段落菜单加入当前行列位置、行列增删和整列对齐                      | 在第二张表、图片单元格、浅色和深色窄窗口中核对操作目标。保存重开应保留列对齐                                                                                                                |

表格问题先读 [ParagraphFrontMenu](../packages/muya/src/ui/paragraphFrontMenu/index.ts)、[共享行列操作](../packages/muya/src/ui/tableRowColumMenu/edit.ts) 和 [Table](../packages/muya/src/block/gfm/table/index.ts)。右键菜单另走[桌面上下文菜单](../packages/desktop/src/main/contextMenu/editor/index.ts)。对应的[引擎单测](../packages/muya/src/block/gfm/table/__tests__/removeRowColumn.spec.ts)与[桌面交互测试](../packages/desktop/test/e2e/editor-context-commands.spec.ts)应配合使用。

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

## 本次验证记录

在 Windows 上复用 Node.js `24.24.0`、Electron `45.0.0`、Vitest `5.0.5` 和 Playwright `1.64.1`。根项目指定 `pnpm@10.33.4`，当前命令解析到的备用 pnpm 为 `11.25.0`。本次直接用 Node 调用已有的包内入口，没有通过包管理器恢复依赖。

| 范围            | 结果                                                                                                                                                    |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 桌面 Vitest     | 15 个文件，182 项通过。`cli-parser.spec.ts` 中远程主机 `file://` 用例按 Windows 条件跳过 1 项。覆盖保存、编码、阅读模式、偏好、恢复、语言与部分导出逻辑 |
| 桌面 Playwright | 两批共 25 项通过。包含命令面板打开两份帮助、表格菜单、即时切换源码，以及选取的只读启动、阅读、预览标签、外部修改和恢复场景                              |
| 离线帮助        | 使用独立数据目录在中文阅读模式打开四份文档，检查页内和跨文件跳转。语法页的本地图标和 8 个本地渲染图表均加载成功                                         |
| Muya            | 静态解析与往返套件 1,347 项通过，实时行内套件 1,011 项通过，表格删除单测 11 项通过。实时行内测试工具的类型检查通过                                      |
| 文档            | 核对相对链接、图片、标题锚点、脚本和默认快捷键。Muya README 两段 TypeScript 示例通过已有引擎声明及桌面类型的静态检查                                    |

### 如何读兼容性数字

测试通过表示结果符合已审核的预期。上面的 1,347 项包括比较器、往返样本和预期失败断言。

- [静态 HTML 解析](../packages/muya/test/spec/conformance.md)中，CommonMark 通过 593/652，GFM 通过 600/672。
- [实时行内解析](../packages/muya/test/inline-spec/README.md)单独统计。本轮 722 个示例中，690 个匹配，6 个为扩展差异，9 个为版本差异，17 个尚未覆盖。生成的差异报告内容与本轮验证前一致。

修改行内逻辑时运行 `pnpm -C packages/muya test:inline-spec`，按示例编号核对差异报告。修复后若出现意外通过，先核对样例，再更新对应基线及统计。

## 尚未覆盖的范围

- 桌面测试复用了已有编译产物。本轮没有重编译、全量回归、运行跨平台打包或验证已安装的发行包。macOS、Linux、真实输入法、外部 Pandoc 转换和远程 PlantUML 服务未实测。
- 当前本机从 `packages/muya/examples` 和 `packages/muya/e2e` 均无法解析 `intl-segmenter-polyfill/dist/bundled`，后者还无法解析 `@axe-core/playwright`。[锁文件](../pnpm-lock.yaml)已列出相应依赖。此次未运行独立示例和 Muya 浏览器矩阵。其他检出先核实本地解析结果，确需补依赖时按[环境约定](DEVELOPMENT.md#环境与依赖)处理。

## 下次交接

更新本页的日期、基线提交和验证记录，注明哪些检查复用了已有产物。遇到未解决问题时，附上最小 Markdown、触发步骤、期望与实际结果、影响平台及相关用例。将长期有效的流程放回[开发指南](DEVELOPMENT.md)，用户可见行为同步到[离线帮助](user/README.md)。
