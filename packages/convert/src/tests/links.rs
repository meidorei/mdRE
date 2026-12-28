use super::{Format, convert};
use crate::{import, package::Package};

#[test]
fn duplicate_heading_links_keep_distinct_destinations() {
    let sample =
        "# 第一章：概述\n\n[第一](#第一章概述) [重复](#第一章概述-1)\n\n# 第一章：概述\n\n结束";
    for (target, ext) in [
        (Format::Docx, "docx"),
        (Format::Odt, "odt"),
        (Format::Epub, "epub"),
    ] {
        let mut draft = sample.to_owned();
        for _ in 0..2 {
            draft = import(ext, &convert(target, &draft)).unwrap();
            assert_eq!(draft.matches("# 第一章：概述").count(), 2, "{ext} {draft}");
            assert!(
                draft.contains("[第一](#第一章概述)") && draft.contains("[重复](#第一章概述-1)"),
                "{ext}: {draft}"
            );
            assert!(!draft.contains("# 标题 &"), "{ext} {draft}");
        }
    }
    let body = r##"<h2>项目</h2><h2 id="second">项目</h2><p><a href="#second">第二个</a></p>"##;
    let draft = import("html", body.as_bytes()).unwrap();
    assert!(draft.contains("[第二个](#项目-1)"), "{draft}");
}

#[test]
fn synthetic_chapter_titles_do_not_accumulate() {
    let mut md = String::from("---\ntitle: 手册\n---\n\n前言\n\n## 正文\n");
    for _ in 0..3 {
        md = import("epub", &convert(Format::Epub, &md)).unwrap();
        assert_eq!(md.matches("手册").count(), 1, "{md}");
        assert_eq!(md.matches("## 正文").count(), 1, "{md}");
        assert_eq!(md.matches("前言").count(), 1, "{md}");
    }
    let user_title = "---\ntitle: 手册\n---\n\n# 手册\n\n正文";
    let draft = import("epub", &convert(Format::Epub, user_title)).unwrap();
    assert_eq!(draft.matches("# 手册").count(), 1, "{draft}");
}

fn two_chapters(a: &str, b: &str) -> Vec<u8> {
    let mut zip = Package::epub().unwrap();
    zip.xml(
        "META-INF/container.xml",
        r#"<container><rootfiles><rootfile full-path="OPS/book.opf"/></rootfiles></container>"#,
    )
    .unwrap();
    zip.xml("OPS/book.opf",r#"<package><manifest><item id="a" href="text/a.xhtml"/><item id="b" href="b.xhtml"/></manifest><spine><itemref idref="a"/><itemref idref="b"/></spine></package>"#).unwrap();
    zip.xml("OPS/text/a.xhtml", a).unwrap();
    zip.xml("OPS/b.xhtml", b).unwrap();
    zip.finish().unwrap()
}

#[test]
fn epub_links_across_spine_entries_use_the_final_article_anchors() {
    let data = two_chapters(
        r#"<section id="one"><h1>开始</h1><p><a href="../b.xhtml#part">去第二章</a> <a href="../b.xhtml">篇首</a></p></section>"#,
        r##"<section id="part"><h1>开始</h1><a href="text/a.xhtml#one">回第一章</a><p><a href="#part">本章</a></p><a href="https://example.org/x#part">外站</a></section>"##,
    );
    let md = import("epub", &data).unwrap();
    for link in [
        "[去第二章](#开始-1)",
        "[篇首](#开始-1)",
        "[回第一章](#开始)",
        "[本章](#开始-1)",
        "[外站](https://example.org/x#part)",
    ] {
        assert!(md.contains(link), "{link}: {md}");
    }
}

#[test]
fn chapter_local_notes_and_forward_references_do_not_share_definitions() {
    let data = two_chapters(
        r##"<p>首次<a href="#fn1" role="doc-noteref">1</a>。预告<a href="../b.xhtml#fn1">2</a>。</p>
        <section class="footnotes"><hr/><aside role="doc-footnote" id="fn1"><p><a role="doc-backlink" href="#ref1">1</a>. 甲注</p></aside></section>"##,
        r##"<p>再读<a href="#fn1" role="doc-noteref">1</a>。回看<a href="text/a.xhtml#fn1">1</a>。</p>
        <aside role="doc-footnote" id="fn1">乙注</aside>"##,
    );
    let md = import("epub", &data).unwrap();
    for expected in [
        "首次[^1]。预告[^1-1]。",
        "[^1]: 甲注",
        "再读[^1-1]。回看[^1]。",
        "[^1-1]: 乙注",
    ] {
        assert_eq!(md.matches(expected).count(), 1, "{expected} in {md}");
    }
    let out = super::Export::new(Format::Docx, &md, "notes", "zh-Hans", super::options())
        .unwrap()
        .render()
        .unwrap();
    let read = import("docx", &out).unwrap();
    for expected in [
        "首次[^1]。预告[^2]。",
        "[^1]: 甲注",
        "再读[^2]。回看[^1]。",
        "[^2]: 乙注",
    ] {
        assert!(read.contains(expected), "{expected} in {read}");
    }
}

#[test]
fn footnotes_in_tables_figures_and_definitions_remain_real_references() {
    let source = r##"<table><caption>汇总</caption><tr><th colspan="2">地区</th></tr>
      <tr><td>华东<a href="#fn1"><sup>1</sup></a></td><td>西部<a href="#fn2">②</a></td></tr></table>
      <table><tr><th>单列</th></tr><tr><td>来源<a href="#fn2">2</a></td></tr></table>
      <figure>插图<figcaption>图注<a href="#fn1">1</a></figcaption></figure>
      <dl><dt>术语</dt><dd>释义<a href="#fn2">2</a></dd></dl>
      <aside role="doc-footnote" id="fn1">首注</aside><aside role="doc-footnote" id="fn2">次注</aside>"##;
    let md = import("html", source.as_bytes()).unwrap();
    let check = |s: &str| {
        for item in [
            "华东[^1]",
            "西部[^2]",
            "来源[^2]",
            "图注[^1]",
            "释义[^2]",
            "[^1]: 首注",
            "[^2]: 次注",
        ] {
            assert_eq!(s.matches(item).count(), 1, "{item} in {s}");
        }
    };
    check(&md);
    for (fmt, ext) in [
        (Format::Docx, "docx"),
        (Format::Odt, "odt"),
        (Format::Epub, "epub"),
    ] {
        let out = super::Export::new(fmt, &md, "notes", "zh-Hans", super::options())
            .unwrap()
            .render()
            .unwrap();
        let items = super::unpack(&out);
        if fmt == Format::Docx {
            let xml = &items["word/document.xml"];
            // Five references to two notes. Repeating a physical note ID
            // passes XML validation but makes Word refuse the document.
            let references = xml.matches("<w:footnoteReference ").count();
            let repeats = xml.matches(" NOTEREF ").count();
            assert_eq!(
                (references, repeats, references + repeats),
                (2, 3, 5),
                "{xml}"
            );
            for (id, count) in [(1, 1), (2, 2)] {
                assert_eq!(
                    xml.matches(&format!(r#"<w:footnoteReference w:id="{id}"/>"#))
                        .count(),
                    1
                );
                assert_eq!(xml.matches(&format!(" NOTEREF mdreFn{id} ")).count(), count);
            }
        }
        check(&import(ext, &out).unwrap());
    }
}

#[test]
fn office_inline_code_link_titles_and_continued_quotes_survive() {
    let md = r#"# 介绍

前段 `a**b` [网页](https://example.com/a?x=1&y=2 "一 \"条\" 链接") [章节](#介绍 "跳转")

> 第一段
>
> 第二段

结束"#;
    for (fmt, ext) in [(Format::Docx, "docx"), (Format::Odt, "odt")] {
        let draft = import(ext, &convert(fmt, md)).unwrap();
        assert!(draft.contains(md), "{ext}: {draft}");
    }
}

#[test]
fn auxiliary_epub_pages_contribute_only_referenced_endnotes() {
    let mut zip = Package::epub().unwrap();
    zip.xml(
        "META-INF/container.xml",
        r#"<container><rootfile full-path="OPS/book.opf"/></container>"#,
    )
    .unwrap();
    zip.xml("OPS/book.opf", r#"<package><manifest>
        <item id="chapter" href="text/intro.xhtml"/>
        <item id="notes" href="notes.xhtml" media-type="application/xhtml+xml"/>
        <item id="extra" href="extra.xhtml"/>
        </manifest><spine><itemref idref="chapter"/><itemref idref="notes" linear="no"/></spine></package>"#).unwrap();
    zip.xml("OPS/text/intro.xhtml", r##"<h1 id="top">第一章</h1>
        <p>首次<a href="../notes.xhtml#fn%31">1</a>。又见<a href="../notes.xhtml#fn1">①</a>。补充<a href="../extra.xhtml#fn1">2</a>。</p>"##).unwrap();
    zip.xml(
        "OPS/notes.xhtml",
        r##"<h1>附属目录</h1><aside role="doc-endnote" id="fn1">
        <p><strong>甲注</strong> <a href="text/intro.xhtml#top">参见</a></p></aside>
        <aside id="fn2" role="doc-footnote"><img src="missing.png"/>未引用</aside>"##,
    )
    .unwrap();
    zip.xml(
        "OPS/extra.xhtml",
        r#"<section role="doc-endnotes"><ol><li id="fn1">乙注</li></ol></section>"#,
    )
    .unwrap();
    let md = import("epub", &zip.finish().unwrap()).unwrap();
    for s in [
        "首次[^1]。又见[^1]。补充[^1-1]。",
        "[^1]: **甲注** [参见](#第一章)",
        "[^1-1]: 乙注",
    ] {
        assert_eq!(md.matches(s).count(), 1, "{s} in {md}");
    }
    assert!(!md.contains("附属目录") && !md.contains("未引用"), "{md}");
}

#[test]
fn repeated_notes_follow_reference_order_and_use_real_cross_references() {
    let src =
        "正文[^first] 与[^next]，复核[^first] 和[^next]。\n\n[^next]: 第二条\n\n[^first]: 第一条";
    for (fmt, ext) in [
        (Format::Docx, "docx"),
        (Format::Odt, "odt"),
        (Format::Epub, "epub"),
    ] {
        let data = super::Export::new(fmt, src, "notes", "zh", super::options())
            .unwrap()
            .render()
            .unwrap();
        let md = import(ext, &data).unwrap();
        for text in [
            "正文[^1] 与[^2]，复核[^1] 和[^2]。",
            "[^1]: 第一条",
            "[^2]: 第二条",
        ] {
            assert!(md.contains(text), "{ext} missing {text} in {md}");
        }
    }
    let data = super::Export::new(Format::Rtf, src, "notes", "zh", super::options())
        .unwrap()
        .render()
        .unwrap();
    let rtf = String::from_utf8(data).unwrap();
    assert_eq!(rtf.matches(r"{\footnote").count(), 2);
    for n in [1, 2] {
        assert_eq!(rtf.matches(&format!(r"\bkmkstart mdreFn{n}")).count(), 1);
        assert_eq!(
            rtf.matches(&format!(r"\fldinst NOTEREF mdreFn{n}")).count(),
            1
        );
    }
}

#[test]
fn resaved_word_note_fields_match_bookmarks_instead_of_cached_numbers() {
    let doc = super::readers::package(&[
        (
            "word/document.xml",
            r#"<document><body><p>
        <bookmarkStart id="21" name="_Ref4382"/><r><footnoteReference id="14"/></r><bookmarkEnd id="21"/>
        <r><t>再引</t><fldChar fldCharType="begin"/></r><r><instrText> NOTEREF _Ref4382 \f \h </instrText></r>
        <r><fldChar fldCharType="separate"/></r><r><t>1</t></r><r><fldChar fldCharType="end"/></r>
        <fldSimple instr=" NOTEREF Missing "><r><t>原缓存</t></r></fldSimple></p></body></document>"#,
        ),
        (
            "word/footnotes.xml",
            r#"<footnotes><footnote id="14"><p><r><t>真实内容</t></r></p></footnote></footnotes>"#,
        ),
    ]);
    let draft = import("docx", &doc).unwrap();
    assert_eq!(draft.trim(), "[^14]再引[^14]原缓存\n\n[^14]: 真实内容");
}
