# mdRE 开发约定

mdRE 是单栏所见即所得的桌面 Markdown 编辑器。参考 Typora 的写作流程，沿用自己的视觉设计。取舍顺序为文档完整性、编辑连贯性、Markdown 兼容性、界面打磨。默认用简体中文沟通。

本分支继续 [Windows x64 的 Rust 重构](docs/HANDOFF.md)。接手先看交接和 `git status --short --branch --untracked-files=all`。按改动查阅[需求规格](docs/REQUIREMENTS.md)、[架构与接口](docs/ARCHITECTURE.md)和[需求与测试对照](docs/TESTING.md#需求与测试对照)。保留原有功能、页面、布局与交互，沿用 Vue、myRE 和 CodeMirror。Electron 保留作对照，`pnpm dev` 与 `pnpm build` 仍启动或构建 Electron。

## 修改边界

- 改动前检查工作区、相关实现与测试，保护已有修改。先明确用户场景、预期交互和验收条件。解析、文件迁移、偏好及快捷键默认值变更要兼容已有文档和配置。
- 通用编辑行为放在 `packages/myre/`。涉及引擎时遵循 [myRE 约定](packages/myre/AGENTS.md)，通过公开 API 和事务更新内容、历史与选区。桌面层负责标签、菜单、偏好、快捷键和系统集成。
- 两个模式编辑同一文档。先找共享命令与同步入口，保存、切换模式或文档前按 `flush()` 契约提交待处理编辑。保护未保存状态、光标、视口、编码和相对资源路径，避免外部修改覆盖本地内容。
- Windows 宿主在 `packages/desktop/src-tauri/`。共用 `src/shared/host/bridge.ts` 和 `mt::` 契约，经 `src/renderer/src/host/` 对接 Rust。核对窗口角色、路径授权、会话令牌和版本。迁移保持旧资料只读，新资料独立。测试用仓库外的专用资料目录与文档副本。
- Electron 渲染进程保持 `contextIsolation: true`、`sandbox: true`、`nodeIntegration: false`。文件、窗口与系统操作通过有类型的 preload API 和 IPC 交给主进程。新增通道沿用 `mt::`，同步契约、类型和调用方。
- 桌面使用 Vue 3、Pinia、严格 TypeScript、两空格、单引号、无行尾分号。将状态更新、事件与命令执行和条件判断分开，操作处理函数返回 `void` 或 `Promise<void>`。纯查询沿用邻近写法。myRE 自行 lint。
- 复用主题变量、组件和本地化资源，正文排版使用 myRE 主题接口。检查键盘路径、菜单提示与实际快捷键一致性。

## 入口

桌面路径相对 `packages/desktop/`。Rust 入口在 `src-tauri/src/main.rs`，通道分发在 `src-tauri/src/desktop.rs`。Electron 主进程位于 `src/main/`，桥接在 `src/preload/index.ts`。IPC 契约与全局声明见 `src/shared/types/ipc.ts`、`src/types/global.d.ts`。`src/renderer/src/` 下的 `components/editorWithTabs/editor.vue` 接入 myRE，`sourceCode.vue` 接入 CodeMirror，`store/editor.ts` 协调模式及标签。文案见 `static/locales/`。用户说明见[离线帮助](docs/user/README.md)与[语法](docs/user/MARKDOWN_SYNTAX.md)。`archive/marktext/` 只作历史参考。

## 按改动验证

根目录以 [package.json](package.json) 与工作区配置为准。复用已有 Node.js ≥22.12 与 pnpm。安装、升级、卸载、依赖下载、工具或模型部署、创建环境及持久系统配置变更前，先说明版本、用途、来源、命令、绝对路径、可选位置、权限、影响和撤销方法，等明确批准。安装或恢复前检查 [postinstall](scripts/postinstall.ts) 的 Electron 下载、补丁、原生模块重建、语言资源与声明生成。未经授权不提交、推送、部署或发布。

| 涉及范围    | 选择相关命令和场景                                                                                                                                       |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rust 宿主   | 按 [Windows 构建与验证](packages/desktop/src-tauri/README.md)准备前端，用已有隔离工具运行 fmt、离线锁定测试和 Clippy。用 `test/parity/` 检查相关真实入口 |
| 桌面逻辑    | `pnpm test:unit`，`pnpm lint`，`pnpm typecheck`（先生成 myRE 声明）                                                                                      |
| 编辑与存储  | `pnpm test:e2e`。从真实入口覆盖本次涉及的输入、粘贴、跨块选区、撤销重做、切换模式或标签、保存重开。IME 变化补做真实输入法验证                            |
| 解析和引擎  | 按 myRE 约定检查 CommonMark、GFM、启用的扩展及往返语义。高风险缺口补最小回归用例                                                                         |
| UI 与跨平台 | Rust 版重建前端及宿主后检查主题、窄窗口、焦点、路径和快捷键。Electron 对照用 `pnpm dev`，主进程变更重启，preload 需重载窗口                              |
| 打包        | Rust 用 `pnpm run build:tauri`。Electron 的 `pnpm build:unpack` 会先压缩语言资源，平台构建还会重建原生模块，先核实工具和影响                             |

单文件命令在 `pnpm -C packages/desktop exec` 后接 `vitest run` 或 `playwright test` 及包内测试路径。截图、录屏保存在仓库外。报告实际运行的检查、平台与未验证风险。
