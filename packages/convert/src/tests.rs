mod equations;
mod extensions;
mod layout;
mod links;
mod readers;
mod review;
mod structures;

use super::*;
use crate::model::{Block, plain};
use flate2::{Crc, read::DeflateDecoder};
use quick_xml::{Reader, events::Event};
use std::{collections::HashMap, io::Read};

fn validate_xml(s: &str) {
    let mut reader = Reader::from_str(s);
    let mut depth = 0usize;
    let mut roots = 0;
    loop {
        match reader.read_event().unwrap() {
            Event::Start(e) => {
                for attr in e.attributes() {
                    attr.unwrap();
                }
                if depth == 0 {
                    roots += 1;
                }
                depth += 1;
            }
            Event::Empty(e) => {
                for attr in e.attributes() {
                    attr.unwrap();
                }
            }
            Event::End(_) => depth = depth.checked_sub(1).unwrap(),
            Event::Eof => break,
            _ => {}
        }
    }
    assert_eq!((roots, depth), (1, 0), "{s}");
}

/// Follow the central directory like a reader would. Check offsets, CRC,
/// compression, local names and XML nesting independently of the writers.
fn unpack(zip: &[u8]) -> HashMap<&str, String> {
    let short = |i: usize| u16::from_le_bytes(zip[i..i + 2].try_into().unwrap()) as usize;
    let long = |i: usize| u32::from_le_bytes(zip[i..i + 4].try_into().unwrap()) as usize;
    let end = zip.len() - 22;
    assert_eq!(&zip[end..end + 4], b"PK\x05\x06");
    let mut entry = long(end + 16);
    assert_eq!(entry + long(end + 12), end);
    let mut result = HashMap::new();
    let mut next = 0;
    for _ in 0..short(end + 10) {
        assert_eq!(&zip[entry..entry + 4], b"PK\x01\x02");
        let local = long(entry + 42);
        assert_eq!(local, next);
        assert_eq!(&zip[local..local + 4], b"PK\x03\x04");
        assert_eq!(&zip[local + 4..local + 30], &zip[entry + 6..entry + 32]);
        let len = short(entry + 28);
        let name = &zip[entry + 46..entry + 46 + len];
        assert_eq!(&zip[local + 30..local + 30 + len], name);
        let name = str::from_utf8(name).unwrap();
        let start = local + 30 + len + short(local + 28);
        next = start + long(entry + 20);
        let data = &zip[start..next];
        let mut text = String::new();
        match short(local + 8) {
            0 if name == "mimetype" => {
                assert_eq!((name, local, short(local + 28)), ("mimetype", 0, 0));
                text.push_str(str::from_utf8(data).unwrap());
            }
            0 => {
                assert!(
                    name.starts_with("word/media/")
                        || name.starts_with("EPUB/media/")
                        || name.starts_with("Pictures/")
                );
                assert!(
                    data.starts_with(b"\x89PNG")
                        || data.starts_with(b"\xff\xd8")
                        || data.starts_with(b"GIF8")
                );
                assert_eq!(data.len(), long(entry + 24));
                let mut crc = Crc::new();
                crc.update(data);
                assert_eq!(crc.sum() as usize, long(entry + 16));
                assert!(result.insert(name, String::new()).is_none());
                entry += 46 + len + short(entry + 30) + short(entry + 32);
                continue;
            }
            8 => {
                DeflateDecoder::new(data).read_to_string(&mut text).unwrap();
                validate_xml(&text);
            }
            method => panic!("invalid compression method {method}"),
        }
        let mut crc = Crc::new();
        crc.update(text.as_bytes());
        assert_eq!(crc.sum() as usize, long(entry + 16));
        assert_eq!(text.len(), long(entry + 24));
        assert!(result.insert(name, text).is_none());
        entry += 46 + len + short(entry + 30) + short(entry + 32);
    }
    assert_eq!(entry, end);
    assert_eq!(next, long(end + 16));
    result
}

const MIXED: &str = "# 标题 😀 & 演示\n\nHello **粗体** *italic* ~~strike~~ `<em>` [go](https://example.org/?a=1&b=2)  \nnext\n\n> quote\n\n- first\n- second\n\n3. three\n4. four\n\n```\nx < y && a > b\nline 2\n```\n";

fn convert(format: Format, markdown: &str) -> Vec<u8> {
    Export::prepare(format, markdown, "标题 & <演示>", "zh-Hans")
        .unwrap()
        .render()
        .unwrap()
}

#[test]
fn docx_has_styles_numbering_links_and_unicode() {
    let data = convert(Format::Docx, MIXED);
    let parts = unpack(&data);
    let body = &parts["word/document.xml"];
    assert_eq!(parts.len(), 7);
    for s in [
        "Heading1",
        "标题 😀 &amp; 演示",
        "FirstParagraph",
        "BlockText",
        "<w:b/>",
        "<w:i/>",
        "<w:strike/>",
        "&lt;em&gt;",
        "VerbatimChar",
        "SourceCode",
        "<w:br/>",
        "x &lt; y &amp;&amp; a &gt; b",
    ] {
        assert!(body.contains(s), "{s}");
    }
    assert_eq!(body.matches("<w:numPr>").count(), 4);
    assert!(body.contains(r#"<w:hyperlink r:id="link1">"#));
    assert!(
        parts["word/_rels/document.xml.rels"]
            .contains(r#"Target="https://example.org/?a=1&amp;b=2" TargetMode="External""#)
    );
    assert!(parts["word/numbering.xml"].contains(r#"<w:start w:val="3"/>"#));
    assert!(parts["word/styles.xml"].contains(r#"w:eastAsia="zh-Hans""#));
    assert!(parts["docProps/core.xml"].contains("<dc:language>zh-Hans</dc:language>"));
}

#[test]
fn epub_preserves_toc_and_metadata() {
    let mixed = format!("{MIXED}\n#### 第四级\n\n### 第三级\n\n## 次级\n\n# 末章");
    let data = convert(Format::Epub, &mixed);
    let parts = unpack(&data);
    assert_eq!(parts.len(), 6);
    assert!(parts["EPUB/title_page.xhtml"].contains(r#"epub:type="titlepage""#));
    assert_eq!(parts["mimetype"], "application/epub+zip");
    assert!(parts["META-INF/container.xml"].contains("EPUB/content.opf"));
    let opf = &parts["EPUB/content.opf"];
    for expected in [
        "<dc:title>标题 &amp; &lt;演示&gt;</dc:title>",
        "<dc:language>zh-Hans</dc:language>",
        "urn:uuid:",
        "dcterms:modified",
        r#"<itemref idref="text"/>"#,
    ] {
        assert!(opf.contains(expected));
    }
    let text = &parts["EPUB/text.xhtml"];
    for expected in [
        "<strong>粗体</strong>",
        "<em>italic</em>",
        "<del>strike</del>",
        r#"<ol start="3">"#,
        "x &lt; y &amp;&amp; a &gt; b",
        "<br/>next",
    ] {
        assert!(text.contains(expected), "{expected}");
    }
    let nav = &parts["EPUB/nav.xhtml"];
    assert_eq!(nav.matches("<li>").count(), 5);
    assert_eq!(nav.matches("<ol>").count(), 2);
    for id in nav
        .split("text.xhtml#")
        .skip(1)
        .map(|s| s.split('"').next().unwrap())
    {
        assert!(text.contains(&format!(r#"id="{id}""#)));
    }
    let no_heading = convert(Format::Epub, "just text");
    let no_heading = unpack(&no_heading);
    assert!(
        no_heading["EPUB/nav.xhtml"]
            .contains(r#"<a href="text.xhtml#start">标题 &amp; &lt;演示&gt;</a>"#)
    );
    assert!(
        no_heading["EPUB/text.xhtml"]
            .contains(r#"<h1 id="start" class="unnumbered">标题 &amp; &lt;演示&gt;</h1>"#)
    );
}

#[test]
fn tables_rules_setext_headings_and_tasks_are_structural() {
    let md = "p\n===\n\np\n---\n\n***\n\n- [ ] todo\n- [X] **完成**\n- ordinary\n\n| a | b | c | d |\n| --- | :--- | ---: | :---: |\n| 有 | **粗** | 2 |  |\n";
    let docx = convert(Format::Docx, md);
    let docx = unpack(&docx);
    let word = &docx["word/document.xml"];
    for tag in [
        "Heading1",
        "Heading2",
        r#"o:hr="t""#,
        "<w:tbl>",
        "<w:tblHeader/>",
        r#"<w:jc w:val="center"/>"#,
        "<w:b/>",
    ] {
        assert!(word.contains(tag), "{tag}");
    }
    assert_eq!(word.matches("<w:tc>").count(), 8);
    assert_eq!(word.matches(r#"<w:jc w:val="center"/>"#).count(), 1);
    for marker in ["☐", "☒", "•"] {
        assert!(docx["word/numbering.xml"].contains(&format!(r#"<w:lvlText w:val="{marker}"/>"#)));
    }
    let epub = convert(Format::Epub, md);
    let epub = unpack(&epub);
    let text = &epub["EPUB/text.xhtml"];
    for tag in [
        "<h1 ",
        "<h2 ",
        "<hr/>",
        "<th>a</th>",
        r#"<td style="text-align: right;">2</td>"#,
        r#"<ul class="task-list">"#,
        "<ul><li>ordinary</li></ul>",
    ] {
        assert!(text.contains(tag), "{tag}");
    }
    assert_eq!(text.matches(r#"type="checkbox""#).count(), 2);
    assert_eq!(text.matches(r#"checked="checked""#).count(), 1);
    let loose = convert(Format::Epub, "- a\n\n- b\n\n1. first\n\n2. second\n");
    let loose = unpack(&loose);
    assert_eq!(loose["EPUB/text.xhtml"].matches("<li><p>").count(), 4);
    for md in ["- [ ] todo", "| a | b |\n| --- | --- |", "p\n---", "p\n==="] {
        assert!(markdown::parse(md, Options::default()).is_ok(), "{md}");
    }
}

#[test]
fn escapes_code_and_autolinks_remain_literal_in_both_writers() {
    let source = "a\\*b &amp; &lt;tag&gt; ***重点***\\\nuser_id\n\n`` `literal` `` <https://example.org/?a=1&b=2>\n\n~~~~\n~~~\n~~~~\n\n    code\n      next";
    let epub = convert(Format::Epub, source);
    let epub = unpack(&epub);
    let html = &epub["EPUB/text.xhtml"];
    for fragment in [
        "a*b &amp; &lt;tag&gt; <em><strong>重点</strong></em><br/>user_id",
        "<code>`literal`</code>",
        r#"<a href="https://example.org/?a=1&amp;b=2">https://example.org/?a=1&amp;b=2</a>"#,
        "<pre><code>~~~</code></pre>",
        "<pre><code>code\n  next</code></pre>",
    ] {
        assert!(html.contains(fragment), "{fragment}: {html}");
    }
    let word = convert(Format::Docx, source);
    let word = unpack(&word);
    let xml = &word["word/document.xml"];
    assert!(xml.contains("<w:b/><w:bCs/><w:i/><w:iCs/>"));
    assert!(!xml.contains("&amp;amp;"));
    assert_eq!(xml.matches(r#"w:val="SourceCode""#).count(), 2);
    assert!(xml.contains("`literal`"));
}

#[test]
fn formerly_unsupported_syntax_preserves_surrounding_content_or_fails_explicitly() {
    for sample in [
        "<em>html</em>",
        "- [ ] ![image](a.png)",
        "![img](../photo.jpg)",
        "[go](file:///q)",
        "http://example.com",
        "a@b.io",
        "www.example.com",
        "&nbsp;",
        "[bad](https://example.org/?x=&copy;)",
        "<file:///note.txt>",
        ":red_heart:",
        ":smile:",
        "nested **bold _italic_**",
        "unclosed *format",
        "** bad**",
        "_x_y",
        "```rust\nfn main() {}\n```",
        "```\nnot closed",
        "\tcode",
        "a\rb",
        "| a | b |\n| --- | --- |\n| ![img](test.png) | 1 |",
        "[label]: test",
        "x[^1]",
        "| a | b |\n| --- | --- |\n| 1 | 2 | 3 |",
        "1. [x] todo",
        "- bullet\n  1. nested",
        "- a\n\n  continued",
        "1. a\ncontinued",
        "ordinary\n2. item",
        "> [!NOTE]\n> Hello",
        "> ## heading",
        "> - bullet",
        "$a$",
        "\\(x\\)",
        "x^2^",
        "~word~",
        "a\\*b **unclosed",
        "p\\\n# heading",
        "- bullet\n\n    more text",
        "~~~~\n~~~\nnot closed",
        "a\u{0}b",
        "a\u{b}b",
        "a\u{ffff}",
        "a\u{fffe}",
        "```\n\n```",
    ] {
        let s = format!("# Valid prefix\n\n{sample}\n\nValid suffix\n");
        if !xml::valid(sample) || sample.contains("file:///") {
            assert!(
                markdown::parse(&s, Options::default()).is_err(),
                "{sample:?}"
            );
        } else {
            let doc = Export::new(Format::Docx, &s, "title", "en", Options::default())
                .unwrap_or_else(|e| panic!("{sample:?}: {e}"));
            if sample.contains("![") {
                assert!(!doc.image_sources().is_empty(), "{sample:?}");
                assert!(doc.render().is_err(), "{sample:?}");
            } else {
                let data = doc.render().unwrap();
                let parts = unpack(&data);
                assert!(
                    parts["word/document.xml"].contains("Valid prefix"),
                    "{sample:?}"
                );
                assert!(
                    parts["word/document.xml"].contains("Valid suffix"),
                    "{sample:?}"
                );
            }
        }
    }
    assert!(markdown::parse("", Options::default()).is_err());
    let yaml = convert(Format::Docx, "---\ntitle: 不能丢\n---\n\n正文");
    let parts = unpack(&yaml);
    assert!(parts["docProps/core.xml"].contains("<dc:title>不能丢</dc:title>"));
    assert!(parts["word/document.xml"].contains("正文"));
    assert!(Export::prepare(Format::Epub, "ok", "\0", "en").is_none());
    assert!(Export::prepare(Format::Docx, "ok", "x", "xx\"/>").is_none());
}

#[test]
fn soft_and_hard_breaks_preserve_line_boundaries() {
    let source = "中文   ABC\r\n😀  \r\nnext\r\n\r\n> 甲\r\n> 乙\r\n";
    let b = markdown::parse(source, Options::default()).unwrap().blocks;
    assert_eq!(b.len(), 2);
    let Block::Paragraph(runs) = &b[0] else {
        panic!()
    };
    assert_eq!(plain(runs), "中文 ABC 😀\nnext");
    let Block::Quote(blocks) = &b[1] else {
        panic!()
    };
    let [Block::Paragraph(runs)] = &blocks[..] else {
        panic!()
    };
    assert_eq!(plain(runs), "甲 乙");
}

#[test]
fn nested_word_tables_and_invalid_picture_headers_are_rejected() {
    let table = format!("{}|\n{}|", "| a ".repeat(64), "| --- ".repeat(64));
    for prefix in ["", "> ", "  ", "    "] {
        let body = table
            .lines()
            .map(|s| format!("{prefix}{s}"))
            .collect::<Vec<_>>()
            .join("\n");
        let markdown = match prefix {
            "  " => format!("- item\n\n{body}"),
            "    " => format!("Note[^1]\n\n[^1]: test\n\n{body}"),
            _ => body,
        };
        assert!(
            Export::new(Format::Docx, &markdown, "Wide", "en", options()).is_err(),
            "{markdown}"
        );
        Export::new(Format::Odt, &markdown, "Wide", "en", options()).unwrap();
    }
    let broken = b"\x89PNG\r\n\x1a\n";
    assert!(image_extension(broken).is_err());
    assert!(media::data_url(broken).is_err());
    assert!(png_preview(broken, |_, _, _| panic!("Invalid image passed to renderer")).is_err());
}

#[test]
fn input_limits_return_errors_instead_of_truncation() {
    assert!(markdown::parse(&"p\n".repeat(65_537), Options::default()).is_err());
    assert!(markdown::parse(&"a".repeat(8 * 1024 * 1024 + 1), Options::default()).is_err());
    assert!(markdown::parse(&"**x** ".repeat(70_000), Options::default()).is_err());
    let data = convert(Format::Docx, &("正文\n\n".repeat(10_000) + "文末"));
    let parts = unpack(&data);
    let body = &parts["word/document.xml"];
    assert_eq!(body.matches("正文").count(), 10_000);
    assert!(body.contains("文末"));
}

fn options() -> Options {
    Options {
        github_alerts: true,
        footnote: true,
        super_sub_script: true,
        fancy_lists: true,
        cjk_emphasis: true,
        highlight_syntax: true,
        inline_diff: true,
        multiline_blockquote: true,
        tex_math_dollars: true,
        tex_math_gfm: true,
        tex_math_single_backslash: true,
        tex_math_double_backslash: true,
    }
}
const RICH: &str = r#"# Overview

See [chapter](#overview), **strong and *nested***, ~~gone~~, $x^2+\frac{3}{4}$, H~2~O and a footnote[^1].

- [x] done
  - child
- [ ] todo

| first | second |
|---|---|
| 42 | ![picture](插图.png) |

> quote
>
> next

```rust
fn add(x:i32)->i32 { x+1 }
```

[^1]: note **body** and [link](https://example.org)
"#;

fn png() -> Vec<u8> {
    let mut out = std::io::Cursor::new(Vec::new());
    image::RgbaImage::new(3, 2)
        .write_to(&mut out, image::ImageFormat::Png)
        .unwrap();
    out.into_inner()
}

#[test]
fn packaged_writers_embed_notes_images_math_and_local_links() {
    for (format, main, image, tokens) in [
        (
            Format::Docx,
            "word/document.xml",
            "word/media/image1.png",
            [
                "w:footnoteReference",
                "<m:f>",
                "<m:sSup>",
                r#"w:anchor="heading0""#,
                "<w:drawing>",
                r#"w:ilvl w:val="1""#,
            ],
        ),
        (
            Format::Odt,
            "content.xml",
            "Pictures/image1.png",
            [
                "text:note-body",
                "Formula-0/",
                "text:span",
                r##"xlink:href="#h0""##,
                "draw:image",
                "text:list-item",
            ],
        ),
        (
            Format::Epub,
            "EPUB/text.xhtml",
            "EPUB/media/image1.png",
            [
                "epub:type=\"footnote\"",
                "<mfrac>",
                "<msup>",
                r##"href="#h0""##,
                "<img ",
                "<ul>",
            ],
        ),
    ] {
        let doc = Export::new(format, RICH, "Example", "en-US", options()).unwrap();
        assert_eq!(doc.image_sources(), ["插图.png"]);
        let data = doc.render_with(|_| Ok(png())).unwrap();
        let entries = unpack(&data);
        for (path, xml) in &entries {
            if *path != "mimetype" && *path != image {
                roxmltree::Document::parse(&xml.replacen("<!DOCTYPE html>", "", 1))
                    .unwrap_or_else(|e| panic!("{path}: {e}"));
            }
        }
        assert!(entries.contains_key(image));
        for token in tokens {
            assert!(
                entries[main].contains(token),
                "{format:?}: {token}\n{}",
                entries[main]
            );
        }
        match format {
            Format::Odt => {
                assert_eq!(
                    entries["mimetype"],
                    "application/vnd.oasis.opendocument.text"
                );
                assert!(entries["Formula-0/content.xml"].contains("application/x-tex"));
                assert!(entries["META-INF/manifest.xml"].contains(image));
            }
            Format::Epub => {
                assert!(entries["EPUB/content.opf"].contains("properties=\"mathml\""));
                assert!(entries["EPUB/content.opf"].contains("media/image1.png"));
            }
            Format::Docx => {
                assert!(entries["word/footnotes.xml"].contains("body"));
                assert!(entries["word/_rels/footnotes.xml.rels"].contains("https://example.org"));
            }
            _ => unreachable!(),
        }
    }
}

#[test]
fn text_exports_are_target_specific_and_keep_unicode_and_notes() {
    for (format, markers) in [
        (
            Format::Latex,
            [
                r"\section{Overview}",
                r"\begin{longtable}",
                r"\footnote",
                r"\begin{verbatim}",
            ],
        ),
        (
            Format::Rst,
            [
                "Overview\n========",
                ".. list-table::",
                ".. [1]",
                ".. code:: rust",
            ],
        ),
        (
            Format::Org,
            ["* Overview", "| first |", "[fn:1]", "#+begin_src rust"],
        ),
        (
            Format::MediaWiki,
            ["= Overview =", "{| class=", "<ref ", "<syntaxhighlight"],
        ),
        (
            Format::Textile,
            ["h1. Overview", "|_. first", "fn1.", r#"<pre class="rust">"#],
        ),
    ] {
        let mut doc = Export::new(format, RICH, "Example", "zh-Hans", options()).unwrap();
        doc.set_image_link(0, "图像/插图.png".into()).unwrap();
        let text = String::from_utf8(doc.render().unwrap()).unwrap();
        for s in markers.iter().chain(
            [
                "图像/插图.png",
                "child",
                "body",
                "strong",
                "nested",
                "done",
                "42",
            ]
            .iter(),
        ) {
            assert!(text.contains(s), "{s} in {format:?}\n{text}");
        }
    }
}

#[test]
fn rtf_uses_signed_utf16_images_and_balanced_groups() {
    let doc = Export::new(
        Format::Rtf,
        &format!("中文😀 {{x}} \\\\literal\n\n{RICH}"),
        "Example",
        "en",
        options(),
    )
    .unwrap();
    let data = doc.render_with(|_| Ok(png())).unwrap();
    assert!(data.is_ascii());
    let rtf = str::from_utf8(&data).unwrap();
    for token in [
        r"{\rtf1",
        r"\u20013 ?\u25991 ?\u-10179 ?\u-8704 ? \{x\}",
        r"\{x\}",
        r"\\literal",
        r"\pngblip",
        r"\trowd",
        r"\footnote",
        r"\fldinst{HYPERLINK",
        r"\b ",
    ] {
        assert!(rtf.contains(token), "{token} in {rtf}");
    }
    let mut depth = 0usize;
    let mut chars = rtf.chars();
    while let Some(c) = chars.next() {
        match c {
            '\\' => {
                chars.next();
            }
            '{' => depth += 1,
            '}' => depth = depth.checked_sub(1).unwrap(),
            _ => {}
        }
    }
    assert_eq!(depth, 0);
}

#[test]
fn untrusted_tex_and_literal_text_cannot_terminate_the_document() {
    let doc = Export::new(
        Format::Latex,
        r#"hello \input{other} $\input{outside}$

```
\end{verbatim}
\input{secret}
```"#,
        "Title",
        "en",
        options(),
    )
    .unwrap();
    let tex = String::from_utf8(doc.render().unwrap()).unwrap();
    assert!(!tex.contains(r"\input{"), "{tex}");
    assert!(tex.contains(r"\textbackslash{}input"));
    assert_eq!(tex.matches(r"\end{document}").count(), 1);
}

#[test]
fn imported_inline_media_does_not_consume_the_text_budget() {
    // Real PNG, deliberately not a long sequence of identical pixels that
    // compresses to a tiny document. Each occurrence has its own alt text.
    let mut n = 91u32;
    let image = image::RgbImage::from_fn(256, 256, |_, _| {
        n = n.wrapping_mul(1664525).wrapping_add(1013904223);
        let [_, r, g, b] = n.to_le_bytes();
        image::Rgb([r, g, b])
    });
    let mut png = std::io::Cursor::new(Vec::new());
    image.write_to(&mut png, image::ImageFormat::Png).unwrap();
    let png = png.into_inner();
    let url = crate::media::data_url(&png).unwrap();
    let mut body = format!("开始\n\n![第一]({url})\n\n");
    while body.len() < 8 * 1024 * 1024 {
        body.push_str(&format!(r#"<figure><img src="{url}" width="90" alt="插图"><figcaption>中间</figcaption></figure>"#));
        body.push_str("\n\n");
    }
    body.push_str("结尾");
    let doc = Export::new(Format::Docx, &body, "图册", "zh-Hans", options()).unwrap();
    assert_eq!(doc.image_sources().len(), 1);
    assert!(doc.image_sources()[0] == url);
    let bytes = doc.render().unwrap();
    let draft = import("docx", &bytes).unwrap();
    assert!(draft.len() > 8 * 1024 * 1024 && draft.contains("结尾"));
    assert_eq!(draft.matches(&url).count(), body.matches(&url).count());
    let copied = Export::new(Format::Epub, &draft, "图册", "zh-Hans", options())
        .unwrap()
        .render()
        .unwrap();
    let again = import("epub", &copied).unwrap();
    assert_eq!(again.matches(&url).count(), body.matches(&url).count());
    assert!(again.contains("开始") && again.contains("结尾") && again.contains("第一"));
    // An apparent image inside code must never become a synthetic path.
    let code = format!("```html\n{body}\n```\n");
    assert!(markdown::parse(&code, options()).is_err());
    let ordinary = "x".repeat(8 * 1024 * 1024 + 1);
    assert!(markdown::parse(&format!("{ordinary}\n\n![image]({url})"), options()).is_err());
}

#[test]
fn rtf_numbering_keeps_child_levels_and_does_not_put_numbers_into_text() {
    let sample = "3. 第一段\n   - 子项\n4. 第二段\n\n- [x] 已办\n- [ ] 未办\n\n(a) one\n(b) two";
    let data = Export::new(Format::Rtf, sample, "列表", "zh-Hans", options())
        .unwrap()
        .render()
        .unwrap();
    let rtf = String::from_utf8(data).unwrap();
    assert_eq!(rtf.matches(r"{\listtext ").count(), 7, "{rtf}");
    for item in [
        r"{\*\listtable",
        r"{\*\listoverridetable",
        r"\levelstartat3{\leveltext\'02\'00.;}{\levelnumbers\'01;}",
        r"\levelnfc4",
        r"{\leveltext\'03(\'00);}{\levelnumbers\'02;}",
        r"\ls1\ilvl0 {\listtext 3.\tab}",
        r"\ls2\ilvl1 {\listtext \u8226 ?\tab}",
        r"\ls1\ilvl0 {\listtext 4.\tab}",
        r"\u9746 ? ",
        r"\u9744 ? ",
    ] {
        assert!(rtf.contains(item), "{item} missing from {rtf}");
    }
}
