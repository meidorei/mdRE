# AGENTS.md

## 项目目标

mdRE 是一款简洁、稳定的桌面 Markdown 编辑器。以 Typora 的写作流程为参考，优先完善单栏所见即所得、就地编辑和键盘操作。主题、图标和界面布局沿用项目自己的设计语言。

产品取舍依次考虑文档完整性、编辑连贯性、Markdown 兼容性和界面打磨。以下方向用于判断当前任务的实现和验收范围。

| 方向 | 开发要求 |
| --- | --- |
| 实时编辑 | 在正文中直接输入和编辑。标题、列表、引用、任务项、表格、代码块等就地呈现。需要时显示当前编辑上下文的语法，尽量保持选区、光标和滚动稳定。 |
| 源码与所见即所得 | 两种模式编辑同一份 Markdown。切换前同步待提交的修改，并尽量恢复对应的光标和视口。关注撤销、重做、未保存状态及保存后重新打开的结果。 |
| 键盘与输入 | 优先保证常用写作操作可用键盘完成。复用已有命令和快捷键配置，保持菜单提示和实际行为一致。检查中文输入法组合、选区替换、跨块导航和撤销边界。 |
| Markdown 与文件 | 沿用 CommonMark、GFM 和现有扩展设置。修改解析或序列化时检查往返后的文档语义。处理打开、保存、另存为、重命名和外部修改时，保护未保存内容、文件编码和相对资源路径。 |
| 导航与阅读 | 完善现有文件树、标签页、大纲、查找、专注模式和打字机模式。使用已有主题变量和本地化机制，检查浅色与深色主题、焦点可见性和窄窗口。 |

## 代码位置与职责

仓库使用 pnpm workspace。根 `package.json` 声明 Node.js ≥ 22.12.0 和 `pnpm@10.33.4`。桌面端使用 Electron、electron-vite、Vue 3、Pinia 和 TypeScript。以各包的 `package.json` 和配置文件为准。

| 位置 | 职责 |
| --- | --- |
| `packages/desktop/src/main/` | Electron 主进程。负责文件 I/O、原生对话框、窗口、菜单和平台级快捷键。 |
| `packages/desktop/src/preload/index.ts` | 通过 `contextBridge` 向渲染进程公开有类型的 API。 |
| `packages/desktop/src/renderer/src/` | Vue 界面、Pinia 状态和桌面编辑集成。`components/editorWithTabs/editor.vue` 接入 Muya，`sourceCode.vue` 接入 CodeMirror，`store/editor.ts` 协调文档、标签页和编辑模式。 |
| `packages/desktop/src/shared/types/` | 跨进程类型及 `ipc.ts` 中的 IPC 契约。渲染进程全局 API 类型位于 `packages/desktop/src/types/global.d.ts`。 |
| `packages/muya/` | `@muyajs/core` 编辑引擎。负责 Markdown 解析与序列化、文档结构、编辑事务、选区、历史和正文渲染。公开入口为 `src/index.ts`。进入该目录先读 [Muya 开发约定](packages/muya/AGENTS.md)。 |
| `docs/user/` | mdRE 使用说明和桌面端离线帮助。 |
| `archive/marktext/` | 上游站点源码、历史文档和宣传资料归档。 |

- 把通用编辑规则放在 Muya，把标签页、菜单、偏好设置和操作系统集成放在桌面层。变更前先检查两个编辑模式是否已有共用的命令、状态或同步机制。
- 通过 Muya 现有事务和公开 API 修改文档。保存和切换文档前使用现有同步入口提交待处理的编辑，遵守 Muya 的 `flush()` 契约。选区、历史和保存状态跟随编辑事务更新。
- 保持渲染进程的 `contextIsolation: true`、`sandbox: true` 和 `nodeIntegration: false`。系统操作经有类型的 preload API 和 IPC 交给主进程。新增 IPC 通道沿用 `mt::` 命名约定，并同步更新契约与调用方。
- UI 优先复用桌面主题变量、已有组件和 `packages/desktop/static/locales/` 下的语言资源。正文排版遵循 Muya 的主题接口。
- 桌面路径别名为 `@` 对应 renderer、`common` 对应 `src/common`、`@shared` 对应 `src/shared`。`@muyajs/core` 通过 workspace 依赖解析，桌面类型检查先生成 Muya 声明。

## 修改约定

- 默认用简体中文沟通。代码标识符、命令和报错保留原文。
- 修改前阅读相关实现、配置和测试。有 Git 元数据时先检查工作区改动。保留已有工作，聚焦当前需求，并保持文件编码与换行风格。
- 先写清具体场景、预期交互和验收标准。涉及解析、保存、文件迁移、偏好设置或快捷键默认值时，检查现有文档和用户配置的兼容性。
- 桌面代码遵循 TypeScript strict、两空格缩进、单引号、无行尾分号。Muya 使用自己的格式和 lint 规则。
- 条件表达式仅用于判断。把更新状态、发出事件和执行命令放在分支中。操作处理函数返回 `void` 或 `Promise<void>`，适用条件单独判断。外部 API 的执行结果先赋值再检查。
- 仅为需要说明的约束、原因或边界写注释。若检出 `.github/COMMENTING-GUIDELINES.md`，遵循其中的说明。
- 优先复用已有工具和依赖。安装、升级、卸载、依赖下载、工具或模型部署、创建环境及持久系统配置变更需要单独确认。确认前先说明版本、用途、来源、命令、完整落盘位置、可配置目录、权限、影响和撤销方法，等用户明确同意后再执行。核对已有工具版本和路径可直接进行。
- 提交、推送、部署和发布按用户授权执行。验证截图和录屏留在仓库外。

## 开发与验证

下列命令从仓库根目录运行，使用已经准备好的依赖。按改动范围选用检查。

| 用途 | 命令 |
| --- | --- |
| 启动桌面开发 | `pnpm run dev` |
| 桌面单元测试 | `pnpm run test:unit` |
| 桌面端到端测试 | `pnpm run test:e2e` |
| 桌面相关 lint 和类型检查 | `pnpm run lint`、`pnpm run typecheck` |
| 桌面构建验证 | `pnpm run build:unpack` |
| Muya 单元测试和 Markdown 规范测试 | `pnpm --filter @muyajs/core test`、`pnpm --filter @muyajs/core test:spec` |
| Muya 浏览器测试 | `pnpm --filter muya-e2e e2e:chromium` |

- 桌面单测和 E2E 分别位于 `packages/desktop/test/unit/` 和 `packages/desktop/test/e2e/`。单文件检查参考下方命令，路径相对桌面包。
- 编辑改动从用户实际入口验证。按需覆盖键入或粘贴、删除、撤销重做、切换模式或标签页、保存后重新打开。涉及 IME 的改动补做真实输入法验证。遇到高风险回归且现有用例无法覆盖时，补充最小用例。
- 平台相关改动在可用环境中验证，并检查 Windows、macOS、Linux 的快捷键、路径和原生窗口分支。交付时说明实际执行的检查、覆盖的平台和待验证项。
- 渲染进程支持热更新，重载窗口会重新执行 preload。主进程改动需要重启开发进程。桌面构建输出位于 `packages/desktop/out/`，打包输出位于 `dist/mdre/`。
- `build:unpack` 会先压缩语言资源。`build:win`、`build:mac` 和 `build:linux` 会压缩语言资源并重建原生模块。首次安装或恢复依赖前检查 `scripts/postinstall.ts`，该脚本会处理 Electron 下载、补丁、原生模块、语言资源和 Muya 声明。

```bash
pnpm -C packages/desktop exec vitest run test/unit/specs/source-mode-dirty.spec.ts
pnpm -C packages/desktop exec playwright test test/e2e/source-mode-flush.spec.ts
```

## 项目内参考

- [快速入门](docs/user/README.md)与 [Markdown 语法](docs/user/MARKDOWN_SYNTAX.md)
- 上游历史文档涵盖[桌面架构](archive/marktext/packages/website/content/docs/dev/ARCHITECTURE.md)、[编辑器接口](archive/marktext/packages/website/content/docs/dev/INTERFACE.md)、[IPC 约定](archive/marktext/packages/website/content/docs/dev/IPC.md)和[调试指南](archive/marktext/packages/website/content/docs/dev/DEBUGGING.md)。构建和验证命令以当前工作区为准。
