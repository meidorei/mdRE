//! Exercise import with independently assembled office and ebook parts as
//! well as native round trips. No local applications or files are required.
use super::{Export, Format, RICH, options, png};
use crate::{import, package::Package};

pub(super) fn package(entries: &[(&str, &str)]) -> Vec<u8> {
    let mut zip = Package::default();
    for (name, data) in entries {
        zip.xml(name, data).unwrap();
    }
    zip.finish().unwrap()
}

#[test]
fn all_bidirectional_formats_preserve_rich_body_and_notes() {
    for (format, ext) in [
        (Format::Docx, "docx"),
        (Format::Odt, "odt"),
        (Format::Epub, "epub"),
        (Format::Latex, "tex"),
        (Format::Org, "org"),
        (Format::Rst, "rst"),
        (Format::MediaWiki, "wiki"),
        (Format::Textile, "textile"),
    ] {
        let source = format!("{RICH}\n\n中文😀 end\n");
        let doc = Export::new(format, &source, "Book", "zh-Hans", options()).unwrap();
        let bytes = doc.render_with(|_| Ok(png())).unwrap();
        let md = import(ext, &bytes).unwrap_or_else(|e| panic!("{ext}: {e}"));
        for token in [
            "# Overview",
            "[chapter](#overview)",
            "strong",
            "nested",
            "gone",
            "x^",
            "frac",
            "[x] done",
            "child",
            "[ ] todo",
            "| first | second |",
            "42",
            "![",
            "quote",
            "next",
            "fn add(x:i32)",
            "[^1]",
            "[^1]:",
            "**body**",
            "https://example.org",
            "中文😀 end",
        ] {
            assert!(md.contains(token), "{ext}: missing {token}\n{md}");
        }
        let src = if format.linked() {
            "插图.png"
        } else {
            "data:image/png;base64,"
        };
        assert!(md.contains(src), "{ext} image: {md}");
        assert!(md.ends_with('\n') && !md.ends_with("\n\n"));
    }
}

#[test]
fn inline_roles_do_not_capture_following_links_or_cjk_text() {
    let input = "H~2~O and E=mc^2^; **strong and *nested***, ~~gone~~, 中文**粗体**正文 and [link](https://example.org/doc).";
    let doc = Export::new(Format::Rst, input, "Test", "zh", options()).unwrap();
    let bytes = doc.render().unwrap();
    let rst = str::from_utf8(&bytes).unwrap();
    assert!(
        rst.contains(r"H\ :sub:`2`\ O") && rst.contains(r"中文\ **粗体**\ 正文"),
        "{rst}"
    );
    let restored = import("rst", &bytes).unwrap();
    assert_eq!(
        restored.trim(),
        "H<sub>2</sub>O and E=mc<sup>2</sup>; **strong and nested**, ~~gone~~, 中文**粗体**正文 and [link](https://example.org/doc)."
    );
    let md = import("textile", b"H~2~O, E=mc^2^ and @~literal~@").unwrap();
    assert_eq!(
        md.trim(),
        "H<sub>2</sub>O, E=mc<sup>2</sup> and `~literal~`"
    );
}

#[test]
fn outline_preserves_unicode_bom_hierarchy_links_and_html_in_notes() {
    let xml = r#"<opml version="2.0"><head><title>目录</title></head><body>
        <outline text="章一" _note="&lt;b&gt;要点&lt;/b&gt;">
          <outline title="链接 😀" _url="https://example.org/a b"/>
        </outline></body></opml>"#;
    let mut data = vec![255, 254];
    data.extend(xml.encode_utf16().flat_map(u16::to_le_bytes));
    let md = import(".OPML", &data).unwrap();
    assert!(
        md.contains("title: \"目录\"") && md.contains("# 章一") && md.contains("**要点**"),
        "{md}"
    );
    assert!(
        md.contains("## [链接 😀](https://example.org/a%20b)"),
        "{md}"
    );
    for bad in [
        "<opml/>",
        "<html/>",
        "<opml><body><outline></body></opml>",
        r#"<!DOCTYPE opml [<!ENTITY x "unexpected">]><opml><body><outline text="&x;"/></body></opml>"#,
    ] {
        assert!(import("opml", bad.as_bytes()).is_err());
    }
    assert!(import("tex", &[255, 128, 0]).is_err());
    assert!(import("exe", b"text").is_err());
}

#[test]
fn html_recovers_rendered_math_scripts_notes_and_ignores_active_content() {
    let html = r##"<h1 id="xy">Chapter 1</h1>
        <p><a href="#xy">local</a> <span class="math inline"><em>x</em><sup>2</sup></span> and H<sub>2</sub>O.<a href="#fn1" role="doc-noteref"><sup>1</sup></a></p>
        <p><a href="javascript:bad()">plain</a> <img src="ok.png" onerror="bad()" alt="picture"></p>
        <script>secret()</script><style>secret</style><iframe>secret</iframe>
        <section class="footnotes" role="doc-endnotes"><hr/><ol>
        <li id="fn1"><p>Note <strong>one</strong><a href="#fnref1" role="doc-backlink">↩</a></p></li>
        </ol></section>"##;
    let md = import("html", html.as_bytes()).unwrap();
    for expected in [
        "# Chapter 1",
        "[local](#chapter-1)",
        "$x^{2}$",
        "H<sub>2</sub>O",
        "plain",
        "![picture](ok.png)",
        ".[^1]",
        "[^1]: Note **one**",
    ] {
        assert!(md.contains(expected), "missing {expected}: {md}");
    }
    for removed in ["secret", "javascript", "bad()", "↩", "#fnref1", "1. [^1]"] {
        assert!(!md.contains(removed), "{removed}: {md}");
    }
    let md = import("html", b"<meta charset=windows-1252><p>Caf\xe9</p>").unwrap();
    assert_eq!(md, "Café\n");
    let nested = format!("{}body{}", "<div>".repeat(110), "</div>".repeat(110));
    assert!(import("html", nested.as_bytes()).is_err());
}

#[test]
fn epub_uses_spine_order_and_decodes_relative_media_without_extraction() {
    let mut zip = Package::epub().unwrap();
    zip.xml(
        "META-INF/container.xml",
        r#"<container><rootfiles><rootfile full-path="OPS/book.opf"/></rootfiles></container>"#,
    )
    .unwrap();
    zip.xml("OPS/book.opf", r#"<package><metadata><title>Title</title></metadata>
        <manifest><item id="a" href="Text/a.xhtml"/><item id="b" href="Text/b.xhtml"/>
        <item id="appendix" href="Text/skip.xhtml"/></manifest>
        <spine><itemref idref="b"/><itemref idref="appendix" linear="no"/><itemref idref="a"/></spine></package>"#).unwrap();
    zip.xml("OPS/Text/a.xhtml", "<p>second</p>").unwrap();
    zip.xml(
        "OPS/Text/b.xhtml",
        r#"<p>first</p><img src="../art/my%20pic.png" alt="diagram"/>"#,
    )
    .unwrap();
    zip.image("OPS/art/my pic.png", &png()).unwrap();
    let result = import("epub", &zip.finish().unwrap()).unwrap();
    assert!(result.find("first").unwrap() < result.find("second").unwrap());
    assert!(
        result.contains("![diagram](data:image/png;base64,") && result.contains("title: \"Title\""),
        "{result}"
    );
}

#[test]
fn office_readers_resolve_parts_and_enforce_table_limits() {
    let word = package(&[
        (
            "_rels/.rels",
            r#"<Relationships><Relationship Id="main" Type="ns/officeDocument" Target="/doc/main.xml"/></Relationships>"#,
        ),
        (
            "doc/main.xml",
            r#"<document><body>
          <p><pPr><pStyle val="H2"/></pPr><r><t>标题</t></r></p>
          <p><hyperlink id="L"><r><t>example</t></r></hyperlink></p>
          <p><r><rPr><b/></rPr><t>body</t></r><del><r><delText>deleted</delText></r></del></p>
        </body></document>"#,
        ),
        (
            "doc/_rels/main.xml.rels",
            r#"<Relationships>
          <Relationship Id="L" Type="ns/hyperlink" Target="https://example.org/" TargetMode="External"/>
          <Relationship Id="S" Type="ns/styles" Target="custom/styles.xml"/>
        </Relationships>"#,
        ),
        (
            "doc/custom/styles.xml",
            r#"<styles><style type="paragraph" styleId="H2"><name val="Heading 2"/></style></styles>"#,
        ),
    ]);
    let md = import("docx", &word).unwrap();
    assert!(
        md.contains("## 标题") && md.contains("[example](https://example.org/)"),
        "{md}"
    );
    assert!(md.contains("**body**") && !md.contains("deleted"), "{md}");
    let odt = |n: &str| {
        package(&[(
            "content.xml",
            &format!(
                r#"<document-content><body><text><table>
      <table-row><table-cell number-columns-repeated="2"><p>field</p></table-cell></table-row>
      <table-row number-rows-repeated="{n}"><table-cell><p>左</p></table-cell><table-cell><p>右</p></table-cell></table-row>
      </table></text></body></document-content>"#
            ),
        )])
    };
    let md = import("odt", &odt("3")).unwrap();
    assert!(md.contains("| field | field |"), "{md}");
    assert_eq!(md.matches("| 左 | 右 |").count(), 3);
    for n in ["0", "655360", "-1", "xxx"] {
        assert!(import("odt", &odt(n)).is_err());
    }
}

#[test]
fn stream_descriptors_and_directory_headers_are_checked_independently() {
    use std::io::Write;
    use zip::{ZipWriter, write::SimpleFileOptions};

    let mut writer = ZipWriter::new_stream(Vec::new());
    writer
        .start_file("word/document.xml", SimpleFileOptions::default())
        .unwrap();
    writer
        .write_all(b"<document><body><p><r><t>stream</t></r></p></body></document>")
        .unwrap();
    let stream = writer.finish().unwrap().into_inner();
    let descriptor = stream.windows(4).position(|s| s == b"PK\x07\x08").unwrap();
    let mut unsigned = stream.clone();
    unsigned.drain(descriptor..descriptor + 4);
    let end = unsigned.len() - 22;
    let offset = u32::from_le_bytes(unsigned[end + 16..end + 20].try_into().unwrap());
    unsigned[end + 16..end + 20].copy_from_slice(&(offset - 4).to_le_bytes());
    for (bytes, start) in [(stream, descriptor + 4), (unsigned, descriptor)] {
        assert_eq!(import("docx", &bytes).unwrap(), "stream\n");
        for i in [0, 4, 8] {
            let mut damaged = bytes.clone();
            damaged[start + i] ^= 1;
            assert!(import("docx", &damaged).is_err());
        }
    }
}

#[test]
fn bad_zip_entries_never_produce_partial_markdown() {
    let part = (
        "word/document.xml",
        "<document><body><p><r><t>Readable</t></r></p></body></document>",
    );
    let good = package(&[part]);
    assert_eq!(import("docx", &good).unwrap(), "Readable\n");
    for size in 0..good.len() {
        assert!(import("docx", &good[..size]).is_err(), "accepted {size}");
    }
    for name in [
        "word/document.xml",
        "../other",
        "/other",
        "d:bad",
        "a\\b",
        "a//b",
        "a/./b",
    ] {
        // The writer rejects duplicate paths. Construct an ordinary second
        // member, then replace its name in both headers to exercise the reader.
        let safe = "z".repeat(name.len());
        let mut invalid = package(&[part, (&safe, "other")]);
        let dir = invalid.windows(4).position(|s| s == b"PK\x01\x02").unwrap();
        let second = dir + 46 + part.0.len();
        assert_eq!(&invalid[second..second + 4], b"PK\x01\x02");
        let local =
            u32::from_le_bytes(invalid[second + 42..second + 46].try_into().unwrap()) as usize;
        for at in [local + 30, second + 46] {
            assert_eq!(&invalid[at..at + name.len()], safe.as_bytes());
            invalid[at..at + name.len()].copy_from_slice(name.as_bytes());
        }
        assert!(import("docx", &invalid).is_err(), "accepted {name}");
    }
    let central = good.windows(4).position(|s| s == b"PK\x01\x02").unwrap();
    for i in [
        6,
        8,
        14,
        18,
        22,
        30,
        central + 16,
        central + 24,
        central + 42,
    ] {
        let mut invalid = good.clone();
        invalid[i] ^= 0x80;
        assert!(import("docx", &invalid).is_err(), "accepted damage at {i}");
    }
    let mut crc = good.clone();
    crc[14] ^= 1;
    crc[central + 16] ^= 1;
    assert!(
        import("docx", &crc)
            .unwrap_err()
            .to_string()
            .contains("Damaged")
    );
    let mut oversized = good.clone();
    oversized[central + 24..central + 28].copy_from_slice(&u32::MAX.to_le_bytes());
    assert!(import("docx", &oversized).is_err());
}

#[test]
fn extensions_do_not_rewrite_code_and_tex_highlighting_is_decoded() {
    let source = r#"H~2~O and x^2^ and `raw H~2~O x^2^ $y$` then \(a+1\) and \\(b+2\\)"#;
    for (format, ext) in [
        (Format::Docx, "docx"),
        (Format::Odt, "odt"),
        (Format::Epub, "epub"),
        (Format::Latex, "tex"),
    ] {
        let doc = Export::new(format, source, "Example", "en", options()).unwrap();
        let md = import(ext, &doc.render().unwrap()).unwrap();
        for expected in [
            "H<sub>2</sub>O",
            "x<sup>2</sup>",
            "`raw H~2~O x^2^ $y$`",
            "$a+1$",
            "$b+2$",
        ] {
            assert!(md.contains(expected), "{ext}: {expected} missing in {md}");
        }
    }
    let input = r#"\begin{document}
{\def\LTcaptype{none}
\begin{longtable}[]{@{}lr@{}}
\toprule\noalign{}
a & b \\
\midrule\noalign{}
\endhead
x & 1 \\
\end{longtable}}
\begin{Shaded}
\begin{Highlighting}[]
\KeywordTok{fn}\NormalTok{ hello()}\OperatorTok{\{\}}
\end{Highlighting}
\end{Shaded}
\input{not-a-resource}
\end{document}"#;
    let md = import("tex", input.as_bytes()).unwrap();
    assert!(
        md.contains("| x | 1 |") && !md.contains("LTcaptype"),
        "{md}"
    );
    assert!(
        md.contains("```\nfn hello(){}\n```") && !md.contains("KeywordTok"),
        "{md}"
    );
    assert!(md.contains(r"`\input{not-a-resource}`"), "{md}");
    assert!(import("tex", br"\begin{quote}missing").is_err());
}

const VECTOR: &[u8]=br##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 40"><defs><linearGradient id="x"><stop offset="0%" stop-color="#2e7d32"/></linearGradient></defs><rect width="64" height="40" fill="url(#x)"/></svg>"##;

#[test]
fn static_svg_is_bounded_and_shared_by_the_three_archive_writers() {
    use crate::{decode_url, image_extension};
    assert_eq!(image_extension(VECTOR).unwrap(), "svg");
    let url = crate::media::data_url(VECTOR).unwrap();
    assert_eq!(decode_url(&url).unwrap(), VECTOR);
    let encoded =
        "data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22/%3E";
    assert_eq!(
        image_extension(&decode_url(encoded).unwrap()).unwrap(),
        "svg"
    );
    let source = format!("![vector]({url})");
    for (fmt, ext) in [
        (Format::Docx, "docx"),
        (Format::Epub, "epub"),
        (Format::Odt, "odt"),
    ] {
        let doc = Export::new(fmt, &source, "Vector", "en", options()).unwrap();
        let data = doc.render().unwrap();
        let restored = import(ext, &data).unwrap();
        assert!(restored.contains(&url), "{ext}: {restored}");
    }
    let rtf = Export::new(Format::Rtf, &source, "Vector", "en", options()).unwrap();
    assert!(rtf.render().is_err());
    let bytes = rtf
        .render_with_rasterizer(
            |_| panic!("no local path expected"),
            |bytes, w, h| {
                assert_eq!((w, h), (64, 40));
                assert_eq!(bytes, VECTOR);
                Ok(png())
            },
        )
        .unwrap();
    assert!(String::from_utf8(bytes).unwrap().contains(r"\pngblip"));
}

#[test]
fn invalid_svg_is_rejected_before_the_host_renderer() {
    for bad in [
        "<script>bad()</script>",
        "<foreignObject/>",
        r#"<path onclick="bad()"/>"#,
        r#"<image href="https://example.org/remote.png"/>"#,
        r#"<use href="file:///outside.svg"/>"#,
        r#"<path fill="url(https://example.org/a)"/>"#,
        r#"<style>@import 'other.css';</style>"#,
        r#"<style>path{fill:u\72l(elsewhere)}</style>"#,
        r#"<?xml-stylesheet href="style.css"?>"#,
    ] {
        let svg = format!(r#"<svg xmlns="http://www.w3.org/2000/svg">{bad}</svg>"#);
        assert!(crate::image_extension(svg.as_bytes()).is_err(), "{bad}");
        let rtf = Export::new(Format::Rtf, "![x](bad.svg)", "Example", "en", options()).unwrap();
        assert!(
            rtf.render_with_rasterizer(
                |_| Ok(svg.as_bytes().to_vec()),
                |_, _, _| panic!("unsafe SVG reached the renderer")
            )
            .is_err()
        );
    }
    for bad in [
        r#"<svg xmlns="http://www.w3.org/2000/svg" width="NaN"/>"#,
        r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30000 30000"/>"#,
        "<svg/>",
        "not a picture",
    ] {
        assert!(crate::image_extension(bad.as_bytes()).is_err());
    }
}

#[test]
fn fancy_list_styles_and_delimiters_survive_office_round_trips() {
    let input = "I.  Introduction\n    A.  Background\n        1. Early work\n    B.  More\nII. Method\n\n(a) one\n(b) two\nc) three\n\n(4) four\n(5) five\n\nIII. Third\nIV. Fourth\n";
    for (format, ext) in [
        (Format::Docx, "docx"),
        (Format::Odt, "odt"),
        (Format::Latex, "tex"),
    ] {
        let doc = Export::new(format, input, "Outline", "en", options()).unwrap();
        let md = import(ext, &doc.render().unwrap()).unwrap();
        for expected in [
            "I.  Introduction\n    A.  Background\n        1. Early work",
            "    B.  More\nII. Method",
            "(a) one\n(b) two",
            "c) three",
            "(4) four\n(5) five",
            "III. Third\nIV. Fourth",
        ] {
            assert!(md.contains(expected), "{ext}: {expected}\n{md}");
        }
    }
}

#[test]
fn office_style_names_are_unique_even_for_case_insensitive_readers() {
    let doc = Export::new(Format::Odt, "a. one\n\nA.  two", "List", "en", options()).unwrap();
    let bytes = doc.render().unwrap();
    let files = super::unpack(&bytes);
    let styles = roxmltree::Document::parse(&files["styles.xml"]).unwrap();
    let mut names = std::collections::HashSet::new();
    for node in styles
        .descendants()
        .filter(|n| n.tag_name().name() == "list-style")
    {
        let name = node
            .attributes()
            .find(|a| a.name() == "name")
            .unwrap()
            .value();
        assert!(
            names.insert(name.to_ascii_lowercase()),
            "Repeated list style {name}"
        );
    }
    assert!(!names.is_empty());
}

#[test]
fn enumerator_styles_are_retained_in_ebooks_and_text_documents() {
    let input = "I.  Intro\n    A.  First\n        1. Child\n    B.  Second\nII. Method\n\n(a) abc\n(b) def\n\n(4) four\n(5) five\n";
    for (format, ext) in [
        (Format::Epub, "epub"),
        (Format::Rst, "rst"),
        (Format::MediaWiki, "wiki"),
        (Format::Textile, "textile"),
        (Format::Org, "org"),
    ] {
        let doc = Export::new(format, input, "Outline", "en", options()).unwrap();
        let md = import(ext, &doc.render().unwrap()).unwrap();
        for expected in [
            "I.  Intro",
            "    A.  First",
            "        1. Child",
            "    B.  Second",
            "II. Method",
            "(a) abc",
            "(b) def",
            "(4) four",
            "(5) five",
        ] {
            assert!(md.contains(expected), "{ext}: {expected}\n{md}");
        }
    }
    let md = import(
        "html",
        br#"<ol type="i" start="2"><li><p><b>test</b></p></li><li value="8">last</li></ol>"#,
    )
    .unwrap();
    assert!(
        md.contains("ii. **test**") && md.contains("viii. last"),
        "{md}"
    );
}

#[test]
fn list_extension_respects_initials_paragraphs_and_literal_regions() {
    use crate::model::{Block, Delimiter, Number};
    let parse = |s: &str| crate::markdown::parse(s, options()).unwrap().blocks;
    for text in [
        "I. first",
        "A. author",
        "p. 5 page",
        "aa. two",
        "IL. invalid",
        "para\n(a) text",
        "para\nA.  text",
    ] {
        assert!(
            matches!(parse(text).as_slice(), [Block::Paragraph(_)]),
            "{text}"
        );
    }
    for (input, style, delim, n) in [
        ("(a) first", Number::Alpha, Delimiter::TwoParens, 1),
        ("C) first", Number::AlphaUpper, Delimiter::OneParen, 3),
        ("iii. third", Number::Roman, Delimiter::Period, 3),
        ("IV. fourth", Number::RomanUpper, Delimiter::Period, 4),
        ("V.  letter", Number::AlphaUpper, Delimiter::Period, 22),
        ("(2) start", Number::Decimal, Delimiter::TwoParens, 2),
    ] {
        let blocks = parse(input);
        let [Block::List(list)] = blocks.as_slice() else {
            panic!("not a list: {input}")
        };
        assert_eq!(
            (list.number, list.delimiter, list.start),
            (style, delim, Some(n))
        );
    }
    let blocks = parse("i. one\nii. two\niii. three\niv. four\nv. five\nj. alpha\n1. decimal");
    assert!(
        matches!(blocks.as_slice(),[Block::List(first),Block::List(second),Block::List(third)]
        if first.items.len()==5 && first.number==Number::Roman && second.number==Number::Alpha && third.number==Number::Decimal),
        "{blocks:#?}"
    );
    let plain = crate::markdown::parse("(a) one\n(b) two", Default::default()).unwrap();
    assert!(matches!(plain.blocks.as_slice(), [Block::Paragraph(_)]));
    assert!(
        matches!(parse("```\n(a) inside\n```").as_slice(), [Block::Code {text,..}] if text=="(a) inside")
    );
}

#[test]
fn odt_split_lists_keep_the_parent_depth_number_and_checkbox() {
    // Word can emit each level as a separate list. Ancestor list-items
    // without a paragraph only indicate nesting, they have no own marker.
    let parts = package(&[(
        "content.xml",
        r#"<document-content><automatic-styles>
      <list-style name="top"><list-level-style-number level="1" num-format="I" num-suffix="."/></list-style>
      <list-style name="sub"><list-level-style-number level="1" num-format="1"/><list-level-style-number level="2" num-format="A" num-suffix="."/></list-style>
      <list-style name="done"><list-level-style-bullet level="1" bullet-char="☒"/></list-style>
      <list-style name="child"><list-level-style-number level="1" num-format="1"/><list-level-style-bullet level="2" bullet-char="•"/></list-style>
      <list-style name="todo"><list-level-style-bullet level="1" bullet-char="☐"/></list-style>
    </automatic-styles><body><text>
      <list style-name="top" id="first"><list-item><p>Intro</p></list-item></list>
      <list style-name="sub" continue-numbering="true"><list-item><list><list-item><p>Early</p></list-item></list></list-item></list>
      <list style-name="sub" continue-numbering="true"><list-item><list><list-item><p>Late</p></list-item></list></list-item></list>
      <list style-name="top" continue-numbering="true"><list-item><p>Methods</p></list-item></list>
      <p>More</p>
      <list style-name="done" continue-numbering="true"><list-item><p>done</p></list-item></list>
      <list style-name="child" continue-numbering="true"><list-item><list><list-item><p>child</p></list-item></list></list-item></list>
      <list style-name="todo" continue-numbering="true"><list-item><p>next</p></list-item></list>
      <p>End</p>
      <list style-name="top" continue-list="first"><list-header><p>Header</p></list-header><list-item><p>Again</p></list-item></list>
      <list style-name="top"><list-item><p>Restart</p></list-item></list>
    </text></body></document-content>"#,
    )]);
    let md = import("odt", &parts).unwrap();
    assert!(
        md.contains("I.  Intro\n    A.  Early\n    B.  Late\nII. Methods"),
        "{md}"
    );
    assert!(md.contains("- [x] done\n  - child\n- [ ] next"), "{md}");
    assert!(
        md.contains("Header\nII. Again") && md.ends_with("I.  Restart\n"),
        "{md}"
    );
}

#[test]
fn odt_import_distinguishes_inline_math_and_footnotes_from_styling() {
    let parts = package(&[
        (
            "content.xml",
            r#"<document-content><automatic-styles>
      <style name="raised"><text-properties text-position="super 58%"/></style>
      <style name="超链接"><text-properties text-underline-style="solid"/></style>
    </automatic-styles><body><text>
      <p>Use <frame anchor-type="as-char"><object href="Object 1/"/></frame> and <a href="https://example.org"><span style-name="超链接">link</span></a><span style-name="raised"><note id="ftn1"><note-body><p>Note</p></note-body></note></span>.</p>
      <p><frame anchor-type="as-char"><object href="Object 1/"/></frame></p>
      <p style-name="文本块">raised<span style-name="raised">2</span></p>
    </text></body></document-content>"#,
        ),
        (
            "Object 1/content.xml",
            r#"<math display="block"><mi>x</mi></math>"#,
        ),
    ]);
    let md = import("odt", &parts).unwrap();
    assert!(
        md.contains("Use $x$ and [link](https://example.org)[^1]."),
        "{md}"
    );
    assert!(
        md.contains("$$x$$") && md.contains("> raised<sup>2</sup>") && md.contains("[^1]: Note"),
        "{md}"
    );
}

#[test]
fn word_odt_page_setup_and_presentation_math_survive_import() {
    // Word assigns the initial master page through the first paragraph.
    // Later uses of that style and explicit breaks still start a new page.
    let parts = package(&[
        (
            "content.xml",
            r#"<document-content><automatic-styles>
          <style name="P1" master-page-name="MP0"><paragraph-properties break-before="page"/></style>
          <style name="P2"><paragraph-properties break-before="page"/></style>
        </automatic-styles><body><text>
          <p style-name="P1">第一页</p>
          <p><frame anchor-type="as-char"><object href="Object 1/"/></frame></p>
          <p style-name="P1">第二页</p><p style-name="P2">第三页</p>
        </text></body></document-content>"#,
        ),
        (
            "Object 1/content.xml",
            r#"<math display="block">
          <mover accent="true"><mi>v</mi><mo>→</mo></mover><mo>+</mo>
          <mover accent="true"><mi>x</mi><mo>^</mo></mover><mo>+</mo>
          <mover accent="true"><mi>y</mi><mo>-</mo></mover><mo>+</mo>
          <mover accent="true"><mi>z</mi><mo>.</mo></mover><mo>+</mo>
          <mi>𝛼</mi><mo>≤</mo><mi>𝛽</mi><mo>+</mo><mi>𝛾</mi><mi>𝐯</mi>
          <mo>+</mo><mi>sin</mi><mo>&#x2061;</mo><mi>𝑥</mi><mo>+</mo>
          <mi mathvariant="double-struck">R</mi><mo>+</mo><mi>ℂ</mi>
          <mo>+</mo><munder accentunder="true"><mi>z</mi><mo>_</mo></munder>
          <mo>+</mo><mover><mi>y</mi><mn>2</mn></mover>
        </math>"#,
        ),
    ]);
    let draft = import("odt", &parts).unwrap();
    assert!(draft.starts_with("第一页"), "{draft}");
    assert_eq!(
        draft.matches(crate::model::PAGE_BREAK).count(),
        2,
        "{draft}"
    );
    assert!(
        draft.contains(r"$$\vec{v}+\hat{x}+\bar{y}+\dot{z}+\alpha\leq\beta+\gamma\mathbf{v}+\sin x+\mathbb{R}+\mathbb{C}+\underline{z}+y^{2}$$"),
        "{draft}"
    );
}

#[test]
fn original_latex_list_styles_tasks_and_punctuation_are_document_content() {
    let body = r#"\begin{document}
\begin{enumerate}
\def\labelenumi{(\Roman{enumi})}
\setcounter{enumi}{3}
\tightlist
\item
  第一
\item
  第二
\end{enumerate}
\begin{itemize}
\tightlist
\item[$\boxtimes$] 已办
\item[$\square$] 未办
\end{itemize}
\st{删除}，分隔 \textbar{} 结束。
\end{document}"#;
    let md = import("tex", body.as_bytes()).unwrap();
    for text in [
        "(IV) 第一\n(V) 第二",
        "- [x] 已办\n- [ ] 未办",
        "~~删除~~，分隔 | 结束。",
    ] {
        assert!(md.contains(text), "{md}");
    }
    assert!(!md.contains("labelenumi"), "{md}");
    let raw = import(
        "tex",
        br"\begin{enumerate}\def\labelenumi{\input{file}}\item x\end{enumerate}",
    )
    .unwrap();
    assert!(
        raw.contains(r"\def") && raw.contains(r"\input{file}"),
        "{raw}"
    );
}

#[test]
fn mixed_lists_links_and_hard_breaks_survive_text_import() {
    let data = r#"# 首项
#* 子项
#*# 叶子
#* 子项乙
# 次项"#;
    for ext in ["wiki", "textile"] {
        let md = import(ext, data.as_bytes()).unwrap();
        assert_eq!(
            md.trim(),
            "1. 首项\n   - 子项\n     1. 叶子\n   - 子项乙\n2. 次项"
        );
    }
    let textile = r#""链接":https://example.org/路径?x=1&y=2，文献[1]。
换行

fn1. 说明"#;
    let md = import("textile", textile.as_bytes()).unwrap();
    assert!(
        md.contains("[链接](https://example.org/路径?x=1&y=2)，文献[^1]。  \n换行"),
        "{md}"
    );
    for (ext, src) in [("org", "一行\\\\\n新行"), ("wiki", "一行<br />\n新行")] {
        let draft = import(ext, src.as_bytes()).unwrap();
        assert_eq!(draft.trim_end(), "一行  \n新行");
    }
}

#[test]
fn textile_code_accepts_old_and_preformatted_blocks() {
    for input in [
        "bc(js). const result = 1;",
        r#"<pre class="js">const result = 1;</pre>"#,
    ] {
        assert_eq!(
            import("textile", input.as_bytes()).unwrap().trim(),
            "```js\nconst result = 1;\n```"
        );
    }
    let old = "<pre><code>let x = &lt;tag&gt;;\n\nx</code></pre>";
    assert_eq!(
        import("textile", old.as_bytes()).unwrap().trim(),
        "```\nlet x = <tag>;\n\nx\n```"
    );
}

#[test]
fn dokuwiki_preserves_list_levels_literals_formulas_and_rich_notes() {
    let original = r#"====== 项目 ======

  - 首项
    * ☑ 已办
    * ☐ 未办
  - 次项

''%%特殊 //%%'' 和 __下划线__，说明((详见 [[https://example.org|链接]] //斜体//
))。

^城市  ^  数值^  公式  ^
|合肥  |  60|  $x^2$  |
|嘉兴  |  30|  %%水 | 山%%  |

{{a.png?120x60|原图}} {{https://e.org/a.png?fmt=png|远程}}
"#;
    let md = import("dokuwiki", original.as_bytes()).unwrap();
    for expected in [
        "# 项目",
        "1. 首项\n   - [x] 已办\n   - [ ] 未办\n2. 次项",
        "`特殊 //` 和 <u>下划线</u>",
        "[^1]: 详见 [链接](https://example.org) *斜体*",
        "| :--- | ---: | :---: |",
        "| 合肥 | 60 | $x^2$ |",
        r"| 嘉兴 | 30 | 水 \| 山 |",
        r#"<img src="a.png" alt="原图" width="120" height="60">"#,
        "![远程](https://e.org/a.png?fmt=png)",
    ] {
        assert!(md.contains(expected), "{expected}\n{md}");
    }
    let prices = import("dokuwiki", b"^A^B^\n|$1|$2|").unwrap();
    assert!(prices.contains("| $1 | $2 |"), "{prices}");
    let merged = import(
        "dokuwiki",
        "^ 名称 ^^ 数据 ^\n| 甲 || 1 |\n| ::: || 2 |".as_bytes(),
    )
    .unwrap();
    assert!(
        merged.contains("rowspan=\"2\"") && merged.contains("colspan=\"2\""),
        "{merged}"
    );
}

#[test]
fn opml_scopes_notes_and_keeps_simple_cjk_tables_editable() {
    let input = r#"<opml><body>
    <outline text="甲" _note="第一条[^1]&#10;&#10;[^1]: 甲注"/>
    <outline text="乙" _note="第二条[^1]。`[^1] &lt;b&gt;`&#10;&#10;  城市     数据    备注&#10;  ------ ------ ----------&#10;  合肥       60  水 \| 山&#10;  嘉兴       30   $x^2$&#10;&#10;[^1]: 乙注&#10;&#10;```md&#10;&#10;a   b&#10;--- ---&#10;1   2&#10;&#10;[^1]: code&#10;```"/>
    </body></opml>"#;
    let md = import("opml", input.as_bytes()).unwrap();
    for s in [
        "第一条[^1]",
        "[^1]: 甲注",
        "第二条[^1-1]。`[^1] <b>`",
        "| 城市 | 数据 | 备注 |",
        "| :--- | ---: | :---: |",
        r"| 合肥 | 60 | 水 \| 山 |",
        "| 嘉兴 | 30 | $x^2$ |",
        "[^1-1]: 乙注",
        "a   b\n--- ---\n1   2\n\n[^1]: code",
    ] {
        assert!(md.contains(s), "{s}\n{md}");
    }
}

#[test]
fn word_resaves_resolve_generated_style_ids_and_checkbox_text() {
    let word = package(&[
        (
            "word/styles.xml",
            r#"<styles>
            <style styleId="a4"><name val="Verbatim Char"/></style>
            <style styleId="a5"><name val="Source Code"/></style>
            <style styleId="a6"><name val="Block Text"/></style>
            <style styleId="a7"><name val="Math Source"/></style>
            <style styleId="a8"><name val="超链接"/></style>
        </styles>"#,
        ),
        (
            "word/document.xml",
            r#"<document><body>
            <p><r><rPr><rStyle val="a4"/></rPr><t>a*b</t></r>
               <r><rPr><rStyle val="a7"/></rPr><t>$\unrecognised{x}$</t></r></p>
            <p><pPr><pStyle val="a5"/></pPr><r><t>x = a*b;</t></r></p>
            <p><pPr><pStyle val="a6"/></pPr><r><t>第一段</t></r></p>
            <p><pPr><pStyle val="a6"/></pPr><r><t>第二段</t></r></p>
            <p><pPr><numPr><numId val="1"/></numPr></pPr><r><t>☒ 已办</t></r></p>
            <p><pPr><numPr><numId val="1"/></numPr></pPr><r><t>☐ 未办</t></r></p>
            <p><hyperlink id="r1"><r><rPr><rStyle val="a8"/><u val="single"/></rPr><t>链接</t></r></hyperlink></p>
        </body></document>"#,
        ),
        (
            "word/_rels/document.xml.rels",
            r#"<Relationships>
        <Relationship Id="r1" Type="ns/hyperlink" Target="https://example.org/ref" TargetMode="External"/>
        </Relationships>"#,
        ),
    ]);
    let md = import("docx", &word).unwrap();
    for s in [
        r"`a*b`$\unrecognised{x}$",
        "```\nx = a*b;\n```",
        "> 第一段\n>\n> 第二段",
        "- [x] 已办\n- [ ] 未办",
        "[链接](https://example.org/ref)",
    ] {
        assert!(md.contains(s), "{s} in {md}");
    }
}

#[test]
fn metadata_quotes_and_paths_do_not_accumulate_escapes() {
    let source = r#"---
title: "章节 \"一\" 与 D:\\资料"
author: 'O''Neil'
---

正文"#;
    for (f, ext) in [
        (Format::Docx, "docx"),
        (Format::Odt, "odt"),
        (Format::Epub, "epub"),
    ] {
        let mut draft = source.to_owned();
        for _ in 0..3 {
            let doc = Export::new(f, &draft, "book", "zh-Hans", options())
                .unwrap()
                .render()
                .unwrap();
            draft = import(ext, &doc).unwrap();
            assert!(
                draft.contains(r#"title: "章节 \"一\" 与 D:\\资料""#),
                "{ext}: {draft}"
            );
            assert!(draft.contains(r#"author: "O'Neil""#), "{ext}: {draft}");
        }
    }
}

#[test]
fn word_odt_horizontal_rule_survives_as_an_anchored_shape() {
    let data = package(&[(
        "content.xml",
        r#"<document-content><body><text>
        <p>前文</p><p><custom-shape name="Horizontal Line 1" anchor-type="as-char"><title/><desc/></custom-shape></p>
        <p><custom-shape name="Rectangle 2" anchor-type="as-char"/></p>
        <p><custom-shape name="Horizontal Line 15" anchor-type="as-char"/>正文</p>
        <p><custom-shape name="Horizontal Line 3" anchor-type="paragraph"/></p>
        <p>末尾</p></text></body></document-content>"#,
    )]);
    assert_eq!(
        import("odt", &data).unwrap(),
        "前文\n\n---\n\n正文\n\n末尾\n"
    );
}

#[test]
fn mediawiki_html_lists_keep_wikitext_and_all_sibling_levels() {
    let md = "- 父项 **加粗**\n  i.  [子项](https://example.org)\n  ii. 公式 $x^2$\n- 末项[^1]\n\n[^1]: 解释";
    let wiki = Export::new(Format::MediaWiki, md, "doc", "zh", options())
        .unwrap()
        .render()
        .unwrap();
    let output = std::str::from_utf8(&wiki).unwrap();
    assert!(
        output.starts_with("<ul>") && output.contains(r#"<ol start="1" type="i">"#),
        "{output}"
    );
    let draft = import("wiki", &wiki).unwrap();
    assert_eq!(draft.trim_end(), md, "{output}\n{draft}");
    let raw = r#"<ol start="4"><li>段落</li><li value="10">下一条<ul><li>子项</li></ul></li></ol>"#;
    assert_eq!(
        import("wiki", raw.as_bytes()).unwrap(),
        "4. 段落\n10. 下一条\n    - 子项\n"
    );
}

#[test]
fn numbered_html_lists_from_other_writers_use_css_and_retain_following_text() {
    let source = r#"<ol style="list-style-type: upper-roman;">
<li>甲
<ol style="list-style-type: upper-alpha;"><li>乙</li></ol>
</li><li>丙</li></ol>余文"#;
    for ext in ["wiki", "textile", "html"] {
        let out = import(ext, source.as_bytes()).unwrap();
        for part in ["I.  甲", "    A.  乙", "II. 丙", "余文"] {
            assert!(out.contains(part), "{ext}: {part} in {out}");
        }
    }
}

#[test]
fn org_lists_respect_counter_overrides_and_end_before_ordinary_prose() {
    let md=import("org", "#+attr_html: :type I\n1. [@5] 父项\n   #+attr_html: :type a :class two-parens\n   1) 子项\n   2) 次项\n2. 后续\n\n普通段落\n\n1. 测试\n2. 测试二".as_bytes()).unwrap();
    assert_eq!(
        md,
        "V.  父项\n    (a) 子项\n    (b) 次项\nVI. 后续\n\n普通段落\n\n1. 测试\n2. 测试二\n"
    );
}

#[test]
fn repeated_notes_do_not_capture_following_text_in_tagged_lists() {
    let input = "(a) **开头** [链接](https://example.org/a?x=1&y=2) 说明[^1]\n(b) 再见[^1]仍是正文\n\n[^1]: 唯一注释";
    for (fmt, ext) in [
        (Format::MediaWiki, "wiki"),
        (Format::Textile, "textile"),
        (Format::Org, "org"),
    ] {
        let bytes = Export::new(fmt, input, "doc", "zh", options())
            .unwrap()
            .render()
            .unwrap();
        let draft = import(ext, &bytes).unwrap();
        for expected in [
            "(a) **开头** [链接](https://example.org/a?x=1&y=2) 说明[^1]",
            "(b) 再见[^1]仍是正文",
            "[^1]: 唯一注释",
        ] {
            assert!(draft.contains(expected), "{ext}: {draft}");
        }
        assert_eq!(draft.matches("[^1]:").count(), 1, "{draft}");
    }
}

#[test]
fn odt_style_and_item_agree_when_the_same_list_style_restarts_elsewhere() {
    let input = "3. 三\n4. 四\n\n段落\n\n7. 七\n8. 八\n\n段落\n\n3. 再三";
    let bytes = Export::new(Format::Odt, input, "编号", "zh", options())
        .unwrap()
        .render()
        .unwrap();
    let files = super::unpack(&bytes);
    let styles = &files["styles.xml"];
    assert_eq!(styles.matches("<text:list-style ").count(), 2, "{styles}");
    for start in ["3", "7"] {
        assert_eq!(
            styles
                .matches(&format!(r#"text:start-value="{start}""#))
                .count(),
            1
        );
    }
    assert_eq!(
        import("odt", &bytes).unwrap(),
        format!("---\ntitle: \"编号\"\n---\n\n{input}\n")
    );
}

#[test]
fn word_svg_original_is_preferred_only_with_a_valid_local_image() {
    let build = |vector: Option<&[u8]>, raster: bool, external: bool| {
        let mut zip = Package::default();
        let link = if external {
            r#"Target="https://example.org/outside.svg" TargetMode="External""#
        } else {
            r#"Target="media/source.svg""#
        };
        zip.xml(
            "word/_rels/document.xml.rels",
            &format!(
                r#"<Relationships>
        <Relationship Id="png" Type="ns/image" Target="media/preview.png"/>
        <Relationship Id="svg" Type="ns/image" {link}/></Relationships>"#
            ),
        )
        .unwrap();
        let id = if raster { r#"embed="png""# } else { "" };
        zip.xml(
            "word/document.xml",
            &format!(
                r#"<document><body><p><r><drawing>
        <docPr descr="原图"/><blip {id}><extLst><ext><svgBlip embed="svg"/></ext></extLst></blip>
        </drawing></r></p></body></document>"#
            ),
        )
        .unwrap();
        if raster {
            zip.image("word/media/preview.png", &png()).unwrap();
        }
        if let Some(raw) = vector {
            zip.image("word/media/source.svg", raw).unwrap();
        }
        zip.finish().unwrap()
    };
    let active = br#"<svg xmlns="http://www.w3.org/2000/svg"><script>bad()</script></svg>"#;
    for (svg, external) in [
        (None, false),
        (Some(active.as_slice()), false),
        (Some(VECTOR), true),
        (Some(VECTOR), false),
    ] {
        let output = import("docx", &build(svg, true, external)).unwrap();
        let expected = if svg == Some(VECTOR) && !external {
            VECTOR.to_vec()
        } else {
            png()
        };
        assert_eq!(
            output,
            format!("![原图]({})\n", crate::media::data_url(&expected).unwrap())
        );
    }
    assert!(import("docx", &build(Some(active), false, false)).is_err());
}

#[test]
fn word_vml_images_from_saved_rtf_recover_their_own_dimensions_alt_and_wrapping() {
    let mut zip = Package::default();
    zip.xml(
        "word/_rels/document.xml.rels",
        r#"<Relationships><Relationship Id="i" Type="ns/image" Target="media/p.png"/></Relationships>"#,
    ).unwrap();
    zip.image("word/media/p.png", &png()).unwrap();
    zip.xml(
        "word/document.xml",
        r#"<document><body>
        <p><pPr><spacing after="120"/></pPr><r><pict>
        <shapetype id="sample"/><shape alt="示意 &amp; 文字" style="position:absolute;width:78pt;height:78pt;mso-wrap-distance-left:0;mso-wrap-distance-right:12pt;mso-position-horizontal:left">
        <imagedata id="i" title="左图"/><wrap type="square"/></shape></pict><t>图一</t></r></p>
        <p><r><pict><shape style="position:absolute;margin-left:20.8pt;width:1in;height:1in;mso-position-horizontal:right;mso-wrap-distance-left:9pt">
        <imagedata relid="i" title="右图"/><wrap type="tight"/></shape></pict><t>图二</t></r></p>
        <p><r><pict><shape alt="行内" style="width:bad;z-index:5;mso-position-horizontal:right;behavior:url(bad)">
        <imagedata id="i" src="file:///bad"/><wrap type="none"/></shape></pict></r></p>
        </body></document>"#,
    ).unwrap();
    let md = import("docx", &zip.finish().unwrap()).unwrap();
    assert_eq!(md.matches("data:image/png;base64,").count(), 3, "{md}");
    for text in [
        r#"alt="示意 &amp; 文字""#,
        r#"title="左图""#,
        r#"alt="右图""#,
        r#"width="104" height="104""#,
        r#"width="96" height="96""#,
        "float: left;margin-right: 12pt;",
        "float: right;margin-left: 9pt;",
        "行内",
    ] {
        assert!(md.contains(text), "{text} missing: {md}");
    }
    assert_eq!(md.matches("float:").count(), 2);
    assert!(
        !md.contains("bad") && !md.contains("20.8pt") && !md.contains("z-index"),
        "{md}"
    );
    let output = Export::new(Format::Docx, &md, "QA", "zh", options())
        .unwrap()
        .render()
        .unwrap();
    let xml = &super::unpack(&output)["word/document.xml"];
    assert_eq!(xml.matches("<wp:anchor ").count(), 2, "{xml}");
    assert!(xml.contains(r#"descr="示意 &amp; 文字""#) && xml.contains(r#"descr="右图""#));
}

#[test]
fn vml_absolute_axes_are_independent_of_margins_rotation_and_crop() {
    let mut zip = Package::default();
    zip.xml("word/_rels/document.xml.rels", r#"<Relationships><Relationship Id="i" Type="ns/image" Target="media/p.png"/></Relationships>"#).unwrap();
    zip.image("word/media/p.png", &png()).unwrap();
    zip.xml("word/document.xml", r#"<document><body>
        <p><r><pict><shape alt="轮廓" style="position:absolute;margin-left:-11.9pt;margin-top:1.2pt;width:51.75pt;height:40.85pt;z-index:-251655168;mso-wrap-distance-left:7pt;mso-wrap-distance-top:4pt;mso-wrap-distance-right:13pt;mso-wrap-distance-bottom:8pt;mso-position-horizontal:absolute;mso-position-horizontal-relative:text;mso-position-vertical:absolute;mso-position-vertical-relative:text" wrapcoords="1252 0 0 12706 0 20647 20035 20647 1252 0" allowoverlap="f">
        <imagedata id="i" croptop="1820f" cropleft="2730f"/><wrap type="tight" side="largest"/><anchorlock/></shape></pict></r></p>
        <p><r><pict><shape alt="水印" style="position:absolute;margin-left:20pt;margin-top:-2pt;width:47pt;height:42pt;rotation:-24.5;flip:x"><imagedata id="i" cropright="15%" cropbottom=".20"/><wrap anchorx="page" anchory="margin"/></shape></pict></r></p>
        <p><r><pict><shape alt="环绕" style="position:absolute;left:20.2pt;top:12.05pt;mso-position-horizontal-relative:char;mso-position-vertical-relative:line" wrapcoords="1,2 3,4 5,NaN"><imagedata id="i"/><wrap type="through" side="right"/></shape></pict></r></p>
    </body></document>"#).unwrap();
    let md = import("docx", &zip.finish().unwrap()).unwrap();
    for key in [
        r#"data-anchor-x="column -11.9pt" data-anchor-y="paragraph 1.2pt""#,
        r#"data-wrap="tight" data-wrap-side="largest""#,
        r#"data-wrap-distance="4pt 13pt 8pt 7pt""#,
        r#"data-layer="251661312""#,
        r#"data-behind="true""#,
        r#"data-anchor-lock="true""#,
        r#"data-wrap-polygon="1252,0 0,12706 0,20647 20035,20647 1252,0""#,
        r#"data-crop="2777 0 0 4166""#,
        r#"data-anchor-x="page 20pt" data-anchor-y="margin -2pt" data-wrap="none""#,
        r#"data-rotation="24.5""#,
        r#"data-flip="x""#,
        r#"data-crop="0 15000 20000 0""#,
        r#"data-anchor-x="character 20.2pt" data-anchor-y="line 12.05pt" data-wrap="through""#,
    ] {
        assert!(md.contains(key), "{key} in {md}");
    }
    assert_eq!(md.matches("data-wrap-polygon").count(), 1);
    assert_eq!(md.matches("data-allow-overlap").count(), 2);
    let saved = Export::new(Format::Docx, &md, "QA", "zh", options())
        .unwrap()
        .render()
        .unwrap();
    assert_eq!(
        super::unpack(&saved)["word/document.xml"]
            .matches("<wp:anchor ")
            .count(),
        3
    );
}

#[test]
fn formatted_paragraphs_and_merged_cells_keep_cjk_marks_without_exposing_delimiters() {
    let line = r#"<r><t>保留</t></r><r><rPr><b/></rPr><t>“写作重点”</t></r>
        <r><t>格式。</t></r><r><rPr><b/></rPr><t>来源：</t></r><r><t>2013年</t></r>"#;
    let doc = package(&[(
        "word/document.xml",
        &format!(
            r#"<document><body>
        <p><pPr><spacing after="120"/></pPr>{line}</p>
        <tbl><tr><tc><tcPr><gridSpan val="2"/></tcPr><p>{line}</p></tc></tr>
        <tr><tc><p><r><t>甲</t></r></p></tc><tc><p><r><t>乙</t></r></p></tc></tr></tbl>
        <p><pPr><jc val="center"/></pPr><r><t>字面**“星号”**应保留</t></r></p>
        </body></document>"#
        ),
    )]);
    let text = import("docx", &doc).unwrap();
    assert_eq!(
        text.matches("保留<strong>“写作重点”</strong>格式。<strong>来源：</strong>2013年")
            .count(),
        2,
        "{text}"
    );
    assert!(text.contains("字面**“星号”**应保留"), "{text}");
    let bytes = Export::new(Format::Docx, &text, "test", "zh", crate::Options::default())
        .unwrap()
        .render()
        .unwrap();
    let xml = &super::unpack(&bytes)["word/document.xml"];
    assert_eq!(xml.matches("<w:b/>").count(), 4, "{xml}");
    assert!(!xml.contains("**来源"));
}

#[test]
fn vml_uses_word_rotation_before_reflection_on_either_axis() {
    let mut zip = Package::default();
    zip.xml("word/_rels/document.xml.rels", r#"<Relationships><Relationship Id="i" Type="ns/image" Target="media/p.png"/></Relationships>"#).unwrap();
    zip.image("word/media/p.png", &png()).unwrap();
    let pictures = [("x", "-24.5"), ("y", "-1605632f"), ("x y", "24.5"), ("", "24.5")]
        .map(|(flip, angle)| format!(r#"<p><r><pict><shape style="position:absolute;margin-left:20pt;margin-top:2pt;width:47pt;height:42pt;rotation:{angle};flip:{flip}"><imagedata id="i"/><wrap anchorx="page" anchory="margin"/></shape></pict></r></p>"#)).join("");
    zip.xml(
        "word/document.xml",
        &format!("<document><body>{pictures}</body></document>"),
    )
    .unwrap();
    let md = import("docx", &zip.finish().unwrap()).unwrap();
    assert_eq!(md.matches(r#"data-rotation="24.5""#).count(), 4, "{md}");
    let saved = Export::new(Format::Docx, &md, "QA", "zh", options())
        .unwrap()
        .render()
        .unwrap();
    let parts = super::unpack(&saved);
    let xml = &parts["word/document.xml"];
    for flags in [
        r#" flipH="1""#,
        r#" flipV="1""#,
        r#" flipH="1" flipV="1""#,
        "",
    ] {
        assert_eq!(
            xml.matches(&format!(r#"<a:xfrm rot="1470000"{flags}>"#))
                .count(),
            1
        );
    }
}
