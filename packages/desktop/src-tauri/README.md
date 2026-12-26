# mdRE 的 Windows x64 桌面版

本目录实现 Tauri 2 和 Rust 桌面宿主。应用仍使用 `packages/desktop/src/renderer` 的 Vue 页面、Pinia、Muya 和 CodeMirror。Electron 入口保留用于对照和回退。Windows 版的日常运行需要 WebView2 Runtime，不需要 Node、Rust、Electron 或单独安装的 Pandoc。

[分支交接](../../../docs/HANDOFF.md) · [接口契约](../../../docs/ARCHITECTURE.md#桌面接口与会话协议) · [验收标准](../../../docs/TESTING.md) · [构建](#构建) · [离线检查](#离线检查) · [发布程序验证](#发布程序验证) · [调试程序与桌面用例](#调试程序与桌面用例) · [性能对照](#重复性能对照)

## 使用与回退

- 在 `dist` 里选择带 `win-x64-setup.exe` 后缀的当前用户安装包，或完整解压 `win-x64-portable.zip`，运行其中的 `mdre.exe`。保留同目录的 `WebView2Loader.dll` 和完整的 `resources`。
- 首次启动前退出旧版。新版将偏好设置、快捷键、最近文档、窗口会话、恢复记录、用户词典、主题、托管图片和截图复制到独立目录。它从旧浏览器存储的副本中提取导出设置及文档统计选项。首次迁移期间不要编辑旧版资料。
- 已有 Markdown 文件和自行指定的外部图片目录仍指向原位置。两版保存同一个文件都会改变磁盘内容。请避免同时编辑同一文件。迁移完成后的偏好与未保存草稿互相独立。
- 如果旧目录被锁定、内容校验失败或目标已有未标记的资料，程序会中止迁移。先保留两个目录，退出旧版并核实占用和备份。不要通过手写标记跳过检查。
- 回退时先在新版保存需要保留的修改，再退出并启动原版。卸载时选择保留资料。仅移走程序目录不会把新增草稿同步回原版。

| 启动场景                           | 旧资料来源       | 新版独立资料                        |
| ---------------------------------- | ---------------- | ----------------------------------- |
| 普通安装或解压运行                 | `%APPDATA%\mdre` | `%APPDATA%\mdre-tauri`              |
| 程序旁已有便携资料夹               | `mdre-user-data` | 同一目录下的 `mdre-tauri-user-data` |
| `--user-data-dir` 指定已有旧版目录 | 指定的目录       | 同级目录，名称追加 `-tauri`         |
| `--user-data-dir` 指定全新目录     | 无               | 指定的目录                          |

完整解压 ZIP 后即可启动。需要全新资料跟随程序移动时，可在未使用的解压目录中先创建空的 `mdre-tauri-user-data`。要从旧便携版迁移，请让新版程序能在同级找到旧 `mdre-user-data`，并留出尚不存在的目标目录。

如果两个程序放在不同目录，启动新版时用 `--user-data-dir` 指向旧版的资料目录。识别到旧版资料后，程序会在旁边创建 `mdre-user-data-tauri`。以后继续用原参数启动，或直接指定这个新目录。在不带参数的情况下启动会按程序所在位置选择资料目录，程序不会主动搜索其他位置的旧便携版。

安装程序默认写入 `%LOCALAPPDATA%\Programs\mdRE-Tauri`。它使用当前用户的独立卸载项、快捷方式和 `mdRE.Tauri.Document` 打开方式。不会把旧版安装目录作为升级对象。安装包不自动安装 WebView2。

## 构建

以下命令在仓库根目录执行，使用已准备好的组件。[构建脚本](scripts/windows.mjs)先调用 Vite 生成前端与默认配置，再离线编译 Rust、核对资源并打包。脚本在子进程内配置编译器和缓存路径。运行前退出正在使用待更新产物的测试进程。

```powershell
# 日常联调，只生成可运行目录
node packages/desktop/src-tauri/scripts/windows.mjs --no-installer --no-zip
```

完整构建使用 `pnpm run build:tauri` 或直接执行 `node packages/desktop/src-tauri/scripts/windows.mjs`。这会更新根目录 `dist/` 下的 x64 运行目录、便携 ZIP 和 NSIS 安装包。若 7-Zip 未在 PATH 中，给当前构建进程的 `MDRE_7Z` 指定已有 `7z.exe` 的绝对路径。`pnpm dev`、`pnpm build` 和 `pnpm build:win` 仍走 Electron。

| 项目       | 已验证的配置                                                                                                                                                                              |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 前端       | Node 24、pnpm 10 工作区及现有依赖，Vite 读取 `tauri.vite.config.ts`，输出 `packages/desktop/dist/tauri-ui`                                                                                |
| 编译       | Rust 1.100.1 的 `x86_64-pc-windows-gnu`、MinGW-w64 GCC 16.2.0 POSIX SEH，`cargo build --release --locked --offline`                                                                       |
| 工具目录   | `MDRE_TAURI_TOOLS` 默认是仓库下的 `temp/tauri-tools`，含 `rust/bin`、`mingw64/bin`、`tmp`、`cargo-home`、`target` 和 `nsis/Bin`                                                           |
| Rust 缓存  | `MDRE_TAURI_CARGO_HOME` 和 `MDRE_TAURI_TARGET` 可以分别指定已有依赖缓存及编译目录。准确版本见 `Cargo.lock`                                                                                |
| 工具与许可 | 复用工作区的 `@vscode/ripgrep-win32-x64` 与 Pandoc 3.8.3。默认在 `dist/mdre/mdRE-<版本>-win-x64-portable/resources/pandoc` 查找 Pandoc，可通过 `MDRE_PANDOC_WIN_X64_DIR` 指定完整资源目录 |
| 离线词典   | `MDRE_DICTIONARIES` 默认指向工具目录下的 `downloads/hunspell/dictionaries`，内含 47 套词典、许可与 `sources.json`，通过 `dictionaries.json` 映射 57 个选项                                |
| 打包       | 7-Zip 25.01 和 electron-builder 的 NSIS 3.0.4.1。可以用 `MDRE_MAKENSIS` 指向已有编译器。GNU 版的加载器取自锁定的 `webview2-com-sys`                                                       |

如果需要另外准备编译器、依赖或词典，应先按仓库约定取得授权。仅在准备阶段使用 `cargo fetch --locked --target x86_64-pc-windows-gnu` 和 `node packages/desktop/src-tauri/scripts/dictionaries.mjs <专用缓存绝对路径> --fetch`。后者读取 Chromium Hunspell 固定提交 `7829d0c2864eb4a17d3d28e09160621ed1f76728` 并核对 Git 树与文件摘要。编辑器拼写检查使用本地数据。

- `--no-installer --no-zip` 只生成可直接运行的 `dist/mdRE-Tauri-win-x64`。其中的 `resources/mdre-package.json` 列出其余文件的 SHA-256。
- `--stage-only` 仅在已完成同一版源码和前端的发布构建后使用。分发包从专用临时目录生成，不包含便携资料或用户新增文件。
- `--no-ui` 仅在前端已构建且未改动时使用。修改 `packages/muya/rust` 也要重建前端。构建时不应设置测试用的 `TAURI_CONFIG`。

### Muya WebAssembly

[muya.ts](scripts/muya.ts) 使用 `MDRE_TAURI_TOOLS` 下的 Rust 1.100.1、`rust-lld` 和 `rust/lib/rustlib/wasm32-unknown-unknown/lib`。`rustc` 直接生成 `<MDRE_TAURI_TARGET>/muya-text/muya_text.wasm`，默认在仓库的 `temp/tauri-tools/target/` 下。构建检查模块没有外部导入，再由 [Vite](../tauri.vite.config.ts) 嵌入 Tauri 应用。页面仅在包含该模块时为 `script-src` 添加 `'wasm-unsafe-eval'`。运行时无需安装工具、获取网络资源或单独复制 WASM 文件。

缺少目标库时保留 TypeScript 功能并打印警告。已有目标编译失败时应检查错误。该流程不会安装组件。原生编译只新增工作区内的 [muya-text](../../muya/rust/Cargo.toml) 路径依赖。功能范围见[Muya 的 Rust 计算](../../../docs/ARCHITECTURE.md#muya-的-rust-计算)。

## 实现与验证入口

- `src/main.rs`、`desktop.rs` 和 `windows.rs` 负责应用启动、窗口与有类型的 `mt::` 消息。两个宿主共用 `../src/shared/host/bridge.ts`，Windows 专用适配放在 `../src/renderer/src/host`。
- `assets.rs` 在 WebView2 启动时并行解压入口 HTML 声明的脚本和样式，首次请求后释放。若请求先到，仍通过 Tauri 原有资源接口读取。统计面板首次展开时挂载，收起后保留控件和选区。标题栏计数按当前语言格式化。
- `profile.rs`、`session.rs`、`documents.rs`、`storage.rs` 和 `lifecycle.rs` 负责迁移、数据校验、恢复、保存及关闭。保存前执行 `flush()`，检查文档版本和磁盘冲突。目录下的 `tests/writes.rs` 覆盖并发写入和目标文件占用。文件仍被其他程序写入时，先处理占用或冲突，再重新保存。网络盘和不同文件系统的共享锁及替换语义可能不同。
- `settings.rs` 读取与前端共用的主题分类。开启跟随系统时，启动会保留深浅色已经相符的自选主题。重新启用跟随或修改对应主题时应用当前系统模式的选择。`chrome.rs` 和 `chrome/menu.rs` 调整 Windows 编辑器边框与原生菜单位置，保留系统子菜单、键盘操作和可访问名称。
- `projects.rs`、`monitor.rs`、`search/` 和 `ripgrep.rs` 负责工作区、外部变化及搜索。原生搜索的匹配结果、顺序约定与 UTF-16 范围可通过 `tests/search.rs` 对照现有 rg。

## 离线检查

若没有 `packages/desktop/dist/tauri-ui/windows-defaults.json`，或改过前端、菜单、快捷键、主题与默认值，先从仓库根目录执行 `pnpm -C packages/desktop run build:tauri-ui`。即使只跑 Cargo 测试，[settings.rs](src/settings.rs) 也会在编译时读取此文件。仅构建 `tauri-tests` 不能生成这份普通前端文件。

### 临时终端准备

在仓库根目录用 `pwsh -NoProfile` 打开已有 PowerShell 7 的子进程，在里面运行下面的代码。只在这个子进程内设置工具与缓存，完成后用 `exit` 退出。示例采用本分支的默认目录。若工具位置不同，按[工具表](#构建)调整。

```powershell
$ErrorActionPreference = 'Stop'
$tools = (Resolve-Path 'temp/tauri-tools').Path
$env:PATH = "$tools\rust\bin;$tools\mingw64\bin;$env:PATH"
$env:CARGO_HOME = Join-Path $tools 'cargo-home'
$env:CARGO_TARGET_DIR = Join-Path $tools 'target'
$env:CARGO_NET_OFFLINE = 'true'
$env:TEMP = Join-Path $tools 'tmp'
$env:TMP = $env:TEMP
$env:MDRE_TEST_DISABLE_SHELL_HISTORY = '1'
$env:MDRE_DICTIONARIES = Join-Path $tools 'downloads/hunspell/dictionaries'
$version = (Get-Content -Raw packages/desktop/package.json | ConvertFrom-Json).version
$env:MARKTEXT_PANDOC = (Resolve-Path "dist/mdre/mdRE-$version-win-x64-portable/resources/pandoc/pandoc.exe").Path
Set-Location -LiteralPath packages/desktop/src-tauri
```

### 格式、测试和 Clippy

沿用上述终端，在 `packages/desktop/src-tauri` 运行。先关闭正在使用 `target/debug/mdre.exe` 的测试进程。逐条检查退出码，失败时先定位原因。

```powershell
cargo.exe fmt --all -- --check
cargo.exe test --locked --offline -p muya-text
cargo.exe clippy --locked --offline -p muya-text --all-targets -- -D warnings
cargo.exe test --locked --offline -- --include-ignored
cargo.exe clippy --locked --offline --all-targets -- -D warnings
```

`--include-ignored` 包含完整词典与 Pandoc 转换测试。可用 `cargo.exe test --locked --offline --test writes` 单独检查写入冲突，或用 `cargo.exe test --locked --offline --test search` 对照本机工作区的 rg。记录实际范围和跳过项。

### Muya 对照检查

从仓库根目录执行，先用同一版源码生成模块再测试。默认路径下不需要设置 `MUYA_TEST_WASM`。使用其他编译目录时，对当前进程设置该变量为本次构建的 `muya_text.wasm` 绝对路径。

```powershell
pnpm -C packages/desktop run build:tauri-ui
if ($LASTEXITCODE) { throw 'Tauri 前端构建失败' }
pnpm -C packages/muya test:rust
```

[测试配置](../../muya/vitest.rust.config.ts)加载真实模块，验证统计、已保存标识、块和行内结果，并运行原有 CommonMark、GFM 及实时行内基线。另跑常规 `test`、`test:spec` 和 `test:inline-spec` 覆盖无模块路径。模块缺失不能作为 Rust 验收通过。

## 发布程序验证

在 `packages/desktop` 下运行，仅使用专用的仓库外绝对路径 `$results`。`$windows` 指向根目录 `dist/mdRE-Tauri-win-x64/mdre.exe` 或本轮 ZIP 完整解压后的程序。`$electron` 指向用于对照的旧便携程序。使用不会影响其他操作的桌面，逐条选择需要的检查。

- `node node_modules/tsx/dist/cli.mjs test/parity/muya.ts $results $windows` 在三个独立资料目录中打开同一内容，分别检查正常执行、模块加载被拒和编辑中模拟的运行时异常。最后一组还要确认同一窗口能继续编辑并停用出错的实例。核对块及行内解析、反引号配对、字数、撤销回已保存状态、重做与保存字节。切换到另一份含任务、嵌套列表、引用和表格的文档，比较位置、对齐和编辑结果。可在命令末尾再传一份迁移 Muya 前的 Tauri 程序绝对路径，作为第四组基线。探针只注入本次测试窗口。

```powershell
node node_modules/tsx/dist/cli.mjs test/parity/editing.ts $results $windows
node node_modules/tsx/dist/cli.mjs test/parity/migration.ts $results $windows
node node_modules/tsx/dist/cli.mjs test/parity/frames.ts $results $windows $electron
```

- `editing.ts` 检查组合输入事件、模式切换和保存。真实输入法候选窗口需另测。`migration.ts` 还会通过 Electron 测试入口创建旧版样本，需已编译的 `out/`，不要给它设置 `MDRE_E2E_WINDOWS_PATH`。
- 完整打包后，使用 `node node_modules/tsx/dist/cli.mjs test/parity/package.ts $results $sevenZip`。`$sevenZip` 是现有 `7z.exe` 的绝对路径。脚本将两个包解压到新的测试子目录，核对文件清单及 SHA-256，不运行安装器。生成的 `verified.json` 不代表已实测安装或卸载。
- `../test/parity` 包含真实程序的隔离测试、迁移验证、界面对照、基准和原生菜单脚本。向测试传入仓库外的专用目录与发布程序的绝对路径。测试进程单独使用临时资料和回环调试端口。不要向测试提供真实用户资料或正在编辑的文档。
- 在 `packages/desktop` 下用 `node node_modules/tsx/dist/cli.mjs test/parity/native.ts $results $windows` 检查正式版入口、窗口大小及原生菜单归属。Windows 设置窗口不应有应用菜单。用同样参数运行 `test/parity/clipboard.ts` 检查标题、代码和整块复制、图片预览与跨文档粘贴。测试以内存数据代替系统剪贴板，用临时回环服务返回 PNG 和重定向 SVG。程序仍会读取测试图片、保存目标文档并在普通与只读标签间切换，测试会检查旧图片有没有被错误地请求到新目录。运行 `test/parity/windows.ts` 可验证工作区、目录监控与侧栏按键。侧栏删除请求在测试页面内拦截，不操作真实回收站。这些脚本依次运行，`$results` 和 `$windows` 的设置见下节。
- 用 `node node_modules/tsx/dist/cli.mjs test/parity/appearance.ts $results $windows $electron` 比较两个版本启动和切换主题时的编辑器、设置页及偏好文件。它只读取当前系统外观。用同样的三个参数运行 `test/parity/frames.ts` 比较自定义和原生标题栏。脚本会在单个测试窗口上调整大小、最大化、最小化、用两种方式还原、切换全屏与主题。比较两版时保持同一显示器和 DPI，使用至少 1200 × 800 的可用桌面。最小化前保存窗口句柄，恢复前核实进程及该句柄。测试不向其他应用发送按键。
- 在 `packages/desktop` 下执行 `node node_modules/tsx/dist/cli.mjs test/parity/tablePaint.ts $results $windows`，在浅色、Dracula 两个主题下比较发布程序和临时关闭表格绘制优化的同一窗口。检查表格、文字、选区、窄窗口的坐标和 PNG 内容，确认普通正文和打印样式没有启用这项优化。所有文件保存到测试专用目录。

## 调试程序与桌面用例

只有带 `parity-tests` 特性的调试构建才支持模拟保存对话框与写入延迟。先按[离线检查](#离线检查)生成普通前端并完成[临时终端准备](#临时终端准备)。在同一子进程的 `packages/desktop/src-tauri` 目录中执行下列示例。按提示输入已备好的仓库外专用测试目录，勿用真实应用数据目录。

```powershell
$results = (Resolve-Path -LiteralPath (Read-Host '测试目录绝对路径')).Path
Set-Location -LiteralPath ..
node node_modules/vite/bin/vite.js build --config test/parity/driver.vite.config.ts
if ($LASTEXITCODE) { throw '测试前端构建失败' }
Set-Location -LiteralPath src-tauri
$env:TAURI_CONFIG = '{"build":{"frontendDist":"../dist/tauri-tests"}}'
cargo.exe build --locked --offline --features parity-tests
if ($LASTEXITCODE) { throw 'Rust 调试版构建失败' }
$env:MDRE_E2E_WINDOWS_PATH = Join-Path $env:CARGO_TARGET_DIR 'debug/mdre.exe'
$env:MDRE_TEST_ISOLATE_CLIPBOARD = '1'
$env:PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD = '1'
$env:TEMP = $results
$env:TMP = $results
$output = Join-Path $results ('playwright-' + [guid]::NewGuid())
Set-Location -LiteralPath ..
node node_modules/@playwright/test/cli.js test test/e2e/command-palette.spec.ts --workers=1 --output=$output
```

- [测试入口](../test/parity/driver.vite.config.ts)生成 `dist/tauri-tests` 并注入 `window.__mdreSpec`。用例通过[共享辅助函数](../test/e2e/helpers.ts)选择 [Windows 驱动](../test/parity/specHost.ts)。测试结束后退出子进程。Electron 对照和正常发布都使用没有 `MDRE_E2E_WINDOWS_PATH`、`TAURI_CONFIG` 的独立进程。

- `test/e2e/reading-mode.spec.ts` 对 Windows 版使用隔离的标题复制和正文复制事件。用 Electron 对照这两项时，在测试子进程设置 `MDRE_TEST_ISOLATE_CLIPBOARD=1` 也会使用内存数据。未设置时原版测试会使用系统剪贴板。其他用例是否涉及系统资源，需要按各自的调用检查。
- 在运行窗口测试前结束 Cargo 测试和 Clippy 检查。普通 `cargo test` 可能覆盖 `target/debug/mdre.exe`，正在运行的调试程序也可能占用 Windows 构建文件。每次做过常规构建或测试后，使用上述 `TAURI_CONFIG` 重新执行 `cargo build --locked --offline --features parity-tests`。如测试等待 `window.__mdreSpec` 超时，检查该路径和构建特性，避免用正式版运行模拟对话框用例。

## 重复性能对照

在 `packages/desktop` 下用已有的 Node 和工作区依赖执行。先为 `$results` 指定仓库外的专用目录绝对路径。将 `$electron` 和 `$windows` 分别设为旧版便携程序和新发布程序的绝对路径。以下示例中，10 是轮数，165 是计算长帧阈值采用的刷新率，1000 是可见搜索的测试文件数。先核对 Windows 当前的刷新率。用相同阈值比较多次测量时，也要记录各次实际的刷新率。脚本中的参数不会更改桌面显示设置。

```powershell
$env:MDRE_TEST_DISABLE_SHELL_HISTORY = '1'
node node_modules/tsx/dist/cli.mjs test/parity/bench.ts $results $electron $windows 10 165
node node_modules/tsx/dist/cli.mjs test/parity/search.ts $results $electron $windows 10 1000
node node_modules/tsx/dist/cli.mjs test/parity/scroll.ts $results $electron $windows 10 165
```

逐条执行，期间避免运行构建或其他界面测试。在共用的 Windows 桌面测试时，可只对当前测试进程设置 `MDRE_PARITY_IDLE_SECONDS`（1 至 3600 秒）。每次启动便携程序前会等待桌面空闲，减少测试窗口打断输入的机会。此选项只查询距上次输入的时间，等待和查询耗时均不计入启动时间。它无法阻止测试过程中途切换焦点。每条命令在开头打印本次数据目录，样本分别写入其中的 `measurements.json`。将 `bench.ts` 和 `search.ts` 生成的两个 JSON 文件的绝对路径依次传给 `node node_modules/tsx/dist/cli.mjs test/parity/results.ts`，可重新汇总配对样本。脚本检查轮次、运行顺序、事件数与搜索命中数，缺失或多出的样本会报错。

启动从创建进程计至正文可编辑，分别使用新建测试资料和第二次启动。内存统计整个进程树，以 MiB 为单位。输入、切换和文档打开等待字体及两次动画帧回调。汇总保留中位数、P95、均值和极值，差值按新版减旧版计算。长帧比例用均值，输入和帧耗时用合并样本的 P95，其余主要指标用中位数。

保存计时结束后，[bench.ts](../test/parity/bench.ts) 按 UTF-8 回读样本，把 CRLF 统一为 LF 并去掉末尾空白，再比较正文。要验证文件字节、BOM 和换行，另跑[编码往返测试](tests/encoding.rs)，并对比目标格式下的预期字节与实际文件。

`scroll.ts` 使用与主测试相同的 55 张表格。在 1200 × 802 视口和 150% 缩放下，每轮检查每版 1,200 次滚动的实际位置。保存逐帧记录和 `summary.json`，按双刷新周期、向上取整到 0.1 ms 的双周期、33.34 ms、50 ms 和 100 ms 分别计数，并提供中位数、P95、P99 和最大值。测量的是 `requestAnimationFrame` 回调时间差，无法据此直接得出显示器漏画了多少帧。
