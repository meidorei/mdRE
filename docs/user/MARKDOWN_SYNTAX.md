# Markdown 语法参考

本指南介绍 mdRE 支持的 Markdown 语法，以及可在「偏好设置 → Markdown」中调整的语法扩展。

[返回 mdRE 快速入门](README.md)

**目录**

- [CommonMark](#commonmark)
  - [标题](#标题)
  - [段落](#段落)
  - [换行](#换行)
  - [分隔线](#分隔线)
  - [强调](#强调)
  - [链接](#链接)
  - [图片](#图片)
  - [引用块](#引用块)
  - [列表](#列表)
  - [字母和罗马数字列表](#字母和罗马数字列表)
  - [代码](#代码)
  - [原始 HTML](#原始-html)
  - [用反斜杠转义](#用反斜杠转义)
- [GitHub Flavored Markdown](#github-flavored-markdown)
  - [删除线](#删除线)
  - [任务列表](#任务列表)
  - [表格](#表格)
  - [扩展自动链接](#扩展自动链接)
- [Pandoc 风格扩展](#pandoc-风格扩展)
  - [脚注](#脚注)
  - [上标与下标](#上标与下标)
  - [数学公式](#数学公式)
- [其他语法与功能](#其他语法与功能)
  - [GitHub Alerts](#github-alerts)
  - [高亮](#高亮)
  - [行内差异](#行内差异)
  - [多行引用](#多行引用)
  - [键盘按键](#键盘按键)
  - [表情符号](#表情符号)
  - [前置元数据](#前置元数据)
  - [命名锚点](#命名锚点)
  - [语法高亮](#语法高亮)
  - [图表](#图表)
- [致谢](#致谢)

## CommonMark

以下基础语法由 [CommonMark](https://spec.commonmark.org/0.31.2/) 规范定义。

### 标题

ATX 标题在行首写一到六个 `#`，再加一个空格。`#` 的数量决定标题级别。

```markdown
# Heading 1

## Heading 2

### Heading 3

#### Heading 4

##### Heading 5

###### Heading 6
```

Setext 标题用下一行的字符标记级别。一级标题用 `=`，二级标题用 `-`。

<!-- prettier-ignore -->
```markdown
Heading 1
=========

Heading 2
---------
```

### 段落

直接输入普通文本即可创建段落。

```markdown
Lorem ipsum dolor sit amet, graecis denique ei vel, at duo primis mandamus. Et legere ocurreret pri, animal tacimates complectitur ad cum. Cu eum inermis inimicus efficiendi. Labore officiis his ex, soluta officiis concludaturque ei qui, vide sensibus vim ad.
```

<br>

### 换行

空行用于分隔段落。连续输入空行，渲染后也不一定会增加段落间距。

在行末输入两个空格或一个反斜杠，即可在同一段内强制换行。

<!-- prettier-ignore -->
```markdown
First line with a backslash.\
Second line.
```

同一段落中只换一次行，属于软换行。mdRE 的「将软换行符视为空格」（`softNewlineAsSpace`）设置决定它显示为空格还是换行。

### 分隔线

HTML 的 `<hr>` 元素用于分隔段落等块级内容。在 Markdown 中，下面三种写法都能生成分隔线。

- `___`（三个连续的下划线）
- `---`（三个连续的连字符）
- `***`（三个连续的星号）

渲染效果如下。

---

---

---

<br>

### 强调

#### 粗体

用粗体突出一小段文字。

下例中的文字会显示为粗体。

```markdown
**rendered as bold text**
```

渲染效果如下。

**rendered as bold text**

#### 斜体

用斜体突出一小段文字。

下例中的文字会显示为斜体。

```markdown
_rendered as italicized text_
```

渲染效果如下。

_rendered as italicized text_

#### CJK 强调语法兼容

**偏好设置 → Markdown → 兼容性 → CJK 强调语法兼容**
（`cjkEmphasis`）默认开启。它放宽中日韩文字附近的强调边界，
支持 `中文**"加粗"**中文`、`中文__加粗__中文`，
也支持 `**来源：**2013年` 这样的加粗标签。

这是 CommonMark 之外的语法扩展。关闭后，编辑器、大纲、HTML 导出和富文本复制
都会按 CommonMark 的规则判断强调范围。
切换该设置时，Markdown 源文本会保留原样。
两种模式都支持 `a**中文**b` 这样的标准混排写法。

### 链接

#### 自动链接

将绝对 URI 或电子邮件地址放在 `<` 和 `>` 之间，就会生成自动链接。链接显示的文字就是原始 URI 或邮件地址。

```markdown
<http://foo.bar.baz>
```

渲染效果如下。

<http://foo.bar.baz>

这种带尖括号的自动链接属于 CommonMark。GFM 还会识别部分没有尖括号的网址和邮件地址，详见[扩展自动链接](#扩展自动链接)。

#### 行内链接

```markdown
[Assemble](http://assemble.io)
```

将鼠标悬停在下方链接上，链接不会显示标题提示。

[Assemble](http://assemble.io)

#### 链接标题

```markdown
[Upstage](https://github.com/upstage/ 'Visit Upstage!')
```

将鼠标悬停在下方链接上，可以看到标题提示。

[Upstage](https://github.com/upstage/ 'Visit Upstage!')

### 图片

图片的语法与链接类似，在最前面加一个感叹号即可。

```markdown
![mdRE](assets/mdre-icon.png)
```

![mdRE](assets/mdre-icon.png)

也可以给图片指定替代文本和标题。

```markdown
![Alt text](assets/mdre-icon.png 'mdRE logo')
```

![Alt text](assets/mdre-icon.png 'mdRE logo')

与链接一样，图片也支持引用式写法。

```markdown
![Alt text][id]
```

![Alt text][id]

在文档后面用相同的标识符定义图片地址。

[id]: assets/mdre-icon.png 'mdRE logo'

```markdown
[id]: assets/mdre-icon.png 'mdRE logo'
```

<br>

### 引用块

引用块用来在文档中标记引自其他来源的内容。

在要引用的文字前加 `>`，即可创建引用块。

```markdown
> Lorem ipsum dolor sit amet, consectetur adipiscing elit. Integer posuere erat a ante
```

渲染效果如下。

> Lorem ipsum dolor sit amet, consectetur adipiscing elit. Integer posuere erat a ante.

引用块可以嵌套。

```markdown
> Donec massa lacus, ultricies a ullamcorper in, fermentum sed augue.
> Nunc augue augue, aliquam non hendrerit ac, commodo vel nisi.
>
> > Sed adipiscing elit vitae augue consectetur a gravida nunc vehicula. Donec auctor
> > odio non est accumsan facilisis. Aliquam id turpis in dolor tincidunt mollis ac eu diam.
> >
> > > Donec massa lacus, ultricies a ullamcorper in, fermentum sed augue.
> > > Nunc augue augue, aliquam non hendrerit ac, commodo vel nisi.
```

渲染效果如下。

> Donec massa lacus, ultricies a ullamcorper in, fermentum sed augue.
> Nunc augue augue, aliquam non hendrerit ac, commodo vel nisi.
>
> > Sed adipiscing elit vitae augue consectetur a gravida nunc vehicula. Donec auctor
> > odio non est accumsan facilisis. Aliquam id turpis in dolor tincidunt mollis ac eu diam.
> >
> > > Donec massa lacus, ultricies a ullamcorper in, fermentum sed augue.
> > > Nunc augue augue, aliquam non hendrerit ac, commodo vel nisi.

### 列表

#### 无序列表

无序列表适用于顺序无关紧要的条目。

可用下面的符号来标记列表项。

```markdown
- valid bullet

* valid bullet

- valid bullet
```

下面用一个嵌套列表示范。

```markdown
- Lorem ipsum dolor sit amet
- Consectetur adipiscing elit
- Integer molestie lorem at massa
- Facilisis in pretium nisl aliquet
- Nulla volutpat aliquam velit
  - Phasellus iaculis neque
  - Purus sodales ultricies
  - Vestibulum laoreet porttitor sem
  - Ac tristique libero volutpat at
- Faucibus porta lacus fringilla vel
- Aenean sit amet erat nunc
- Eget porttitor lorem
```

渲染后可看到下面的列表。

- Lorem ipsum dolor sit amet
- Consectetur adipiscing elit
- Integer molestie lorem at massa
- Facilisis in pretium nisl aliquet
- Nulla volutpat aliquam velit
  - Phasellus iaculis neque
  - Purus sodales ultricies
  - Vestibulum laoreet porttitor sem
  - Ac tristique libero volutpat at
- Faucibus porta lacus fringilla vel
- Aenean sit amet erat nunc
- Eget porttitor lorem

#### 有序列表

有序列表适用于需要按顺序排列的条目。

```markdown
1. Lorem ipsum dolor sit amet
2. Consectetur adipiscing elit
3. Integer molestie lorem at massa
4. Facilisis in pretium nisl aliquet
5. Nulla volutpat aliquam velit
6. Faucibus porta lacus fringilla vel
7. Aenean sit amet erat nunc
8. Eget porttitor lorem
```

渲染后可看到下面的列表。

1. Lorem ipsum dolor sit amet
2. Consectetur adipiscing elit
3. Integer molestie lorem at massa
4. Facilisis in pretium nisl aliquet
5. Nulla volutpat aliquam velit
6. Faucibus porta lacus fringilla vel
7. Aenean sit amet erat nunc
8. Eget porttitor lorem

#### 自动编号

增删或移动列表项时，逐一修改编号很费时。可以在每个列表项前都写 `1.`，让 Markdown 自动编号。

下面的列表项都以 `1.` 开头。

```markdown
1. Lorem ipsum dolor sit amet
1. Consectetur adipiscing elit
1. Integer molestie lorem at massa
1. Facilisis in pretium nisl aliquet
1. Nulla volutpat aliquam velit
1. Faucibus porta lacus fringilla vel
1. Aenean sit amet erat nunc
1. Eget porttitor lorem
```

渲染时会自动为各项依次编号。

1. Lorem ipsum dolor sit amet
2. Consectetur adipiscing elit
3. Integer molestie lorem at massa
4. Facilisis in pretium nisl aliquet
5. Nulla volutpat aliquam velit
6. Faucibus porta lacus fringilla vel
7. Aenean sit amet erat nunc
8. Eget porttitor lorem

### 字母和罗马数字列表

Pandoc 的 `fancy_lists` 扩展支持用数字、字母和罗马数字为有序列表编号。
在 mdRE 中开启 **首选项 → Markdown →
字母和罗马数字列表** 后即可识别这些标记。
关闭该设置时，列表标记会按普通段落文字显示。

```markdown
a. Lower-case letters
b. continue the list

IV) Upper-case Roman numerals with a parenthesis
V) continue the list

(1) Digits in parentheses
(2) continue the list

#. A hash numbers the item
#. without writing the number
```

列表沿用首项的编号样式和分隔符。顶层列表从首项的编号开始，
例如以 `C.` 开头的列表从第三项开始。Pandoc 只识别从第一项开始的嵌套列表，
因此 mdRE 会用 `1.`、`a.` 或 `i.` 开始为新建的子列表编号。
使用 `#` 作为标记的列表会显示数字。
保存时，mdRE 会保留 `#.`、`#)` 或 `(#)` 这类标记。
大写字母后跟句点时，mdRE 会在句点后写入两个空格，例如 `B.  Russell`。
如果只写一个空格，例如 `B. Russell`，
Pandoc 会将这一行识别为段落。

#### 大纲列表

大纲列表以 `I.` 开始。在段落开头输入 `I.` 和两个空格即可创建。
将光标放在列表项开头，按 <kbd>Tab</kbd> 可加深一级缩进，
按 <kbd>Shift</kbd>+<kbd>Tab</kbd> 可退回上一级。
各级依次使用下面的标记。

`I.` → `A.` → `1.` → `a.` → `i.` → `(1)` → `(a)`

<!-- prettier-ignore -->
```markdown
I.  Introduction
    A.  Background
        1. Early work
            a. Sources
II. Method
```

两个样式相同的列表紧挨着时，mdRE 会在第一个列表末尾插入空 HTML 注释 `<!-- -->`，
以便 Pandoc 在重新读取时将它们识别为两个列表。

<br>

### 代码

#### 行内代码

在一段代码的前后分别加一个反引号 <code>`</code>，即可在普通文字中显示行内代码。

例如，要在一段普通文字中显示 `<div></div>`，就把它放在一对反引号之间。

```markdown
例如，要在一段普通文字中显示 `<div></div>`，就把它放在一对反引号之间。
```

#### 围栏代码块

要排版多行代码，可在代码前后各单独一行写三个连续的反引号 <code>```</code>。这一行标记称为代码围栏。

下面展示带语言标记的围栏写法。

<pre>
```html
Example text here...
```
</pre>

在浏览器里会看到下面的代码块。

```markdown
Example text here...
```

#### 缩进代码块

也可以在每行代码前缩进至少四个空格。这种写法较难阅读和维护，且无法进行语法高亮，因此建议使用围栏代码块。

每行前面的四个空格构成了下面的代码块。

```markdown
    // Some comments
    line 1 of code
    line 2 of code
    line 3 of code
```

    // Some comments
    line 1 of code
    line 2 of code
    line 3 of code

### 原始 HTML

Markdown 首选项中的 `isHtmlEnabled` 设置控制编辑器是否渲染 HTML。导出的 HTML 也会经过清理，以过滤不安全的标记。

下面的写法在加粗文字中嵌入了 HTML 链接。

```markdown
**Visit <a href="https://github.com">GitHub</a>.**
```

渲染后可看到加粗的链接和文字。

**Visit <a href="https://github.com">GitHub</a>.**

### 用反斜杠转义

在任意 ASCII 标点符号前加一个反斜杠，即可将它转义。

下面用反斜杠转义两端的星号。

```markdown
\*this is not italic\*
```

渲染时会显示星号本身。

\*this is not italic\*

<br>

## GitHub Flavored Markdown

[GFM](https://github.github.com/gfm/) 扩展了 CommonMark。下面介绍 GFM 的表格、任务列表、删除线和扩展自动链接语法。

### 删除线

在文字前后各写两个波浪号 `~~`，就能添加删除线。

```markdown
~~Strike through this text.~~
```

渲染结果

~~Strike through this text.~~

### 任务列表

```markdown
- [ ] Lorem ipsum dolor sit amet
- [ ] Consectetur adipiscing elit
- [ ] Integer molestie lorem at massa
```

渲染结果

- [ ] Lorem ipsum dolor sit amet
- [ ] Consectetur adipiscing elit
- [ ] Integer molestie lorem at massa

**任务列表中的链接**

```markdown
- [ ] [标题](#标题)
- [ ] [链接](#链接)
- [ ] [图片](#图片)
```

渲染结果

- [ ] [标题](#标题)
- [ ] [链接](#链接)
- [ ] [图片](#图片)

<br>

### 表格

用竖线 `|` 分隔单元格。在表头下方添加由连字符 `-` 组成的分隔行，并用竖线分隔各列。分隔行为必填。

- 各行的竖线无需在源码中纵向对齐。
- 视内容而定，表格两侧的竖线可以省略。
- 为便于阅读，建议在分隔行的每个单元格中使用至少三个连字符。

示例

```markdown
| Option | Description                                                               |
| ------ | ------------------------------------------------------------------------- |
| data   | path to data files to supply the data that will be passed into templates. |
| engine | engine to be used for processing templates. Handlebars is the default.    |
| ext    | extension to be used for dest files.                                      |
```

渲染结果

| Option | Description                                                               |
| ------ | ------------------------------------------------------------------------- |
| data   | path to data files to supply the data that will be passed into templates. |
| engine | engine to be used for processing templates. Handlebars is the default.    |
| ext    | extension to be used for dest files.                                      |

#### 设置列对齐方式

**列内文字居中**

在表头下方的分隔行中，为要居中的列在连字符两端各加一个冒号 `:`。

```markdown
| Option |                                Description                                |
| :----: | :-----------------------------------------------------------------------: |
|  data  | path to data files to supply the data that will be passed into templates. |
| engine |  engine to be used for processing templates. Handlebars is the default.   |
|  ext   |                   extension to be used for dest files.                    |
```

| Option |                                Description                                |
| :----: | :-----------------------------------------------------------------------: |
|  data  | path to data files to supply the data that will be passed into templates. |
| engine |  engine to be used for processing templates. Handlebars is the default.   |
|  ext   |                   extension to be used for dest files.                    |

**列内文字右对齐**

在表头下方的分隔行中，为要右对齐的列在连字符右端加一个冒号 `:`。

```markdown
| Option |                                                               Description |
| -----: | ------------------------------------------------------------------------: |
|   data | path to data files to supply the data that will be passed into templates. |
| engine |    engine to be used for processing templates. Handlebars is the default. |
|    ext |                                      extension to be used for dest files. |
```

渲染结果

| Option |                                                               Description |
| -----: | ------------------------------------------------------------------------: |
|   data | path to data files to supply the data that will be passed into templates. |
| engine |    engine to be used for processing templates. Handlebars is the default. |
|    ext |                                      extension to be used for dest files. |

<br>

### 扩展自动链接

CommonMark 的自动链接使用尖括号。GFM 也能识别符合条件且未加尖括号的网址和电子邮件地址。

```markdown
https://example.com
www.example.com
reader@example.com
```

## Pandoc 风格扩展

mdRE 支持 Pandoc 风格的[脚注](https://pandoc.org/MANUAL.html#footnotes)、[上标与下标](https://pandoc.org/MANUAL.html#superscripts-and-subscripts)和[数学公式](https://pandoc.org/MANUAL.html#math)扩展。相关开关位于“偏好设置 → Markdown → 扩展”。

### 脚注

在“偏好设置 → Markdown → 扩展”中开启“脚注”（`footnote`，默认关闭）。用 `[^label]` 引用脚注，在文档的其他位置定义脚注内容。

```markdown
A sentence with a note.[^note]

[^note]: The note text.
```

### 上标与下标

在“偏好设置 → Markdown → 扩展”中开启“上标/下标”（`superSubScript`，默认关闭）。用 `^` 包住上标文字，用单个 `~` 包住下标文字。

```markdown
Water H~2~O and the value x^2^.
```

### 数学公式

在“偏好设置 → Markdown → 扩展”中，可以分别开启以下数学公式语法。

| 设置键 | 偏好设置中的名称 | 默认值 | 语法 |
| --- | --- | --- | --- |
| `texMathDollars` | `使用 $ 和 $$ 的 TeX 数学公式` | `true` | `$…$` 表示行内公式，`$$…$$` 表示独立公式块 |
| `texMathGfm` | ````GitHub 的 TeX 数学公式（$`…`$ 和 ```math）```` | `false` | 兼容 GitHub 的行内公式 ``$`…`$`` 和语言标记为 `math` 的围栏代码块 |
| `texMathSingleBackslash` | 使用单反斜杠分隔符的 TeX 数学公式 | `false` | `\(…\)` 表示行内公式，`\[…\]` 表示独立公式块 |
| `texMathDoubleBackslash` | 使用双反斜杠分隔符的 TeX 数学公式 | `false` | `\\(…\\)` 表示行内公式，`\\[…\\]` 表示独立公式块 |

#### 行内数学公式

在行内 LaTeX 公式的两端各加一个美元符号 <code>$</code>。

```markdown
For example, to show $\alpha \beta \gamma$ inline with other text, just wrap it in dollar signs.
```

#### 块级数学公式

在独立公式块的两端各放一行 <code>$$</code>。公式内容可以跨多行。

示例

```markdown
$$
R_x=\begin{pmatrix}
1 & 0 & 0 & 0\\
0 & cos(a) & -sin(a) & 0\\
0 & sin(a) & cos(a) & 0\\
0 & 0 & 0 & 1
\end{pmatrix}
$$

or

$$
m=\frac{b_y-a_y}{b_x-a_x}
$$
```

#### TeX 分隔符

为 Pandoc、MathJax 或 KaTeX 自动渲染编写的文档常用反斜杠分隔公式。
mdRE 支持单反斜杠和双反斜杠两种写法。
两种写法各有独立的开关，位于
“偏好设置 → Markdown → 扩展”。

| 设置键 | 行内公式 | 独立公式块 |
| ------------------------ | --------- | --------- |
| `texMathSingleBackslash` | `\(…\)`   | `\[…\]`   |
| `texMathDoubleBackslash` | `\\(…\\)` | `\\[…\\]` |

这两个开关默认关闭。开启单反斜杠分隔符后，
`\(` 和 `\[` 会被识别为公式起始分隔符。
原先用来转义括号的 `- \[TODO\]`
会被解析为公式。

mdRE 保存公式时保留原有写法。
`\[…\]` 会保留原分隔符，
分隔符内的空格也会保留。

<br>

## 其他语法与功能

这里介绍 mdRE 支持的其他语法约定和渲染功能。GitHub Alerts 和表情短代码属于上文 GFM 扩展之外的功能。行内差异和多行引用沿用 GitLab 的语法约定。

### GitHub Alerts

在 **偏好设置 → Markdown** 中开启 **GitHub Alerts**（`githubAlerts`，默认关闭）后，mdRE 支持 GitHub 风格的警示块。

```markdown
> [!NOTE]
> Information that is useful when reading the document.

> [!TIP]
> Advice that helps complete a task.

> [!IMPORTANT]
> Information needed to succeed.

> [!WARNING]
> A potential problem to watch for.

> [!CAUTION]
> A consequence that needs particular care.
```

开启后，可以通过「段落」菜单中的 GitHub Alerts 子菜单，或通过快速插入菜单和段落转换菜单，创建警示块或将段落转换为警示块。Markdown 会保留警示标记，导出为 HTML 或 PDF 时会呈现警示块的样式。关闭后，这些块会按普通引用处理。

### 高亮

有些编辑器用 `==text==` 表示高亮文字。
在 mdRE 中，开启 **偏好设置 → Markdown → 高亮 (==text==)** 后，
这种非标准语法会渲染为高亮文字。关闭该设置时，标记按普通文本显示。
编辑器和 HTML/PDF 导出都通过 `<mark>` 渲染高亮文字，
效果与显式使用 `<mark>text</mark>` 标签一致。

```markdown
==Highlight this text.==
```

渲染效果如下。

<mark>Highlight this text.</mark>

### 行内差异

GitLab 使用行内差异标记记录新增和删除内容。
在 mdRE 中，开启 **偏好设置 → Markdown → 行内差异
({+ … +})** 后会解析这种非标准语法。关闭该设置时，
标记按普通文本显示。编辑器和 HTML/PDF 导出均沿用 GitLab 的样式，
以绿色背景显示新增内容，以红色背景显示删除内容。

```markdown
- {+ addition 1 +}
- [+ addition 2 +]
- {- deletion 3 -}
- [- deletion 4 -]
```

渲染效果如下。

- <ins> addition 1 </ins>
- <ins> addition 2 </ins>
- <del> deletion 3 </del>
- <del> deletion 4 </del>

可用花括号或方括号来包裹内容，起始和结束标记必须使用配对的括号。
例如，`{+ … +]` 会按普通文本显示。
标记内的文字会原样呈现，因此其中的 Markdown 语法和行内代码标记都按普通文本处理。
内容为空或只有空白时，标记也会原样保留，例如 `{++}` 和 `**`。

<br>

### 多行引用

GitLab 用独占一行的 `>>>` 标记多行引用的开头和结尾。
引用正文可直接放在两个标记之间，省去每行开头的 `>`。
开启 **偏好设置 → Markdown → 多行引用 (>>>)** 后，mdRE 会解析这种非标准语法。
关闭该设置时，文档中的 `>>>` 会按普通文本显示。
开启后，引用内容按普通引用渲染。
保存文档或导出为 Markdown 时，`>>>` 标记会原样保留。

<!-- prettier-ignore -->
```markdown
>>>
If you paste a message from somewhere else

that spans multiple lines,
>>>
```

<br>

### 键盘按键

可用 HTML 的 `<kbd>` 元素标记键盘按键。这种写法直接使用 HTML 标记。

以下是一个示例。

```markdown
复制时按 <kbd>CmdOrCtrl</kbd>+<kbd>C</kbd>。

粘贴时按 <kbd>CmdOrCtrl</kbd>+<kbd>V</kbd>。
```

渲染效果如下。

复制时按 <kbd>CmdOrCtrl</kbd>+<kbd>C</kbd>。

粘贴时按 <kbd>CmdOrCtrl</kbd>+<kbd>V</kbd>。

<br>

### 表情符号

mdRE 支持表情短代码和表情选择器。 :heart_eyes: :smile: :joy:

在表情名称两侧各加一个冒号，即可插入对应的表情。以下是几个示例。

```markdown
:heart: :zap: :cow: :dollar: :star: :tada:
```

渲染效果如下。

:heart: :zap: :cow: :dollar: :star: :tada:

**提示** mdRE 的表情选择器支持搜索。

<br>

### 前置元数据

可以用前置元数据（Front Matter）为 Markdown 文档添加元数据。前置元数据块必须从文档第一行开始，位于所有正文之前。

#### YAML

YAML 前置元数据块的开头和结尾各用一行 `---`。

```markdown
---
title: YAML front matter example
key: value
---

Lorem ipsum dolor sit amet, graecis denique ei vel, at duo primis mandamus.
```

#### TOML

TOML 前置元数据块的开头和结尾各用一行 `+++`。

```markdown
+++
title = "TOML front matter example"
key = "value"
+++

Lorem ipsum dolor sit amet, graecis denique ei vel, at duo primis mandamus.
```

#### JSON

JSON 前置元数据块的开头和结尾可以各用一行 `;;;`，也可以用 `{` 和 `}` 包裹。

```markdown
{
"title": "JSON front matter example",
"key": {
"subkey1": "value 1",
"subkey2": "value 2"
}
}

Lorem ipsum dolor sit amet, graecis denique ei vel, at duo primis mandamus.
```

<br>

### 命名锚点

使用命名锚点可以跳转到同一页面的指定位置。例如，下面的目录列出了三个章节。

```markdown
# Table of Contents

- [Chapter 1](#chapter-1)
- [Chapter 2](#chapter-2)
- [Chapter 3](#chapter-3)
```

点击目录中的链接即可跳转到相应章节。

```markdown
## Chapter 1

Content for chapter one.

## Chapter 2

Content for chapter one.

## Chapter 3 <a name="chapter-3"></a>

Content for chapter one.
```

**锚点位置**

锚点可以放在标题、段落或文档中的其他位置，便于在 Markdown 文档中添加交叉引用。

<br>

### 语法高亮

在代码块开头的围栏后紧跟语言标识，例如 <code>```js</code>。如果解析器支持该语言，生成的 HTML 会应用相应的语法高亮。下面以 JavaScript 为例。

<pre>
```js
grunt.initConfig({
  assemble: {
    options: {
      assets: 'docs/assets',
      data: 'src/data/*.{json,yml}',
      helpers: 'src/custom-helpers.js',
      partials: ['src/partials/**/*.{hbs,md}']
    },
    pages: {
      options: {
        layout: 'default.hbs'
      },
      files: {
        './': ['src/templates/pages/index.hbs']
      }
    }
  }
});
```
</pre>

渲染效果如下。

```js
grunt.initConfig({
  assemble: {
    options: {
      assets: 'docs/assets',
      data: 'src/data/*.{json,yml}',
      helpers: 'src/custom-helpers.js',
      partials: ['src/partials/**/*.{hbs,md}']
    },
    pages: {
      options: {
        layout: 'default.hbs'
      },
      files: {
        './': ['src/templates/pages/index.hbs']
      }
    }
  }
})
```

<br>

### 图表

mdRE 支持将 `mermaid`、`plantuml`、`vega-lite`、`flowchart` 和 `sequence` 用作图表的语言标识。在[代码块](#代码)的起始围栏后指定相应标识即可绘制图表。Mermaid 支持流程图、甘特图、时序图和类图等图表类型。

将鼠标悬停在已渲染的图表上，即可看到工具栏。
点击放大镜可全屏查看图表，图表会自动缩放以适应窗口。
在全屏视图中，可使用滚轮、`+` / `-` 键或工具栏按钮缩放。
拖动图表或按方向键可平移。
按 `0` 可再次适应窗口，按 `1` 可恢复原始大小。
按 `Tab` 在控件之间切换，按 `Esc` 关闭视图。

在该视图中，可以将图表保存为 SVG 或 PNG，或复制为图像，以便直接粘贴到聊天或幻灯片中。
在本地渲染的图表导出为 PNG 时，会使用编辑器的背景。
导出器会内联图表样式，并将 Mermaid 标签重新渲染为 SVG 文本。PlantUML 的 SVG/PNG 数据从配置的服务器获取。

#### Vega-Lite

详细用法请参阅 [Vega-Lite 入门教程](https://vega.github.io/vega-lite/tutorials/getting_started.html)。

```vega-lite
{
  "data": {
    "values": [
      {"a": "C", "b": 2}, {"a": "C", "b": 7}, {"a": "C", "b": 4},
      {"a": "D", "b": 1}, {"a": "D", "b": 2}, {"a": "D", "b": 6},
      {"a": "E", "b": 8}, {"a": "E", "b": 4}, {"a": "E", "b": 7}
    ]
  },
  "mark": "point",
  "encoding": {
    "x": {"field": "a", "type": "nominal"},
    "y": {"field": "b", "type": "quantitative"}
  }
}
```

#### Flowchart.js

```flowchart
st=>start: Start|past
e=>end: End|future
op1=>operation: My Operation|past
op2=>operation: Stuff|current
sub1=>subroutine: My Subroutine|invalid
cond=>condition: Yes
or No?|approved:>http://www.google.com
c2=>condition: Good idea|rejected
io=>inputoutput: catch something...|future

st->op1(right)->cond
cond(yes, right)->c2
cond(no)->sub1(left)->op1
c2(yes)->io->e
c2(no)->op2->e
```

#### 时序图

```sequence
Title: Here is a title
A->B: Normal line
B-->C: Dashed line
C->>D: Open arrow
D-->>A: Dashed open arrow
```

#### Mermaid 主题

Mermaid 图表使用「偏好设置 → Markdown」中选定的浅色和深色 Mermaid 主题。
对应的设置键是 `mermaidLightTheme` 和 `mermaidDarkTheme`，
默认值分别为 `default` 和 `dark`。
也可以在图表代码块开头添加前置元数据，为单个图表指定主题。
Mermaid 自带 `default`、`forest`、`neutral`、`base`、`dark`、`neo`、`neo-dark`、`redux`、
`redux-dark`、`redux-color` 和 `redux-dark-color` 主题。

```mermaid
---
config:
  theme: forest
---
flowchart LR
    A[Start] --> B{Decision}
    B -->|Yes| C[Success]
    B -->|No| D[Retry]
```

这段前置元数据只影响当前图表。其他未指定主题的图表仍跟随 mdRE 的主题设置。
也可以用等效的指令 `%%{init: {"theme": "forest"}}%%` 设置主题。
通过同一 `config` 对象中的 `themeVariables` 可以调整各项颜色。
更多信息请参阅 [Mermaid 主题文档](https://mermaid.js.org/config/theming.html)。

`dark` 专为深色背景设计。
在 mdRE 的浅色主题下，图表的浅色文字可能不容易看清。

#### Mermaid 流程图

```mermaid
graph TD;
    A-->B;
    A-->C;
    B-->D;
    C-->D;
```

#### Mermaid 时序图

```mermaid
sequenceDiagram
    participant Alice
    participant Bob
    Alice->>John: Hello John, how are you?
    loop Healthcheck
        John->>John: Fight against hypochondria
    end
    Note right of John: Some note
    John-->>Alice: Great!
    John->>Bob: How about you?
    Bob-->>John: Jolly good!
```

#### Mermaid 甘特图

```mermaid
gantt
dateFormat  YYYY-MM-DD
title Adding GANTT diagram to mermaid
excludes weekdays 2014-01-10

section A section
Completed task            :done,    des1, 2014-01-06,2014-01-08
Active task               :active,  des2, 2014-01-09, 3d
Future task               :         des3, after des2, 5d
Future task2               :         des4, after des3, 5d
```

#### Mermaid 类图

```mermaid
classDiagram
Class01 <|-- AveryLongClass : Cool
Class03 *-- Class04
Class05 o-- Class06
Class07 .. Class08
Class09 --> C2 : Where am i?
Class09 --* C3
Class09 --|> Class07
Class07 : equals()
Class07 : Object[] elementData
Class01 : size()
Class01 : int chimp
Class01 : int gorilla
Class08 <--> C2: Cool label
```

#### PlantUML

详细用法请参阅 [PlantUML 网站](https://plantuml.com/)。

````text
```plantuml
@startuml
Alice -> Bob: Authentication Request
Bob --> Alice: Authentication Response

Alice -> Bob: Another authentication Request
Alice <-- Bob: Another authentication Response
@enduml
```
````

<br>

## 致谢

本指南改编自 [Jon Schlinkert 的 Markdown 速查表](https://gist.github.com/jonschlinkert/5854601)。
