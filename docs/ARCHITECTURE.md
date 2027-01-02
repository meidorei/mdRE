# 架构与数据流

[项目首页](../README.md) · [需求规格](REQUIREMENTS.md) · [开发指南](DEVELOPMENT.md) · [测试与验收](TESTING.md) · [项目交接](HANDOFF.md) · [myRE API](../packages/myre/README.md#api-at-a-glance)

mdRE 在一个窗口中管理多个标签。每个标签有独立的文档标识、内容、保存格式、阅读状态和视图。所见即所得与源码视图共享该文档，两套编辑器各自管理选区和历史。排查丢字、错存或撤销跳转时，先确认操作针对的文档 ID、当前模式和最后一次同步的时机。

## 模块导览

`packages/` 下有三个源码目录。[`desktop`](../packages/desktop/) 组装应用，[`myre`](../packages/myre/) 提供所见即所得编辑引擎，[`convert`](../packages/convert/) 提供原生文档转换库。[pnpm 工作区](../pnpm-workspace.yaml)还包含 myRE 示例和浏览器测试。[Windows 宿主的 Cargo 清单](../packages/desktop/src-tauri/Cargo.toml)引入两个本地 Rust 库，分别是 `myre-text` 和 `mdre-convert`。

| 模块 | 运行位置与职责 | 读代码的起点 |
| --- | --- | --- |
| 桌面界面 | 两个宿主共用 Vue 和 Pinia。窗口管理标签、当前文档、阅读模式、命令与偏好，协调 myRE 和 CodeMirror 的内容及视图交接。 | [编辑器容器](../packages/desktop/src/renderer/src/components/editorWithTabs/index.vue) · [标签状态](../packages/desktop/src/renderer/src/store/editor.ts) · [模式切换](../packages/desktop/src/renderer/src/services/documentMode.ts) |
| myRE 编辑引擎 | 在窗口内解析 Markdown、维护已提交的块树，将编辑事务同步到 DOM、选区和撤销历史。源码模式由桌面层接入 CodeMirror。 | [公开 API](../packages/myre/src/myre.ts) · [事务](../packages/myre/src/editor/transactions/index.ts) · [块树与渲染](../packages/myre/src/block/scrollPage/index.ts) |
| myRE 文本计算 | Windows 宿主原生调用 `myre-text` 统计文档字数。Tauri 构建还把同一库编译成 WASM，供窗口同步扫描块和行内文本、计算围栏宽度等。遇到不支持的语法，myRE 沿用原解析器。 | [原生调用](../packages/desktop/src-tauri/src/documents.rs) · [WASM 适配](../packages/myre/src/utils/rustText.ts) · [解析与回退](#myre-的-rust-计算) |
| 桌面接口 | 页面通过共享接口发送 `mt::` 消息。Tauri 适配器转交 Rust 命令，Electron 对照版通过 preload 转交主进程。 | [接口](../packages/desktop/src/shared/host/bridge.ts) · [Tauri 传输](../packages/desktop/src/renderer/src/host/transport.ts) · [Electron preload](../packages/desktop/src/preload/index.ts) |
| Windows 宿主 | Rust 负责窗口与路径授权、文档版本、文件读写、草稿恢复、工作区搜索和系统集成。关闭窗口或重启后需要保留的状态由宿主管理。 | [启动](../packages/desktop/src-tauri/src/main.rs) · [消息分发](../packages/desktop/src-tauri/src/desktop.rs) · [原生服务](../packages/desktop/src-tauri/src/lib.rs) |
| 文档转换 | `mdre-convert` 在宿主进程内处理 DOCX、ODT、EPUB 等格式。转换库接收内容与资源，宿主核对路径、读取附件并提交文件。 | [格式与限制](../packages/convert/README.md) · [转换库](../packages/convert/src/lib.rs) · [宿主接入](../packages/desktop/src-tauri/src/conversion.rs) |

**沿着一次输入后立即保存读代码**

1. [当前编辑器](#一次编辑如何进入文档)先提交末次编辑。正文模式调用 `myRE.flush()`，源码模式从 CodeMirror 读取当前内容。
2. [桌面层](#桌面接口与会话协议)将内容关联到当前标签和文档版本。切换标签时，先完成旧标签的同步，再替换当前文档。
3. [Windows 文件服务](#保存恢复与外部修改)核对文档、目标文件和外部变化，按编码、BOM 与换行规则写盘。这里的 [markdown.rs](../packages/desktop/src-tauri/src/markdown.rs) 处理文件格式。要改 Markdown 语法或其他格式的导出，先确认[具体处理路径](#markdown-的三条处理路径)。

按功能找文件可查[场景与入口对照](#从现象定位入口)，按需求选回归用例可查[需求与测试对照](TESTING.md#需求与测试对照)。[重构交接](HANDOFF.md)记录当前进度和未完成项。

## 系统边界与设计决策

```text
编辑窗口（myRE 正文或 CodeMirror 源码）与设置窗口
    │    └─ myRE 调用本窗口内的 Rust WebAssembly 模块（Tauri 构建）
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
| 原生搜索保留 rg 回退，转换使用进程内 Rust 库 | 保留离线工作流和已有格式入口 | 分发包含 rg，文档转换按格式检查内容、资源路径、取消和写入冲突 |

上述决策对应[重构范围](REQUIREMENTS.md#目标与边界)。若后续迁移某项计算，先用相同输入和结果对照验证，再决定是否替换调用路径。编辑器继续持有当前事务的唯一提交权。

### Windows 窗口启动

[窗口定位](../packages/desktop/src-tauri/src/windows.rs)区分首次启动和恢复。自定义标题栏首次启动时，目标内容区为 1200 × 800。按实测边框计算外框并居中，[窗口消息处理](../packages/desktop/src-tauri/src/chrome.rs)收回的顶部边框不再计入高度。原生标题栏首次启动时，1200 × 800 指外框。首次启动按物理像素向外取整。在分数缩放的屏幕上，内容区可能因此略大。恢复时沿用会话中保存的外框尺寸，再按当前工作区范围调整，避免每次启动都加减边框。修改后用[真实窗口对照](../packages/desktop/test/parity/frames.ts)检查初始坐标、实际像素、内容布局、全屏与还原。

[窗口尺寸换算](../packages/desktop/src-tauri/src/windows/pixels.rs)保留 `geometry.normalBounds` 中的整数逻辑坐标。旧记录若正好对应半个物理像素，起点按最近像素取整，宽高取较小值。在同一逻辑宽高对应多个像素值时，只有反向换算有损的窗口才额外记录 `geometry.normalPixels`。恢复前核对显示器、缩放、取整后的矩形和可用区域，条件不符就使用正常适配后的逻辑坐标。再次移动到可以无损还原的位置时移除附加字段。

编辑窗口的焦点事件更新会话中的活动窗口和激活时间。WebView2 可能在监听器安装前获得焦点，因此程序请求切换窗口后，还会在界面线程核对 Windows 当前前台窗口的句柄。只有目标编辑窗口确实位于前台时才补记激活。设置窗口不参与文档恢复。窗口事件先进入待写队列，下一次访问会话时合并，空闲时在后台写盘。[恢复逻辑](../packages/desktop/src-tauri/src/session.rs)按已保存的活动窗口标识优先选择，找不到该标识时再比较激活时间。

[构建配置](../packages/desktop/tauri.vite.config.ts)在内容安全策略之后引入样式表，并为主页面、快捷键及其静态依赖各生成一次模块预加载。Tauri 的[窗口入口](../packages/desktop/src/renderer/src/host/tauri-entry.ts)使用异步模块，加载样式时即可发起 `desktop_boot`，在安装 `window.electron` 后预取编辑会话。入口等待页面的 `load` 事件或确认加载已完成，再安装快捷键、加载主界面和还原选区。编辑器保持同步初始化。将高亮、HTML 生成和控件依赖分开打包，减少这些库获取调用位置时需要重新分析的代码量。主题样式文本、myRE 的 WASM 和 Markdown 依赖可分别编译。[设置路由](../packages/desktop/src/renderer/src/router/index.ts)按需加载页面，Windows 设置窗口等待首次路由就绪再通知宿主显示。

只有编辑窗口在执行 Vue 入口前通过原有的 `mt::state::get-window-initialization` 读取会话，避免脚本执行和首次布局阻塞宿主回执。[桥接层](../packages/desktop/src/renderer/src/host/transport.ts)只将结果交给本页第一次初始化请求。读取期间或挂载前收到任何宿主消息都丢弃早读结果，即使对应监听器尚未注册。读取失败、结果失效或再次挂载时，向宿主重新取会话和令牌。第二次启动转发文件仍须等待目标编辑器就绪，再按原流程提交待处理编辑。参见[桥接测试](../packages/desktop/test/unit/specs/windows-transport.spec.ts)和[多进程测试](../packages/desktop/test/parity/instances.ts)。

修改分包规则后，检查发布版入口的依赖关系、样式表顺序和重复请求。用[发布程序对照](../packages/desktop/test/parity/myre.ts)验证内置和动态加载的高亮语法都能工作。单独记录进程启动到可编辑、窗口内模块执行两个时间，后者不包含原生窗口创建。

### Windows 更新

[关于窗口](../packages/desktop/src/renderer/src/components/about/index.vue)和 Windows 帮助菜单通过 `mt::updates::` 通道使用[宿主更新状态](../packages/desktop/src-tauri/src/updates/mod.rs)。宿主在当前资料目录单独保存 `updates.json`，包含自动检查选择、已展示版本和暂存目录标识。只有打包版启动后台任务，约 15 秒后检查一次，此后每小时检查。调试或安全模式不调度后台任务。无公钥或缺少更新清单时，GitHub 标签仅用于手动下载提示。

签名覆盖原始 UTF-8 载荷。[发布脚本](../packages/desktop/src-tauri/scripts/publish.mjs)在 Windows 本机签名和验证，两份下载文件的大小、SHA-256、解包清单摘要与源码提交都受签名保护。[GitHub 工作流](../.github/workflows/windows-release.yml)用该提交的公钥检查草稿附件和版本，再发布为 Latest。签名私钥留在原 Windows 账户。

宿主用内置公钥校验 P-256 签名，核对仓库、架构、稳定版本、长度和 SHA-256，按固定规则构造下载地址。断点续传时检查响应的起点和完整文件长度。下载校验通过后在程序暂存目录保存签名清单 `ready.json`，由一个前台编辑器提示重启。选择“稍后”或正常退出只保留下载，下次启动重新校验。仅在用户明确要求重启安装时复核并锁住安装包，所有编辑器通过关闭事务且无活动传输后才写入 `plan.json` 并启动安装。

NSIS 仅解压，解出的[新版程序](../packages/desktop/src-tauri/src/updates/apply.rs)复核签名和包清单，等待原进程结束并检查 `mdre.exe` 独占访问。只对旧清单中改过的两份内置帮助文档允许先备份并校验副本，再用核验过的新版替换。其他待替换文件发生本地修改时中止。替换失败时反向还原，保留未恢复的备份。只有安装标记和登记目录同时匹配时才刷新卸载信息。更新助手在暂存目录写入 `apply.log`，下次启动时宿主将结果汇入当前资料目录的 `updates.log`，清理对应安装包、清单和计划。

## 从现象定位入口

| 场景                           | 共享或前端入口                                                                                                                                                                    | Windows Rust 入口                                                                                                                                                                                                              |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 启动、资料迁移、多窗口         | [Windows 启动适配](../packages/desktop/src/renderer/src/host/tauri-entry.ts)                                                                                                      | [程序入口](../packages/desktop/src-tauri/src/main.rs)、[资料目录](../packages/desktop/src-tauri/src/profile.rs)、[单实例](../packages/desktop/src-tauri/src/instance.rs)、[窗口](../packages/desktop/src-tauri/src/windows.rs) |
| 标签、阅读与模式切换           | [编辑器状态](../packages/desktop/src/renderer/src/store/editor.ts)、[编辑器容器](../packages/desktop/src/renderer/src/components/editorWithTabs/index.vue)                        | [会话](../packages/desktop/src-tauri/src/session.rs)、[文档版本](../packages/desktop/src-tauri/src/documents.rs)                                                                                                               |
| 输入、跨块操作、撤销           | [myRE 接入](../packages/desktop/src/renderer/src/components/editorWithTabs/editor.vue)、[源码接入](../packages/desktop/src/renderer/src/components/editorWithTabs/sourceCode.vue) | 编辑在前端完成，检查[事务](../packages/myre/src/editor/transactions/index.ts)和[选区](../packages/myre/src/selection/types.ts)                                                                                                 |
| 保存、关闭、草稿与冲突         | [提交当前编辑](../packages/desktop/src/renderer/src/store/editor.ts)、[标签快照](../packages/desktop/src/renderer/src/store/checkpoint.ts) | [保存和关闭](../packages/desktop/src-tauri/src/lifecycle.rs)、[检查点](../packages/desktop/src-tauri/src/checkpoint.rs)、[文件写入](../packages/desktop/src-tauri/src/storage.rs) |
| 命令、菜单与快捷键             | [命令中心](../packages/desktop/src/renderer/src/store/commandCenter.ts)、[菜单状态](../packages/desktop/src/renderer/src/host/menuState.ts)、[Windows 键盘事件](../packages/desktop/src/renderer/src/host/shortcuts.ts) | [系统键盘布局](../packages/desktop/src-tauri/src/input.rs)、[快捷键配置](../packages/desktop/src-tauri/src/settings.rs) |
| 偏好设置与更新                 | [偏好状态](../packages/desktop/src/renderer/src/store/preferences.ts)、[设置控件](../packages/desktop/src/renderer/src/prefComponents/)、[关于窗口](../packages/desktop/src/renderer/src/components/about/index.vue) | [配置读写](../packages/desktop/src-tauri/src/settings.rs)、[更新检查](../packages/desktop/src-tauri/src/updates/mod.rs)、[安装与回退流程](#windows-更新) |
| 文件树、多根目录、移动         | [项目状态](../packages/desktop/src/renderer/src/store/project.ts)                                                                                                                 | [根目录](../packages/desktop/src-tauri/src/projects.rs)、[移动](../packages/desktop/src-tauri/src/relocate.rs)、[监控](../packages/desktop/src-tauri/src/monitor.rs)                                                           |
| 正文查找、快速打开、工作区搜索 | [文档内查找](../packages/myre/src/search/)、[快速打开](../packages/desktop/src/renderer/src/commands/quickOpen.ts)                                                                | [查询与取消](../packages/desktop/src-tauri/src/ripgrep.rs)、[目录和正文匹配](../packages/desktop/src-tauri/src/search/native.rs)                                                                                               |
| 大纲、锚点、折叠、滚动         | [标题提取](../packages/myre/src/state/getTOC.ts)、[大纲组件](../packages/desktop/src/renderer/src/components/editorWithTabs/outline.vue)                                          | 前端[映射源码位置](../packages/desktop/src/renderer/src/util/sourceModeToc.ts)和[恢复视图](../packages/desktop/src/renderer/src/services/documentViewState.ts)，会话保留视图快照                                               |
| 图片、导出、打印               | [HTML 组装](../packages/desktop/src/renderer/src/util/exportHtml.ts)、[打印服务](../packages/desktop/src/renderer/src/services/printService.ts)                                   | [资源预览](../packages/desktop/src-tauri/src/media.rs)、[导出](../packages/desktop/src-tauri/src/export.rs)、[转换宿主](../packages/desktop/src-tauri/src/conversion.rs)、[转换库](../packages/convert/README.md)                                                             |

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

1. **正文输入**由 [Editor](../packages/myre/src/editor/index.ts) 分发给活动块。块操作通过 `EditTransactions` 应用到 `JSONState`，文本操作使用嵌入 `ot-json1` 的 `ot-text-unicode`。同帧操作可合并。需要一次撤销完成的一组同步修改使用 `myRE.transact()`。
2. **正文同步**由 `editor.vue` 监听 `json-change`，读取 Markdown、光标等信息，交给 `LISTEN_FOR_CONTENT_CHANGE`。读取刚输入的内容前调用 `flushActiveEditor()`，其总线事件触发 `myRE.flush()`。单独读取 `getMarkdown()` 只能看到已提交的状态。
3. **源码同步**由 `sourceCode.vue` 从 CodeMirror 读取内容和位置。`cursorActivity`、进入阅读模式前以及卸载时都会调用 `saveContent`。源码视图激活时，隐藏的 myRE 可能仍保留切换前的正文。此时导出从当前标签读取 Markdown。同一轮正文未变时，移动光标可复用文本、字数和标题行索引。`beforeChange` 立即使快照失效，模式交接和保存仍读取当前内容。在挂载时先恢复源码历史和原始末尾换行，再应用交接的选区。切换标签前读取 CodeMirror 已经移动的滚动位置，尚未派发的滚动事件不会把光标和视口分别留在两端。
4. **回到正文**时，`file-changed` 携带 `reason: 'source-handoff'`。正常回切用 `replaceContent` 将有变化的源码作为一次撤销记录，并恢复光标。跨文档加载则需切换该标签的内容和历史。详见[源码历史与阅读模式](../packages/desktop/src/renderer/src/services/documentMode.ts)。[局部重绘](../packages/myre/src/editor/paragraphReplacement.ts)在事务提交后逐块核对 DOM。只有一个普通段落变化、节点和顺序一致且没有引用候选时，允许保留其他纯文本段落和未改变的简单 ATX 标题。只复用未折叠、未激活且标记和控件完整的标题，保留其目录标识。其他情况仍整篇重建。整篇替换、撤销和重做都会让旧的异步粘贴、拖放、段落菜单和图片回调失效。[粘贴](../packages/myre/src/clipboard/index.ts)等待读取或处理文本时，还需复核选区端点和目标内容，避免覆盖后来选中的文字。
5. **切换标签**时，`UPDATE_CURRENT_FILE` 在替换 `currentFile` 前提交旧标签编辑并捕获视图，再更新资源目录和当前文档。换序会使最后一次输入落到另一个标签。切换模式已有光标映射，恢复旧滚动位置时应保留刚映射的光标。

myRE 会把空串、单个换行和连续空行解析成同一个空段落。桌面层在载入和切换模式时核对序列化结果与[末尾换行规则](../packages/desktop/src/renderer/src/util/markdown.ts)。有差异时，以 [`getHistoryPosition()`](../packages/myre/src/history/index.ts) 返回的对象为弱键保留原文。撤销或重做回到该位置时，还要核对文档 ID、规则和完整的序列化文本。身份随内存中的标签历史移交，不写入磁盘。源码仅增删空行、块树相同时，`recordEquivalent` 仍可记录一步，未修改的往返不占用撤销步数。CodeMirror 的单个 LF 是实际输入，myRE 空段落补出的 LF 则按正文规则处理。

外部文件重载会先更新标签的换行规则。替换正文前，编辑器按新规则重新核对旧历史位置的原文。替换后再记录新位置，避免首次撤销沿用新文件的末尾换行。该机制只记录正文，保存时仍按当前文档的编码和换行类型写盘。

[多段粘贴](../packages/myre/src/clipboard/paste.ts)在同一事务内替换选区，先把原段后缀接到末段，保留接缝处的 UTF-16 偏移。对同一父块下连续的普通段落，[事务队列](../packages/myre/src/editor/transactions/index.ts)按下标写入一份 JSON1 操作，再逐段挂载。这样每段渲染都能看到整组引用定义。挂载用 `ChangeSource.Api` 避免重复入队，历史仍记录用户的整次粘贴。其他块沿用各自的创建和插入逻辑。

Windows 版的 [`JSONState.preview()`](../packages/myre/src/state/index.ts) 通过[适配层](../packages/myre/src/state/transactionPreview.ts)选择 Rust 计算。顶层连续普通段落达到 32 个操作分支时，按[同级区间](../packages/myre/rust/src/transaction.rs)批量处理，首个分支可以是起点段落的文本编辑。移动、同一组 `children` 下至少 32 个分支的编辑使用[树形操作](../packages/myre/rust/src/transaction/tree.rs)。列表 `meta.loose` 修正随编辑一起处理。小批量列表粘贴的最后一次预览和普通按键仍用 JSON1。

同一个数字路径在取出和放入时可以对应不同的块。窗口只传入受影响的分支、父子关系和移动编号。Rust 从原文定位删除和取出，从结果定位插入和放入，用移动编号关联两侧，返回同级半开区间和编辑目标。适配层只复制插入值和被改动的路径，未改动的子树可以随移动复用。列表松紧仍由[编辑规则](../packages/myre/src/editor/transactions/listLooseness.ts)决定，修正和原操作一起提交。遇到未支持的字段、无效位置、旧模块或中断，放弃整个候选状态，从原快照执行完整 JSON1 操作。候选状态不发事件，`EditTransactions` 负责规则和回滚，`JSONState.apply()` 仍是唯一提交入口。

通过[段落手柄](../packages/myre/src/ui/paragraphFrontButton/index.ts)换位时，将一次移动记录成 JSON1 的 `p` 和 `d`。仅在拖动时给浮层设置 `will-change: transform`，减少移动阴影时的重绘。[选区映射](../packages/myre/src/selection/move.ts)保留文本 UTF-16 偏移、图片范围与表格行列。窗口负责 DOM 和焦点。[增量渲染](../packages/myre/src/editor/index.ts)在回放移动时从完整快照挂载目标子树一次，避免再次执行其中的嵌套编辑。连续插入和反向删除时，[双向链表](../packages/myre/src/block/base/linkedList/linkedList.ts)保留能确定下标的相邻节点，避免反复从文档两端查找。

[文本历史](../packages/myre/src/history/inverse.ts)对路径不变的单个文本块尝试 Rust 逆操作。传输上限为 128 个 UTF-16 单元，含原文、每段操作的三个头字段和字面量。跳过与按长度删除按 Unicode 码点计数，撤销插回被删原文。全部替换时，[查找](../packages/myre/src/search/index.ts)在一次查询内复用正则表达式，逐项收集匹配。事务队列直接追加下标严格递增的顶层文本操作，重复编辑同一段、乱序或夹杂结构编辑时使用 JSON1 合并。32 至 32,768 个独立短段落可以一次传给 Rust 的 `text_batch` 做预览或求逆，每段沿用单段上限。任一段超限或被拒就整组回退。

[同级段落操作](../packages/myre/src/state/paragraphBatch.ts)达到 32 个分支时，Rust 的 `invert_siblings` 计算逆向插删区间，可同时映射原有选区的两个端点。支持同一父块下有序的插入、删除和替换，可带起点段落的短文本修改及一处祖先列表松紧修正。窗口从原快照和操作中取出段落值，按 JSON1 的键顺序组成逆操作。[选区投影](../packages/myre/src/selection/batch.ts)供无显式落点的增量 API 操作使用，更新图片和表格路径，清除已删除的目标。文本仍跟随浏览器选区，显式落点和历史快照优先。

两类逆操作遇到未支持的结构、旧模块或调用中断时，从提交前的根执行 `invertWithDoc`。两条路径均只读提交前的根，撤销和重做无需复制整篇文档。历史分组、保存点和回放由 TypeScript 管理。回放在写入版本前失败则恢复原栈，提交后监听器抛错时保留已生效的历史位置。

回放有序且互相独立的顶层段落文本操作时，[编辑树](../packages/myre/src/editor/index.ts)从已提交的快照读取最终文字，避免对同一段再次应用 Unicode 操作。无论快照由 WASM 还是 JSON1 生成，都要重新判断行内语法。更新期间若没有输入法合成，且新旧两侧都是无高亮的纯文本，[渲染器](../packages/myre/src/inline/renderer/text.ts)可以复用结构完整的文本节点。内容相同时保留原光标所在节点。

多段粘贴到列表项时，最外层事务同时记录粘贴前的选区和粘贴后的落点。[列表规则](../packages/myre/src/editor/transactions/listLooseness.ts)在同一候选快照中复用相邻操作共有的祖先检查。列表间距确定后、发出 `json-change` 前恢复落点，避免按旧间距额外布局。已有松散列表无需修正时也要恢复落点。嵌套命令保留即时设选区的行为，后续编辑或取消事务会清除待恢复的落点。

撤销、重做和跨段替换都可能移除引用定义。提交时从[操作涉及的旧块](../packages/myre/src/editor/transactions/previousDefinitionLabels.ts)取出原标签，用新文档刷新关联的链接和图片。`[文档][ref]: 说明` 里的冒号属于正文。[刷新逻辑](../packages/myre/src/block/scrollPage/index.ts)只对段首的定义标记做特殊处理。定义的地址或标题里也可能有方括号，刷新时跳过定义本身，防止递归。连续插入和历史回放都合并[折叠可见性检查](../packages/myre/src/block/folding.ts)，在恢复选区前完成。见[多段粘贴回归](TESTING.md#多段粘贴)。

[ScrollPage](../packages/myre/src/block/scrollPage/index.ts) 整篇重建时，[清空旧块](../packages/myre/src/block/base/parent.ts)按快照逐个执行移除钩子。浏览器可能继续持有编辑过的段落，旧块脱离父节点后要清掉 `prev` 和 `next`，以免连带保留数千个相邻块。钩子抛错时同样只清理已脱离的块。普通编辑移除单块时仍沿用原有的相邻块访问方式。见[卸载回归](../packages/myre/src/block/scrollPage/__tests__/documentRebuild.spec.ts)。

WebView2 正文没有自定义 CSS、整篇挂载至少 1,024 个顶层块时，[段落分组](../packages/myre/src/block/scrollPage/paragraphGroups.ts)将连续普通段落每 96 段放进一个布局容器。短于 16 段的尾组直接挂载，达到 2,048 个顶层块时门槛降为 8 段。连续向同一段前插入时，在分组边界优先追加到左组，满 192 段后另起一组，避免反复移动刚插入的段落。所有段落仍在同一可编辑区域，标题、列表和表格仍是根节点的直接子项。分组不进入文档树、路径和历史。变成标题时按位置拆组，启用自定义样式时展开分组并恢复选区。组合输入期间移动 DOM 节点可能中断合成，须等提交或取消后再展开。源码回切只接受引擎创建且结构完好的容器。

[跨段合成](../packages/myre/src/editor/crossBlockComposition.ts)将浏览器的临时输入点放在选区起点。提交前保留原文，确认文档和输入块仍有效后，在一次事务中替换原选区。取消时恢复选区，整篇重绘、替换或进入只读模式时终止未完成的跨段合成。可打印按键在支持 `beforeinput` 的浏览器中等到实际收到文本再替换。[跨段粘贴](../packages/myre/src/clipboard/paste.ts)先读取图片或转换 HTML，再核对原选区、两端文字及选区覆盖的顶层块。事务候选树复用未改动的块，因此能识别文字不变的任务勾选，也允许无关顶层段落的修改。删除和插入共用一次事务，空转换回滚，旧文档的异步结果直接丢弃。

正文变更时，[编辑器状态](../packages/desktop/src/renderer/src/store/editor.ts)按位置比较标题层级、纯文本、HTML、锚点及 GitHub 锚点。只要其中一项或标题顺序、数量变化，就重建大纲。首次加载与切换标签仍直接建立快照。修改 [myRE 的标题字段](../packages/myre/src/state/getTOC.ts)时同步检查[大纲更新用例](../packages/desktop/test/unit/specs/editor-store-anchor.spec.ts)。固定大纲会影响正文宽度，挂载时立刻按容器限制恢复宽度。后续缩放时，[大纲组件](../packages/desktop/src/renderer/src/components/editorWithTabs/outline.vue)监听容器外框，横向滚动条的显隐不会反过来触发宽度调整。

[源码视图](../packages/desktop/src/renderer/src/components/editorWithTabs/sourceCode.vue)在会话恢复前应用初始字体。最多 1,500 行时保留整篇自然高度。更长的文本由 [sourceViewport](../packages/desktop/src/renderer/src/codeMirror/sourceViewport.ts) 让 CodeMirror 只渲染可见行及前后各 30 行，外层 `.source-code` 继续提供滚动条。编辑、粘贴和撤销在 CodeMirror 执行布局前切换策略，避免短文档粘入数千行时先绘制整篇。宽度变化或长文档视口高度改变时刷新行高，暂停观察到下一帧以免重复触发。[缩放回归](../packages/desktop/test/e2e/outline-layout-regressions.spec.ts)同时核对大纲宽度、源码行号、当前标题和浏览器的尺寸通知错误。

长源码的后台高亮沿用 CodeMirror 的分批处理，每批时间预算为 6 毫秒，间隔 10 毫秒。代码按行检查时间，单个长行可超出预算。删减或撤销回短文档时恢复该实例最初的 `workTime` 和 `workDelay`。退出源码模式先保存正文、光标和历史。视图脱离 DOM 后，调用旧实例的 `scrollTo(null, 0)` 让它重新计算空视口，已排队的高亮任务随即停止扫描。已重新挂载的视图不做处理。见[跨围栏、视口与撤销回归](../packages/desktop/test/e2e/source-viewport.spec.ts)。

屏幕外的折行高度是估算值。长文档用 `sourceScrollAnchor` 记录可见行号和相对行首的像素偏移，仍保留 `sourceScrollTopPx`。大纲跳转先记下目标行。平滑滚动未结束时若发生重排，浏览器可能不再派发 `scrollend`。滚动结束和重排两处都按实际行高校正目标位置，第一次校正后清除目标。[滚轮、指针按下、键盘操作或光标已离开目标行](../packages/desktop/test/unit/specs/source-viewport.spec.ts)会取消这次校正，保留用户当前的位置。恢复时仅对内容摘要相同的文档使用有效行号，旧会话或无效位置仍用原像素值。参见[源码滚动测试](../packages/desktop/test/e2e/source-viewport.spec.ts)和[重启回归](../packages/desktop/test/e2e/startup-review-regressions.spec.ts)。

运行时选区可能指向文本、图片、表格，也可能为 `null`。跨文档保留选区使用 `getSelectionState()` 和 `setSelection()`。文本偏移按 UTF-16 代码单元计，图片范围左闭右开，表格内部坐标从零开始并包含表头。显示给用户的行列号从一开始。

### Windows 编辑区绘制

[WebView2 入口](../packages/desktop/src/renderer/src/host/tauri-entry.ts)只给编辑窗口添加 `data-webview2`。[编辑器](../packages/desktop/src/renderer/src/components/editorWithTabs/editor.vue)沿用标签容器的主题底色，让浏览器能单独绘制正文滚动区域。为保持文字抗锯齿、半透明圆角和浮层阴影，仅在 `window.devicePixelRatio` 精确等于 1，且没有浮层、源码或媒体查看器时使用这条规则。浏览器的 CSS 分辨率查询可能匹配非常接近 1 的像素比，因此窗口大小或分辨率变化时还要检查实际数值。包含列表、代码、插入或删除标记、非表格图形、行内图片、脚注标记、搜索高亮或模拟选区时，编辑区沿用原来的透明背景。[绘制条件](../packages/desktop/src/renderer/src/components/editorWithTabs/scrollLayer.ts)记录一个需要原背景的元素。普通编辑只检查新增节点和类名变化。已记录的元素被移除或出现多处变化时，再查编辑区。[桌面入口](../packages/desktop/src/renderer/src/components/editorWithTabs/editor.vue)调用 `setContent` 或 `replaceContent` 同步重建文档时，暂停这个监听器，避免给每个删除和插入的块创建通知。最外层调用结束后，即使渲染抛错，也会按实际内容重新检查并恢复监听。组件已卸载时不再恢复。浮层状态取自 myRE 的 `shownFloat`，同时显示多个工具时，以集合为空为恢复条件。Graphite、Material Dark 和 Ulysses 的滚动条轨道有透明叠色，因此继续使用原背景。

[渲染构建](../packages/desktop/renderer.vite.config.ts)只在处理 Element Plus 总样式表时收窄数字输入框、图标和上传操作的选择器。沿用组件的尺寸类、样式表中声明的图标类和预览按钮类，保留原声明、权重与顺序。避免编辑器切换模式或增删段落时让浏览器对全文逐个检查控件样式。

正文顶层的 `figure.mu-table` 使用 `contain: layout`，保留完整布局和溢出区域。打印或加载用户自定义样式时，上述两条优化都停用。原有表格绘制分组保留。[绘制对照](../packages/desktop/test/parity/tablePaint.ts)按 100% 和 150% 两档缩放分别关闭本轮规则、再关闭原有分组，检查坐标、选区、实际像素比和 PNG 尺寸与内容。

## 保存、恢复与外部修改

[视图状态](../packages/desktop/src/shared/types/files.ts)用 `renderedSelection` 保存正文选区，用 `sourceSelection` 保存源码选区。恢复旧会话时，[Rust 宿主](../packages/desktop/src-tauri/src/documents.rs)和 [Electron 对照版](../packages/desktop/src/main/applicationState/codec.ts)都能读取旧字段 `muyaSelection`。两个字段同时出现时以 `renderedSelection` 为准，包括显式清空的 `null`。再次保存时只写新字段。

[窗口会话](../packages/desktop/src/renderer/src/services/windowSession.ts)在[应用页面](../packages/desktop/src/renderer/src/pages/app.vue)启动时注册。排查丢字时分别核对编辑器状态、恢复记录和磁盘文件，这三者可能处于不同版本。

1. **提交编辑**　`FILE_SAVE` 或另存为先检查阅读与切换状态。`_save` 等待 `_flush` 完成。`_checkpoint` 提交待处理编辑、捕获视图，用 `mt::state::checkpoint` 发送上下文令牌、序号、布局、文档列表和有变化的正文。
2. **记录草稿**　Rust 的 [Session::checkpoint](../packages/desktop/src-tauri/src/session.rs) 核对请求并应用[文档更新](../packages/desktop/src-tauri/src/documents.rs)。`persist` 先写恢复记录，再写窗口元数据，最后清理失效的恢复记录。窗口重建后，旧页面的令牌不能继续使用。[窗口会话](../packages/desktop/src/renderer/src/services/windowSession.ts)按标签监听正文和保存格式，标签集合变化时才更新订阅。视图摘要按已挂载的编辑器和完全相同的 Markdown 复用，失败后允许重算。草稿回执仍需匹配文档对象和版本。更改编码、换行或文末空行会立即将标签固定并标为未保存。关闭过程中也监听这些变化，防止最终检查点之后的修改被遗漏。宿主等待关闭时，页面暂缓定时检查点，避免仅含光标位置的请求占用草稿写入队列。编辑会取消关闭并恢复调度，未关闭的窗口补发暂缓的状态。主动保存、最终检查点仍直接执行。
3. **捕获保存版本**　[desktop.rs](../packages/desktop/src-tauri/src/desktop.rs) 校验 `mt::state::save-document` 的窗口上下文。[lifecycle.rs](../packages/desktop/src-tauri/src/lifecycle.rs) 在弹出对话框前捕获正文与格式。普通保存检查磁盘基线，写入前复核文档目标和写权限。收到外部更新时，[编辑器](../packages/desktop/src/renderer/src/store/editor.ts)先提交当前标签的待处理输入，再比较正文和保存格式。只有 BOM 或行尾格式改变且本地没有改动时，直接更新格式并保留编辑器与历史。存在未保存改动时由用户决定是否重新加载。 `acceptedDiskSha256` 只将本次接受的磁盘版本传给宿主。检查点成功后清除已传送的摘要，失败则留待重试。回执等待期间新接受的不同版本要留给下一次检查点。保存成功、删除或新冲突也会使旧确认失效。
4. **写入并回执**　[编码](../packages/desktop/src-tauri/src/markdown.rs)后交给 [atomic_write](../packages/desktop/src-tauri/src/storage.rs) 检查冲突并替换文件。前端 `_saved` 按 `metadataRevision`、`savedMarkdown` 和 `savedFormat` 更新已保存版本。等待对话框期间的新输入仍应保留为未保存内容。
5. **关闭窗口**　宿主用 `mt::state::prepare-close` 请求前端提交最新编辑。核对关闭事务、窗口令牌、取消与回滚。窗口和草稿的归属见 [session.rs](../packages/desktop/src-tauri/src/session.rs)。显式打开文件优先于恢复原窗口，重新打开最近工作区会使用新的文档身份。

Windows 端只在传输时压缩较大的检查点。[传输层](../packages/desktop/src/renderer/src/host/transport.ts)在变更正文合计达到 65,536 个 UTF-16 单元时尝试 gzip。完整请求的 UTF-8 JSON 超过 8 MiB、压缩不可用或体积没有减小时走原 JSON 通道。异步压缩失败时发送压缩前的快照，避免混入后续编辑。[Rust 接收端](../packages/desktop/src-tauri/src/checkpoint.rs)限制输入及解压结果大小，检查尾部和 JSON，再把请求交给同一窗口的检查点处理函数。宿主已接到请求后，前端不会以另一种编码重发。磁盘上的草稿格式保持不变。

主动保存或另存为成功时，Tauri 适配层在返回结果前向当前窗口分发一次 `mt::state::document-saved`，使用回执的独立副本。原生关闭流程仍由宿主发送该事件。失败、取消和冲突均不得触发成功通知。回归用例见[传输测试](../packages/desktop/test/unit/specs/windows-transport.spec.ts)。

恢复存储不可用时，`_save` 对 `storage-unavailable` 有专门分支，仍可尝试手动保存。应分别检查写入结果与会话错误。首次迁移时，[profile.rs](../packages/desktop/src-tauri/src/profile.rs) 在目标旁暂存并校验副本，只在副本中读取旧浏览器选项。路径选择见[应用数据目录](user/APPLICATION_DATA_DIRECTORY.md)。

- **外部修改**　`LISTEN_FOR_FILE_CHANGE` 先比较内容。已保存标签可自动重载，有本地修改时标记 `diskConflict` 并询问用户。自动保存回调会检查该标记。文件被删除时还需检查 `diskMissing` 和本地正文。
- **阅读模式**　`SET_READ_ONLY` 协调编辑器、自动保存和宿主写入状态。即使菜单已禁用，仍要验证另存为对话框等待期间切入阅读模式后，旧请求无法继续写入。
- **原版对照**　从 [sessionHost.ts](../packages/desktop/src/main/applicationState/sessionHost.ts) 跟到[检查点](../packages/desktop/src/main/applicationState/checkpointService.ts)、[文档注册](../packages/desktop/src/main/applicationState/documentRegistry.ts)、[写入协调](../packages/desktop/src/main/filesystem/documentWrites.ts)和[关闭协调](../packages/desktop/src/main/applicationState/closeCoordinator.ts)。

## Markdown 的三条处理路径

- **打开与保存**　[MarkdownToState](../packages/myre/src/state/markdownToState.ts) 将块解析为文档状态，[StateToMarkdown](../packages/myre/src/state/stateToMarkdown.ts) 序列化。引用定义以原文段落保留，行内引擎从候选快照只读收集定义。
- **实时编辑**　[行内引擎](../packages/myre/src/inline/)解析、投影和渲染行内内容。[标题数据](../packages/myre/src/state/getTOC.ts)中的 `slug` 绑定当前块，供编辑器定位。`githubSlug` 来自标题文本，用于复制链接和导出锚点。
- **导出**　[MarkdownToHtml](../packages/myre/src/state/markdownToHtml.ts) 异步生成 HTML 和标题信息，桌面层插入 `[TOC]` 目录、处理本地链接和打印选项。[renderToStaticHTML](../packages/myre/src/state/renderToStaticHTML.ts) 是同步正文输出，保留图表代码占位。静态规范测试与实时词法测试覆盖不同路径。

### Windows 文档转换

[文件菜单](../packages/desktop/src/renderer/src/host/applicationMenu.ts)在提交当前编辑后沿用原有格式清单和导出消息。[宿主](../packages/desktop/src-tauri/src/export.rs)检查窗口角色和文件路径，确认目标后才读取图片。转换由进程内的 [mdre-convert](../packages/convert/README.md) 完成。HTML、PDF 和打印仍走原有渲染流程。

`mt::cmd-import-file` 不带参数时读取定稿，唯一支持的可选参数是 `review`。后者仅打开宿主的 DOCX、ODT 文件选择器，渲染层不能传路径。拖入文档仍采用普通导入。两种入口都生成未保存的草稿。保留修订的草稿包含可能已经删除的原文，另存和恢复时按正文处理。

转换库通过受限的 HTML 标记保留 Markdown 不能直接表达的合并单元格、分节、段落版式和修订。字体、颜色、浮动图表和组合图形分别解析成[受限的值和坐标](../packages/convert/README.md#审阅与排版)。导出时按目标格式生成样式和图形，避免照搬原始 XML。题注、脚注和书签按文档顺序建立关联。Word 批注及回复使用重新分配的包内标识符，审阅草稿保留它们的关系和解决状态。CJK 强调、高亮、多行引用、行内差异通过可选偏好字段随最新正文传递。行内差异只表达视觉样式。嵌套的增删按层处理，公式内部修订以原文和定稿两种完整表达式保存。[LaTeX 宏展开](../packages/convert/README.md#latex-宏)受参数、深度、调用次数和输出长度限制。页眉页脚只解释当前页和总页数，其他域只读取结果文字。文档包内的链接不能用于访问宿主文件或加载外部子文档。

<a id="muya-的-rust-计算"></a>

### myRE 的 Rust 计算

[myre-text](../packages/myre/rust/src/lib.rs) 是工作区内的纯 Rust 库。Windows 宿主在打开、恢复和重新挂载时，随同一版正文传递可选的 `wordCount`。它不进入恢复记录或用户文件。缺少字段时沿用编辑器计算。正常编辑在窗口内处理，无须逐键向宿主请求解析。

- **块解析**　[Rust 扫描器](../packages/myre/rust/src/blocks.rs)按 UTF-16 半开区间描述段落、两类标题、分隔线、代码围栏、[缩进代码、简单引用定义和闭合的 HTML 块](../packages/myre/rust/src/blocks/isolated.rs)。[容器解析](../packages/myre/rust/src/blocks/containers.rs)覆盖常用嵌套列表、任务项、按标记宽度缩进的续行和带对齐及转义竖线的表格。每次按当前选项识别文档头、数学公式、GitHub 提示、多行引用和脚注。
- **段首行内标记**　以 `&` 开头的文本按原文分块，实体解码留给行内解析器。由空行或文档边界隔开的单行尖括号地址，只有在能排除 HTML 标签及属性时才作为普通段落。网址、邮箱、转义和链接目标仍按[行内规则](../packages/myre/src/inline/parser/brackets.ts)处理。
- **引用定义**　由空行或文档边界隔开的单行 `[标签]` 保持为原文段落。连续定义按行保留，允许标签内的普通空格、`+` 和 `.`，限制为 999 个 UTF-16 单元。简单路径含 `.`、`/` 或 `#`。独立的跨行定义用 `MULTILINE_REFERENCE` 保留完整目标和标题，允许下一行的尖括号路径、路径内的空格及多行引号标题。遇到转义、未闭合或续行不明时放弃整份索引。[窗口端](../packages/myre/src/state/blockSpans.ts)复核范围和形状，交给[引用收集器](../packages/myre/src/inline/referenceDefinitions.ts)按文档顺序取首个定义。标签匹配沿用[空白和大小写折叠](../packages/myre/src/inline/referenceLabel.ts)，不改写原文。
- **回退诊断**　`block_spans_with_options` 仍返回 `Option`，WASM 的 `parse_blocks` 失败时仍返回零。只有[语法对照](../packages/myre/test/rust/blockCoverage.spec.ts)请求诊断时读取可选的 `block_fallback`，记录第一个未确认的块边界类别。未调用解析器、超出输入上限或运行时不可用时不沿用上一次的原因。
- **列表边界**　[列表扫描器](../packages/myre/rust/src/blocks/containers.rs)和[窗口端校验](../packages/myre/src/state/containerSpans.ts)分别核对原文位置和显示列。列表缩进中的 Tab 按四列制表位计算，子项标记后的间距从父项正文列重新计起。索引仍按原文 UTF-16 计数。空标记独占一个范围，下一行恰好对齐正文列时可提供首段。子项前的空行使父列表变松，同级项之间的空行只归对应层。顶层同级标记在零至三格内可以换列，每项按实际起始列、标记宽度和间距重新计算正文列。在外层引用列表的引文续行中，核实 `> ` 前缀后按原文列计算缩进 Tab。若写回添加了列表项缩进，重开时先扣除这段缩进。末行同类标记前仍有至少四个空格、且能确定它属于首段续行时，保留这部分空格和字面标记。无法确定缩进归属时整篇回退。
- **不等宽表格**　头行与分隔行必须同宽，两侧边框可独立省略。短行补空单元格，长行只显示表头定义的列数。[表格状态](../packages/myre/src/state/containerState.ts)在 `table.row.syntax.trailingCells` 保存超出的原文，[写回](../packages/myre/src/state/stateToMarkdown.ts)时接在最后一个可见列的分隔符后。连续反斜杠的奇偶性决定竖线是否分列。删除表头时，将新表头的额外原文并入最后一格，同一事务移除隐藏字段，避免分隔行失配。
- **列表项内分段**　已有正文的列表项遇到空行后，若下一段普通文本恰好对齐该项的正文列，Rust 用 `ITEM_PARAGRAPH` 记录新段首行，后面的软换行仍用续行范围。子列表结束后也可按正文列回到父项。只有接收空行的那层列表变松。窗口端核对空行、引用前缀和缩进，按原顺序还原段落和子列表。空标记后隔行起段或缩进有歧义时，交给完整解析器。
- **代码围栏**　闭合标记与起始标记使用同一种字符，长度至少相同，末尾允许普通空格。顶层闭合行最多缩进三格。列表项内的闭合标记须对齐正文列。[窗口端](../packages/myre/src/state/leafState.ts)复核标记和长度，保留起始标记的字符与宽度。范围内可能提前闭合、夹有其他字符或缩进不明时改用完整解析器。见[围栏边界用例](../packages/myre/test/rust/fenceBlocks.spec.ts)。
- **列表项内围栏**　项首围栏沿用普通项的原文范围，段后或围栏后的代码另用 `ITEM_FENCE`。每个范围含起止标记。代码内空行不影响列表松紧，围栏之后对齐的正文即使没有空行也另起段落。[还原时](../packages/myre/src/state/containerSpans.ts)逐行去掉外层引用标记和列表正文列的缩进，保留代码自身的空格和空行，按当前修剪选项调用 `buildCodeState`。复选框后直接接围栏、标记后的 Tab 影响项首围栏、信息串有歧义或缺少有效闭合标记时，整篇交给完整解析器。见[边界与写回](../packages/myre/test/rust/listItemBlocks.spec.ts)。
- **列表项内 ATX 标题**　项首标题同样沿用普通项的范围，后续标题使用 `ITEM_HEADING`。范围含行首和可选的行尾井号。窗口端重验标题级别与正文列，再调用 `buildHeadingState`。标题和围栏后的正文即使没有空行也另起段落。项内标题保留在所属列表项下，[大纲](../packages/myre/src/__tests__/getTOC.spec.ts)只收录文档顶层标题。复选框后直接写标题、归属不清的缩进及含 Tab 的标题交回完整解析器。
- **列表项内引用**　列表项可以直接以引用开头，也可以在普通段落之后引用一段文字。[扫描器](../packages/myre/rust/src/blocks/containers.rs)区分空项、正文和引用。`- > 原文` 的首行仍用 `QUOTED_ITEM`，对齐正文列的后续引文逐行用 `ITEM_QUOTE` 保留 `> ` 标记。[窗口端](../packages/myre/src/state/containerSpans.ts)核对外层前缀、缩进、空行和原文范围，把连续引文还原为同一引用中的一个段落。引文后若有空行，且下一行是对齐该项正文列的普通文字，就用 `ITEM_PARAGRAPH` 在同一列表项中另起一段。引文前后的空行只影响所在列表。如果列表本身还在引文中，内层引文的最后一行可省略标记，解码时核对 `LAZY_ITEM_QUOTE` 与原文间隔。其他缺少标记的续行、引用中的其他块或无法确定归属的后续内容仍交给完整解析器。见[边界测试](../packages/myre/test/rust/blockBoundaries.spec.ts)。
- **相邻块**　有内容的项目符号和字面量 `1.`、`1)` 在标记后有空格时可中断普通段落。顶层 ATX 标题、连续相同字符组成的分隔线和不同列表标记可以结束当前列表。独占一行的简单 HTML 注释保留原文，支持分隔同标记列表的 `<!-- -->`。Tab 出现在正文或引用中、空标记后有连续空行、短横线可能是 Setext 下划线或缩进可能表示代码时，整篇交回完整解析器。
- **长文档**　[块词法分析](../packages/myre/src/utils/marked/lexBlock.ts)在同一段输入的连续后缀之间复用数学、脚注和多行引用的下一个候选位置。嵌套输入独立计算。myRE 单独解析行内内容，所以这里仅保留 Marked 合并相邻文本所需的最后两个排队条目。HTML 导出和剪贴板仍用完整队列。[文档树转换](../packages/myre/src/state/markdownToState.ts)从数组末端逐个取出块，避免反复移动剩余元素，也避免把整篇内容当作一次调用的参数。
- **超长单块**　WASM 的单次输入上限为 8,388,608 个 UTF-16 单元。更长的输入交给完整解析器。若当前输入的前 65,536 个单元没有连续两个换行，[长块处理](../packages/myre/src/utils/marked/extensions/longBlocks.ts)逐行检查 Setext 标题和段落的中断条件，避免 Marked 18 的重复正则耗尽调用栈。中断条件取自当前语法，保留 GFM 表格、列表和分隔线的优先级。正文、剪贴板和 HTML 导出共用这条路径。
- **续行与嵌套**　任务复选框不增加续行的缩进宽度。顶层列表或单段引用缺少前缀的续行只有在边界明确时才进入 Rust。[引用解析](../packages/myre/rust/src/blocks/containers/quotes.rs)逐行去掉引用前缀，仍以原文坐标记录内层标题、段落和列表。显式引用行中的 ATX 标题可紧邻正文或位于末尾。非空项目符号、从字面量 `1.` 或 `1)` 开始的列表可中断正文。提示标记后的显式空引用行保留在 `blankLineAfterMarker`，允许后续列表独立起始。[脚注解析](../packages/myre/rust/src/blocks/footnotes.rs)分别记录定义、标识符和段落，区分相邻定义与缩进四格的后续段落。含嵌套块的脚注仍走完整解析。
- **状态构造**　前端[核对范围、间隔和子项](../packages/myre/src/state/blockSpans.ts)，再用共享构造函数生成原有的 `TState[]`。列表沿用 `splitIntoRuns` 的任务分组与编号规则，简单链接定义可以带相对路径、成对的单引号或双引号标题，仍以原文段落保存。行首表情短码保留在段落中，显示内容由行内解析器决定。类似 `:---:` 的表格对齐行不按短码处理。遇到无法确定的缩进、跨行定义、复杂扩展、超过 16 层的列表或引用，或索引不完整，整篇交给原有 `lexBlock`。两套解析结果不会拼成一份文档。
- **列表中的分隔线**　紧凑列表内，段落下的连续短横线可能组成 Setext 标题，也可能是独立分隔线。[写回时](../packages/myre/src/state/blockBoundary.ts)仅对这类边界按列表项模式试读。若词法结果是原段落和分隔线，保持两者相邻，防止首次保存改变列表松紧度。见[组合对照](TESTING.md#列表分隔线与两次写回)。
- **完整解析与往返**　[引用解析器](../packages/myre/src/utils/marked/extensions/multilineBlockquote.ts)在嵌套解析后恢复外层状态，关闭围栏引用扩展时保留字面量 `>>>` 的行内队列。[扩展列表](../packages/myre/src/utils/marked/extensions/fancyLists.ts)按内容列识别引用内的列表续行。[序列化](../packages/myre/src/state/stateToMarkdown.ts)按当前容器、相邻块和列表松紧度处理缩进与空行，避免脚注、表格、标题和代码被上一个块吸收。列表项以子列表开头且还有后续内容时，先确定父项的正文列。如果合并两行会改变父项缩进或形成分隔线，则将标记分行写入。提示块中的列表如果依赖下一行的短横线才会被识别，导出时保留两行的相邻关系和有效缩进。引用列表最后一行省略 `> ` 时，按原内容列重建结构缩进，保留文字本身的 Tab。即使用户选择 Tab 缩进，[脚注](../packages/myre/src/utils/marked/extensions/footnote.ts)的续行前缀仍要求四个空格，因此仅在脚注内按空格生成列表缩进。编辑与复制都传入当前的文档头选项。对照时同时检查第一遍文档树、导出后重开的文档树和再次导出的 Markdown。
- **行内解析**　先识别当前块的前缀。[Rust](../packages/myre/rust/src/inline.rs)标出纯文本区间，为每串反引号计算完整及首字符被转义时的闭合位置。[代码片段读取器](../packages/myre/src/inline/parser/codeSpan.ts)按当前子范围限制配对。其余标记和优先级仍按原[行内规则](../packages/myre/src/inline/parser/lexer.ts)处理。嵌套解析前复制会重复使用的索引，保留父数组、UTF-16 范围、尾随空白和换行语义。 分词器确认整段为单一普通文本、没有高亮或特殊换行时，用 `textContent` 创建同样的行内容器。初次构建缓存只在当前文档构建期间使用。
- **导出**　[Markdown 写入器](../packages/myre/src/state/stateToMarkdown.ts)对仅含普通段落、ATX 标题、分隔线和 HTML 块的顶层序列直接拼接原文，混合文档沿用原有块间隔规则。代码块正文可能包含闭合标记时，[Rust](../packages/myre/rust/src/fence.rs)扫描去除两端空白后仅含同种标记的行。围栏长度取原始长度、3 和最长冲突行长度加 1 的最大值。模块不可用时沿用原算法。
- **列表写回**　按相邻列表从后向前计算需要额外宽度的标记，保留缩进不足的续行中的字面 Tab，避免前一项吸收后面的同级标记。首行合并可能把 `[x]` 变成任务或丢失 Unicode 空白时，标记单独成行。子列表与父标记共享首行时，同组相邻列表保持对齐。经过正文后再按缩进偏好写入。独立的 Unicode 空白段不并入空列表项。缩进代码的末尾空白行可兼作松散列表的分隔行。[文档树转换](../packages/myre/src/state/markdownToState.ts)从紧随列表的空白标记中还原末行代码在首个换行前被裁掉的空格。
- **选区与重绘**　[Selection](../packages/myre/src/selection/index.ts)对只需要端点的查询保留 UTF-16 偏移和有效性检查。需要完整事件时仍计算坐标。[行内格式更新](../packages/myre/src/block/base/format.ts)按实际标记字符决定是否检查公式、代码和表情，引用定义仍按当前事务候选状态解析。
- **编辑与保存**　[analyzeText](../packages/myre/src/utils/text.ts)对同一份 Markdown 一次计算四项统计和原有的 64 位内容标识。标识按 UTF-16 计算，只忽略末尾 CR 和 LF。[SyntheticHistory](../packages/desktop/src/renderer/src/components/editorWithTabs/syntheticHistory.ts)据此判断撤销回已保存状态，真正的撤销操作仍由编辑器事务处理。 [传入 WASM](../packages/myre/src/utils/rustText.ts) 时，长文本中完整的 ASCII 分段可以批量复制，其余逐个保留原 UTF-16 代码单元。临时字节区位于尚未写入的缓冲区尾部，调用 Rust 前用原文覆盖。
- **调用边界**　[构建脚本](../packages/desktop/src-tauri/scripts/myre.ts)将无外部导入的 WebAssembly 嵌入 Tauri 前端。每个窗口首次使用时实例化，Rust 管理[工作缓冲区](../packages/myre/rust/src/wasm.rs)。[适配层](../packages/myre/src/utils/rustText.ts)按 ASCII 或 UTF-16 传入原文，在分配后重新取内存视图。单次输入超过 8,388,608 个 UTF-16 单元或单种索引超过 32,768 条时，相关调用回到 TypeScript。模块加载或执行失败时本窗口停用模块，编辑和保存仍可继续。独立 myRE 和 Electron 沿用 TypeScript 路径。

## 改动如何跨层传递

**快速打开**　[命令面板](../packages/desktop/src/renderer/src/components/commandPalette/index.vue)管理输入框、选中项和当前搜索请求。[快速打开命令](../packages/desktop/src/renderer/src/commands/quickOpen.ts)立即筛选最近文件和已开标签，允许直接打开。仅当有可用工作区且输入非空时，停输 100 毫秒后才搜索目录。补齐结果时去重并按路径保留选中项。工作区查询由[搜索适配器](../packages/desktop/src/renderer/src/node/ripgrepSearcher.ts)按 `searchId` 区分，Windows 端[核对路径、发送匹配项并处理取消](../packages/desktop/src-tauri/src/ripgrep.rs)。换词使旧请求失效。按 Enter 时，若输入框内容已经改变，先发起新查询。按 Esc 关闭时解除面板与请求的关联，由命令取消等待或搜索。见[换词与重开验证](TESTING.md#快速打开的结果归属)。

**新增 IPC**　先更新[通道类型](../packages/desktop/src/shared/types/ipc.ts)或[会话通道](../packages/desktop/src/shared/types/applicationState.ts)，再核对[共享接口](../packages/desktop/src/shared/host/bridge.ts)、[全局声明](../packages/desktop/src/types/global.d.ts)、调用方和宿主分发。TypeScript 类型不会自动校验 Rust 收到的参数。检查返回值、错误和事件订阅清理。Electron 侧对照 [preload](../packages/desktop/src/preload/index.ts) 和 [IPC 注册](../packages/desktop/src/main/ipc/index.ts)，保持 [窗口配置](../packages/desktop/src/main/config.ts) 中的 `contextIsolation: true`、`sandbox: true`、`nodeIntegration: false`。

**调整偏好**　两版共用 [schema](../packages/desktop/src/shared/preferences/schema.json)、[内置偏好](../packages/desktop/static/preference.json)和[恢复默认值](../packages/desktop/src/shared/types/preferences.ts)。Windows 构建生成 `dist/tauri-ui/windows-defaults.json`，由 [settings.rs](../packages/desktop/src-tauri/src/settings.rs) 在编译时嵌入。修改默认值、主题或键位后，先重建前端再编译 Rust。对照 [Electron 偏好合并](../packages/desktop/src/main/preferences/preferenceFile.ts)，核对[设置搜索](../packages/desktop/src/renderer/src/prefComponents/registry.ts)、[分类](../packages/desktop/src/renderer/src/prefComponents/categories.ts)及本地化。桌面版和独立 myRE 的默认值可能不同。

**调整命令与快捷键**　对照[命令标识](../packages/desktop/src/common/commands/constants.ts)、[平台绑定](../packages/desktop/src/main/keyboard/)、[菜单模板](../packages/desktop/src/main/menu/templates/)和[命令中心](../packages/desktop/src/renderer/src/store/commandCenter.ts)。Windows 版还需核对[快捷键分发](../packages/desktop/src/renderer/src/host/shortcuts.ts)、[菜单状态](../packages/desktop/src/renderer/src/host/menuState.ts)和[原生菜单](../packages/desktop/src-tauri/src/chrome/menu.rs)。myRE 通过 [myreShortcuts.ts](../packages/desktop/src/renderer/src/util/myreShortcuts.ts) 获取提示。检查点击、键盘、菜单可用性和阅读模式，防止一次按键执行两次。
