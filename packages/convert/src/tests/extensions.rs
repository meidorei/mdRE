use super::{Export, Format, Options, import, options, unpack};
use crate::model::{Block, Mark, Run, plain};

fn render(format: Format, source: &str, prefs: Options) -> Vec<u8> {
    let export = Export::new(format, source, "示例", "zh", prefs).unwrap();
    assert!(export.image_sources().is_empty(), "{source}");
    export.render().unwrap()
}

fn xhtml(source: &str, prefs: Options) -> String {
    unpack(&render(Format::Epub, source, prefs))["EPUB/text.xhtml"].clone()
}

#[test]
fn extensions_are_independent_and_disabled_by_default() {
    let src = "==重点== {+ 增 +} [- 删 -]\n\n>>>\n第一段\n\n第二段\n>>>\n";
    let off = xhtml(src, Options::default());
    assert!(off.contains("==重点== {+ 增 +} [- 删 -]"), "{off}");
    assert!(!off.contains("<blockquote"), "{off}");
    assert_eq!(off.matches("&gt;&gt;&gt;").count(), 2, "{off}");
    let highlight = xhtml(
        src,
        Options {
            highlight_syntax: true,
            ..Options::default()
        },
    );
    assert!(
        highlight.contains("<mark>重点</mark> {+ 增 +} [- 删 -]"),
        "{highlight}"
    );
    let diffs = xhtml(
        src,
        Options {
            inline_diff: true,
            ..Options::default()
        },
    );
    assert!(diffs.contains(r#"==重点== <ins class="idiff addition"> 增 </ins> <del class="idiff deletion"> 删 </del>"#), "{diffs}");
    let quote = xhtml(
        src,
        Options {
            multiline_blockquote: true,
            ..Options::default()
        },
    );
    assert!(quote.contains("==重点== {+ 增 +} [- 删 -]"), "{quote}");
    assert_eq!(quote.matches("<blockquote").count(), 1, "{quote}");
}

#[test]
fn delimiters_respect_code_math_escapes_links_and_inline_boundaries() {
    let body = xhtml(
        "==**重点** and `code`== and ==[网页](https://example.org/a==b==)==\n\n`==示例== {+普通+}` and $a==b$ and \\==转义==\n\n==a\\\\==\n\n==a\\==\n\n== x==\n\n==y ==\n\n====\n\n~~~\n>>>\n==x==\n>>>\n~~~",
        options(),
    );
    assert_eq!(body.matches("<mark>").count(), 3, "{body}");
    assert!(
        body.contains("<mark><strong>重点</strong> and <code>code</code></mark>"),
        "{body}"
    );
    assert!(
        body.contains(r#"<mark><a href="https://example.org/a==b==""#),
        "{body}"
    );
    assert!(body.contains(r"<mark>a\</mark>"), "{body}");
    assert!(body.contains("<code>==示例== {+普通+}</code>"), "{body}");
    assert!(!body.contains("<blockquote"), "{body}");
    for literal in ["== x==", "==y ==", "==转义==", "==a==", "===="] {
        assert!(body.contains(literal), "{literal} {body}");
    }
    let urls = xhtml("https://example.org/==example== and ==here==", options());
    assert!(
        urls.contains(r#"href="https://example.org/==example==""#),
        "{urls}"
    );
    assert_eq!(urls.matches("<mark>").count(), 1, "{urls}");
}

#[test]
fn cjk_emphasis_matches_editor_boundaries_even_when_the_run_is_split() {
    let sample = r#"中文**“强调”**中文
日本語**(強調)**日本語
한국어**[강조]**한국어
𠀀𠀁**「扩展」**𠀀𠀁
中文*（斜体）*中文
中文__加粗__中文
中文_倾斜_中文
中文~~“删除”~~中文
**来源：**2013年
**𠀀：**HTML
中**「单边**b
a**单边」**文
开始**（提醒）**项目**[状态]**结束"#;
    let html = xhtml(sample, options());
    for expected in [
        "中文<strong>“强调”</strong>中文",
        "日本語<strong>(強調)</strong>日本語",
        "한국어<strong>[강조]</strong>한국어",
        "𠀀𠀁<strong>「扩展」</strong>𠀀𠀁",
        "中文<em>（斜体）</em>中文",
        "中文<strong>加粗</strong>中文",
        "中文<em>倾斜</em>中文",
        "中文<del>“删除”</del>中文",
        "<strong>来源：</strong>2013年",
        "<strong>𠀀：</strong>HTML",
        "中<strong>「单边</strong>b",
        "a<strong>单边」</strong>文",
        "开始<strong>（提醒）</strong>项目<strong>[状态]</strong>结束",
    ] {
        assert!(html.contains(expected), "{expected} missing in {html}");
    }
    // In standard mode unpaired stars on successive soft-wrapped lines
    // may legally pair across a break. Check independent paragraphs.
    let off = xhtml(
        &sample.replace('\n', "\n\n"),
        Options {
            cjk_emphasis: false,
            ..options()
        },
    );
    for expected in ["中文**“强调”**中文", "中文__加粗__中文", "**来源：**2013年"]
    {
        assert!(off.contains(expected), "{off}");
    }
}

#[test]
fn cjk_emphasis_keeps_references_escapes_code_and_math_intact() {
    let src = r#"英文 foo_bar_baz and a**中文**b, a*日本語*b.

[内**「文字」**外](https://example.org/中文_目录_名称 "中_标题_文") 和 [注**【释】**词][id]

[id]: https://example.org/中_文_路径

`中_示例_文` 和 中\_转义\_文，{+ 中_原样_文 +}。

中**「外 *内* 层」**文，&#xfffc; 和 \(a^2\)。

~~~
中**“代码”**文
~~~

| 列 | 词 |
| -- | -- |
| 字**（词）**句 | 测_试验_项 |
"#;
    for prefs in [
        options(),
        Options {
            cjk_emphasis: false,
            ..options()
        },
    ] {
        let html = xhtml(src, prefs);
        for expected in [
            "foo_bar_baz and a<strong>中文</strong>b, a<em>日本語</em>b.",
            r#"href="https://example.org/中文_目录_名称" title="中_标题_文""#,
            r#"href="https://example.org/中_文_路径""#,
            "<code>中_示例_文</code>",
            "中_转义_文",
            "中_原样_文",
            "中**“代码”**文",
        ] {
            assert!(html.contains(expected), "{expected} missing in {html}");
        }
        assert_eq!(html.matches('\u{fffc}').count(), 1, "{html}");
        assert_eq!(html.matches("<math ").count(), 1, "{html}");
        for expected in [
            "内<strong>「文字」</strong>外",
            "注<strong>【释】</strong>词",
            "中<strong>「外 <em>内</em> 层」</strong>文",
            "字<strong>（词）</strong>句",
            "测<em>试验</em>项",
        ] {
            assert_eq!(
                html.contains(expected),
                prefs.cjk_emphasis,
                "{expected} in {html}"
            );
        }
    }
}

#[test]
fn bare_url_punctuation_is_part_of_the_destination_but_not_of_nearby_markup() {
    let src = r#"资料 (https://example.org/features_(demo))。

**https://example.org/path_(x)?abc=x&test=33**，另见 https://example.org/a*b*c

www.example.org/中文_测试_示例， `https://example.org/字_面_值`

[https://example.org/no_link](https://example.org/target_page)

https://example.org/download?q=a%20b&filter=first_last

https://example.org/key?x=1&amp;t=2

| 网址 |
| --- |
|https://example.org/in_table|"#;
    for prefs in [options(), Options::default()] {
        let html = xhtml(src, prefs);
        for href in [
            "https://example.org/features_(demo)",
            "https://example.org/path_(x)?abc=x&amp;test=33",
            "https://example.org/a*b*c",
            "http://www.example.org/中文_测试_示例",
            "https://example.org/target_page",
            "https://example.org/download?q=a%20b&amp;filter=first_last",
            "https://example.org/key?x=1&amp;amp;t=2",
            "https://example.org/in_table",
        ] {
            assert!(
                html.contains(&format!(r#"href="{href}""#)),
                "{href} in {html}"
            );
        }
        assert_eq!(html.matches("<a href=").count(), 8, "{html}");
        assert!(
            html.contains("<code>https://example.org/字_面_值</code>")
                && html.contains("</a></strong>，"),
            "{html}"
        );
        assert!(!html.contains('\u{fffc}'));
    }
}

#[test]
fn inline_diffs_are_literal_not_pending_revisions() {
    let body = "**普通** <b>x</b> ![图](missing.png) $x$ &  结束";
    let src = format!("{{+ {body} +}} [−错−] [- 删除 -] [+ 新增 +] {{- 旧 -}}");
    let doc = crate::markdown::parse(&src, options()).unwrap();
    let Block::Paragraph(p) = &doc.blocks[0] else {
        panic!()
    };
    assert!(
        matches!(&p.runs[0], Run::Span(Mark::Addition, inner) if plain(inner) == format!(" {body} ")),
        "{p:?}"
    );
    assert_eq!(
        p.runs
            .iter()
            .filter(|s| matches!(s, Run::Span(Mark::Addition | Mark::Removal, _)))
            .count(),
        4
    );
    let data = render(Format::Docx, &src, options());
    let word = &unpack(&data)["word/document.xml"];
    for code in ["MdreAddition", "MdreRemoval", "D9F7DF", "FFE1E4"] {
        assert!(word.contains(code), "{word}");
    }
    assert!(!word.contains("<w:ins") && !word.contains("<w:del") && !word.contains("<m:oMath"));
    let normal = import("docx", &data).unwrap();
    assert_eq!(crate::import_with_review("docx", &data).unwrap(), normal);
    // The lexer pairs the first matching terminator even if a different
    // kind of closing punctuation appears earlier in the literal body.
    let pair = xhtml("{+ a +] [−不配+}", options());
    assert!(
        pair.contains(r#"<ins class="idiff addition"> a +] [−不配</ins>"#),
        "{pair}"
    );
    let invalid = xhtml(
        "{+ a +]\n\n[+不配+}\n\n{+ +} [--] [- 分\n行 -] \\{+ 转义 +}",
        options(),
    );
    assert!(
        !invalid.contains("<ins") && !invalid.contains("<del"),
        "{invalid}"
    );
}

#[test]
fn literal_examples_stay_inert_across_two_round_trips() {
    for (target, ext) in [
        (Format::Docx, "docx"),
        (Format::Odt, "odt"),
        (Format::Epub, "epub"),
        (Format::Latex, "tex"),
        (Format::MediaWiki, "wiki"),
        (Format::Textile, "textile"),
        (Format::Rst, "rst"),
        (Format::Org, "org"),
    ] {
        let mut src = r"==**重点**== {+ **plain** <b>x</b> ![pic](missing.png) $x$ +} [- 已移除 -]

\==literal== [链接](https://example.org/a==b==)"
            .to_owned();
        for _ in 0..2 {
            src = import(ext, &render(target, &src, options())).unwrap();
            assert!(
                src.contains("plain")
                    && src.contains("pic")
                    && src.contains("missing.png")
                    && src.contains("已移除"),
                "{ext} {src}"
            );
            assert!(src.contains("https://example.org/a==b=="), "{ext} {src}");
            assert!(
                !src.contains("mdre") && !src.contains("<mark>literal</mark>"),
                "{ext} {src}"
            );
            if !matches!(target, Format::Rst | Format::Org) {
                assert!(src.contains("<mark>**重点**</mark>"), "{ext} {src}");
                assert!(
                    src.contains(r#"<ins class="idiff addition">"#)
                        && src.contains(r#"<del class="idiff deletion">"#),
                    "{ext} {src}"
                );
                assert!(
                    src.contains(r"\*\*plain\*\*") && src.contains(r"\$x\$"),
                    "{ext} {src}"
                );
            }
        }
        render(target, &src, options());
    }
}

#[test]
fn quote_stays_around_the_list_and_ends_before_the_next_block() {
    let sample = "前言\r\n\r\n>>> \r\n引用段落\r\n\r\n- 引用条目\r\n  - 子条目\r\n- 第二项\r\n>>>\t\r\n\r\n正文";
    for (target, ext) in [
        (Format::Docx, "docx"),
        (Format::Odt, "odt"),
        (Format::Epub, "epub"),
    ] {
        let md = import(ext, &render(target, sample, options())).unwrap();
        for line in ["> 引用段落", "> - 引用条目", "> - 第二项", "正文"] {
            assert!(md.lines().any(|s| s == line), "{ext} {line} {md}");
        }
        assert!(
            md.lines()
                .any(|s| s.starts_with(">   ") && s.ends_with("子条目")),
            "{ext} {md}"
        );
    }
}

fn equations(src: &str, prefs: Options) -> Vec<(bool, String)> {
    let doc = crate::markdown::parse(src, prefs).unwrap();
    let mut out = Vec::new();
    for block in doc.blocks {
        if let Block::Paragraph(line) = block {
            for run in line.runs {
                if let Run::Math { tex, display } = run {
                    out.push((display, tex));
                }
            }
        }
    }
    out
}

#[test]
fn backslash_math_is_paired_and_opaque_to_other_extensions() {
    for (raw, tex, display) in [
        (
            r"\(a_{+b+} + c^2^ + \text{==}\)",
            r"a_{+b+} + c^2^ + \text{==}",
            false,
        ),
        (r"\(a\\)b\)", r"a\\)b", false),
        (r"\\(a\\)b\\)", "a", false),
        (r"\\(a\\\\)b\\)", r"a\\", false),
        (r"\[\text{price $10$}\]", r"\text{price $10$}", true),
        ("\\\\[\nx > y\n\\\\]", "\nx > y\n", true),
        ("\\(a\nb\\)", "a\nb", false),
    ] {
        assert_eq!(
            equations(raw, options()),
            [(display, tex.to_owned())],
            "{raw}"
        );
    }
    for raw in [
        r"\(x\\)",
        r"\(\)",
        r"\(x",
        r"\)",
        r"\(x\]",
        r"\\(\\)",
        r"\[x\\]",
        "$x$3",
        "$20 and $30",
        "$ x$",
        "$x $",
    ] {
        assert!(equations(raw, options()).is_empty(), "{raw}");
    }
    let body = xhtml(
        r"&#xfffc; \(x\) &#xfffc; [+新增+] {+ \(文字\) +}",
        options(),
    );
    assert_eq!(body.matches('\u{fffc}').count(), 2, "{body}");
    assert!(body.contains(r"\(文字\)"), "{body}");
    assert_eq!(body.matches("<math ").count(), 1, "{body}");
}

#[test]
fn multiline_backslash_equations_keep_their_quote_and_comparisons() {
    for (source, depth, display) in [
        ("> \\[\n> x+y\n> \\]", 1, true),
        (">> \\\\[\n> > x+y\n> > \\\\]", 2, true),
        ("> \\(x\n> +y\\)", 1, false),
        (">>>\n\\[\nx>y\n\\]\n>>>", 1, true),
        ("\\[\nx\n> 0\n\\]", 0, true),
    ] {
        let html = xhtml(source, options());
        assert_eq!(
            html.matches("<blockquote").count(),
            depth,
            "{source}: {html}"
        );
        assert_eq!(html.matches("<math ").count(), 1, "{source}: {html}");
        let mode = if display { "block" } else { "inline" };
        assert!(html.contains(&format!(r#"display="{mode}""#)), "{html}");
        let expected = if source.contains("x>y") {
            "x&gt;y"
        } else if depth == 0 {
            "x\n&gt; 0"
        } else if display {
            "x+y"
        } else {
            "x\n+y"
        };
        assert!(html.contains(expected), "{html}");
        assert!(!html.contains('\u{fffc}'));
    }
    for source in [
        "> \\[\n正文\n\\]",
        "> \\(\n> a\n>\n> b\\)",
        "示例 \\(\n> 引用\n> \\)",
    ] {
        let html = xhtml(source, options());
        assert!(!html.contains("<math "), "{html}");
    }
}

#[test]
fn only_requested_delimiters_work_and_definitions_are_protected() {
    let src = r"$d$ $`g`$ \(a\) \\(b\\)";
    for (prefs, tex) in [
        (
            Options {
                tex_math_gfm: true,
                ..Options::default()
            },
            "g",
        ),
        (
            Options {
                tex_math_single_backslash: true,
                ..Options::default()
            },
            "a",
        ),
        (
            Options {
                tex_math_double_backslash: true,
                ..Options::default()
            },
            "b",
        ),
    ] {
        assert_eq!(equations(src, prefs), [(false, tex.to_owned())]);
    }
    assert!(equations(src, Options::default()).is_empty());
    let md = "[文献][id]\n\n[id]: https://example.org/a==b== \"{+标题+}\"\n\n正文";
    let body = xhtml(md, options());
    assert!(
        body.contains(r#"href="https://example.org/a==b==" title="{+标题+}""#),
        "{body}"
    );
}

#[test]
fn punctuation_in_text_formats_has_no_visible_markup_or_extra_spaces() {
    let source = "中文**粗体**、*斜体*、~~待删~~，看`name.with_under`。[原始资料](https://example.org/a?u=11&v=22)见链接。\n\n数据**“可靠”**内容与*“符号”*相接。\n\n中\u{200b}文 `值\u{200b}一`。";
    let prefs = Options {
        cjk_emphasis: true,
        ..Options::default()
    };
    for (kind, ext) in [
        (Format::Org, "org"),
        (Format::Textile, "textile"),
        (Format::Rst, "rst"),
    ] {
        let mut draft = source.to_owned();
        for _ in 0..2 {
            let data = render(kind, &draft, prefs);
            draft = import(ext, &data).unwrap();
            assert_eq!(
                draft.trim(),
                source,
                "{ext}: {}",
                String::from_utf8_lossy(&data)
            );
        }
    }
    let org = import(
        "org",
        "普通\u{200b}文字 foo*\u{200b}bar =code\u{200b}x=。".as_bytes(),
    )
    .unwrap();
    assert_eq!(
        org.trim(),
        "普通\u{200b}文字 foo*\u{200b}bar `code\u{200b}x`。"
    );
}

#[test]
fn earlier_org_and_textile_exports_can_touch_cjk_punctuation() {
    for (ext, input) in [
        (
            "org",
            "正文 *加粗文字*、/斜体字/、+待删+ 和 =name.with_under=。",
        ),
        (
            "textile",
            "正文 *加粗文字*、_斜体字_、-待删- 和 @name.with_under@。",
        ),
    ] {
        let text = import(ext, input.as_bytes()).unwrap();
        assert_eq!(
            text.trim(),
            "正文 **加粗文字**、*斜体字*、~~待删~~ 和 `name.with_under`。"
        );
        let literal = "路径：/usr/bin，区间：-12-14，编号：_temp_file。";
        assert_eq!(import(ext, literal.as_bytes()).unwrap().trim(), literal);
    }
}
