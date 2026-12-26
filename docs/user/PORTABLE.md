# 便携模式

想把 mdRE 和设置放在一起，可使用 Windows 解压版或 Linux 解压目录。只想单独存放设置时，可以直接[指定数据目录](#指定数据目录)。

[快速入门](README.md) · [应用数据目录与备份](APPLICATION_DATA_DIRECTORY.md)

## 在程序旁保存数据

1. 退出 mdRE，将 Windows ZIP 或 Linux tar.gz 完整解压到有写入权限的新目录，保留 `resources/` 等子目录。Windows Rust 版还要保留 `WebView2Loader.dll`。
2. **创建全新的便携资料**时，在程序旁新建下表对应的空文件夹。要迁移旧版资料，跳过这一步，先看[旧便携资料迁移](#旧便携资料迁移)。
3. 启动程序，调整一项偏好设置并退出。确认相应目录中已有 `preferences.json`，重新启动后设置仍生效。

| 版本                                           | 程序旁的数据目录       |
| ---------------------------------------------- | ---------------------- |
| Windows x64 Rust 版（压缩包名含 `mdRE-Tauri`） | `mdre-tauri-user-data` |
| Windows 和 Linux Electron 版                   | `mdre-user-data`       |

如果没有指定目录，程序旁也没有相应的资料夹，程序就用[系统默认目录](APPLICATION_DATA_DIRECTORY.md#找到当前目录)。单独解压 ZIP 不会自动把资料放到程序旁。

## 旧便携资料迁移

先保存需要保留的修改，退出旧版，再按[备份和迁移](APPLICATION_DATA_DIRECTORY.md#备份和迁移)保留副本。将新版完整解压到新目录，保留原版程序。按启动方式选择以下一种做法。

- **新版与旧资料分开放**　在新版目录打开 PowerShell，按下方示例指定实际的旧目录。识别到旧资料后，新版在旧目录旁创建 `mdre-user-data-tauri`。以后用同一条命令或把参数指向生成的新目录。直接双击另一个目录里的程序不会去这里查找。
- **让资料随新版移动**　把已备份的旧 `mdre-user-data` 文件夹复制到新版 `mdre.exe` 旁，保留文件夹名称。首次启动会在旁边创建 `mdre-tauri-user-data`。迁移前不要提前创建这个目标目录，即使它为空也会阻止迁移。

```powershell
.\mdre.exe --user-data-dir "D:\旧版目录\mdre-user-data"
```

两种方式创建的目录名称不同。如果看不到原来的草稿，先核对启动参数和实际的数据目录。复制或移动资料后，检查引用绝对路径的图片、截图和最近文档能否打开。迁移后两个版本的设置与草稿各自独立，详见[迁移与回退](APPLICATION_DATA_DIRECTORY.md#从-electron-版迁移到-rust-版)。

## 指定数据目录

下面的示例在程序所在目录运行，使用同级的 `profile` 存放数据。Windows PowerShell 可用以下命令。

```powershell
.\mdre.exe --user-data-dir ".\profile"
```

Linux 解压版可用以下命令。

```sh
./mdre --user-data-dir "./profile"
```

命令行参数优先于程序旁的数据目录。Rust 版把全新的目录直接用作资料目录，遇到可识别的旧版资料则按上面的规则创建独立副本。相对路径从启动命令的工作目录解析，快捷方式或脚本建议使用带引号的绝对路径。AppImage 等没有固定可写解压目录的运行方式也可显式指定外部目录。

切换前先退出应用。要使用系统默认目录，启动时去掉参数，并确保程序旁没有上述两种便携目录。可将它们完整备份后改名保留。同一版本系列升级解压包时，先单独备份正在使用的数据目录，再将副本放在新程序旁或继续使用原启动参数。

## 随包使用 Pandoc

部分 Windows x64 解压包在 `resources\pandoc\pandoc.exe` 附带 Pandoc。打开“偏好设置 → 图片与导出 → Pandoc 转换”，核对检测到的路径。带有随包 Pandoc 的新配置默认显示转换菜单，已有配置沿用用户选择。

启用后，从“文件 → 使用 Pandoc 转换”选择 Word、OpenDocument、EPUB 等格式。若显示“未找到”，仍可通过“文件 → 导出”生成 HTML 和 PDF。含网络图片或使用远程图表服务的文档，离线时请另行检查资源是否完整。
