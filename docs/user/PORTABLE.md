# 便携模式

想把 mdRE 和设置放在一起，可使用 Windows 解压版或 Linux 解压目录。只想单独存放设置时，可以直接[指定数据目录](#指定数据目录)。

[快速入门](README.md) · [应用数据目录与备份](APPLICATION_DATA_DIRECTORY.md)

## 在程序旁保存数据

1. 退出 mdRE，将 Windows ZIP 或 Linux tar.gz 完整解压到有写入权限的目录，保留 `resources/` 等子目录。
2. 在 `mdre.exe` 或 `mdre` 所在的目录新建 `mdre-user-data` 文件夹。启动前就要建好。
3. 从这个目录启动程序，调整一项偏好设置并退出。确认 `mdre-user-data/preferences.json` 已写入，重新启动后设置仍生效。

以 Windows 解压版为例，目录结构如下。

```text
mdRE/
├── mdre.exe
├── resources/
└── mdre-user-data/
    └── preferences.json
```

只解压程序时，mdRE 仍使用系统默认数据目录。新建空的便携目录会得到一套独立设置，原有数据不会自动迁入。要沿用原设置，请先按[备份和迁移](APPLICATION_DATA_DIRECTORY.md#备份和迁移)保留副本。

## 指定数据目录

下面的示例在程序所在目录运行，使用同级的 `profile` 存放数据。Windows PowerShell 可用以下命令。

```powershell
.\mdre.exe --user-data-dir ".\profile"
```

Linux 解压版可用以下命令。

```sh
./mdre --user-data-dir "./profile"
```

命令行指定的目录优先于 `mdre-user-data`，两者均未使用时才回到系统默认目录。相对路径从启动命令的工作目录解析，快捷方式或脚本建议使用带引号的绝对路径。AppImage 等没有固定可写解压目录的运行方式也可显式指定外部目录。

切换前先退出应用。要回到原配置，启动时去掉参数，并确保程序旁没有名为 `mdre-user-data` 的目录。可将该目录完整备份后改名保留。升级解压版时，先把旧数据目录单独备份，再将副本放在新程序旁。

## 随包使用 Pandoc

部分 Windows x64 解压包在 `resources\pandoc\pandoc.exe` 附带 Pandoc。打开“偏好设置 → 图片与导出 → Pandoc 转换”，核对检测到的路径。带有随包 Pandoc 的新配置默认显示转换菜单，已有配置沿用用户选择。

启用后，从“文件 → 使用 Pandoc 转换”选择 Word、OpenDocument、EPUB 等格式。若显示“未找到”，仍可通过“文件 → 导出”生成 HTML 和 PDF。含网络图片或使用远程图表服务的文档，离线时请另行检查资源是否完整。
