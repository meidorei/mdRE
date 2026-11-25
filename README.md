<p align="center"><img src="packages/desktop/static/logo-96px.png" alt="mdRE" width="96" height="96"></p>

# mdRE

mdRE 是一款桌面 Markdown 编辑器，支持所见即所得和源码编辑。可以用标签页管理文档，通过大纲跳转，在文件夹中搜索，并将文档导出为 HTML 或 PDF。

## 使用

- [快速入门](docs/user/README.md)
- [Markdown 语法](docs/user/MARKDOWN_SYNTAX.md)
- [应用数据目录](docs/user/APPLICATION_DATA_DIRECTORY.md)
- [便携模式](docs/user/PORTABLE.md)

## 开发

桌面应用位于 `packages/desktop`，Muya 编辑引擎位于 `packages/muya`。根工作区使用 Node.js ≥ 22.12.0 和 `pnpm@10.33.4`。

在依赖已准备好的工作区运行以下命令。

```sh
pnpm run dev
pnpm run typecheck
pnpm run test:unit
pnpm run build:unpack
```

`build:unpack` 将开发验证用的桌面编译产物写入 `packages/desktop/out/`。平台打包命令将 mdRE 发行文件写入 `dist/mdre/`。

## 许可证

[MIT](LICENSE)
