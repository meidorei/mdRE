# mdRE 的 GPUI 独立窗口实验（已停止）

本分支留存 [Issue #5](https://github.com/meidorei/mdRE/issues/5) 的 Windows x64 只读原型。桌面版继续沿用 Tauri 2、Rust、Vue、Muya 和 CodeMirror，后续工作见[重构交接](../../../docs/HANDOFF.md#下一项建议)。原型未接入常规构建，也没有改变 Tauri 或 Electron 入口。

独立窗口用 GPUI 0.3.0 绘制，复用了 [muya-text](../../muya/rust/src/lib.rs) 的块扫描、行内扫描和字数统计，以及桌面版字体、图标和部分中文文案。原型的标题栏、菜单、标签、目录及正文排版与 Vue 版仍有差异。它只读取明确打开的文档，不写入文件、偏好或会话。编辑、输入法、保存、图片及完整的 Markdown 语法均未接入。

## 构建和运行

在仓库根目录执行。使用已准备好的 Node.js、Rust 1.100.1（`x86_64-pc-windows-gnu`）和 MinGW-w64 GCC 16.2.0（含 `windres`）。重建前先关闭相同配置的窗口。

```powershell
node packages/desktop/src-gpui/scripts/windows.mjs build --release
.\temp\gpui-tools\target\x86_64-pc-windows-gnu\release\mdre-gpui.exe
```

去掉 `--release` 可构建 `debug` 版。构建、测试和 Clippy 均使用 `--locked --offline`。首次准备或缺少依赖时，先按仓库约定取得下载授权，再运行 `node packages/desktop/src-gpui/scripts/windows.mjs fetch`。该命令在新缓存里复用已有的 Cargo 索引和包归档，再按 [Cargo.lock](Cargo.lock) 从 crates.io 补齐 Windows GNU 目标的依赖。

| 路径 | 用途 |
| --- | --- |
| `temp/tauri-tools` | 复用 `rust/bin` 和 `mingw64/bin`，可用 `MDRE_TAURI_TOOLS` 指定已有工具目录 |
| `temp/tauri-tools/cargo-home` | 仅在准备缓存时读取 `registry/index` 和 `registry/cache`，可用 `MDRE_TAURI_CARGO_HOME` 指定 |
| `temp/gpui-tools` | 独立的 `cargo-home`、`target`、`shaders` 和 `tmp`，可用 `MDRE_GPUI_WORK` 整体调整 |

[构建脚本](scripts/windows.mjs) 只为子进程设置环境变量。它用已有 GCC 编译[着色器辅助程序](scripts/shaders.c)，通过 Windows 的 `D3DCompiler_47.dll` 编译锁定的 `gpui_renderer_d3d11` 0.3.0 中的 `shaders.hlsl`。每种构建配置生成 8 组顶点和像素着色器，按源码和配置缓存，通过 `GPUI_SHADERS_DIR` 交给 GPUI 嵌入 EXE。无需另装 `fxc.exe`、MSVC 或 Windows SDK。升级 GPUI 时需重新核对上游的入口名、编译参数和文件名。

## 验证

```powershell
node packages/desktop/src-gpui/scripts/windows.mjs test
node packages/desktop/src-gpui/scripts/windows.mjs clippy
```

无参数时打开空白页。可用 `Ctrl+O` 选择 Markdown 测试副本，也可以在命令行传入一个或多个文件路径。`Ctrl+K` 切换目录，`Ctrl+Shift+B` 切换标签栏，`Ctrl+Tab` 切换文档。用 `Ctrl+Home`、`Ctrl+End` 和翻页键检查长文定位。测试时使用仓库外的副本，保留原文档作对照。
