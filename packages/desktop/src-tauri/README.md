# mdRE 的 Windows x64 桌面版

本目录实现 Tauri 2 和 Rust 桌面宿主。应用仍使用 `packages/desktop/src/renderer` 的 Vue 页面、Pinia、myRE 和 CodeMirror。Electron 入口保留用于对照和回退。Windows 版的日常运行需要 WebView2 Runtime，不需要 Node、Rust、Electron 或 Pandoc。文档转换由 [mdre-convert](../../convert/README.md) 在进程内完成。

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

首次安装默认写入 `%LOCALAPPDATA%\Programs\mdRE`。升级时默认沿用已登记的 Rust 版安装目录。如果目标目录已被 Electron 版或其他文件占用，请选择空目录。安装程序使用当前用户的独立卸载项、快捷方式和 `mdRE.Tauri.Document` 打开方式，不自动安装 WebView2。

## GitHub Releases 更新

更新源是 [meidorei/mdRE](https://github.com/meidorei/mdRE/releases)。在“帮助 → 检查更新”手动检查，在“帮助 → 关于 mdRE”管理自动更新和查看新版亮点。未内置公钥的程序只能检查和跳转下载，无法通过发布服务器上的文件获得自动安装权限。已发出的旧客户端需要手动升级一次到内置正式公钥的版本。

### 首次启用签名

本仓库已配置正式更新公钥。**后续发版保留原密钥，直接跳到[每次发版](#每次发版)**。以下命令只用于首次初始化未设置公钥的独立项目。把示例路径换成仓库外私钥路径。日常构建、验证和下载更新都不运行 `init`。

```powershell
$env:MDRE_SIGNING_KEY = 'C:\path\outside-repo\release.key.dpapi'
node packages/desktop/src-tauri/scripts/release.mjs init $env:MDRE_SIGNING_KEY
```

脚本用 Node.js 生成 P-256 密钥对，私钥通过当前 Windows 账户的 DPAPI 加密后写入指定路径，公钥写入 [update-public.key](update-public.key)。版本库只保留公钥。加密文件依赖原 Windows 账户的解密能力，单独复制它不保证能在新机器恢复。首次对外分发前请确认签名环境可恢复。更换公钥会让已发布的客户端无法验证新签名。此签名只用于 mdRE 更新验证，不提供 Windows Authenticode 发行者身份。

### 每次发版

1. 同步根目录和桌面包的 `package.json`、`src-tauri/Cargo.toml` 和 `Cargo.lock` 中 mdre 的稳定版本。更新 `packages/desktop/static/locales/*.json` 的 `updates.highlights`，升级后首次打开显示一次，中文内容同时用于发行说明。完成审阅，将发版提交合入 `main`。
2. 在原签名账户使用已准备的 Windows 构建工具、能显示窗口的桌面和现有 Git 凭据。工作区应干净且与远端 `main` 一致。确认有仓库内容和 Actions 写权限。只给当前进程指定密钥**文件路径**与 7-Zip 路径。下例中的版本换为本次版本。

```powershell
$env:MDRE_SIGNING_KEY = 'C:\path\outside-repo\release.key.dpapi'
$env:MDRE_7Z = 'C:\path\to\7z.exe'
node packages/desktop/src-tauri/scripts/publish.mjs v0.24.1
```

3. [发布脚本](scripts/publish.mjs)完整重建并签名，默认输出到 `dist/releases/v<版本>/`。本机运行签名、界面及 Rust 更新测试，逐文件对照 ZIP 和 NSIS，并从实际窗口检查 GitHub 更新。验证通过后创建草稿，上传安装包、便携包和 `latest.json`，校验远端摘要，再通过 API 触发 [GitHub Actions](https://github.com/meidorei/mdRE/actions/workflows/windows-release.yml)。普通提交和标签推送不会发版。
4. [工作流](../../../.github/workflows/windows-release.yml)锁定 `main` 提交，用公钥验签，检查版本递增、草稿归属、附件清单及 GitHub 的 SHA-256，发布为 Latest 并由 GitHub 创建对应标签。确认工作流成功、发行页三项附件齐全、更新清单可读。工作流只使用临时的 `GITHUB_TOKEN`，签名私钥始终留在本机。

需要先做隔离升级验收时，在命令末尾加 `--prepare`，只在本机准备和验证。通过后用同版本和目录运行 `--publish-prepared`，重新核验已签名的产物再上传。可用 `MDRE_TAURI_DIST` 指定全新目录。上传中断可沿用原文件和同提交草稿重试；脚本拒绝覆盖不同摘要的附件、已有正式版或其他提交的标签。工作流未通过时，先检查日志及草稿状态。不要重新生成密钥、修改签名后的文件或移动已发布的标签。

客户端读取 [Latest 的签名清单](https://github.com/meidorei/mdRE/releases/latest/download/latest.json)。两个版本共用签名所绑定的 setup 包。便携版只借用它解压并核对文件，不创建卸载项、快捷方式或文件关联。ZIP 仍供首次手动解压使用。需要测试时先使用专用副本，参考[更新验收](../../../docs/TESTING.md#github-releases-更新)。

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
| Rust 缓存  | `MDRE_TAURI_CARGO_HOME`、`MDRE_TAURI_TARGET` 和 `MDRE_TAURI_TEMP` 可分别指定已有依赖缓存、编译目录和临时目录。准确版本见 `Cargo.lock` |
| 工具与许可 | 复用工作区的 `@vscode/ripgrep-win32-x64`，可通过 `MDRE_RIPGREP_WIN_X64_DIR` 指向已有包目录。构建和打包不查找或附带 Pandoc |
| 离线词典   | `MDRE_DICTIONARIES` 默认指向工具目录下的 `downloads/hunspell/dictionaries`，内含 47 套词典、许可与 `sources.json`，通过 `dictionaries.json` 映射 57 个选项                                |
| 打包       | 7-Zip 25.01 和 electron-builder 的 NSIS 3.0.4.1。可以用 `MDRE_MAKENSIS` 指向已有编译器。GNU 版的加载器取自锁定的 `webview2-com-sys`                                                       |

如果需要另外准备编译器、依赖或词典，应先按仓库约定取得授权。仅在准备阶段使用 `cargo fetch --locked --target x86_64-pc-windows-gnu` 和 `node packages/desktop/src-tauri/scripts/dictionaries.mjs <专用缓存绝对路径> --fetch`。后者读取 Chromium Hunspell 固定提交 `7829d0c2864eb4a17d3d28e09160621ed1f76728` 并核对 Git 树与文件摘要。编辑器拼写检查使用本地数据。

- `--no-installer --no-zip` 只生成可直接运行的 `dist/mdRE-Tauri-win-x64`。其中的 `resources/mdre-package.json` 列出其余文件的 SHA-256。
- `--stage-only` 仅在已完成同一版源码和前端的发布构建后使用。分发包从专用临时目录生成，不包含便携资料或用户新增文件。若旧运行目录已有 `resources/pandoc`，构建会停止，避免混入旧文件。请先保留旧目录和用户资料，再选择干净的输出目录。
- `--no-ui` 仅在前端已构建且未改动时使用。修改 `packages/myre/rust` 也要重建前端。构建时不应设置测试用的 `TAURI_CONFIG`。

<a id="muya-webassembly"></a>

### myRE WebAssembly

[myre.ts](scripts/myre.ts) 使用 `MDRE_TAURI_TOOLS` 下的 Rust 1.100.1、`rust-lld` 和 `rust/lib/rustlib/wasm32-unknown-unknown/lib`。`rustc` 直接生成 `<MDRE_TAURI_TARGET>/myre-text/myre_text.wasm`，默认在仓库的 `temp/tauri-tools/target/` 下。构建检查模块没有外部导入，再由 [Vite](../tauri.vite.config.ts) 嵌入 Tauri 应用。页面仅在包含该模块时为 `script-src` 添加 `'wasm-unsafe-eval'`。运行时无需安装工具、获取网络资源或单独复制 WASM 文件。

缺少目标库时保留 TypeScript 功能并打印警告。已有目标编译失败时应检查错误。该流程不会安装组件。原生编译只新增工作区内的 [myre-text](../../myre/rust/Cargo.toml) 路径依赖。功能范围见[myRE 的 Rust 计算](../../../docs/ARCHITECTURE.md#myre-的-rust-计算)。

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
Set-Location -LiteralPath packages/desktop/src-tauri
```

### 格式、测试和 Clippy

沿用上述终端，在 `packages/desktop/src-tauri` 运行。先关闭正在使用 `target/debug/mdre.exe` 的测试进程。逐条检查退出码，失败时先定位原因。

```powershell
cargo.exe fmt --all -- --check
cargo.exe test --locked --offline -p myre-text
cargo.exe clippy --locked --offline -p myre-text --all-targets -- -D warnings
cargo.exe test --locked --offline -p mdre-convert
cargo.exe clippy --locked --offline -p mdre-convert --all-targets -- -D warnings
cargo.exe test --locked --offline
cargo.exe test --locked --offline --lib every_dictionary -- --ignored
cargo.exe clippy --locked --offline --all-targets -- -D warnings
```

常规测试包含 [Word 列表与图片](tests/pandoc.rs)和[原生格式转换](tests/conversion.rs)。`every_dictionary` 使用已准备的离线词典。如需与旧实现比对，在测试子进程中将 `MARKTEXT_PANDOC` 设置为已有 Pandoc 3.8.3 的绝对路径，再运行 `cargo.exe test --locked --offline --test conversion -- --ignored`。[对照样例](tests/conversion/quality.rs)覆盖表格、插图、带参数的宏、公式替换和嵌套增删的接受与拒绝结果。实际分页、文字框位置和字体请按[兼容性复测步骤](../../../docs/TESTING.md#windows-文档转换)在 Word 中核对。只有对照驱动读取该变量，Tauri 应用不会启用外部转换。Electron [HTML 导出测试](../test/unit/specs/pandoc-reader.spec.ts)保持独立。用 `cargo.exe test --locked --offline --test writes` 单独检查写入冲突，或用 `cargo.exe test --locked --offline --test search` 对照随包的 rg。

[桌面转换测试](../test/parity/nativeConversion.ts)使用 `parity-tests` 调试程序，覆盖两种编辑模式、全部目标、导入新草稿、取消和缺图错误。详见[转换验证](../../convert/README.md#验证)。

<a id="muya-对照检查"></a>

### myRE 对照检查

从仓库根目录执行，先用同一版源码生成模块再测试。默认路径下不需要设置 `MYRE_TEST_WASM`。使用其他编译目录时，对当前进程设置该变量为本次构建的 `myre_text.wasm` 绝对路径。

```powershell
pnpm -C packages/desktop run build:tauri-ui
if ($LASTEXITCODE) { throw 'Tauri 前端构建失败' }
pnpm -C packages/myre test:rust
```

[测试配置](../../myre/vitest.rust.config.ts)加载真实模块，验证统计、已保存标识、块和行内结果、续行和脚注边界、`fence_width` 与原有围栏算法的一致性，并运行原有 CommonMark、GFM 及实时行内基线。另跑常规 `test`、`test:spec` 和 `test:inline-spec` 覆盖无模块路径。模块缺失不能作为 Rust 验收通过。

[块边界报告](../../myre/test/rust/blockCoverage.spec.ts)写到 `packages/myre/test-results/block-coverage.json`，只记录样本编号和首个回退原因。比较旧模块可单独选 `-t "compares both saves"`。新模块还要通过[实际事务预览](../../myre/test/rust/transactions.spec.ts)和[组合操作对照](../../myre/test/rust/transactionCombinations.spec.ts)，检查旧快照、候选状态、提交次数、逆操作、移动选区与异常回滚。[故障用例](../../myre/test/rust/transactionFallback.spec.ts)覆盖缺少新增导出和树形规划成功后中断文本编辑。[替换测试](../../myre/test/rust/replacement.spec.ts)对照普通查找和正则捕获组，覆盖批量预览、逆操作、整组拒绝和保存点。故障用例还会在写入历史、撤销和重做时分别中断批量操作。

## 发布程序验证

在 `packages/desktop` 下运行，仅使用专用的仓库外绝对路径 `$results`。`$windows` 指向根目录 `dist/mdRE-Tauri-win-x64/mdre.exe` 或本轮 ZIP 完整解压后的程序。`$electron` 指向用于对照的旧便携程序。使用不会影响其他操作的桌面，逐条选择需要的检查。

- `node node_modules/tsx/dist/cli.mjs test/parity/myre.ts $results $windows` 在三个独立资料目录中打开同一内容，分别检查正常执行、模块加载被拒和编辑中模拟的运行时异常。最后一组还要确认同一窗口能继续编辑并停用出错的实例。核对块及行内解析、反引号配对、字数、撤销回已保存状态、重做与保存字节。随后打开含任务、嵌套列表、引用和表格的文档，再打开含续行、引用内标题、提示、相邻脚注、相对路径定义和代码围栏的文档。核对布局、编辑、撤销与保存。修改源码后立即切回所见即所得，保存并关闭标签，再重开文件核对内容。另对带空项、子项之间有空行、相邻列表切换标记的文档核对列表位置、子项编辑、撤销、重做和保存重开。在 LF 和带 BOM 的 CRLF 文件中，检查引文后对齐的正文能独立编辑，切换源码后引文和磁盘字节保持一致。用内存中的 `DataTransfer` 粘贴 GitHub 提示块，关闭并重新打开提示块渲染，逐步核对编辑器内容、未保存标记和磁盘原件，再保存重开。确认正常加载时确实调用了 Rust 解析器和 `fence_width`。探针只注入本次测试窗口。
- 当前版本的三个运行模式还验证扩展列表与字面量 `>>>`、脚注后独立代码块、任务表格取消勾选与重开、JavaScript 与 Rust 代码高亮，以及包含中文和表情的大文档。LF 和带 BOM 的 CRLF 两份文档还要保留多空格的引用标签、目标和标题。正常模式逐项核对单行简写引用与原始定义的 UTF-16 范围。正常启动时还检查 `modulepreload` 没有重复地址。校验磁盘原件、检查点正文、恢复摘要及最后一次输入后立即保存的文件内容，检查成功通知仅到达一次。这些新增场景不运行在无法解析相应输入的旧版上。
- 同一入口调用[块边界和事务用例](../test/parity/myreTransactions.ts)，检查缩进、引文、表格多余单元格和跨行引用定义在编辑、切换模式及重开后仍正确。拖动段落、在列表项粘贴 48 段、重开后删除表情并撤销重做。核对 `plan_tree` 和 `invert_text` 的实际返回次数，禁用或已中断的组应为零。另粘贴 512 段，撤销至已保存状态再重做。正常组还在 `plan_siblings` 成功后打断 `preview_text`，确认整次预览交回 JSON1，未提交部分结果，故障实例也没有被重用。
- 对照 [myRE 的扩展列表用例](../../myre/src/state/__tests__/fancyLists.spec.ts)时，可在测试子进程里将 `MARKTEXT_PANDOC` 设为已有参考程序的绝对路径。未指定时查找已有的 `pandoc`，显式路径无效会报错。
- 命令末尾可依次追加两份旧程序的绝对路径。第四组用迁移 myRE 前的 Tauri 程序，第五组用已经包含第一阶段 WebAssembly 的程序。运行五组对照时使用 `node node_modules/tsx/dist/cli.mjs test/parity/myre.ts $results $windows $preWasm $phaseOne`。保留各版的配套资源，避免不同程序共用同一套文件。
- `node node_modules/tsx/dist/cli.mjs test/parity/myreHistory.ts $results $reference $windows 20` 在千段、万段文档中分别用退格删除首段末尾的表情，或将首段拖到第二段之后。用公开的 `undo()` 和 `redo()` 分别测量同步调用、等待字体、第一帧和下一帧回调的用时。总时间从调用前算到第二次回调，不代表画面已呈现。逐步核对版本、光标、正文、保存点和磁盘内容。用 `myreResults.ts` 从原始记录复算。快捷键路径另由 `myre.ts` 检查。
- `node node_modules/tsx/dist/cli.mjs test/parity/myrePaste.ts $results $reference $windows 10` 交替运行两版普通程序，在千段和万段文档的中间段落分别粘贴 20 段 HTML 或 512 段 Markdown。使用内存中的 `DataTransfer`，隔离系统文件剪贴板查询。逐次核对全文、段数、UTF-16 选区、撤销重做、未保存标记和文件字节。每份文档从生成到保存核对的时间上限为 60 秒。计时器在测试进程运行，窗口失去响应也能让测试失败。超时后保留记录，从第一轮开始重测整组。
- 在上一条命令末尾加 `--nested`，改为在两项紧列表的第一项中粘贴。另核对列表项数、松紧变化和选区的整条子块路径。用 `myreResults.ts` 单独统计 `nested`，不要与顶层粘贴或 `--phases` 的样本合并。
- 用 `node node_modules/tsx/dist/cli.mjs test/parity/myrePaste.ts $results $reference $windows 12 --nested-html` 比较列表内第一次和第二次粘贴 20 段 HTML。每次使用新文档，分别记录预览调用次数、预览累计时长和最后一次预览。探针只包装当前测试窗口的 `JSONState.preview()`。
- 用 `node node_modules/tsx/dist/cli.mjs test/parity/myrePaste.ts $results $reference $windows 16 --batch` 依次测顶层和列表项内的 512 段粘贴，并在各自的文档测撤销和重做。保留粘贴到提交及两次帧回调的时长。样本顺序与普通粘贴组不同，分开比较。将 `--batch` 换成 `--batch-dom`，使用页面中的 `querySelectorAll` 定位段落，仍以真实点击、方向键和相同的内容、光标及保存检查完成对照。该组独立记作 `batch-dom`，用于复核自动化脚本定位大量段落时的额外分配。
- 用 `node node_modules/tsx/dist/cli.mjs test/parity/myreReplace.ts $results $reference $windows 12` 在千段、万段中各改 32 或 512 个分散段落，每段两处匹配。保留高亮，分开测公开的查找、全部替换、立即 `flush()` 和历史回放。替换总时间从调用替换到字体就绪及两帧回调，查找单独计时。`myre.ts` 另从 `Ctrl+R` 操作查找栏，核对撤销、重做、保存重开和模块调用次数。
- 每组用 `node node_modules/tsx/dist/cli.mjs test/parity/myreResults.ts $measurements` 检查原始 `measurements.json`。脚本复核程序摘要、配对顺序、文件字节摘要、各阶段计时和样本完整性。历史组兼容只有同步和总时间的旧记录。
- 要拆分[多段粘贴](../../../docs/TESTING.md#多段粘贴)用时，在改动前后分别用相同的[测试入口](../test/parity/driver.vite.config.ts)构建 `parity-tests` 调试程序，保留各自的 `mdre.exe` 和 `WebView2Loader.dll`。将上条命令的两条程序路径都换为调试版并追加 `--phases`。分段计时会包装页面方法，和普通程序分组汇总。两组分别用 `node node_modules/tsx/dist/cli.mjs test/parity/myreResults.ts <measurements.json>` 核对。
- `node node_modules/tsx/dist/cli.mjs test/parity/myreBench.ts $results $reference $windows 10` 交替启动两个 Tauri 版本。`$reference` 为改动前程序的绝对路径，参见[交接中的对照程序](../../../docs/HANDOFF.md#接手检查)。每轮每版分别打开千段和万段文档，然后将两份文档各自中间的一个段落换成带续行的列表项再测。每份文档逐字输入并按 `Ctrl+S`，检查未保存状态、回读内容以及同类样本的文件摘要。先记录原始窗口的 `initial`，再为两版固定 `1200 × 800`、100% 的测量视口，逐个文档复核尺寸。原始 `measurements.json` 包含程序摘要、两组视口、逐字分类、插入和两帧等待耗时、打开与保存时间。单独运行，避免同机并发压测。
- `node node_modules/tsx/dist/cli.mjs test/parity/myreBench.ts $results $reference $windows 8 lists` 单独测量万段文档中的空项、子项之间的空行、制表符分隔行和相邻列表。每两轮将第一份文档轮换到末尾，八轮覆盖每种文档位置和两个程序的启动先后顺序。核对文档中的段落数、列表项数、编辑后文本及文件字节。制表符分隔行按现有写入规则保存为空行。
- `node node_modules/tsx/dist/cli.mjs test/parity/myreGroups.ts $results $ungrouped $windows` 适用于默认排版与自定义 CSS 几何尺寸相同的历史版本。比较 1,200 段文档在两个版本及新版自定义 CSS 下的布局、跨段选区、两级全选、复制、专注模式、分段与保存重开。另用 12 章、2,112 个顶层块对照 7、8、9 和 15 段的分组边界，检查短段落编辑、撤销重做、选到文末、章节折叠与切换标签后的布局。这里的 `$ungrouped` 必须指向尚未引入段落分组的程序，例如[原始对照](../../../docs/TESTING.md#跨段编辑与撤销)中的 `dist/update-validation/mdRE-Tauri-win-x64/mdre.exe`（`f2591382`）的绝对路径。新版额外检查跨段打字、粘贴和合成输入的取消、提交、一次撤销与重做。复制粘贴使用内存中的 `DataTransfer`，合成输入由 CDP 驱动。
- `node node_modules/tsx/dist/cli.mjs test/parity/myreGroups.ts $results $before $windows --grouped-baseline` 适用于两版都已启用分组、且采用同一套屏幕排版的程序。自 `3f6a426` 起，设置自定义 CSS 会停用默认标题和段落间距。分别在默认样式和自定义 CSS 下逐项比较两版的布局、选区与文件，另核对两种样式的选择、复制与保存结果一致。
- 单独排查保存时，运行 `node node_modules/tsx/dist/cli.mjs test/parity/myreBench.ts $results $reference $windows 8 item-fences --save`。可按下方清单替换样本组。`--save` 与 `--events`、`--open` 互斥。[计时脚本](../test/parity/saveTimings.ts)在按下快捷键前接入本次窗口，按阶段记录检查点、保存请求与回执、标签移除未保存标记、脚本检测到变更的耗时。通过 Pinia 的 `$onAction` 记录 `FILE_SAVE` 入口。`toActionMs` 从页面收到可信的 `Control` 按下事件算到动作入口，`actionToCheckpointMs` 从该入口算到最后一次保存前检查点发出。两者相加应与 `toCheckpointMs` 相等。脚本不修改快捷键或命令。`saving.activeContent` 表示快捷键触发的最后一次保存前检查点是否传送了当前文档的正文。`myreResults.ts` 按样本统计两版的 `contentCheckpoints`，旧记录缺少这一项时不作推断。检查点和保存回执中的正文只用于即时核对。仍须按原始文件的实际字节检查保存结果。
- `myreBench.ts` 的参数为 `10 standard`、`8 lists`、`8 indent`、`8 quotes`、`8 loose`、`8 item-quotes`、`8 item-fences`、`8 item-headings`、`8 after-quote`、`8 outline`、`8 rename` 和 `8 middle`。`quotes` 覆盖引用中的相邻标题、不同列表标记、有序列表中断和嵌套子项。`loose` 在万段正文中分别插入带多个段落的普通列表项、任务项、嵌套子项和引用内有序列表项。`item-quotes` 覆盖项首引用、普通段落后引用、任务项引用和引用内列表中的引文。`item-fences` 覆盖项首围栏、段后围栏、任务项代码和引用内子项代码。`item-headings` 覆盖项首标题、段后标题、任务项标题和引用内子项标题。`after-quote` 检查项首引用、两次引用、任务项和嵌套子项中的引文后正文，核对每个段落是否紧跟所属引文。`outline` 在千段和万段正文中每隔 10 或 100 段插入二级标题，输入、保存计时结束后检查标题文本、格式、定位键和导出锚点。`rename` 使用同一批文档，把输入点从首段移到首个二级标题末尾，另核对大纲标签和加粗格式。`middle` 改在第 495 或 4,995 段末尾输入，计时前滚到对应章节。按段号和前面的标题数核对保存位置，千段样本中各段原文相同。每组依次跑普通、追加 `--open` 和追加 `--events` 三次。用 `myreKeys.ts $results $reference $windows 6` 测按键，追加 `--arrows` 单独测连续移动。用 `myreViews.ts $results $reference $windows 6` 及追加 `--sections` 测两种文档的源码往返。各自的原始记录交给 `node node_modules/tsx/dist/cli.mjs test/parity/myreResults.ts <measurements.json>` 核对。
- `node node_modules/tsx/dist/cli.mjs test/parity/capture.ts $results $windows` 采集同宿主截图、布局、焦点和选区。两版各用新的输出目录。在测试子进程设置 `MDRE_PARITY_LANGUAGE=zh-CN`、`MDRE_PARITY_STATES=1`、`MDRE_PARITY_PREFERENCES=1`。`MDRE_PARITY_THEME` 分别取 `light` 和 `dracula`，`MDRE_PARITY_SCALE` 分别取 `1` 和 `1.5`。缩放只在测试页面模拟。两次采集应使用同一显示模式。远程桌面连接或断开时可能发生系统缩放切换，若发生则保留中断记录，待比例稳定后从头复测这组对照。真实显示比例为 150% 时，WebView2 模拟 100% 可能报告 `1.0000000298023224`。测试用[相对缩放的单精度计算](../test/parity/webview.ts)复算该值，仍按目标像素数校验原图。脚本逐张检查截图前后的实际设备像素比和 PNG 尺寸，所有缩放均用同一 CDP 会话设置视口并截图。复核时比较 `layout.json` 的 `viewport`、布局和选区，单独核对 `source.json` 及原图。命令面板的 `commands-open.png` 保留刚打开的画面。用 `command-states.json` 查看 P 键是否在搜索框内松开，以及首项选中、鼠标移到第二项前后的状态。`commands.png` 和 `commands-hover.png` 分别保存选中第一项后移出菜单与悬停第二项的画面。测原版 Electron 时省略 `$windows`，将 `MDRE_PARITY_ASAR` 设为对应的 `app.asar` 绝对路径并启用 `MDRE_PARITY_KEYS=1`，使用与旧版匹配的本机 Electron。

```powershell
node node_modules/tsx/dist/cli.mjs test/parity/editing.ts $results $windows
node node_modules/tsx/dist/cli.mjs test/parity/migration.ts $results $windows
node node_modules/tsx/dist/cli.mjs test/parity/frames.ts $results $windows $electron
```

- `editing.ts` 检查组合输入事件、模式切换和保存。另在正文和源码有未保存编辑时，分别改变页面视口和模拟缩放，核对选区、焦点、未保存标记、撤销重做和重开后的文件内容。脚本不改变 Windows 显示设置。真实输入法候选窗口和远程桌面重连仍需另测。`migration.ts` 还会通过 Electron 测试入口创建旧版样本，需已编译的 `out/`，不要给它设置 `MDRE_E2E_WINDOWS_PATH`。
- 完整打包后，使用 `node node_modules/tsx/dist/cli.mjs test/parity/package.ts $results $sevenZip`。`$sevenZip` 是现有 `7z.exe` 的绝对路径。脚本将两个包解压到新的测试子目录，核对文件清单及 SHA-256，不运行安装器。生成的 `verified.json` 不代表已实测安装或卸载。
- `../test/parity` 包含真实程序的隔离测试、迁移验证、界面对照、基准和原生菜单脚本。向测试传入仓库外的专用目录与发布程序的绝对路径。测试进程单独使用临时资料和回环调试端口。不要向测试提供真实用户资料或正在编辑的文档。
- 在 `packages/desktop` 下用 `node node_modules/tsx/dist/cli.mjs test/parity/native.ts $results $windows` 检查正式版入口、窗口大小及原生菜单归属。Windows 设置窗口不应有应用菜单。用同样参数运行 `test/parity/clipboard.ts` 检查标题、代码和整块复制、图片预览与跨文档粘贴。测试以内存数据代替系统剪贴板，用临时回环服务返回 PNG 和重定向 SVG。程序仍会读取测试图片、保存目标文档并在普通与只读标签间切换，测试会检查旧图片有没有被错误地请求到新目录。运行 `test/parity/windows.ts` 可验证工作区、目录监控与侧栏按键。侧栏删除请求在测试页面内拦截，不操作真实回收站。这些脚本依次运行，`$results` 和 `$windows` 的设置见下节。
- 用 `node node_modules/tsx/dist/cli.mjs test/parity/appearance.ts $results $windows $electron` 比较两个版本启动和切换主题时的编辑器、设置页及偏好文件。它只读取当前系统外观。双向切换“跟随系统外观”时，脚本检查两级无障碍名称和菜单状态，只给测试进程的前台窗口投递按键。窗口失去前台或菜单项不匹配时检查失败。用同样的三个参数运行 `test/parity/frames.ts` 比较自定义和原生标题栏。先按真实的 Windows 窗口检查首次启动外框坐标、宽高、内容视口和编辑区布局。脚本会在单个测试窗口上调整大小、最大化、最小化、用两种方式还原、切换全屏与主题。比较两版时保持同一显示器和 DPI，使用至少 1200 × 800 的可用桌面。最小化前保存窗口句柄，恢复前核实进程及该句柄。测试不向其他应用发送按键。
- `capture.ts` 默认沿用桌面比例，再按 `MDRE_PARITY_SCALE` 模拟视口。需要直接按精确像素比复测时，只给当前采集命令设置 `MDRE_PARITY_EXACT_SCALE=1`，并将 `MDRE_PARITY_SCALE` 设为 `1` 或 `1.5`。两种宿主使用相同参数，分别记录精确采集和模拟采集。
- `tablePaint.ts` 和 `themePaint.ts` 只在各自的 [WebView2 测试进程](../test/parity/webview.ts)指定 `--force-device-scale-factor=1` 或 `1.5`，启动时检查精确的像素比。这样在 150% 桌面也能测到只在精确 100% 运行的滚动优化。两套测试都在同一调试连接上设定视口、截图，检查实际尺寸。普通页面采集、编辑时切换缩放、真实窗口和性能测试不带这一参数，不修改 Windows 设置。
- 在 `packages/desktop` 下执行 `node node_modules/tsx/dist/cli.mjs test/parity/tablePaint.ts $results $windows`，在浅色、Dracula 两个主题下对照同一窗口的三种状态。先使用正式规则，再停用新增的 WebView2 屏幕绘制规则，最后关闭原有的表格绘制分组。逐项核对表格、文字、选区和窄窗口的坐标与 PNG 内容。固定标题栏显示的末三级目录，避免随机临时目录名进入截图。每种状态在过渡结束后采首帧，再连续采两帧。三种规则之间分别逐字节核对首帧和连拍图，另要求每组的两张连拍图相同。按屏幕像素比从首帧和末帧原尺寸裁出编辑区，两档缩放下所有规则与各帧的编辑区必须相同。单字选择先核对切换规则时选区未变，再在各自的绘制规则下重复点击和 `Shift+ArrowRight`。普通正文不启用表格分组，打印和用户自定义样式不启用新增规则。所有文件保存到测试专用目录。
- 需要检查所有内置主题时，用 `node node_modules/tsx/dist/cli.mjs test/parity/themePaint.ts $results $before $windows` 分别启动两个版本的 Tauri。`$before` 为修复前的 `mdre.exe` 绝对路径。两个版本各用独立资料和同一份测试文件，依次检查行内代码、普通正文、任务列表及键盘跨段选择。跨段选区须覆盖粗体、行内代码和下一段多语言正文。测试等待标题栏和复选框过渡结束，在截图前后及两个版本间分别核对正文、选区与元素坐标，并逐字节比较整窗 PNG，不调用系统截图工具。

## 调试程序与桌面用例

只有带 `parity-tests` 特性的调试构建才支持模拟保存对话框与写入延迟。在仓库根目录运行 `node packages/desktop/src-tauri/scripts/windows.mjs --parity-tests`，可直接复用已有的离线工具链，生成测试前端并输出调试程序的绝对路径。此选项单独使用，不生成普通程序、ZIP 或安装包。脚本在缺少 `windows-defaults.json` 时才补建普通前端。若修改过菜单、快捷键或默认值，请先按[离线检查](#离线检查)重建普通前端。

也可按[临时终端准备](#临时终端准备)后，在同一子进程的 `packages/desktop/src-tauri` 目录中分步构建并测试。按提示输入已备好的仓库外专用测试目录，勿用真实应用数据目录。

`TAURI_CONFIG` 中的 `build.frontendDist` 使用相对于 `src-tauri/` 的目录，例如 `../dist/tauri-tests`。带盘符的 `C:/…` 可能被解析为 URL，导致调试程序没有嵌入页面。若 WebView 停在 `about:blank` 并报 `No editor webview`，先核对这里与 Vite 输出是否对应，再重新构建调试程序。测试资料和文档副本仍放在仓库外。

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

- `test/e2e/reading-mode.spec.ts`、`test/e2e/copy-anchor-link.spec.ts`、`test/e2e/selection-review-regressions.spec.ts` 和 `test/e2e/diagram-viewer.spec.ts` 在 Windows 测试宿主中用内存数据检查复制标题链接与改名后撤销、正文、只读表格全选和图表 PNG。图表用例在图片进入二进制通道之前接收导出的图像，核对复制凭据、PNG 文件头和解码后的像素。用 Electron 对照时，在测试子进程设置 `MDRE_TEST_ISOLATE_CLIPBOARD=1` 也会隔离剪贴板。未设置时 Electron 测试会使用系统剪贴板。其他用例是否涉及系统资源，需要按各自的调用检查。
- `test/e2e/issue-4346.spec.ts` 检查列表选区、删除及空列表 HTML 粘贴，`test/e2e/issue-4926-emoji-delete.spec.ts` 检查粘贴后退格能一次删除整个表情或 ZWJ 序列。Windows 测试宿主和开启上述隔离的 Electron 用内存 `DataTransfer` 派发粘贴事件，同时隔离文件路径探测。
- 在运行窗口测试前结束 Cargo 测试和 Clippy 检查。普通 `cargo test` 可能覆盖 `target/debug/mdre.exe`，正在运行的调试程序也可能占用 Windows 构建文件。每次做过常规构建或测试后，使用上述 `TAURI_CONFIG` 重新执行 `cargo build --locked --offline --features parity-tests`。如测试等待 `window.__mdreSpec` 超时，检查该路径和构建特性，避免用正式版运行模拟对话框用例。

## 重复性能对照

在 `packages/desktop` 下用已有的 Node 和工作区依赖执行。先为 `$results` 指定仓库外的专用目录绝对路径。将 `$electron` 和 `$windows` 分别设为旧版便携程序和新发布程序的绝对路径。以下示例中，10 是轮数，165 是计算长帧阈值采用的刷新率，1000 是可见搜索的测试文件数。先核对 Windows 当前的刷新率。用相同阈值比较多次测量时，也要记录各次实际的刷新率。脚本中的参数不会更改桌面显示设置。

```powershell
$env:MDRE_TEST_DISABLE_SHELL_HISTORY = '1'
node node_modules/tsx/dist/cli.mjs test/parity/bench.ts $results $electron $windows 10 165
node node_modules/tsx/dist/cli.mjs test/parity/search.ts $results $electron $windows 10 1000
node node_modules/tsx/dist/cli.mjs test/parity/scroll.ts $results $electron $windows 10 165
```

要单独检查代码改动对滚动的影响，把 `$previous` 设为上一个 Tauri 发布程序的绝对路径，执行 `node node_modules/tsx/dist/cli.mjs test/parity/scroll.ts $results $previous $windows 10 165 --tauri-baseline`。两版都走 WebView2，分别使用自己的临时资料目录。按 `programs.json` 中的摘要确认程序，结果中 `baseline` 是上一版，`tauri` 是待测版。与 Electron 比较时省略此选项。

逐条执行，期间避免运行构建或其他界面测试。需要在共用的 Windows 桌面上运行时，可在测试子进程中单独或同时设置以下选项。[启动脚本](../test/parity/webview.ts)在每次启动便携程序之前[等待](../test/parity/idle.ps1)，等待和查询均不计入启动时间。

- `MDRE_PARITY_IDLE_SECONDS` 指定距上次桌面输入的秒数（1 至 3,600），只读取经过的时间。用户中途操作仍可能改变窗口焦点。
- `MDRE_PARITY_MIN_COMMIT_MIB` 指定 Windows 系统提交限额所需的剩余空间，取正整数，单位为 MiB。例如设为 `1536` 时，`CommitLimit - CommittedBytes` 低于 1,536 MiB 就等 5 秒再查。物理内存仍有空余时，系统提交量也可能接近上限。检查不会预留内存，若其他进程在启动后大量申请内存，测试仍可能中断。

每条命令在开头打印本次数据目录，样本分别写入其中的 `measurements.json`。将 `bench.ts` 和 `search.ts` 生成的两个 JSON 文件的绝对路径依次传给 `node node_modules/tsx/dist/cli.mjs test/parity/results.ts`，可重新汇总配对样本。脚本检查轮次、运行顺序、事件数与搜索命中数，缺失或多出的样本会报错。综合滚动固定每轮 120 个间隔。脚本从逐帧记录重新计数，核对三个阈值的每轮占比，再按总次数计算平均占比，避免相同的长帧总数因浮点累加顺序不同而产生差值。

[综合测试](../test/parity/bench.ts)在两个版本中反复查询同一批文件，路径长度可能影响后面的长文档打开时间。每轮资料和样本仍然隔离。[目录名](../test/parity/benchPaths.ts)改用等长的 `reference` 和 `candidate`，轮次按本组最大序号的位数补零。`fixtureDirectoryUnits` 记录该目录完整绝对路径的 UTF-16 长度，不记录本机路径。综合与单独启动的复算都会拒绝长度不一致、无效或部分缺失的记录。旧版所有记录都没有该字段时仍可复算，但不能据归档位置推断长度。复测长文档打开时，分别比较相同长度的两版，必要时另换长度重测并保留两组，见[样本路径长度](../../../docs/TESTING.md#综合测试的样本路径长度)。

启动从创建进程计至正文可编辑，分别使用新建测试资料和第二次启动。内存统计整个进程树，以 MiB 为单位。输入、切换和文档打开等待字体及两次动画帧回调。汇总保留中位数、P95、均值和极值，差值按新版减旧版计算。长帧比例用均值，输入和帧耗时用合并样本的 P95，其余主要指标用中位数。

要复算[相对原 Electron 的 16 项目标](../../../docs/TESTING.md#性能验收方法)，将三个测试各自生成的 `measurements.json` 路径依次作为 `$benchFile`、`$searchFile` 和 `$scrollFile`。三组必须同轮数、同一对程序，保留各自的 `programs.json` 及滚动目录的 `summary.json`。第三个参数会启用逐帧复核。输出的 `acceptance` 列出达标数、未达标项和逐项目标，`metrics` 保留原始精度的统计结果。

```powershell
node node_modules/tsx/dist/cli.mjs test/parity/results.ts $benchFile $searchFile $scrollFile
```

`search.ts` 默认按旧版 300 毫秒、当前工作区 100 毫秒分别校验快速打开。对照两个 Tauri 程序时加 `--tauri-baseline`。若两版都使用当前等待，在最后追加 `--quick-waits=100,100`，复测两个旧版用 `--quick-waits=300,300`。这些参数只指定预期值，不改变程序行为。等待不同时，汇总保留可见耗时和两版等待值，迁移评分把该项标成 `different-quick-waits`。

普通程序可直接运行 `node node_modules/tsx/dist/cli.mjs test/parity/hostTimings.ts $results $windows render 8`。每个新窗口按顺序打开千段正文、万段正文、千段带列表续行的正文及万段带列表续行的正文。记录请求发起时的可见性与焦点、文件到达编辑器、解析、挂载前的准备、挂载、样式、布局和连续两帧。布局后同时安排零延时定时器，便于判断帧回调变慢时普通定时器能否执行。

页面的 `totalMs` 从发起请求算到 DOM 更新后的第二次帧回调。测试端的 `elapsedMs` 包含调用页面发起打开（`dispatchMs`）、等段落数匹配（`waitForBlocksMs`）、等字体和两帧就绪（`settleMs`）。页面和测试端各用自己的时钟，两组时长互有重叠，都不等同于屏幕显示时间。

要把同一次快速打开、文档读取与页面事件对齐，可另建诊断程序。沿用离线工具和普通生产前端，在单独的 PowerShell 会话中从 `packages/desktop` 运行，`$probeDist` 指向专用的新输出目录。不要使用测试驱动前端或带前端路径覆盖的 `TAURI_CONFIG`。这会替换 Cargo 目标目录的 release 程序，之后制作普通版本须重新构建宿主。

```powershell
cargo.exe build --manifest-path src-tauri/Cargo.toml --release --locked --offline --features parity-tests
if ($LASTEXITCODE) { throw 'Diagnostic build failed' }
$env:MDRE_TAURI_DIST = $probeDist
node src-tauri/scripts/windows.mjs --stage-only --no-installer --no-zip
if ($LASTEXITCODE) { throw 'Diagnostic staging failed' }
$probe = Join-Path $probeDist 'mdRE-Tauri-win-x64/mdre.exe'
node node_modules/tsx/dist/cli.mjs test/parity/hostTimings.ts $results $probe search 16 input
node node_modules/tsx/dist/cli.mjs test/parity/hostTimings.ts $results $probe open 8
node node_modules/tsx/dist/cli.mjs test/parity/hostTimings.ts $results $probe layout 8
node node_modules/tsx/dist/cli.mjs test/parity/hostTimings.ts $results $probe render-host 8
node node_modules/tsx/dist/cli.mjs test/parity/hostTimings.ts $results $probe save 32
node node_modules/tsx/dist/cli.mjs test/parity/hostTimings.ts $results $probe save 8 16
```

`search` 用最后一个字符的 `keydown` 作为总耗时起点。当前程序用 `search 16 input`，从文字提交计工作区等待。按松键查询的旧程序用 `search 16 keyup`，省略最后一项也按旧程序的方式计时。参数只选校验起点，不改变实际等待。每个新窗口轮换首个查询，其余三项依次循环，每窗按同一顺序重复三次。窗口数取 4 的倍数时，四种查询作为首项的次数相同。迁移评分仍用 `search.ts` 原有顺序。

`render-host` 使用和 `render` 相同的四份样本及 1,200 × 800 视口，并拆分 `requestToUpdateMs`。其中 `ingressMs` 是从页面发起到 Rust 收到请求，`toStoreMs` 是从 Rust 开始发送至页面更新。不要把两者与包含它们的总时长重复相加。

`layout` 使用与 `open` 相同的文档和顺序。只在测试窗口的当前选区对象上观察编辑器对 `anchorNode` 的读取，记录起止时间、结果是否为空、文档可见性和焦点。每次打开后恢复原访问方式。`firstAnchorMs` 仅在编辑树替换结束与观察到 DOM 更新之间有读取时出现，取这个区间的首次读取耗时。它可能包含等待样式重算和布局的时间，与累计用时重叠。单独运行 `open` 核对观察对结果的影响。

[探针](../test/parity/hostTimings.ts)只为隔离子进程启用计时，按每窗 16 次请求估计两端时钟的偏移区间。Rust 通过标准错误输出固定阶段、数字查询标识和相对时间。每窗记录时钟不确定度，跨进程间隔在误差内可为负。目录查询逐次核对可见结果和取消事件。文档打开核对正文、段落数和列表项数。布局与样式的累计耗时可与挂载等阶段重叠。每组保留 `timings.json`，诊断程序不用于打包或迁移评分。

`save` 沿用 `item-fences --save` 的四份万段文档和轮换顺序。在每个窗口逐次确认保存前最后一个检查点和保存请求都落在对应的页面计时区间。记录从请求到 Rust 入口、解码和获取会话、更新会话、返回页面的耗时。另对保存中的准备、原子写入、更新元数据和回执分段。计时只覆盖调用边界，不能把整个检查点往返当成写盘时间。

`save 32` 使用 32 个独立窗口，每份文档保存一次。`save 8 16` 使用 8 个窗口，每份文档保存 16 次，首次保存后保持光标位置，每增加一个字符就再保存。每次校验编辑器、保存回执和文件字节。最后依次关闭、重开各个标签，检查累积修改和代码块。连续保存用于排查偶发延迟，汇总时与每份文档只存一次的记录分开。

要复测新窗口和已输入过表情的窗口，用普通程序运行 `node node_modules/tsx/dist/cli.mjs test/parity/inputTimings.ts $results $windows 8 1000`，再把最后一项改为 `10000`。每窗重复同一序列四次，逐次按 `Ctrl+S`，核对保存事件与磁盘字节，最后关闭并重新打开。每窗写入同一份 `timings.json`。其中 `markers` 依次为 `beforeinput` 捕获与冒泡、`input` 捕获、处理后的微任务、字体就绪和两次帧回调。时间戳与帧、定时器、焦点、字体和保存事件使用同一页面时钟。外部调用只记录时长。按窗口配对比较时须取同一序列位置。这项诊断使用文本插入，不覆盖真实输入法候选。

在上述命令末尾加 `--compile`，可单独复查首字事件处理中的脚本编译。千段文档可运行 `node node_modules/tsx/dist/cli.mjs test/parity/inputTimings.ts $results $windows 8 1000 --compile`。[计时器](../test/parity/inputCompilation.ts)用首尾两个页面标记对齐 WebView2 的追踪时钟，保留该渲染线程的 `V8.CompileCode` 区间（`compilation.spans`，单位为毫秒）。`compileEvents` 是与当前字符处理重合的编译事件数，`handlerCompileMs` 是这些区间在 `markers[2]` 和 `markers[3]` 之间的并集时长。追踪有额外开销，结果存放在独立的 `input-compile-*` 目录中，与常规时序分开比较。

观察超过 100 毫秒的帧间隔时，可单独使用 `--vsync`。普通程序运行 `node node_modules/tsx/dist/cli.mjs test/parity/inputTimings.ts $results $windows 8 10000 --vsync`，保存诊断程序运行 `node node_modules/tsx/dist/cli.mjs test/parity/hostTimings.ts $results $probe save 8 16 --vsync`。两次都使用新的测试目录。无需更改显示设置。

[WebView2 追踪](../test/parity/webviewTrace.ts)将 `GpuVSyncThread` 的 `WinVSyncProvider::GetVSyncIntervalIfAvailable` 事件保存在每窗的 `vsync.queries`。用 `start`、`end` 与页面的帧回调或保存时间区间求交集，单位为毫秒。`cpuMs` 是线程实际使用的 CPU 时间，缺失时不能按零计算。输入测试的 `vsync.driftMs` 是窗口内两次标记的时钟偏差之差。保存测试按文档分段追踪，`vsync.driftMs` 取每窗四段中最大的绝对值。对照 Rust 时间戳时还要考虑每窗的 `uncertaintyMs`。不同 WebView2 版本可能不报告这项事件，数据缺失时脚本会报错。

单独测启动时，在 `bench.ts` 的参数末尾加 `--startup-only`。同为 Tauri 时先写 `--tauri-baseline`。照常等到正文可编辑，结束计时后再读取导航、首页响应、DOM 就绪、宿主调用及焦点。用 `node node_modules/tsx/dist/cli.mjs test/parity/results.ts <startup.json>` 复算。保留同目录的 `programs.json`。普通综合对照和搜索也会记录程序摘要，复算时两份摘要必须一致。历史 Electron 对照若两边都没有摘要，仍可读取。

保存计时结束后，[bench.ts](../test/parity/bench.ts) 按 UTF-8 回读样本，把 CRLF 统一为 LF 并去掉末尾空白，再比较正文。要验证文件字节、BOM 和换行，另跑[编码往返测试](tests/encoding.rs)，并对比目标格式下的预期字节与实际文件。

`scroll.ts` 使用与主测试相同的 55 张表格。在 1200 × 802 视口和 150% 缩放下，每轮检查每版 1,200 次滚动的实际位置。保存逐帧记录和 `summary.json`，按双刷新周期、向上取整到 0.1 ms 的双周期、33.34 ms、50 ms 和 100 ms 分别计数，并提供中位数、P95、P99 和最大值。测量的是 `requestAnimationFrame` 回调时间差，无法据此直接得出显示器漏画了多少帧。

默认按各自的实际布局测量，视口、编辑区大小和滚动位置不同会终止对照。若确认差异来自两个版本预留的界面空间，另起一组，在命令末尾追加 `--editor-height=705`。这里的 705 要换成实际测得的较小编辑区高度。脚本在表格加载后记录原高度，对测试窗口的编辑区设置相同的 `max-height`，等布局稳定才开始滚动。不改变产品布局和偏好。复算时检查每版自然高度是否稳定、实测高度是否等于两版自然高度的较小值。不能混用原生与受限视口记录。结果中的 `editorHeights` 列出原高度和实测值，报告时注明限制条件。
