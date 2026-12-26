# 架构与数据流

[项目首页](../README.md) · [需求规格](REQUIREMENTS.md) · [开发指南](DEVELOPMENT.md) · [测试与验收](TESTING.md) · [项目交接](HANDOFF.md) · [Muya API](../packages/muya/README.md#api-at-a-glance)

mdRE 在一个窗口中管理多个标签。每个标签有独立的文档标识、内容、保存格式、阅读状态和视图。所见即所得与源码视图共享该文档，两套编辑器各自管理选区和历史。排查丢字、错存或撤销跳转时，先确认操作针对的文档 ID、当前模式和最后一次同步的时机。

## 系统边界与设计决策

```text
编辑窗口（Muya 正文或 CodeMirror 源码）与设置窗口
    │    └─ Muya 调用本窗口内的 Rust WebAssembly 模块（Tauri 构建）
    Vue / Pinia
         │
    共享桌面接口与 mt:: 消息
         ├─ WebView2 适配 ── Tauri 命令 ── Rust 宿主
         └─ Electron preload ── IPC ── Electron 主进程
```

每次启动只使用其中一条宿主路径。两个宿主各有应用资料，都能访问用户选定的文件。

| 已采用的决策                                         | 设计依据                                                 | 代价与约束                                                                     |
| ---------------------------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Windows x64 用 Tauri 2 和 WebView2，两个宿主共用前端 | 保持页面、主题、输入与快捷键行为，复用现有组件           | 系统 WebView2 和 Electron 的绘制细节可能有差别。对照时固定原版二进制与显示参数 |
| 在编辑器内提交事务，宿主负责文件和恢复               | 选区、中文输入、DOM 与撤销边界在编辑器中协同变化         | 跨进程传递的是已提交的状态。异步任务需关联文档及版本，计入传输和等待开销       |
| 沿用类型化的桌面接口，适配不同传输方式               | 让菜单、标签、命令和测试共用调用入口                     | TypeScript 只约束编译期。Rust 继续核验窗口身份、权限、参数和文件目标           |
| 首次复制资料，此后各自保存                           | 支持从 Electron 迁移和回退，避免两个版本并发改写同一会话 | 旧版无法自动得到新版草稿。两个版本对同一用户文件的写入仍会冲突                 |
| 原生搜索保留 rg 回退，转换保留 Pandoc                | 兼容原查询语义、格式及离线工作流                         | 分发时需要配套资源，测试要覆盖结果顺序、取消与文件格式                         |

上述决策对应[重构范围](REQUIREMENTS.md#目标与边界)。若后续迁移某项计算，先用相同输入和结果对照验证，再决定是否替换调用路径。编辑器继续持有当前事务的唯一提交权。

## 从现象定位入口

Windows x64 新版用 Tauri 2 创建窗口，WebView2 加载和原版共用的 Vue 页面。Electron 版保留自己的主进程和 preload。Muya 在窗口内同步调用 [Rust 文本计算](#muya-的-rust-计算)，继续管理编辑事务、选区、历史和渲染。宿主的 [markdown.rs](../packages/desktop/src-tauri/src/markdown.rs) 处理文件编码、BOM 和换行，Markdown 语法的入口见[三条处理路径](#markdown-的三条处理路径)。

| 场景                           | 共享或前端入口                                                                                                                                                                    | Windows Rust 入口                                                                                                                                                                                                              |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 启动、资料迁移、多窗口         | [Windows 启动适配](../packages/desktop/src/renderer/src/host/tauri-entry.ts)                                                                                                      | [程序入口](../packages/desktop/src-tauri/src/main.rs)、[资料目录](../packages/desktop/src-tauri/src/profile.rs)、[单实例](../packages/desktop/src-tauri/src/instance.rs)、[窗口](../packages/desktop/src-tauri/src/windows.rs) |
| 标签、阅读与模式切换           | [编辑器状态](../packages/desktop/src/renderer/src/store/editor.ts)、[编辑器容器](../packages/desktop/src/renderer/src/components/editorWithTabs/index.vue)                        | [会话](../packages/desktop/src-tauri/src/session.rs)、[文档版本](../packages/desktop/src-tauri/src/documents.rs)                                                                                                               |
| 输入、跨块操作、撤销           | [Muya 接入](../packages/desktop/src/renderer/src/components/editorWithTabs/editor.vue)、[源码接入](../packages/desktop/src/renderer/src/components/editorWithTabs/sourceCode.vue) | 编辑在前端完成，检查[事务](../packages/muya/src/editor/transactions/index.ts)和[选区](../packages/muya/src/selection/types.ts)                                                                                                 |
| 文件树、多根目录、移动         | [项目状态](../packages/desktop/src/renderer/src/store/project.ts)                                                                                                                 | [根目录](../packages/desktop/src-tauri/src/projects.rs)、[移动](../packages/desktop/src-tauri/src/relocate.rs)、[监控](../packages/desktop/src-tauri/src/monitor.rs)                                                           |
| 正文查找、快速打开、工作区搜索 | [文档内查找](../packages/muya/src/search/)、[快速打开](../packages/desktop/src/renderer/src/commands/quickOpen.ts)                                                                | [查询与取消](../packages/desktop/src-tauri/src/ripgrep.rs)、[目录和正文匹配](../packages/desktop/src-tauri/src/search/native.rs)                                                                                               |
| 大纲、锚点、折叠、滚动         | [标题提取](../packages/muya/src/state/getTOC.ts)、[大纲组件](../packages/desktop/src/renderer/src/components/editorWithTabs/outline.vue)                                          | 前端[映射源码位置](../packages/desktop/src/renderer/src/util/sourceModeToc.ts)和[恢复视图](../packages/desktop/src/renderer/src/services/documentViewState.ts)，会话保留视图快照                                               |
| 图片、导出、打印               | [HTML 组装](../packages/desktop/src/renderer/src/util/exportHtml.ts)、[打印服务](../packages/desktop/src/renderer/src/services/printService.ts)                                   | [资源预览](../packages/desktop/src-tauri/src/media.rs)、[导出](../packages/desktop/src-tauri/src/export.rs)、[Pandoc](../packages/desktop/src-tauri/src/pandoc.rs)                                                             |

### 一套界面如何接入两个宿主

- **Rust 版**　[Vite 配置](../packages/desktop/tauri.vite.config.ts)复用[页面构建配置](../packages/desktop/renderer.vite.config.ts)，把入口换成 `host/tauri-entry.ts`。前端经 `desktop_boot` 取得窗口初始信息并注册事件通道，安装[共享接口](../packages/desktop/src/shared/host/bridge.ts)和快捷键，再加载原 `main.ts`。前端出现 `window.electron` 也可能是在使用这套兼容接口。
- **调用路径**　常规 `mt::` 消息从[传输适配](../packages/desktop/src/renderer/src/host/transport.ts)经 `desktop_invoke` 或 `desktop_send` 到 [Host](../packages/desktop/src-tauri/src/desktop.rs)。二进制附件另走 [files.rs](../packages/desktop/src-tauri/src/files.rs) 和 [upload.rs](../packages/desktop/src-tauri/src/upload.rs)。核对调用窗口的身份、角色和[路径授权](../packages/desktop/src-tauri/src/scope.rs)，设置窗口不能借编辑器权限读写文件。
- **Electron 对照**　[原主进程](../packages/desktop/src/main/index.ts)创建窗口，[preload](../packages/desktop/src/preload/index.ts)通过 `contextBridge` 暴露同一套接口。旧版的[启动参数](../packages/desktop/src/main/cli/index.ts)、[窗口管理](../packages/desktop/src/main/app/windowManager.ts)、[文件监控](../packages/desktop/src/main/filesystem/watcher.ts)和[搜索](../packages/desktop/src/main/ipc/ripgrep.ts)可用于定位差异。Windows 版构建仍引用原菜单模板和快捷键定义。

## 桌面接口与会话协议

消息定义见 [ipc.ts](../packages/desktop/src/shared/types/ipc.ts) 和 [applicationState.ts](../packages/desktop/src/shared/types/applicationState.ts)。下表只列会话关键路径，通道名均省略 `mt::state::` 前缀。修改接口时同时核对[前端会话](../packages/desktop/src/renderer/src/services/windowSession.ts)、[Rust 分发](../packages/desktop/src-tauri/src/desktop.rs)与 [Electron 会话](../packages/desktop/src/main/applicationState/sessionHost.ts)。

| 操作与方向                           | 主要输入与返回                                                                          | 调用方需要保证的行为                                                   |
| ------------------------------------ | --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `get-window-initialization` 前端请求 | 返回 `WindowInitialization`，包括上下文、窗口快照、正文和可选的磁盘状态                 | 页面重建或收到 `context-changed` 后使用新上下文，不能沿用旧令牌        |
| `register-untitled` 前端请求         | 传上下文令牌、标题及可选正文，返回 `registered` 或 `failed`                             | 宿主分配文档身份。失败不能把未登记的文档混入后续检查点                 |
| `checkpoint` 前端请求                | `WindowCheckpointRequest` 传入完整成员、活动文档、布局及变更正文，返回 `PersistResult`  | 成功时按回执确认版本。失败时保留编辑状态，区分拒绝请求与恢复存储不可用 |
| `save-document` 前端请求             | 参数依次为 `contextToken`、`documentId`、`saveAs`。返回 `saved`、`canceled` 或 `failed` | 成功回执携带捕获的正文、格式和元数据版本。迟到回执不得清除后续编辑     |
| `close-documents` 前端请求           | 上下文令牌和文档 ID 列表，返回 `closed`、`canceled` 或 `failed`                         | 取消或失败时保留仍在使用的文档，结束通知见 `documents-ended`           |
| `prepare-close` 宿主通知             | 下发 `contextToken` 与 `transactionId`，检查点以 `closeTransactionId` 回传              | 区分普通检查点、当前关闭事务与已取消事务，防止旧响应关闭新窗口         |

### 状态与失败语义

- `documentId` 标识本次编辑实例，文件路径只描述资源。同一路径可以出现多个编辑实例。磁盘基线用于检测外部改动，不能用文档 ID 代替。
- `sequence` 在当前 `contextToken` 内递增。[会话校验](../packages/desktop/src-tauri/src/session.rs)允许相同请求重试。旧序号或同序号不同内容返回 `stale-sequence`，旧令牌返回 `stale-context`。错误成员、重复正文更新或无效关闭事务返回 `invalid-data`。先验证整批成员与更新，再替换当前集合。
- `contentRevision` 对应文档正文，`metadataRevision` 用于判断宿主回执顺序。收到 `document-saved` 或 `document-relocated` 时，按文档检查已有版本。用[会话测试](../packages/desktop/src-tauri/tests/session.rs)覆盖迟到保存、非法成员、重载和关闭回滚。
- `storage-unavailable` 表示恢复存储不可用。此时内存中可能已有更新，不能声称已备份。手动保存与关闭各自有独立结果，详见[保存流程](#保存恢复与外部修改)。
- [传输层](../packages/desktop/src/renderer/src/host/transport.ts)区分有回执的 `invoke`、单向 `send` 和事件订阅。同步启动信息与路径比较在前端本地处理。二进制附件与快捷键映射有专门转换，验证见[传输测试](../packages/desktop/test/unit/specs/windows-transport.spec.ts)。

## 一次编辑如何进入文档

1. **正文输入**由 [Editor](../packages/muya/src/editor/index.ts) 分发给活动块。块操作通过 `EditTransactions` 应用到 `JSONState`，文本操作使用嵌入 `ot-json1` 的 `ot-text-unicode`。同帧操作可合并。需要一次撤销完成的一组同步修改使用 `muya.transact()`。
2. **正文同步**由 `editor.vue` 监听 `json-change`，读取 Markdown、光标等信息，交给 `LISTEN_FOR_CONTENT_CHANGE`。读取刚输入的内容前调用 `flushActiveEditor()`，其总线事件触发 `muya.flush()`。单独读取 `getMarkdown()` 只能看到已提交的状态。
3. **源码同步**由 `sourceCode.vue` 从 CodeMirror 读取内容和位置。`cursorActivity`、进入阅读模式前以及卸载时都会调用 `saveContent`。源码视图激活时，隐藏的 Muya 可能仍保留切换前的正文。此时导出从当前标签读取 Markdown。
4. **回到正文**时，`file-changed` 携带 `reason: 'source-handoff'`。正常回切用 `replaceContent` 将有变化的源码作为一次撤销记录，并恢复光标。跨文档加载则需切换该标签的内容和历史。详见[源码历史与阅读模式](../packages/desktop/src/renderer/src/services/documentMode.ts)。
5. **切换标签**时，`UPDATE_CURRENT_FILE` 在替换 `currentFile` 前提交旧标签编辑并捕获视图，再更新资源目录和当前文档。换序会使最后一次输入落到另一个标签。切换模式已有光标映射，恢复旧滚动位置时应保留刚映射的光标。

运行时选区可能指向文本、图片、表格，也可能为 `null`。跨文档保留选区使用 `getSelectionState()` 和 `setSelection()`。文本偏移按 UTF-16 代码单元计，图片范围左闭右开，表格内部坐标从零开始并包含表头。显示给用户的行列号从一开始。

## 保存、恢复与外部修改

[窗口会话](../packages/desktop/src/renderer/src/services/windowSession.ts)在[应用页面](../packages/desktop/src/renderer/src/pages/app.vue)启动时注册。排查丢字时分别核对编辑器状态、恢复记录和磁盘文件，这三者可能处于不同版本。

1. **提交编辑**　`FILE_SAVE` 或另存为先检查阅读与切换状态。`_save` 等待 `_flush` 完成。`_checkpoint` 提交待处理编辑、捕获视图，用 `mt::state::checkpoint` 发送上下文令牌、序号、布局、文档列表和有变化的正文。
2. **记录草稿**　Rust 的 [Session::checkpoint](../packages/desktop/src-tauri/src/session.rs) 核对请求并应用[文档更新](../packages/desktop/src-tauri/src/documents.rs)。`persist` 先写恢复记录，再写窗口元数据，最后清理失效的恢复记录。窗口重建后，旧页面的令牌不能继续使用。
3. **捕获保存版本**　[desktop.rs](../packages/desktop/src-tauri/src/desktop.rs) 校验 `mt::state::save-document` 的窗口上下文。[lifecycle.rs](../packages/desktop/src-tauri/src/lifecycle.rs) 在弹出对话框前捕获正文与格式。普通保存检查磁盘基线，写入前复核文档目标和写权限。
4. **写入并回执**　[编码](../packages/desktop/src-tauri/src/markdown.rs)后交给 [atomic_write](../packages/desktop/src-tauri/src/storage.rs) 检查冲突并替换文件。前端 `_saved` 按 `metadataRevision`、`savedMarkdown` 和 `savedFormat` 更新已保存版本。等待对话框期间的新输入仍应保留为未保存内容。
5. **关闭窗口**　宿主用 `mt::state::prepare-close` 请求前端提交最新编辑。核对关闭事务、窗口令牌、取消与回滚。窗口和草稿的归属见 [session.rs](../packages/desktop/src-tauri/src/session.rs)。显式打开文件优先于恢复原窗口，重新打开最近工作区会使用新的文档身份。

恢复存储不可用时，`_save` 对 `storage-unavailable` 有专门分支，仍可尝试手动保存。应分别检查写入结果与会话错误。首次迁移时，[profile.rs](../packages/desktop/src-tauri/src/profile.rs) 在目标旁暂存并校验副本，只在副本中读取旧浏览器选项。路径选择见[应用数据目录](user/APPLICATION_DATA_DIRECTORY.md)。

- **外部修改**　`LISTEN_FOR_FILE_CHANGE` 先比较内容。已保存标签可自动重载，有本地修改时标记 `diskConflict` 并询问用户。自动保存回调会检查该标记。文件被删除时还需检查 `diskMissing` 和本地正文。
- **阅读模式**　`SET_READ_ONLY` 协调编辑器、自动保存和宿主写入状态。即使菜单已禁用，仍要验证另存为对话框等待期间切入阅读模式后，旧请求无法继续写入。
- **原版对照**　从 [sessionHost.ts](../packages/desktop/src/main/applicationState/sessionHost.ts) 跟到[检查点](../packages/desktop/src/main/applicationState/checkpointService.ts)、[文档注册](../packages/desktop/src/main/applicationState/documentRegistry.ts)、[写入协调](../packages/desktop/src/main/filesystem/documentWrites.ts)和[关闭协调](../packages/desktop/src/main/applicationState/closeCoordinator.ts)。

## Markdown 的三条处理路径

- **打开与保存**　[MarkdownToState](../packages/muya/src/state/markdownToState.ts) 将块解析为文档状态，[StateToMarkdown](../packages/muya/src/state/stateToMarkdown.ts) 序列化。引用定义以原文段落保留，行内引擎从候选快照只读收集定义。
- **实时编辑**　[行内引擎](../packages/muya/src/inline/)解析、投影和渲染行内内容。[标题数据](../packages/muya/src/state/getTOC.ts)中的 `slug` 绑定当前块，供编辑器定位。`githubSlug` 来自标题文本，用于复制链接和导出锚点。
- **导出**　[MarkdownToHtml](../packages/muya/src/state/markdownToHtml.ts) 异步生成 HTML 和标题信息，桌面层插入 `[TOC]` 目录、处理本地链接和打印选项。[renderToStaticHTML](../packages/muya/src/state/renderToStaticHTML.ts) 是同步正文输出，保留图表代码占位。静态规范测试与实时词法测试覆盖不同路径。

### Muya 的 Rust 计算

[muya-text](../packages/muya/rust/src/lib.rs) 是工作区内的纯 Rust 库。Windows 宿主在打开、恢复和重新挂载时，随同一版正文传递可选的 `wordCount`。它不进入恢复记录或用户文件。缺少字段时沿用编辑器计算。正常编辑在窗口内处理，无须逐键向宿主请求解析。

- **块解析**　[Rust 扫描器](../packages/muya/rust/src/blocks.rs)按 UTF-16 半开区间描述段落、两类标题、分隔线、代码围栏、[缩进代码、简单引用定义和闭合的 HTML 块](../packages/muya/rust/src/blocks/isolated.rs)。[容器解析](../packages/muya/rust/src/blocks/containers.rs)覆盖常用嵌套列表与引用、任务项和带对齐及转义竖线的表格。每次调用按当前选项识别文档头、数学公式、GitHub 提示和多行引用。
- **状态构造**　前端[核对范围、间隔和子项](../packages/muya/src/state/blockSpans.ts)，再用共享构造函数生成原有的 `TState[]`。列表沿用 `splitIntoRuns` 的任务分组与编号规则，链接定义仍是原文段落。遇到无法确定的缩进、跨行定义、复杂扩展、超过 16 层的列表或引用，或索引不完整，整篇交给原有 `lexBlock`。两套解析结果不会拼成一份文档。
- **行内解析**　先识别当前块的前缀。[Rust](../packages/muya/rust/src/inline.rs)标出纯文本区间，为每串反引号计算完整及首字符被转义时的闭合位置。[代码片段读取器](../packages/muya/src/inline/parser/codeSpan.ts)按当前子范围限制配对。其余标记和优先级仍按原[行内规则](../packages/muya/src/inline/parser/lexer.ts)处理。嵌套解析前复制会重复使用的索引，保留父数组、UTF-16 范围、尾随空白和换行语义。
- **编辑与保存**　[analyzeText](../packages/muya/src/utils/text.ts)对同一份 Markdown 一次计算四项统计和原有的 64 位内容标识。标识按 UTF-16 计算，只忽略末尾 CR 和 LF。[SyntheticHistory](../packages/desktop/src/renderer/src/components/editorWithTabs/syntheticHistory.ts)据此判断撤销回已保存状态，真正的撤销操作仍由编辑器事务处理。
- **调用边界**　[构建脚本](../packages/desktop/src-tauri/scripts/muya.ts)将无外部导入的 WebAssembly 嵌入 Tauri 前端。每个窗口首次使用时实例化，Rust 管理[工作缓冲区](../packages/muya/rust/src/wasm.rs)。[适配层](../packages/muya/src/utils/rustText.ts)按 ASCII 或 UTF-16 传入原文，在分配后重新取内存视图。单次输入超过 8,388,608 个 UTF-16 单元或单种索引超过 32,768 条时，相关调用回到 TypeScript。模块加载或执行失败时本窗口停用模块，编辑和保存仍可继续。独立 Muya 和 Electron 沿用 TypeScript 路径。

## 改动如何跨层传递

**新增 IPC**　先更新[通道类型](../packages/desktop/src/shared/types/ipc.ts)或[会话通道](../packages/desktop/src/shared/types/applicationState.ts)，再核对[共享接口](../packages/desktop/src/shared/host/bridge.ts)、[全局声明](../packages/desktop/src/types/global.d.ts)、调用方和宿主分发。TypeScript 类型不会自动校验 Rust 收到的参数。检查返回值、错误和事件订阅清理。Electron 侧对照 [preload](../packages/desktop/src/preload/index.ts) 和 [IPC 注册](../packages/desktop/src/main/ipc/index.ts)，保持 [窗口配置](../packages/desktop/src/main/config.ts) 中的 `contextIsolation: true`、`sandbox: true`、`nodeIntegration: false`。

**调整偏好**　两版共用 [schema](../packages/desktop/src/shared/preferences/schema.json)、[内置偏好](../packages/desktop/static/preference.json)和[恢复默认值](../packages/desktop/src/shared/types/preferences.ts)。Windows 构建生成 `dist/tauri-ui/windows-defaults.json`，由 [settings.rs](../packages/desktop/src-tauri/src/settings.rs) 在编译时嵌入。修改默认值、主题或键位后，先重建前端再编译 Rust。对照 [Electron 偏好合并](../packages/desktop/src/main/preferences/preferenceFile.ts)，核对[设置搜索](../packages/desktop/src/renderer/src/prefComponents/registry.ts)、[分类](../packages/desktop/src/renderer/src/prefComponents/categories.ts)及本地化。桌面版和独立 Muya 的默认值可能不同。

**调整命令与快捷键**　对照[命令标识](../packages/desktop/src/common/commands/constants.ts)、[平台绑定](../packages/desktop/src/main/keyboard/)、[菜单模板](../packages/desktop/src/main/menu/templates/)和[命令中心](../packages/desktop/src/renderer/src/store/commandCenter.ts)。Windows 版还需核对[快捷键分发](../packages/desktop/src/renderer/src/host/shortcuts.ts)、[菜单状态](../packages/desktop/src/renderer/src/host/menuState.ts)和[原生菜单](../packages/desktop/src-tauri/src/chrome/menu.rs)。Muya 通过 [muyaShortcuts.ts](../packages/desktop/src/renderer/src/util/muyaShortcuts.ts) 获取提示。检查点击、键盘、菜单可用性和阅读模式，防止一次按键执行两次。
