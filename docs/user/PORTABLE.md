# 便携模式

在 Windows 或 Linux 上，把便携发行包解压到有写入权限的目录。在可执行文件所在目录里创建 `mdre-user-data`，然后启动 mdRE。mdRE 将在这里保存[应用数据](APPLICATION_DATA_DIRECTORY.md)。

也可以在启动时通过 `--user-data-dir` 指定数据目录。

## 随包使用 Pandoc

含 Pandoc 的 Windows x64 便携包解压后，在“文件 → 使用 Pandoc 转换”中可以离线导出 Word、OpenDocument、EPUB 等格式。“设置 → 图片与导出 → Pandoc 转换”会显示实际使用的可执行文件路径，也可以在这里打开或隐藏转换菜单。
