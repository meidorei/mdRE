# 开发指南

[项目首页](../README.md) · [需求规格](REQUIREMENTS.md) · [架构与数据流](ARCHITECTURE.md) · [测试与验收](TESTING.md) · [项目交接](HANDOFF.md) · [Rust 构建与测试](../packages/desktop/src-tauri/README.md) · [开发约定](../AGENTS.md)

命令默认从仓库根目录运行。要复现已有问题，先记下操作系统、输入方式、编辑模式和出问题的最小文档，再选对应的测试。涉及 Muya 时同时阅读[引擎约定](../packages/muya/AGENTS.md)。

## 环境与依赖

[根清单](../package.json)要求 Node.js ≥ 22.12.0、pnpm ≥ 10，指定 `pnpm@10.33.4`。[工作区](../pnpm-workspace.yaml)包含 `mdre`、`@muyajs/core`、`muya-examples`、`muya-e2e` 四个包。依赖版本由各包清单和 [pnpm-lock.yaml](../pnpm-lock.yaml) 共同确定。

先只读检查仓库和工具。下面的命令适用于 PowerShell。

```powershell
git status --short --branch
git ls-files --others --exclude-standard -- packages/desktop packages/muya
git log -1 --oneline
Get-Command node, pnpm -All | Select-Object Name, Source
node --version
Get-Content -Raw package.json
Test-Path packages/desktop/src-tauri/Cargo.lock
Test-Path temp/tauri-tools/rust/bin/cargo.exe
Test-Path temp/tauri-tools/rust/lib/rustlib/wasm32-unknown-unknown/lib
Test-Path temp/tauri-tools/mingw64/bin/gcc.exe
Test-Path temp/tauri-tools/downloads/hunspell/dictionaries/sources.json
Test-Path packages/desktop/node_modules/electron/path.txt
Test-Path packages/muya/lib/types/index.d.ts
```

- 核实 `pnpm` 实际指向的程序及其版本。若命中会按 `packageManager` 下载工具的代理，先检查本地已有版本，避免在探查时触发下载。
- 新版依赖由 [Cargo.toml](../packages/desktop/src-tauri/Cargo.toml) 和 [Cargo.lock](../packages/desktop/src-tauri/Cargo.lock) 约束。仓库默认查找 `temp/tauri-tools/` 中的隔离工具和缓存。`temp/`、`dist/` 及构建输出不随 Git 检出。先核实[工具与资源清单](../packages/desktop/src-tauri/README.md#构建)，仅找到 Cargo 还不能生成完整分发包。
- 核对 `packages/desktop/node_modules/electron/path.txt` 指向的程序是否存在于同包的 `dist/` 下。只有依赖目录或 `path.txt` 还不足以确认 Electron 可启动。原生模块也要匹配平台、架构和 Electron ABI。
- 复用已就绪的工作区。需要安装、下载、重建环境或变更系统配置时，按[项目约定](../AGENTS.md)先说明方案、完整路径、影响和撤销方法，获得明确同意。首次准备依赖的入口是 `pnpm install --frozen-lockfile`。若锁文件与清单不匹配，先排查差异。

### 安装会做什么

安装前检查 [工作区构建许可与覆盖版本](../pnpm-workspace.yaml)、[项目配置](../.npmrc) 和 [postinstall](../scripts/postinstall.ts)。根安装还配置了 `prepare: husky`。是否实际启用了提交钩子，应检查当前检出的钩子与 Git 配置。

1. 若缺少可选依赖 `native-keymap` 的源码，脚本可能再次调用包管理器补齐源码。
2. 检查 Electron，必要时移除不完整的分发目录并重新下载、解压。直接下载失败时脚本会尝试镜像。
3. 在桌面包应用 [patch-package 补丁](../packages/desktop/patches/) 并强制重建 Electron 原生模块。
4. 校验并压缩语言资源，生成 Muya 类型声明。

安装可能访问网络、包管理器存储和平台缓存。浏览器测试依赖的浏览器组件单独核实。日常改文档无需重跑安装脚本。

## 运行与构建

### Windows x64 Rust 版

修改 [Muya Rust 源码](../packages/muya/rust/src/)后需要重建 **Tauri 前端与宿主**。Vite 会调用已备好的项目内 `rustc` 编译 `wasm32-unknown-unknown`，再把模块嵌入前端。缺少此目标时构建会警告并沿用 TypeScript。核实新计算已启用时，按[离线检查](../packages/desktop/src-tauri/README.md#离线检查)运行原生和 WebAssembly 对照测试，再用[发布程序验证](../packages/desktop/src-tauri/README.md#发布程序验证)确认真实窗口的调用。

在依赖和工具已就绪的工作区，以下 PowerShell 示例从共享页面构建前端，离线编译 Rust，将程序和配套资源放进 `dist/mdRE-Tauri-win-x64/`。构建成功后用临时目录下的新路径试运行。先确认临时目录在仓库外且可用于测试。使用自建样本，避免试写真实文档。

```powershell
node packages/desktop/src-tauri/scripts/windows.mjs --no-installer --no-zip
if ($LASTEXITCODE -ne 0) { throw 'Rust 构建失败' }
$profileDir = Join-Path ([IO.Path]::GetTempPath()) ('mdre-check-' + [guid]::NewGuid())
& .\dist\mdRE-Tauri-win-x64\mdre.exe --user-data-dir $profileDir
```

复测恢复时继续传同一个 `$profileDir`，要从全新资料开始时再换目录。测试目录可能含草稿和 WebView2 数据。真实迁移见[应用数据目录](user/APPLICATION_DATA_DIRECTORY.md#从-electron-版迁移到-rust-版)。

| 操作           | 入口和结果                                                                                                                                                                                                     |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 只更新前端     | `pnpm -C packages/desktop run build:tauri-ui` 写入 `packages/desktop/dist/tauri-ui/`，其中 `windows-defaults.json` 也供 Rust 编译使用。已有 exe 仍包含旧前端                                                   |
| 只改桌面宿主   | `node packages/desktop/src-tauri/scripts/windows.mjs --no-ui --no-installer --no-zip` 复用已确认匹配的前端。修改 `packages/muya/rust/` 时须去掉 `--no-ui`，将新 WebAssembly 嵌入前端                           |
| 生成完整分发包 | `pnpm run build:tauri` 调用[打包脚本](../packages/desktop/src-tauri/scripts/windows.mjs)。`dist/` 下生成 `mdRE-Tauri-<版本>-win-x64-portable.zip` 和 `mdRE-Tauri-<版本>-win-x64-setup.exe`，同名旧产物会被替换 |

Windows Tauri 版使用 [mdre-convert](../packages/convert/README.md)，构建和打包无需 Pandoc。若旧运行目录仍有 `resources/pandoc/`，请先将旧版本移到别处，保留里面的用户资料。不要把 `dist/mdre/` 当成新版的临时目录清空。改了前端、菜单、键位或偏好默认值时，重新执行包含前端的构建。测试专用的 `TAURI_CONFIG` 不可用于发布。

### Electron 对照版与共享工具

| 命令                                      | 行为与输出                                                                                                          |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `pnpm run dev`                            | 启动 electron-vite 开发服务，使用 `mdre-dev` 数据目录。渲染进程支持热更新，preload 修改后重载窗口，主进程修改后重启 |
| `pnpm run minify-locales`                 | 校验 14 份源语言文件的键和源码引用，写入 `packages/desktop/static/locales/*.min.json`                               |
| `pnpm run build`                          | 执行 `electron-vite build`，生成桌面编译产物。该脚本没有语言压缩步骤                                                |
| `pnpm run build:unpack`                   | 先压缩语言资源，再编译到 `packages/desktop/out/{main,preload,renderer}/`，可供预览和桌面 E2E 使用                   |
| `pnpm run start`                          | 使用 `electron-vite preview` 运行已有桌面编译产物。关注实际使用的[应用数据目录](user/APPLICATION_DATA_DIRECTORY.md) |
| `pnpm -C packages/muya/examples dev:demo` | 运行[独立浏览器示例](../packages/muya/examples/README.md)，从工作区读取引擎源码                                     |

启动时传入文件或目录、`--read-only`、`--user-data-dir` 和二次启动行为应在相应宿主的编译产物或发行版验证。[Electron 开发启动分支](../packages/desktop/src/main/cli/index.ts)会用 `mdre-dev` 参数替换传入的参数。使用测试文档和独立的数据目录复现保存、恢复与迁移问题。

## 按改动验证

从[需求与测试对照](TESTING.md#需求与测试对照)选择受影响的用例。修改共享前端时同时检查两个宿主，保留迁移前的程序作为固定对照。记录[实际验证范围](TESTING.md#记录一次验证)，包括无法运行的用例和原因。

根 `test` 和 `test:unit` 都走桌面 [Vitest 配置](../packages/desktop/vitest.config.ts)。根 `check` 仅串行执行 `lint` 和 `typecheck`。Rust 和 Muya 的检查分别在各自包中运行。

| 范围            | 入口                                                                                                     | 检查重点                                                                                                                                                                                             |
| --------------- | -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 桌面逻辑        | `pnpm run test:unit`                                                                                     | [单测](../packages/desktop/test/unit/specs/)使用 jsdom，按场景检查状态、文件和 IPC 契约                                                                                                              |
| 桌面静态检查    | `pnpm run lint`、`pnpm run typecheck`                                                                    | ESLint 使用缓存。类型检查先构建 Muya 声明，再运行 `vue-tsc --noEmit`                                                                                                                                 |
| Rust 逻辑       | [离线检查](../packages/desktop/src-tauri/README.md#离线检查)                                             | 先生成普通前端，再跑宿主和转换库的格式、测试及 Clippy。完整词典检查和旧版 Pandoc 对照需显式启用                                                                                                    |
| Rust 真实程序   | [专项脚本](../packages/desktop/test/parity/)                                                             | 传入独立测试目录和新版程序的绝对路径。命令与可用参数见[发布程序验证](../packages/desktop/src-tauri/README.md#发布程序验证)                                                                           |
| 桌面真实交互    | `pnpm run test:e2e`                                                                                      | [Playwright](../packages/desktop/playwright.config.ts) 默认启动 Electron 并读取 `out/`。经共享辅助函数运行的用例可切换到 [Rust 调试程序](../packages/desktop/src-tauri/README.md#调试程序与桌面用例) |
| Muya 编辑行为   | `pnpm -C packages/muya test`                                                                             | 运行 `src/**/__tests__/` 中的用例，另查选区、历史和输入法                                                                                                                                            |
| 解析与往返      | `pnpm -C packages/muya test:spec`                                                                        | [CommonMark 与 GFM 基线](../packages/muya/test/spec/conformance.md)、比较器和 Markdown 往返样本                                                                                                      |
| 实时行内解析    | `pnpm -C packages/muya test:inline-spec`                                                                 | [独立差异基线](../packages/muya/test/inline-spec/README.md)，测试工具改动另跑 `test:inline-spec:types`                                                                                               |
| Muya 静态检查   | `pnpm -C packages/muya lint`、`lint:types`、`lint:css`、`check-circular`                                 | 后三项也在 `packages/muya` 包内执行                                                                                                                                                                  |
| Muya 浏览器交互 | `pnpm -C packages/muya exec tsc --noEmit -p e2e/tsconfig.json`、`pnpm -C packages/muya/e2e e2e:chromium` | 需要可用的本地浏览器。多引擎覆盖和跳过项见[浏览器测试说明](../packages/muya/e2e/README.md)                                                                                                           |

### 定向复现

下面的命令分别验证保存前同步、离线帮助、表格删除和菜单操作。单文件路径相对于 `-C` 选择的包。

```sh
pnpm -C packages/desktop exec vitest run test/unit/specs/flush-before-save.spec.ts test/unit/specs/source-mode-dirty.spec.ts
pnpm -C packages/desktop exec playwright test test/e2e/command-palette.spec.ts
pnpm -C packages/muya exec vitest run src/block/gfm/table/__tests__/removeRowColumn.spec.ts
pnpm -C packages/desktop exec playwright test test/e2e/editor-context-commands.spec.ts
```

[桌面 E2E 辅助函数](../packages/desktop/test/e2e/helpers.ts)默认提供临时数据目录，多数测试预设英文。`MDRE_E2E_WINDOWS_PATH` 选择带测试接口的 Rust 调试程序。对照 Electron 时不设置该变量，必要时用 `MDRE_E2E_ELECTRON_PATH` 指向现有 Electron。直接调用 `app.evaluate` 的用例依赖 Electron 主进程，逐项核实是否有 Windows 适配。测试清场用的 `app.close()` 会强制退出，验证正常退出流程时从真实窗口触发关闭。

编辑变更至少复现相关的输入、粘贴、跨块选区、撤销重做、模式与标签切换、保存重开。涉及中文输入法时补做真实组合输入。界面检查包含浅色、深色、窄窗口和键盘焦点。交付时分别写明平台、执行范围、失败与跳过项。截图和录屏放在仓库外。

## 更新帮助和文案

1. “帮助 → 用户指南”和“帮助 → Markdown 参考”分别打开 [README.md](user/README.md) 和 [MARKDOWN_SYNTAX.md](user/MARKDOWN_SYNTAX.md)。[Rust 入口](../packages/desktop/src-tauri/src/open.rs)和 [Electron 入口](../packages/desktop/src/main/menu/actions/help.ts)以阅读模式打开两者。命令面板中的第二项名为“Markdown 语法”。
2. Rust 版[资源查找](../packages/desktop/src-tauri/src/shell.rs)优先读取程序旁的 `resources/docs/user/`，调试版在缺少随包文件时回到仓库。Rust 打包脚本和 [Electron 打包配置](../packages/desktop/electron-builder.yml)均复制整个 `docs/user/`。用户帮助的相对链接、图片和引用定义应在这个目录内可解析。开发与交接资料放在外层。
3. 改菜单、快捷键或默认值时，同时检查[中文文案](../packages/desktop/static/locales/zh-CN.json)、[三平台键位](../packages/desktop/src/main/keyboard/)、[偏好合并逻辑](../packages/desktop/src/main/preferences/preferenceFile.ts)和帮助说明。编辑源语言 JSON 后运行[语言校验脚本](../scripts/minify-locales.ts)，只手动编辑未压缩的源文件。
4. 仅改帮助时可复用有效的桌面编译产物。运行上面的命令面板用例，再核对正文、锚点和本地图片。发行包资源需在重新打包后另验。

## 平台打包

Rust 版只交付 Windows x64，见 [Windows x64 Rust 版](#windows-x64-rust-版)。下列平台脚本均为原 Electron 流程。

[桌面脚本](../packages/desktop/package.json)的 `build:win`、`build:mac`、`build:linux` 会依次压缩语言文件、重建原生模块、编译，再调用 electron-builder，参数含 `--publish never`。平台构建可能下载工具或二进制文件。确认授权和工具链后再执行。输出目录为仓库根 `dist/mdre/`。

| 平台    | 脚本与目标                                                                                                      |
| ------- | --------------------------------------------------------------------------------------------------------------- |
| Windows | `build:win` 默认 x64，也有 `:x64`、`:arm64` 变体。目标为 NSIS 安装程序和 ZIP                                    |
| macOS   | `build:mac` 及 `:x64`、`:arm64` 变体，目标为 DMG 和 ZIP。当前配置关闭公证                                       |
| Linux   | `build:linux` 和 `build:linux:x64` 使用 AppImage、snap、tar.gz，`build:linux:arm64` 显式选择 AppImage 与 tar.gz |

[随包 Pandoc 钩子](../packages/desktop/build/windows/bundle-pandoc.cjs)仅在提供 `MDRE_PANDOC_WIN_X64_DIR` 且目标平台为 Windows x64 时处理。它只接受 `zip` 或 `dir`，会拒绝同时包含 NSIS 的默认 Windows 目标。输入目录需包含非空的 `pandoc.exe`、`COPYING.rtf` 和 `COPYRIGHT.txt`。钩子校验版本并在 `resources/pandoc/` 写入这三份文件和 `SOURCE.txt`。普通开发与内置 HTML/PDF 导出无需这个步骤。
