# 应用数据目录

mdRE 在下面的目录存放首选项、窗口状态和待恢复的文档。

| 系统 | 默认目录 |
| --- | --- |
| Windows | `%APPDATA%\mdre` |
| macOS | `~/Library/Application Support/mdre` |
| Linux | `$XDG_CONFIG_HOME/mdre`，未设置时使用 `~/.config/mdre` |

开发模式使用 `mdre-dev`。使用 `--user-data-dir` 可以指定目录，Windows 和 Linux 也支持[便携模式](PORTABLE.md)。

| 文件或目录 | 用途 |
| --- | --- |
| `preferences.json` | 应用首选项 |
| `keybindings.json` | 自定义快捷键 |
| `state/application-state.json` | 窗口、工作区、打开的文档和阅读位置 |
| `recovery/` | 未保存文档内容的恢复记录 |
