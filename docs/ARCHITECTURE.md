# 架构与数据流

[项目首页](../README.md) · [开发指南](DEVELOPMENT.md) · [项目交接](HANDOFF.md) · [Muya API](../packages/muya/README.md#api-at-a-glance)

mdRE 在一个窗口中管理多个标签。每个标签有独立的文档标识、内容、保存格式、阅读状态和视图。所见即所得与源码视图共享该文档，两套编辑器各自管理选区和历史。排查丢字、错存或撤销跳转时，先确认操作针对的文档 ID、当前模式和最后一次同步的时机。

## 从现象定位入口

| 现象或改动                       | 先读这里                                                                                                                                                                               | 随后检查                                                                                                                                                                                 |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 启动、打开文件、窗口恢复         | [主进程入口](../packages/desktop/src/main/index.ts)、[参数处理](../packages/desktop/src/main/cli/index.ts)、[启动计划](../packages/desktop/src/shared/applicationState/startupPlan.ts) | [窗口管理](../packages/desktop/src/main/app/windowManager.ts)、[会话宿主](../packages/desktop/src/main/applicationState/sessionHost.ts)                                                  |
| 编辑、模式和标签切换             | [编辑器状态](../packages/desktop/src/renderer/src/store/editor.ts)、[编辑器容器](../packages/desktop/src/renderer/src/components/editorWithTabs/index.vue)                             | [Muya 接入](../packages/desktop/src/renderer/src/components/editorWithTabs/editor.vue)、[CodeMirror 接入](../packages/desktop/src/renderer/src/components/editorWithTabs/sourceCode.vue) |
| 输入、粘贴、列表、表格、跨块删除 | [引擎入口](../packages/muya/src/index.ts)、[命令实现](../packages/muya/src/muya.ts)                                                                                                    | [块注册](../packages/muya/src/block/index.ts)、[事务](../packages/muya/src/editor/transactions/index.ts)、[选区](../packages/muya/src/selection/types.ts)                                |
| 文件树、多根目录、拖动和重命名   | [项目状态](../packages/desktop/src/renderer/src/store/project.ts)、[根目录管理](../packages/desktop/src/main/windows/projectRoots.ts)                                                  | [移动校验](../packages/desktop/src/main/filesystem/sidebarMove.ts)、[文件监听](../packages/desktop/src/main/filesystem/watcher.ts)                                                       |
| 查找、快速打开、文件夹搜索       | [正文查找](../packages/muya/src/search/)、[快速打开](../packages/desktop/src/renderer/src/commands/quickOpen.ts)                                                                       | [最近使用](../packages/desktop/src/main/menu/recentDocuments.ts)、[ripgrep 桥接](../packages/desktop/src/main/ipc/ripgrep.ts)                                                            |
| 大纲、标题锚点、折叠和滚动       | [标题提取](../packages/muya/src/state/getTOC.ts)、[大纲组件](../packages/desktop/src/renderer/src/components/editorWithTabs/outline.vue)                                               | [源码标题定位](../packages/desktop/src/renderer/src/util/sourceModeToc.ts)、[视图恢复](../packages/desktop/src/renderer/src/services/documentViewState.ts)                               |
| HTML、PDF、打印和 Pandoc         | [HTML 组装](../packages/desktop/src/renderer/src/util/exportHtml.ts)、[打印服务](../packages/desktop/src/renderer/src/services/printService.ts)                                        | [文件菜单动作](../packages/desktop/src/main/menu/actions/file.ts)、[Pandoc 适配](../packages/desktop/src/main/utils/pandoc.ts)                                                           |

## 一次编辑如何进入文档

1. **正文输入**由 [Editor](../packages/muya/src/editor/index.ts) 分发给活动块。块操作通过 `EditTransactions` 应用到 `JSONState`，文本操作使用嵌入 `ot-json1` 的 `ot-text-unicode`。同帧操作可合并。需要一次撤销完成的一组同步修改使用 `muya.transact()`。
2. **正文同步**由 `editor.vue` 监听 `json-change`，读取 Markdown、光标等信息，交给 `LISTEN_FOR_CONTENT_CHANGE`。读取刚输入的内容前调用 `flushActiveEditor()`，其总线事件触发 `muya.flush()`。单独读取 `getMarkdown()` 只能看到已提交的状态。
3. **源码同步**由 `sourceCode.vue` 从 CodeMirror 读取内容和位置。`cursorActivity`、进入阅读模式前以及卸载时都会调用 `saveContent`。源码视图激活时，隐藏的 Muya 可能仍保留切换前的正文。此时导出从当前标签读取 Markdown。
4. **回到正文**时，`file-changed` 携带 `reason: 'source-handoff'`。正常回切用 `replaceContent` 将有变化的源码作为一次撤销记录，并恢复光标。跨文档加载则需切换该标签的内容和历史。详见[源码历史与阅读模式](../packages/desktop/src/renderer/src/services/documentMode.ts)。
5. **切换标签**时，`UPDATE_CURRENT_FILE` 在替换 `currentFile` 前提交旧标签编辑并捕获视图，再更新资源目录和当前文档。换序会使最后一次输入落到另一个标签。切换模式已有光标映射，恢复旧滚动位置时应保留刚映射的光标。

运行时选区可能指向文本、图片、表格，也可能为 `null`。跨文档保留选区使用 `getSelectionState()` 和 `setSelection()`。文本偏移按 UTF-16 代码单元计，图片范围左闭右开，表格内部坐标从零开始并包含表头。显示给用户的行列号从一开始。

## 保存、恢复与外部修改

[窗口会话](../packages/desktop/src/renderer/src/services/windowSession.ts)在[应用页面](../packages/desktop/src/renderer/src/pages/app.vue)启动时注册。它负责把渲染进程里的标签与视图同步到主进程。理解保存问题时应分别核对内存内容、恢复记录和最终磁盘文件。

| 阶段           | 数据与约束                                                                                                                                                                                                                                                        |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 请求保存       | `FILE_SAVE` 或另存为先检查阅读状态和切换状态。窗口会话的 `_save` 先执行 `_flush`，等待排队中的检查点                                                                                                                                                              |
| 捕获检查点     | `_checkpoint` 提交待处理编辑、捕获视图，按文档 ID 记录内容版本和保存格式。`mt::state::checkpoint` 带上上下文令牌、序号、窗口布局、文档列表和发生变化的正文                                                                                                        |
| 持久化恢复状态 | [CheckpointService](../packages/desktop/src/main/applicationState/checkpointService.ts) 与 [DocumentRegistry](../packages/desktop/src/main/applicationState/documentRegistry.ts) 管理版本和保存队列。先写恢复记录，再写窗口元数据，成功后清理已保存或已放弃的记录 |
| 写入文件       | `mt::state::save-document` 由 `sessionHost.ts` 校验窗口上下文并捕获保存版本。普通保存核对磁盘基线，另存为通过对话框选择目标。[写入协调器](../packages/desktop/src/main/filesystem/documentWrites.ts)处理只读与移动期间的写入限制                                  |
| 编码与落盘     | [Markdown 文件处理](../packages/desktop/src/main/filesystem/markdown.ts)负责行尾、BOM、编码和可表示性检查。[文件写入](../packages/desktop/src/main/filesystem/index.ts)负责原子写入及部分重命名错误的有限重试                                                     |
| 应用回执       | `_saved` 核对元数据版本、已保存正文和格式。保存对话框打开后又输入的字符应留在内存中，并保持未保存状态                                                                                                                                                             |

恢复存储不可用时，`_save` 对 `storage-unavailable` 有专门分支，仍可尝试手动保存。定位此类问题要分别检查文件写入结果与会话错误。存储路径见[应用数据目录](user/APPLICATION_DATA_DIRECTORY.md)，格式与所有权校验见 [storage.ts](../packages/desktop/src/main/applicationState/storage.ts) 和 [codec.ts](../packages/desktop/src/main/applicationState/codec.ts)。

- **外部修改**　`LISTEN_FOR_FILE_CHANGE` 先比较内容。已保存标签可自动重载，有本地修改时标记 `diskConflict` 并询问用户。自动保存回调会检查该标记。文件被删除时还需检查 `diskMissing` 和本地正文。
- **阅读模式**　`SET_READ_ONLY` 协调编辑器、自动保存和主进程写入状态。[菜单禁用逻辑](../packages/desktop/src/main/menu/readingMode.ts)只处理界面可用性。另存为对话框未关闭时切入阅读模式，也要验证旧请求无法继续写入。
- **关闭与恢复**　[关闭协调器](../packages/desktop/src/main/applicationState/closeCoordinator.ts)处理多窗口决策。启动时显式传入的文件或目录优先。恢复原窗口按窗口和文档标识合并草稿，从[最近工作区](../packages/desktop/src/shared/applicationState/workspaceRecents.ts)重新打开时使用新的文档身份。

## Markdown 的三条处理路径

- **打开与保存**　[MarkdownToState](../packages/muya/src/state/markdownToState.ts) 将块解析为文档状态，[StateToMarkdown](../packages/muya/src/state/stateToMarkdown.ts) 序列化。引用定义以原文段落保留，行内引擎从候选快照只读收集定义。
- **实时编辑**　[行内引擎](../packages/muya/src/inline/)解析、投影和渲染行内内容。[标题数据](../packages/muya/src/state/getTOC.ts)中的 `slug` 绑定当前块，供编辑器定位。`githubSlug` 来自标题文本，用于复制链接和导出锚点。
- **导出**　[MarkdownToHtml](../packages/muya/src/state/markdownToHtml.ts) 异步生成 HTML 和标题信息，桌面层插入 `[TOC]` 目录、处理本地链接和打印选项。[renderToStaticHTML](../packages/muya/src/state/renderToStaticHTML.ts) 是同步正文输出，保留图表代码占位。静态规范测试与实时词法测试覆盖不同路径。

## 改动如何跨层传递

**新增 IPC**　从[通道类型](../packages/desktop/src/shared/types/ipc.ts)或[会话通道](../packages/desktop/src/shared/types/applicationState.ts)开始，按需同步 [preload](../packages/desktop/src/preload/index.ts)、[全局声明](../packages/desktop/src/types/global.d.ts)、[主进程处理器](../packages/desktop/src/main/ipc/index.ts)和调用方。保持 [窗口配置](../packages/desktop/src/main/config.ts)中的 `contextIsolation: true`、`sandbox: true`、`nodeIntegration: false`。渲染进程的 `path` 由[构建别名](../packages/desktop/electron.vite.config.ts)解析到平台适配层。

**调整偏好**　[偏好读取](../packages/desktop/src/main/preferences/preferenceFile.ts)依次合并 [schema](../packages/desktop/src/shared/preferences/schema.json) 默认值、[内置偏好](../packages/desktop/static/preference.json)、[恢复默认值](../packages/desktop/src/shared/types/preferences.ts)和运行时主题、随包 Pandoc 判断，再读合法的用户值。新增设置还需核对[设置搜索注册表](../packages/desktop/src/renderer/src/prefComponents/registry.ts)、[分类](../packages/desktop/src/renderer/src/prefComponents/categories.ts)、界面和本地化。例如桌面版默认关闭上标与下标，独立 Muya 的同名选项默认开启。

**调整命令与快捷键**　先对照[命令标识](../packages/desktop/src/common/commands/constants.ts)、[平台绑定](../packages/desktop/src/main/keyboard/)、[菜单模板](../packages/desktop/src/main/menu/templates/)和[命令中心](../packages/desktop/src/renderer/src/store/commandCenter.ts)。桌面接管快捷键后，Muya 工具栏和快速插入菜单通过 [muyaShortcuts.ts](../packages/desktop/src/renderer/src/util/muyaShortcuts.ts) 获取提示。改绑定时同时检查点击、键盘、菜单可用性和阅读模式，防止一次按键执行两次。
