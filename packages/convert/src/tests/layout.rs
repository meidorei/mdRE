//! Office page flow, HTML sanitization and the width of real physical cells.
use super::{Export, Format, options, readers::package, unpack};
use crate::import;

const ARTICLE: &str = r#"<h1 style="text-align:center">版式测试</h1>

<p style="text-align:center">居中段落，内有<strong>强调</strong>与<a href="https://example.org/guide?q=1&amp;x=2">链接</a>。</p>

<p style="text-align:right;margin-right:24pt">作者签名</p>

<p style="text-align:justify;margin-left:18pt;margin-right:36pt;text-indent:24pt;margin-top:12pt;margin-bottom:9pt;line-height:1.5">两端对齐。</p>

<p style="margin-left:36pt;text-indent:-24pt;page-break-after:avoid">布局保留</p>

<p dir="rtl" style="text-align:right">نص عربي عن الاختبار</p>

正文段落

<table><colgroup><col style="width:20%"><col style="width:50%"><col width="30%"></colgroup>
<thead><tr><th>号</th><th>说明</th><th>时间</th></tr></thead>
<tbody><tr><td rowspan="2">01</td><td colspan="2">初稿</td></tr><tr><td>定稿</td><td>周五</td></tr></tbody></table>"#;

fn render(fmt: Format, body: &str) -> Vec<u8> {
    Export::new(fmt, body, "article", "zh-Hans", options())
        .unwrap()
        .render()
        .unwrap()
}
#[test]
fn text_dialects_keep_aligned_paragraphs_and_inline_markup() {
    let sample = r#"<h1 style="text-align:center">标题</h1>

<p style="text-align:center">居中 <strong>重点</strong> <a href="https://example.org">示例</a></p>

<p style="text-align:right">作者签名</p>

正文"#;
    for (format, ext) in [
        (Format::Latex, "tex"),
        (Format::Org, "org"),
        (Format::Textile, "textile"),
        (Format::MediaWiki, "wiki"),
        (Format::Rst, "rst"),
    ] {
        let bytes = render(format, sample);
        let draft = import(ext, &bytes).unwrap();
        for token in [
            r#"<p style="text-align: center;">"#,
            "<strong>重点</strong>",
            "https://example.org",
            "示例",
            "正文",
        ] {
            assert!(draft.contains(token), "{ext} {token}: {draft}");
        }
        if ext != "org" {
            assert!(
                draft.contains(r#"<p style="text-align: right;">作者签名</p>"#),
                "{ext}: {draft}"
            );
        }
        if matches!(ext, "tex" | "textile") {
            assert!(
                draft.contains(r#"<h1 style="text-align: center;">标题</h1>"#),
                "{ext}: {draft}"
            );
        }
    }
    let tex = r"\begin{center}\begin{itemize}\item first\item second\end{itemize}\end{center}";
    let draft = import("tex", tex.as_bytes()).unwrap();
    assert!(draft.contains("- first\n- second"), "{draft}");
}

#[test]
fn text_table_widths_are_editable_and_survive_spans_and_captions() {
    let table = ARTICLE.split_once("<table>").unwrap().1;
    let simple = r#"<table><colgroup><col width="20%"><col width="50%"><col width="30%"></colgroup><tr><th>号</th><th>说明</th><th>时间</th></tr><tr><td>01</td><td>定稿</td><td>周五</td></tr></table>"#;
    for (fmt, ext) in [
        (Format::Latex, "tex"),
        (Format::Rst, "rst"),
        (Format::Textile, "textile"),
        (Format::MediaWiki, "wiki"),
        (Format::Org, "org"),
    ] {
        let merged = format!("<table><caption>进度</caption>{table}");
        for source in [merged.as_str(), simple] {
            if ext == "org" && source.contains("进度") {
                // Org's table.el representation supports merged cells
                // but not the width-cookie row of ordinary Org tables.
                continue;
            }
            let output = render(fmt, source);
            let draft = import(ext, &output).unwrap();
            for token in ["width: 20%", "width: 50%", "width: 30%", "定稿", "周五"] {
                assert!(draft.contains(token), "{ext} {token}: {draft}");
            }
            if source.contains("进度") {
                for token in ["进度", r#"rowspan="2""#, r#"colspan="2""#] {
                    assert!(draft.contains(token), "{ext} {token}: {draft}");
                }
            }
        }
    }
}

#[test]
fn org_column_cookies_restore_alignment_without_eating_literal_rows() {
    let org = "| 名称 | 金额 | 日期 |\n|----+----+----|\n| <l20> | <c50> | <r30> |\n| 字面量 | <r50> | 五月 |";
    let md = import("org", org.as_bytes()).unwrap();
    for token in [
        "width: 20%",
        "width: 50%",
        "width: 30%",
        "字面量",
        "五月",
        "r50",
        r#"align="center""#,
    ] {
        assert!(md.contains(token), "{md}");
    }
    let output = render(Format::Org, &md);
    assert!(String::from_utf8_lossy(&output).contains("| <l20> | <c50> | <r30> |"));
}

#[test]
fn third_party_tex_and_rst_column_specifications_use_only_numeric_widths() {
    for (ext, src) in [
        (
            "tex",
            r"\begin{tabular}{*{2}{p{2cm}}p{4cm}} a&b&c\\ d&e&f\\ \end{tabular}",
        ),
        (
            "tex",
            r"\begin{longtable}{p{(\linewidth - 4\tabcolsep) * \real{0.25}}p{0.25\linewidth}p{0.5\linewidth}} a&b&c\\ d&e&f\\ \end{longtable}",
        ),
        (
            "rst",
            ".. list-table::\n   :widths: 1, 1, 2\n\n   * - a\n     - b\n     - c\n   * - d\n     - e\n     - f",
        ),
    ] {
        let md = import(ext, src.as_bytes()).unwrap();
        assert_eq!(md.matches("width: 25%").count(), 2, "{md}");
        assert!(md.contains("width: 50%"), "{md}");
    }
    let too_many = r"\begin{tabular}{*{200}{*{2}{l}}}a&b\end{tabular}";
    assert!(import("tex", too_many.as_bytes()).is_err());
}

#[test]
fn paragraph_geometry_and_table_proportions_survive_two_conversions() {
    for (fmt, ext) in [
        (Format::Docx, "docx"),
        (Format::Odt, "odt"),
        (Format::Epub, "epub"),
    ] {
        let mut draft = ARTICLE.to_owned();
        for _ in 0..2 {
            let data = render(fmt, &draft);
            draft = import(ext, &data).unwrap();
            for t in [
                r#"<h1 style="text-align: center;">版式测试</h1>"#,
                r#"<strong>强调</strong>"#,
                "https://example.org/guide?q=1&amp;x=2",
                "text-align: right;margin-right: 24pt;",
                "text-align: justify;margin-left: 18pt;margin-right: 36pt;text-indent: 24pt;",
                "margin-top: 12pt;margin-bottom: 9pt;line-height: 1.5;",
                "margin-left: 36pt;text-indent: -24pt;page-break-after: avoid;",
                r#"dir="rtl""#,
                "نص عربي عن الاختبار",
                "\n\n正文段落\n\n",
                "width: 20%",
                "width: 50%",
                "width: 30%",
                r#"rowspan="2""#,
                r#"colspan="2""#,
            ] {
                assert!(draft.contains(t), "{ext} missing {t} from {draft}");
            }
        }
    }
    let docx = render(Format::Docx, ARTICLE);
    let parts = unpack(&docx);
    let doc = &parts["word/document.xml"];
    assert!(
        doc.contains(r#"<w:gridCol w:w="1584"/><w:gridCol w:w="3960"/><w:gridCol w:w="2376"/>"#)
    );
    assert!(doc.contains(r#"<w:tcW w:w="6336" w:type="dxa"/><w:gridSpan w:val="2"/>"#));
    let rtf = String::from_utf8(render(Format::Rtf, ARTICLE)).unwrap();
    for key in [
        r"\qj\li360\ri720\fi480\sb240\sa180\sl360\slmult1",
        r"\rtlpar\ql",
        r"\keepn\li720\fi-480",
        r"\cellx1728",
        r"\cellx6048",
        r"\cellx8640",
    ] {
        assert!(rtf.contains(key), "{key} {rtf}");
    }
}

#[test]
fn office_layout_never_interprets_arbitrary_css_or_html_as_commands() {
    let source = r#"<p onclick="hit()" style="text-align:center;position:fixed;background:url(file:private);margin-right:50in;text-indent:--24pt">写作<script>leak()</script><a href="javascript:bad">要求</a></p>
<table><colgroup><col span="2" style="width:9px"><col style="width:18px"></colgroup><tr><td>甲</td><td>乙</td><td>丙</td></tr></table>"#;
    let draft = import("html", source.as_bytes()).unwrap();
    for forbidden in [
        "position",
        "url(",
        "private",
        "margin-right",
        "text-indent",
        "onclick",
        "hit",
        "leak",
        "javascript:",
    ] {
        assert!(!draft.contains(forbidden), "{draft}");
    }
    assert_eq!(draft.matches("width: 25%;").count(), 2, "{draft}");
    assert!(draft.contains("text-align: center;") && draft.contains("width: 50%;"));
    let r = import(
        "html",
        b"<table><colgroup><col span='999999999'/></colgroup><tr><td>A</td></tr></table>",
    );
    assert!(r.is_err());
}
#[test]
fn word_automatic_odf_styles_and_named_ooxml_styles_are_applied() {
    let odt = package(&[(
        "content.xml",
        r#"<doc><automatic-styles>
        <style name="P1" family="paragraph"><paragraph-properties text-align="end" margin-right="0.3333in" line-height="14pt"/></style>
        <style name="C1" family="table-column"><table-column-properties column-width="1in"/></style>
        <style name="C2" family="table-column"><table-column-properties column-width="3in"/></style>
        </automatic-styles><body><text><p style-name="P1">签名</p>
        <table><table-columns><table-column style-name="C1"/><table-column style-name="C2"/></table-columns>
        <table-row><table-cell><p>甲</p></table-cell><table-cell><p>乙</p></table-cell></table-row></table></text></body></doc>"#,
    )]);
    let doc = package(&[
        (
            "word/styles.xml",
            r#"<styles><style styleId="S"><name val="Sign"/><pPr><jc val="right"/><ind right="480"/></pPr></style></styles>"#,
        ),
        (
            "word/document.xml",
            r#"<document><body><p><pPr><pStyle val="S"/><spacing line="280" lineRule="exact"/></pPr><r><t>签名</t></r></p>
           <tbl><tblGrid><gridCol w="1440"/><gridCol w="4320"/></tblGrid><tr><tc><p><r><t>甲</t></r></p></tc><tc><p><r><t>乙</t></r></p></tc></tr></tbl></body></document>"#,
        ),
    ]);
    for (ext, bytes) in [("odt", odt), ("docx", doc)] {
        let s = import(ext, &bytes).unwrap();
        assert!(
            s.contains(r#"text-align: right;margin-right: 24pt;line-height: 14pt;">签名</p>"#),
            "{s}"
        );
        assert!(
            s.contains("width: 25%;") && s.contains("width: 75%;"),
            "{s}"
        );
    }
}

#[test]
fn mixed_sections_preserve_live_fields_and_do_not_inherit_a_cleared_header() {
    let source = r##"---
title: "分节报告"
page-size: "595pt 842pt"
page-margins: "72pt 72pt 72pt 72pt"
page-header: "纵向开篇"
page-footer: "卷首 {{page}}"
page-number-format: "I"
page-number-start: "3"
---

# 翻页报告

本节纵向，单栏。跳到[附录](#附录)。

<div class="page-break" style="page-break-after: always;" data-page-section="nextPage" data-page-size="842pt 595pt" data-page-margins="36pt 48pt 54pt 60pt" data-page-header="图表 &amp; 数据" data-page-header-align="right" data-page-footer="第 {{page}} 页，共 {{pages}} 页" data-page-number-start="1" data-page-columns="2" data-page-column-gap="24pt" data-page-column-rule="true"></div>

## 横向图表

横向双栏，页码重新从 1 开始。

| 甲 | 乙 |
| --- | --- |
| 小计 | 52 |

<div class="page-break" style="page-break-after: always;" data-page-section="nextPage" data-page-size="595pt 842pt" data-page-margins="54pt 54pt 54pt 54pt" data-page-footer="附录 {{page}}" data-page-footer-align="center"></div>

## 附录

末页单栏，无页眉。返回[首页](#翻页报告)。"##;
    let mut md = source.to_owned();
    for (fmt, ext) in [
        (Format::Docx, "docx"),
        (Format::Odt, "odt"),
        (Format::Docx, "docx"),
    ] {
        let bytes = render(fmt, &md);
        let parts = unpack(&bytes);
        if fmt == Format::Docx {
            let body = &parts["word/document.xml"];
            assert_eq!(body.matches("<w:sectPr>").count(), 3);
            assert_eq!(body.matches("<w:cols ").count(), 1);
            assert_eq!(body.matches(r#"w:orient="landscape""#).count(), 1);
            assert!(parts["word/header4.xml"].contains("图表 &amp; 数据"));
            assert!(!parts["word/header7.xml"].contains("<w:t"));
            assert!(parts["word/footer4.xml"].contains("NUMPAGES"));
        } else {
            let styles = &parts["styles.xml"];
            assert_eq!(styles.matches("<style:master-page ").count(), 3);
            assert!(styles.contains(r#"fo:column-count="2" fo:column-gap="24pt""#));
            assert!(styles.contains("<style:column-sep/>"));
            assert_eq!(styles.matches("<style:header>").count(), 3);
        }
        md = import(ext, &bytes).unwrap();
        assert_eq!(md.matches("data-page-section=").count(), 2, "{md}");
        assert_eq!(md.matches("class=\"page-break\"").count(), 2, "{md}");
        for text in [
            r#"page-number-format: "I""#,
            r#"page-number-start: "3""#,
            r#"data-page-size="842pt 595pt""#,
            r#"data-page-columns="2""#,
            r#"data-page-number-start="1""#,
            r#"data-page-column-gap="24pt""#,
            r#"data-page-header="图表 &amp; 数据""#,
            r#"data-page-footer="附录 {{page}}""#,
            "[附录](#附录)",
            "[首页](#翻页报告)",
            "小计",
        ] {
            assert_eq!(md.matches(text).count(), 1, "{ext}: {text} in {md}");
        }
    }
    let rtf = String::from_utf8(render(Format::Rtf, &md)).unwrap();
    assert_eq!(rtf.matches(r"\sect\sectd\sbkpage").count(), 2);
    assert!(rtf.contains(r"\pgwsxn16840\pghsxn11900\lndscpsxn"));
    assert!(rtf.contains(r"\cols2\colsx480\linebetcol"));
    assert!(rtf.contains(r"{\header\pard\plain\ql \par}"));
}

#[test]
fn unequal_widths_and_individual_gaps_survive_through_both_readers() {
    let sample = r#"---
page-size: "600pt 800pt"
page-margins: "60pt 60pt 60pt 60pt"
page-columns: "3"
page-column-widths: "118pt 217pt 105pt"
page-column-gap: "12pt 28pt"
page-column-rule: "true"
---

第一栏

| 甲 | 乙 |
|---|---|
| 一 | 二 |

<table><colgroup><col style="width:30%"><col style="width:70%"></colgroup><tbody><tr><td>三</td><td>四</td></tr></tbody></table>

<div class="page-break" data-page-section="nextPage" data-page-size="800pt 600pt" data-page-margins="60pt 60pt 60pt 60pt" data-page-columns="2" data-page-column-widths="450pt 205pt" data-page-column-gap="25pt"></div>

第二节"#;
    let docx = render(Format::Docx, sample);
    let xml = &unpack(&docx)["word/document.xml"];
    assert!(xml.contains(
        r#"<w:col w:w="2360" w:space="240"/><w:col w:w="4340" w:space="560"/><w:col w:w="2100"/>"#
    ));
    assert!(xml.contains(r#"<w:tblW w:w="2100""#), "{xml}");
    assert!(xml.contains(r#"<w:tblW w:w="0" w:type="auto"/>"#));
    assert!(xml.contains(r#"<w:gridCol w:w="1050"/><w:gridCol w:w="1050"/>"#));
    assert!(xml.contains(r#"<w:gridCol w:w="630"/><w:gridCol w:w="1470"/>"#));
    let odt = render(Format::Odt, sample);
    let styles = &unpack(&odt)["styles.xml"];
    for col in [
        r#"style:rel-width="2480*" fo:start-indent="0pt" fo:end-indent="6pt""#,
        r#"style:rel-width="4740*" fo:start-indent="6pt" fo:end-indent="14pt""#,
        r#"style:rel-width="2380*" fo:start-indent="14pt" fo:end-indent="0pt""#,
    ] {
        assert!(styles.contains(col), "{col} {styles}");
    }
    let rtf = String::from_utf8(render(Format::Rtf, sample)).unwrap();
    assert!(rtf.contains(
        r"\cols3\linebetcol\colno1\colw2360\colsr240\colno2\colw4340\colsr560\colno3\colw2100"
    ));
    assert!(rtf.contains(r"\cols2\colno1\colw9000\colsr500\colno2\colw4100"));
    for (format, ext, data) in [(Format::Docx, "docx", docx), (Format::Odt, "odt", odt)] {
        let first = import(ext, &data).unwrap();
        let second = import(ext, &render(format, &first)).unwrap();
        for md in [first, second] {
            for key in [
                r#"page-column-widths: "118pt 217pt 105pt""#,
                r#"page-column-gap: "12pt 28pt""#,
                r#"data-page-column-widths="450pt 205pt""#,
                r#"data-page-column-gap="25pt""#,
                "第一栏",
                "第二节",
            ] {
                assert_eq!(md.matches(key).count(), 1, "{key} {ext} {md}");
            }
        }
    }
}

#[test]
fn rtf_first_landscape_section_does_not_force_portrait_sections_sideways() {
    let md = r#"---
page-size: "842pt 595pt"
---

横向

<div class="page-break" data-page-section="nextPage" data-page-size="600pt 800pt"></div>

纵向"#;
    let rtf = String::from_utf8(render(Format::Rtf, md)).unwrap();
    assert!(rtf.contains(r"\paperw16840\paperh11900\lndscpsxn"));
    assert!(rtf.contains(r"\sect\sectd\sbkpage\pgwsxn12000\pghsxn16000"));
    assert!(!rtf.contains(r"\landscape"));
    assert_eq!(rtf.matches(r"\lndscpsxn").count(), 1);
}

#[test]
fn invalid_or_overspecified_columns_do_not_escape_the_printable_area() {
    for (widths, gaps) in [
        ("18pt 70pt", "4pt"),
        ("12pt 14pt 16pt", "500pt"),
        ("99pt 99pt 99pt", "1pt 2pt 3pt"),
        ("1pt 500pt 2pt", "1pt"),
        ("12pt 99% 1pt", "2pt"),
        ("45pt 92pt nan", "2pt"),
    ] {
        let md = format!(
            "---\npage-columns: 3\npage-column-widths: {widths}\npage-column-gap: {gaps}\n---\n正文"
        );
        let bytes = render(Format::Docx, &md);
        let part = &unpack(&bytes)["word/document.xml"];
        assert!(!part.contains("<w:cols") && part.contains("正文"), "{part}");
    }
    let md = "---\npage-size: 600pt 800pt\npage-margins: 60pt 60pt 60pt 60pt\npage-columns: 3\npage-column-widths: 100pt 200pt 100pt\npage-column-gap: 20pt\n---\n正文";
    let result = import("docx", &render(Format::Docx, md)).unwrap();
    assert!(
        result.contains(r#"page-column-widths: "110pt 220pt 110pt""#),
        "{result}"
    );
}

#[test]
fn section_metadata_is_typed_and_bounded() {
    let source = r#"<div class="page-break" data-page-section="continuous" data-page-header="&quot;&gt;&lt;img src=&quot;a.jpg&quot;&gt;" data-page-columns="255" data-page-column-gap="0pt" onclick="unwanted()"></div>

结束"#;
    let bytes = render(Format::Docx, source);
    let parts = unpack(&bytes);
    let body = &parts["word/document.xml"];
    assert!(body.contains(r#"<w:type w:val="continuous"/>"#));
    assert!(!body.contains("<w:cols"));
    let text = import("docx", &bytes).unwrap();
    assert!(text.contains(r#"class="section-break""#) && text.contains("&lt;img"));
    assert!(!text.contains("unwanted") && !text.contains("<img"));
    let too_many = format!("{source}\n\n").repeat(crate::model::page::MAX_SECTIONS);
    assert!(Export::new(Format::Docx, &too_many, "test", "zh", options()).is_err());
}

#[test]
fn page_numbers_are_dynamic_and_preserve_page_geometry() {
    const SOURCE: &str = r#"---
page-size: "842pt 595pt"
page-margins: "72pt 81pt 60pt 63pt"
page-distances: "30pt 24pt"
page-header: "季度报告 & <草稿>"
page-header-align: "center"
page-footer: "第 {{page}} 页，共 {{pages}} 页"
page-footer-align: "right"
---

# 第一页

测试正文。

<div class="page-break" style="page-break-after: always;"></div>

# 第二页

测试签名。"#;
    for (fmt, ext) in [(Format::Docx, "docx"), (Format::Odt, "odt")] {
        let bytes = render(fmt, SOURCE);
        let parts = unpack(&bytes);
        if ext == "docx" {
            assert!(parts["word/document.xml"].contains(r#"w:orient="landscape""#));
            assert!(parts["word/header1.xml"].contains("季度报告 &amp; &lt;草稿&gt;"));
            assert!(parts["word/footer1.xml"].contains(r#"w:instr=" NUMPAGES ""#));
        } else {
            assert!(parts["styles.xml"].contains("<text:page-number"));
            assert!(parts["styles.xml"].contains("<text:page-count>"));
        }
        let md = import(ext, &bytes).unwrap();
        for line in SOURCE.lines().filter(|l| !l.trim().is_empty()) {
            assert!(md.contains(line), "{ext} missing {line} in {md}");
        }
    }
    let rtf = String::from_utf8(render(Format::Rtf, SOURCE)).unwrap();
    assert!(rtf.contains(r"\paperw16840\paperh11900\landscape"));
    assert!(rtf.contains(r"\fldinst PAGE") && rtf.contains(r"\fldinst NUMPAGES"));
}
#[test]
fn independent_first_and_even_page_text_survives_office_round_trips() {
    let source = r#"---
page-header: "奇数"
page-header-align: "right"
page-footer: "正文 {{page}}"
page-header-first: "封面"
page-header-first-align: "center"
page-footer-first: "日期"
page-header-even: "偶数"
page-footer-even: "第 {{page}} 页，共 {{pages}} 页"
page-footer-even-align: "right"
---

测试正文"#;
    let mut text = source.to_owned();
    for (fmt, ext) in [
        (Format::Docx, "docx"),
        (Format::Odt, "odt"),
        (Format::Docx, "docx"),
    ] {
        let bytes = render(fmt, &text);
        let parts = unpack(&bytes);
        if ext == "docx" {
            assert!(parts["word/settings.xml"].contains("<w:evenAndOddHeaders/>"));
            assert!(parts["word/document.xml"].contains("<w:titlePg/>"));
            assert!(parts["word/header2.xml"].contains("封面"));
            assert!(parts["word/footer3.xml"].contains(" NUMPAGES "));
        } else {
            for tag in ["header-first", "header-left", "footer-first", "footer-left"] {
                assert!(parts["styles.xml"].contains(&format!("<style:{tag}>")));
            }
        }
        text = import(ext, &bytes).unwrap();
        for line in source.lines().filter(|s| s.starts_with("page-")) {
            assert!(text.contains(line), "{ext} missing {line}: {text}");
        }
    }
    let rtf = String::from_utf8(render(Format::Rtf, source)).unwrap();
    for ctrl in [
        r"\titlepg",
        r"\facingp",
        r"\headerf",
        r"\headerr",
        r"\headerl",
        r"\footerf",
        r"\footerr",
        r"\footerl",
    ] {
        assert!(rtf.contains(ctrl), "{ctrl}");
    }
    for (fmt, ext) in [(Format::Docx, "docx"), (Format::Odt, "odt")] {
        let blank = "---\npage-header: \"正文页眉\"\npage-different-first: true\n---\n\n封面";
        let draft = import(ext, &render(fmt, blank)).unwrap();
        assert!(
            draft.contains("page-different-first: \"true\"")
                && !draft.contains("page-header-first:"),
            "{draft}"
        );
    }
}

#[test]
fn unused_office_header_variants_are_never_promoted_to_active_content() {
    let fixture = package(&[
        (
            "word/document.xml",
            r#"<document><body><p><r><t>正文</t></r></p>
            <sectPr><headerReference type="default" id="h"/>
            <headerReference type="first" id="f"/><footerReference type="even" id="e"/>
            <titlePg val="off"/></sectPr></body></document>"#,
        ),
        (
            "word/settings.xml",
            r#"<settings><evenAndOddHeaders val="false"/></settings>"#,
        ),
        (
            "word/_rels/document.xml.rels",
            r#"<Relationships>
            <Relationship Id="h" Type="urn:test/header" Target="header.xml"/>
            <Relationship Id="f" Type="urn:test/header" Target="old-cover.xml"/>
            <Relationship Id="e" Type="urn:test/footer" Target="old-footer.xml"/>
        </Relationships>"#,
        ),
        (
            "word/header.xml",
            "<hdr><p><r><t>当前页眉</t></r></p></hdr>",
        ),
        (
            "word/old-cover.xml",
            "<hdr><p><r><t>旧封面</t></r></p></hdr>",
        ),
        (
            "word/old-footer.xml",
            "<ftr><p><r><t>旧偶数页</t></r></p></ftr>",
        ),
    ]);
    let md = import("docx", &fixture).unwrap();
    assert!(
        md.contains("当前页眉") && !md.contains('旧') && !md.contains("page-different"),
        "{md}"
    );
}

#[test]
fn page_number_format_and_start_are_independent_of_physical_page_count() {
    for (fmt, ext) in [(Format::Docx, "docx"), (Format::Odt, "odt")] {
        for number in ["i", "I", "A", "a"] {
            let first = format!(
                "---\npage-footer: \"页 {{{{page}}}}\"\npage-number-format: \"{number}\"\npage-number-start: \"7\"\n---\n\n# 第一章\n\n正文"
            );
            let bytes = render(fmt, &first);
            let md = import(ext, &bytes).unwrap();
            for line in first.lines().filter(|s| s.starts_with("page-")) {
                assert!(md.contains(line), "{ext} {line}: {md}");
            }
            assert!(!md.contains("page-break"), "{md}");
            let parts = unpack(&bytes);
            if ext == "odt" {
                assert_eq!(
                    parts["content.xml"].matches("style:page-number=").count(),
                    1
                );
                assert!(parts["styles.xml"].contains("style:first-page-number=\"7\""));
            } else {
                assert!(parts["word/document.xml"].contains("w:start=\"7\""));
            }
        }
    }
    let source = "---\npage-number-format: \"I\"\npage-number-start: \"7\"\n---\n\n正文";
    assert!(
        String::from_utf8(render(Format::Rtf, source))
            .unwrap()
            .contains(r"\pgnstarts7\pgnucrm")
    );
    let fixture = package(&[
        (
            "content.xml",
            r#"<document><automatic-styles>
        <style name="Opening" family="paragraph" master-page-name="Main"><paragraph-properties break-before="page" page-number="7"/></style>
        <style name="Next" family="paragraph"><paragraph-properties page-number="100"/></style>
        </automatic-styles><body><text><p style-name="Opening">第一节</p><p style-name="Next">第二节</p></text></body></document>"#,
        ),
        (
            "styles.xml",
            r#"<document><page-layout name="L"><page-layout-properties num-format="I"/></page-layout><master-page name="Main" page-layout-name="L"/></document>"#,
        ),
    ]);
    let md = import("odt", &fixture).unwrap();
    assert!(
        md.contains("page-number-start: \"7\"") && md.contains("page-number-format: \"I\""),
        "{md}"
    );
    assert!(!md.contains("100") && !md.contains("page-break"), "{md}");
}

#[test]
fn running_text_cannot_insert_arbitrary_fields_or_instructions() {
    let source = r#"---
page-header: "ordinary \\{{page}} <w:r> {{DATE}}"
page-size: "inf -20pt"
page-margins: "12pt 12pt 12pt 9000pt"
---
Body"#;
    let data = render(Format::Docx, source);
    let parts = unpack(&data);
    let hdr = &parts["word/header1.xml"];
    assert!(
        !hdr.contains("fldSimple") && hdr.contains("{{page}} &lt;w:r&gt; {{DATE}}"),
        "{hdr}"
    );
    assert!(!parts["word/document.xml"].contains("<w:pgSz"));
    assert!(!parts["word/document.xml"].contains("<w:pgMar"));
}

#[test]
fn word_links_use_cached_results_without_executing_field_codes() {
    let doc = package(&[(
        "word/document.xml",
        r#"<document><body>
        <p><pPr><outlineLvl val="0"/></pPr><bookmarkStart name="_Ref123"/><r><t>目标</t></r></p>
        <p><r><t>前文</t><fldChar fldCharType="begin"/></r>
         <r><instrText> HYPER</instrText></r><r><instrText>LINK "https://example.org/a b" \o "提示" </instrText></r>
         <r><fldChar fldCharType="separate"/></r>
         <r><rPr><b/></rPr><t>第一个</t></r><r><t>链接</t></r>
         <r><fldChar fldCharType="end"/><t>后文</t></r></p>
        <p><fldSimple instr=" REF _Ref123 \h "><r><t>跳转</t></r></fldSimple>
        <fldSimple instr="INCLUDETEXT &quot;private-file&quot;"><r><t>缓存正文</t></r></fldSimple>
        <fldSimple instr="HYPERLINK &quot;javascript:unsafe&quot;"><r><t>只显示文字</t></r></fldSimple></p></body></document>"#,
    )]);
    let md = import("docx", &doc).unwrap();
    assert!(
        md.contains(r#"前文[**第一个**链接](https://example.org/a%20b "提示")后文"#),
        "{md}"
    );
    assert!(md.contains("[跳转](#目标)缓存正文只显示文字"), "{md}");
    assert!(
        !md.contains("private-file") && !md.contains("unsafe"),
        "{md}"
    );
}
