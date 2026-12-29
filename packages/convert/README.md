# mdre-convert

Windows Tauri 版在进程内完成文档转换。[桌面宿主](../desktop/src-tauri/src/conversion.rs)接收提交待处理编辑后的正文快照、标题、语言与扩展开关。[转换库](src/lib.rs)只接收字节和受控的图片读取回调，不启动外部程序。原有 `mt::` 通道、`showPandocConvert` 偏好键和[共享格式清单](../desktop/src/shared/pandocFormats.ts)保留，旧配置与 Electron 对照版可以继续使用。

## 格式与内容

| 方向 | 当前入口 |
| --- | --- |
| 导出 | DOCX、ODT、RTF、EPUB 3、LaTeX、reStructuredText、Org mode、MediaWiki、Textile |
| 导入 | `.docx`、`.odt`、`.epub`、`.html`、`.opml`、`.tex`、`.latex`、`.ltx`、`.rst`、`.rest`、`.org`、`.wiki`、`.dokuwiki`、`.textile` |

[Markdown 读入器](src/markdown.rs)基于 pulldown-cmark 生成段落、标题、引用、嵌套列表、任务、代码、表格、链接、图片、脚注和公式。跟随编辑器的 CJK 强调、提醒块、扩展列表、上下标、高亮、行内差异、多行引用、脚注和数学定界符开关。行内差异保留原样文本与静态样式，和审阅修订分开处理。DOCX 和 RTF 用 Word 原生编号及[可编辑的公式](src/math/word.rs)，ODT 和 EPUB 使用 MathML。读不懂的数学表达式尽量保留为 TeX。RTF 另外提供文本回退，不同阅读器对公式、脚注和嵌套编号的支持有差异。

[表格模型](src/model/table.rs)保留单元格的行列跨度、表头、相对列宽、对齐方式和表题。普通表格输出可编辑的 Markdown 管道表，复杂表格、图注及定义列表按需使用[受限的静态 HTML](src/html/structure.rs)。Org 的普通表格使用列标记，合并时使用 [table.el 网格](src/rst_grid.rs)，用显示宽度计算中日韩列边界。兼容旧版 `# mdRE table spans` 注释。图片数据可以复用，同一张图各次出现的大小、说明和标题独立保留。Word 另存的文档同时带有矢量原图和位图预览时，优先使用包内通过静态检查的 SVG，无法识别时再检查预览图。

[文本格式](src/text.rs)在标记和中文紧邻时按目标格式处理边界。reStructuredText 使用[转义空格](https://docutils.sourceforge.io/docs/ref/rst/restructuredtext.html#escaping-mechanism)，Org 在必要处使用[零宽空格](https://orgmode.org/manual/Emphasis-and-Monospace.html)，Textile 用方括号限定强调或链接范围。Org 的零宽空格可能出现在其他程序复制出的纯文本中。读回时保留普通文字和代码内部的零宽空格。

扩展编号列表使用各目标支持的层级标记。ODT 同时记录样式和首项的起始值，MediaWiki 和 Textile 需要扩展编号时使用嵌套的列表标签。Org 保留数字列表结构，用 `#+attr_html` 补充罗马数字、字母和括号样式。其他阅读器可能显示为普通数字。

[EPUB](src/import/epub.rs)按阅读顺序解析跨章节链接，区分各章同名脚注，并从附属页读取被正文引用的注释。[OPML](src/import/opml.rs)逐条处理大纲备注中的 HTML、Markdown、局部脚注和定宽表格。

保存对话框确认后才读取图片。宿主用文档目录解析相对路径，检查窗口授权、目标文件版本和同名资源。网络图片走宿主现有 HTTP(S) 图片读取逻辑。DOCX、ODT、EPUB 和 RTF 内嵌图片。其余格式保留图片链接，按需将本地图片写入输出目录。LaTeX 对 PNG、JPEG 以外的本地图片额外生成同名加 `.png` 的静态副本，正文引用副本，原图片保留。RTF 和 LaTeX 通过 [Windows Direct2D](../desktop/src-tauri/src/conversion/svg.rs)渲染支持的静态 SVG。含脚本、外部引用或不支持元素的 SVG 会报错。取消操作或转换出错不会报告成功。

[导入](src/import.rs)生成未保存的 Markdown 草稿。导入路径来自文件选择器、当前窗口的读取范围或 WebView2 的实际拖放。窗口外的拖放授权只在当前窗口内生效，匹配整个文件列表，一次有效，10 秒后过期。文档包中的图片随正文以内嵌数据保留，读取包内相对引用时不访问本地文件或网络。HTML 按静态 DOM 处理。

### LaTeX 宏

[静态展开器](src/import/markup/latex/templates.rs)可处理普通命令、带分隔符的 `\def`、`\let`、命令与环境副本、`\newenvironment` 和常见的文档命令与环境。支持星号、可选值、定界参数、上下标参数、环境正文、参数默认值之间的引用，以及对布尔值、缺省值和空值的判断。[参数处理器](src/import/markup/latex/templates/parameters/process.rs)支持去空白、反转布尔值、按分隔符拆分参数和列表，并能用 `\ProcessList` 逐项应用已定义命令。拆分时跳过花括号内的分隔符和控制字内部的同名片段。语法参照 [LaTeX 命令指南](https://www.latex-project.org/help/documentation/usrguide.pdf)和 [xparse 的默认值规则](https://mirror.ctan.org/macros/latex/contrib/l3packages/xparse.pdf#page=5)。

数学命令包括 `\DeclareMathOperator` 和 `\DeclarePairedDelimiter`、`X`、`XPP` 三种定界符声明。支持矩阵、分段函数和对齐环境。Markdown 公式内的定义仅在本条公式生效。正文识别常用的 `\definecolor`、`\colorlet`、`\textcolor` 和字号命令，分组结束后恢复外层定义。识别行末注释和转义符，保留网址及原样代码中的百分号。

不加载宏包，不调用 TeX，不执行文件操作或任意条件程序。每个定义至多 9 个参数，展开器限制为 256 个定义、12 层调用、32,768 次调用和 4 MiB 展开量。正文中不能展开的命令和公式尽量保留源码。复杂导言区、原样参数和动态生成的命令名无法逐项转回 Markdown。

## 审阅与排版

- 普通 [import](src/import.rs) 和拖放读取定稿。通过文件选择器选择 DOCX 或 ODT 时，可显式请求 `import_with_review`。支持的[修订标记](src/model/review.rs)用受限的 HTML 行内标签保留。Word 导出生成原生的插入、删除、段落标记、表格行和范围批注。ODT 按[修订区域](src/odt/review.rs)写出，读取时还原删除的正文。保存审阅草稿时会保留删改原文与署名。直接从审阅草稿生成 RTF 和 EPUB 时，行内增删仍会留下带标记的旧文与新文。请勿将它当作已清理的定稿。
- DOCX 的[文字格式修订](https://learn.microsoft.com/en-us/dotnet/api/documentformat.openxml.wordprocessing.runpropertieschange?view=openxml-3.0.1)用 `format-change` 包裹当前文字。`data-before` 记录原有的粗体、斜体、删除线、下划线、高亮和上下标。[字体与颜色](src/model/typeface.rs)另用 `data-before-style`、`data-before-fonts` 等保存原值，区分西文、东亚和复杂文字的字体、字号、前景色、高亮与底纹。取消单独的字体或颜色设置时，按字符样式、正文段落样式及其基样式查找覆盖值。受影响的属性还可回退到文档默认值。优先解析包内[主题和色彩映射](src/import/docx/theme.rs)，按 [Word 的主题色规则](https://learn.microsoft.com/en-us/openspecs/office_standards/ms-oi29500/8229a077-7fc8-4fba-96cc-c77b6a4fc768)计算明暗。写出具体颜色和字体，主题绑定和未安装字体的外观可能变化。
- [段落格式修订](https://learn.microsoft.com/en-us/office/open-xml/word/how-to-accept-all-revisions-in-a-word-processing-document)用段尾的空 `paragraph-format-change` 标记保存对齐、缩进、间距和方向等属性，写回时重新生成 Word 属性。[ODF 的格式修订](https://docs.oasis-open.org/office/OpenDocument/v1.3/OpenDocument-v1.3-part3-schema.html#element-text_format-change)未规定如何保存原样式。mdRE 导出的 ODT 用自动样式关联原字符格式，供本库回读。其他软件可能只保留当前格式。
- [嵌套修订](src/docx/review.rs)按层处理插入和删除。跨链接、同类嵌套或交叉范围可分成多个记录。公式内部的改动按修改前后两条完整公式表达，分别保留各侧首条适用的署名与时间。可接受或拒绝整条替换，原有的逐字符历史、列表级别和跨段移动不保证往返。
- 批注用 `id` 配对，回复的 `data-reply-to` 指向先前批注，`data-resolved` 表示已解决。导出时重新分配标识符，父批注缺失时保留独立批注。DOCX 用[最后一段的标识符](https://learn.microsoft.com/en-us/openspecs/office_standards/ms-docx/9660dacc-2ceb-4352-87d2-42ba1184f522)连接回复。ODT 采用 [LibreOffice 的批注扩展](https://github.com/LibreOffice/core/blob/master/xmloff/source/text/txtflde.cxx#L1687-L1701)。Word 直接打开 ODT 时可能把回复拆成独立批注。
- [页眉和页脚](src/model/page.rs)用纯文本与 `{{page}}`、`{{pages}}` 表示。文首支持 `page-size`、`page-margins`（上右下左）、`page-distances`（页眉和页脚距边界）、`page-number-start`、`page-number-format`（`I`、`i`、`A` 或 `a`）、`page-columns`、`page-column-widths`、`page-column-gap` 和 `page-column-rule`。在 `page-header`、`page-footer` 后加 `-first` 或 `-even` 可指定首页或偶数页文本，末尾加 `-align` 控制对齐。用 `page-different-first: true` 保留空白封面。见[文首示例](../../docs/user/PORTABLE.md#纸张和分节)。
- 第一节以后的设置随独立的空 `div` 保存。位置表示新节开始，`data-page-section` 决定分节类型，其他 `data-page-*` 属性复用文首字段。DOCX 和 RTF 支持另起一页、连续、奇数页、偶数页和换栏。ODT 用主控页切换版式，复杂换节可能另起一页。[分栏](src/model/page/columns.rs)既支持等宽栏，也支持逐栏设置宽度和栏距。ODT 按 [ODF 1.3 的栏宽与缩进规则](https://docs.oasis-open.org/office/OpenDocument/v1.3/os/part3-schema/OpenDocument-v1.3-os-part3-schema.html#element-style_column)换算。跨页表格和复杂页眉仍可能有差异。
- 正文图片继续接受 `float`、`margin-left`、`margin-right`。行内图片受当前栏或单元格的可用宽度约束。[浮动对象](src/model/anchor.rs)用两条独立的轴保存参照系和偏移或对齐，例如 `data-anchor-x="page -11.9pt" data-anchor-y="paragraph 12pt"`。可记录环绕方式、侧边、四向间距、轮廓、前后层级、重叠、锁定、裁剪、旋转和翻转。[旧式 VML](src/import/docx/picture.rs)与 RTF 的单轴镜像需要换算旋转方向。外部源地址不会触发读取。
- [相对位置和尺寸](src/model/anchor/relative.rs)与固定回退值独立保存。例如 `data-relative-x="15.4%" data-relative-width="margin 10.8%"` 使横向位置按锚点的参照系计算，宽度按页边距之间的可用宽度计算。DOCX 使用 [Word 的 wp14 百分比属性](https://learn.microsoft.com/en-us/openspecs/office_standards/ms-odrawxml/1a38a99a-16ae-420d-8c79-23dc2e922717)和兼容位置。RTF 取到 0.1%。在 mdRE 中经 ODT 和 EPUB 转回 DOCX 时可以还原这些设置，其他阅读器可能只使用固定尺寸。
- DOCX 和 RTF 支持定位表格、矩形文字框及[组合图形](src/model/group.rs)。[Word 图组](https://learn.microsoft.com/en-us/openspecs/office_standards/ms-odrawxml/93dfd142-15e0-4653-ab77-02cee470ccff)中的图片、文字框和子组先换算到页面或段落坐标，导出时还原局部坐标。ODT 使用图框、轮廓和图组，另用扩展属性记录部分锚点及浮动表格信息。EPUB 和编辑器可按正文顺序显示。不同阅读器可能重排间距、层级和表格。不支持的形状或复杂文字框尽量保留可读内容。
- [公式](src/math/notation.rs)按结构转成 Office Math 或 MathML。分式、根式、上下界、矩阵、分段函数、条件概率分隔符、上下花括号、方框和消去线使用可编辑对象。MathML 附 TeX 原文。RTF 同时提供文本回退。Word [重复脚注](src/model/notes.rs)引用尽量共用稳定的脚注和书签，使用 NOTEREF 交叉引用。部分应用另存 ODT 会把修订展平，或将重复引用转为静态数字。

## 边界

- 导出正文最多 8 MiB、65,536 行，解析事件最多 262,144 个，允许 40 层嵌套。带内嵌图片的草稿总长可到 64 MiB。转换时用短标记暂代可识别的大型 Base64 图片地址，替换后的正文仍须满足 8 MiB 限制。代码块、普通文字及未被图片消费的地址不能借用图片额度。
- 图片最多 1,024 个来源，合计最多 96 MiB，单张最多 32 MiB。静态 SVG 另有 4 MiB 和尺寸限制。表格最多 256 列，展开后最多 250,000 个单元格，Word 表格最多 63 列。
- 导入文件最大 128 MiB，文本和单个 XML 最大 32 MiB，输出 Markdown 最大 64 MiB。只在内存中读取未加密 ZIP32 的存储和 Deflate 条目，核对名称、目录、边界、CRC 和解压长度。最多 8,192 个条目，每个最多 48 MiB，合计最多 160 MiB。最多 256 个正文节。超出限制或文件损坏会返回错误。
- Windows 版的 HTML、PDF 导出和打印继续使用现有桌面路径。应用运行、构建、打包及常规测试均无需 Pandoc，显式对照测试可使用独立的旧版可执行文件。

## 验证

按 [Windows 宿主说明](../desktop/src-tauri/README.md#离线检查)准备本地工具和正式前端，在 `packages/desktop/src-tauri` 运行以下命令。

```powershell
cargo.exe test --locked --offline -p mdre-convert
cargo.exe clippy --locked --offline -p mdre-convert --all-targets -- -D warnings
cargo.exe test --locked --offline --test conversion --test pandoc
```

[库内测试](src/tests.rs)检查包结构、XML、样式、表格和写入边界。[读入测试](src/tests/readers.rs)覆盖双向转换、独立拼装的第三方文档、损坏输入、图片与资源限制。[宿主测试](../desktop/src-tauri/tests/conversion.rs)检查文档快照、授权、取消、路径冲突和完整 GFM 样例集。

[独立对照测试](../desktop/src-tauri/tests/conversion/quality.rs)分别用原版读入器和写出器检查合并范围、图注和定义列表、行内与浮动图片数量、脚注内容、公式、中文混排、代码和列表结构。审阅样例逐一验证两层、三层插入和删除组合的定稿与原文，以及公式替换的两种视图。宏样例检查展开后的正文和原生数学对象。编号测试分别检查每个子列表的父级、起始位置及项目数。支持范围按格式分别断言，个别读取器会把合并表展平或忽略 MathML。运行对照测试需把 `MARKTEXT_PANDOC` 指向已有参考程序，随后执行 `cargo.exe test --locked --offline --test conversion -- --ignored`。

构建 `parity-tests` 调试程序后，从 `packages/desktop` 运行 `pnpm exec tsx test/parity/nativeConversion.ts <调试程序绝对路径>`。可选第二个参数是旧版参考程序的绝对路径，只供测试驱动回读。该测试用仓库外的临时资料和文件副本核对 9 个菜单命令、14 种导入、两种编辑模式、取消和错误事件。核对 CJK 强调、高亮、行内差异和多行引用。另用带合并表格、浮动图表、旋转图组、文字框、字体颜色、公式、分节与图注的 HTML 拖放样例检查未保存的最后一次编辑，分别导出 DOCX、ODT、EPUB 后读回。打包后用 [package.ts](../desktop/test/parity/package.ts)逐项比对 ZIP、安装包和运行目录的清单与散列。

如需在已安装 Word 的机器上复核兼容性，在专用测试目录用含多级编号、任务列表、脚注、行内公式及图片的 Markdown 样本导出 DOCX。用 Word 将该文件分别另存为新的 DOCX 和 ODT，再将两份副本拖入 mdRE。检查新草稿中的父子层级、跨段续编、复选框、脚注链接、公式位置和图片说明。Word 在 ODT 中可能把一个嵌套列表拆成多段，外层空项只表示缩进。复测时注意是否出现额外编号。

另用独立的 Word 修订副本核对字体、字号、自动文字色、底纹和高亮。将修改过分子或删除过分式的公式分别接受、拒绝，核对读回的整条表达式。用同一张图片的多次引用验证四种翻转组合、裁剪和负偏移。分别比较 DOCX、RTF、ODT 的实际位置与旋转角，检查嵌套图组移动和编辑后仍能打开。最后把 Word 另存的 DOCX 和 ODT 再次导入，区分文件中的信息和阅读器显示差异。
