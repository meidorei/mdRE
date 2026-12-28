//! Cross-format checks for the parts which plain pipe tables cannot express.
use super::{Export, Format, convert, options, png, unpack};
use crate::import;
mod floats;
mod groups;

const MERGED: &str = r#"<table><caption>分区汇总 &amp; 单价</caption>
<thead><tr><th>地区</th><th>城市</th><th>金额</th></tr></thead>
<tbody><tr><td rowspan="2"><strong>华东</strong></td><td>杭州</td><td style="text-align:right">20</td></tr>
<tr><td colspan="2"><a href="https://example.org/a?x=1&amp;y=2">上海</a></td></tr>
<tr><td colspan="2" rowspan="2">综合</td><td>30</td></tr>
<tr><td>40</td></tr></tbody></table>"#;

fn check_merged(md: &str) {
    let dom = dom_query::Document::from(md);
    let select = |q: &str| dom.select(q).text().to_string();
    assert_eq!(dom.select("table").length(), 1, "{md}");
    assert_eq!(select("caption"), "分区汇总 & 单价", "{md}");
    assert_eq!(dom.select("th").length(), 3, "{md}");
    assert_eq!(dom.select("tr").length(), 5, "{md}");
    assert_eq!(select("td[rowspan='2'] strong"), "华东", "{md}");
    assert_eq!(select("td[colspan='2'] a"), "上海", "{md}");
    assert_eq!(
        dom.select("td a").attr("href").as_deref(),
        Some("https://example.org/a?x=1&y=2")
    );
    assert_eq!(select("td[rowspan='2'][colspan='2']"), "综合", "{md}");
    for token in ["杭州", "20", "30", "40"] {
        assert!(
            dom.select("td")
                .nodes()
                .iter()
                .any(|n| n.text().as_ref() == token),
            "{md}"
        );
    }
}

#[test]
fn a_grid_preserves_fully_covered_rows_and_columns() {
    let source = r#"<table><tr><td colspan="2" rowspan="3">汇总</td></tr><tr></tr><tr></tr><tr><td colspan="2">收尾</td></tr></table>"#;
    for (fmt, ext) in [
        (Format::Org, "org"),
        (Format::Rst, "rst"),
        (Format::Docx, "docx"),
        (Format::Odt, "odt"),
    ] {
        let bytes = convert(fmt, source);
        let md = import(ext, &bytes).unwrap();
        let dom = dom_query::Document::from(md.as_str());
        assert_eq!(dom.select("tr").length(), 4, "{ext} {md}");
        assert_eq!(dom.select("td[colspan='2']").length(), 2, "{ext} {md}");
        assert_eq!(
            dom.select("td[rowspan='3']").text().to_string(),
            "汇总",
            "{ext} {md}"
        );
        assert_eq!(dom.select("td").text().to_string(), "汇总收尾");
    }
}

#[test]
fn merged_tables_survive_html_and_office_round_trips() {
    let input = format!("<p>起始</p>{MERGED}<p>结尾</p>");
    let draft = import("html", input.as_bytes()).unwrap();
    assert!(
        draft.contains("起始\n\n<table") && draft.contains("</table>\n\n结尾"),
        "{draft}"
    );
    check_merged(&draft);
    for (target, ext, part, sig) in [
        (Format::Docx, "docx", "word/document.xml", "w:vMerge"),
        (
            Format::Odt,
            "odt",
            "content.xml",
            "table:covered-table-cell",
        ),
        (Format::Epub, "epub", "EPUB/text.xhtml", "rowspan="),
    ] {
        let data = convert(target, &draft);
        let xml = unpack(&data);
        let body = if target == Format::Epub {
            xml.values().find(|v| v.contains("<table")).unwrap()
        } else {
            &xml[part]
        };
        assert!(body.contains(sig), "{ext}");
        let read = import(ext, &data).unwrap();
        check_merged(&read);
        assert!(
            read.contains("起始") && read.contains("结尾"),
            "{ext}: {read}"
        );
    }
}
#[test]
fn unsafe_attributes_cannot_survive_in_a_preserved_html_block() {
    let draft=import("html",r#"<table onclick="bad()"><tr><td colspan="2" style="color:red;background:url(file:///bad)"><script>alert(1)</script><a href="javascript:alert()">OK</a><img onerror="evil()" src="javascript:evil()">&lt;script&gt;literal&lt;/script&gt;</td></tr><tr><td>一</td><td>二</td></tr></table>"#.as_bytes()).unwrap();
    assert!(
        draft.contains("colspan=\"2\"")
            && draft.contains("OK")
            && draft.contains("&lt;script&gt;literal"),
        "{draft}"
    );
    for token in [
        "onclick",
        "onerror",
        "file:",
        "<script>",
        "javascript:",
        "alert(1)",
    ] {
        assert!(!draft.contains(token), "{draft}");
    }
}
#[test]
fn malformed_table_spans_are_rejected_without_truncating_cells() {
    for html in [
        r#"<table><tr><td colspan="257">wide</td></tr></table>"#,
        r#"<table><tr><td rowspan="99999999999">tall</td></tr></table>"#,
        r#"<table><tr><td>A</td><td rowspan="2">B</td></tr><tr><td colspan="2">C</td></tr></table>"#,
    ] {
        assert!(import("html", html.as_bytes()).is_err(), "{html}");
        assert!(
            Export::new(Format::Docx, html, "test", "en", options()).is_err(),
            "{html}"
        );
    }
}
#[test]
fn embedded_pictures_in_merged_cells_retain_alt_and_original_bytes() {
    let raw = png();
    let src = crate::media::data_url(&raw).unwrap();
    let md = format!(
        r#"<table><tr><td colspan="2">a<img alt="图片" src="{src}">b</td></tr><tr><td>c</td><td>d</td></tr></table>"#
    );
    for (target, ext) in [
        (Format::Docx, "docx"),
        (Format::Odt, "odt"),
        (Format::Epub, "epub"),
    ] {
        let data = convert(target, &md);
        let draft = import(ext, &data).unwrap();
        let dom = dom_query::Document::from(draft.as_str());
        let img = dom.select("td[colspan='2'] img");
        assert_eq!(img.attr("alt").as_deref(), Some("图片"), "{ext}: {draft}");
        assert_eq!(img.attr("src").as_deref(), Some(src.as_str()), "{ext}");
    }
}

#[test]
fn text_tables_roundtrip_spans_without_fabricating_empty_columns() {
    for (fmt, ext) in [
        (Format::MediaWiki, "wiki"),
        (Format::Textile, "textile"),
        (Format::Org, "org"),
        (Format::Latex, "tex"),
        (Format::Rst, "rst"),
    ] {
        let data = convert(fmt, MERGED);
        let draft = import(ext, &data)
            .unwrap_or_else(|e| panic!("{ext} failed: {e}\n{}", String::from_utf8_lossy(&data)));
        check_merged(&draft);
    }
}

#[test]
fn both_odf_covered_cell_conventions_preserve_horizontal_offsets() {
    let odt = |body: &str| {
        let mut zip = crate::package::Package::default();
        zip.xml(
            "content.xml",
            &format!("<document><body><text><table>{body}</table></text></body></document>"),
        )
        .unwrap();
        zip.finish().unwrap()
    };
    for placeholder in ["", "<covered-table-cell/>"] {
        let body = format!(
            r#"<table-row><table-cell number-rows-spanned="2"><p>A</p></table-cell><table-cell><p>B</p></table-cell></table-row><table-row>{placeholder}<table-cell><p>C</p></table-cell></table-row>"#
        );
        let draft = import("odt", &odt(&body)).unwrap();
        assert!(
            draft.contains(r#"<td rowspan="2">A</td><td>B</td></tr><tr><td>C</td>"#),
            "{draft}"
        );
    }
    for bad in [
        r#"<table-row><covered-table-cell/><table-cell><p>orphan</p></table-cell></table-row>"#,
        r#"<table-row><table-cell number-columns-spanned="300"/><covered-table-cell/></table-row>"#,
        r#"<table-row><table-cell number-rows-spanned="2"/></table-row>"#,
        r#"<table-row><table-cell number-columns-spanned="2"/><covered-table-cell><p>valuable</p></covered-table-cell></table-row>"#,
    ] {
        assert!(import("odt", &odt(bad)).is_err(), "{bad}");
    }
}
#[test]
fn ordinary_aligned_tables_remain_editable_markdown() {
    let data=import("html",br#"<table><tr><th>Item</th><th>Value</th></tr><tr><td><b>A|B</b></td><td style="color:#333;text-align:right;">42</td></tr></table>"#).unwrap();
    assert!(
        data.contains("| --- | ---: |") && data.contains(r"**A\|B**"),
        "{data}"
    );
    let md = import("html", MERGED.as_bytes()).unwrap();
    for (fmt, ext) in [
        (Format::Docx, "docx"),
        (Format::Odt, "odt"),
        (Format::Epub, "epub"),
    ] {
        let draft = import(ext, &convert(fmt, &md)).unwrap();
        let doc = dom_query::Document::from(draft.as_str());
        assert_eq!(
            doc.select("td[align=right]").text().as_ref(),
            "20",
            "{ext}: {draft}"
        );
    }
}
#[test]
fn rtf_has_one_right_boundary_per_physical_cell() {
    let data = String::from_utf8(convert(Format::Rtf, MERGED)).unwrap();
    assert_eq!(data.matches(r"\cellx").count(), 12); // ten origins, two vertical continuations
    assert_eq!(data.matches(r"\clvmgf").count(), 2);
    assert_eq!(data.matches(r"\clvmrg").count(), 2);
    assert_eq!(data.matches(r"\cellx8640").count(), 5);
}

fn fixture_picture(fmt: Format, md: &str) -> Vec<u8> {
    let export = Export::new(fmt, md, "test", "en", options()).unwrap();
    assert_eq!(export.image_sources().len(), 1, "{md}");
    export.render_with(|_| Ok(png())).unwrap()
}

#[test]
fn image_dimensions_belong_to_the_occurrence_not_the_asset() {
    let md = r#"<img src="photo.png" alt="样图" title="中文 &amp; desc" width="192">

<img src="photo.png" alt="第二张" style="width: 1in; background: url(bad);">

![原图](photo.png)"#;
    let docx = fixture_picture(Format::Docx, md);
    let xml = unpack(&docx);
    let body = &xml["word/document.xml"];
    for expected in [
        r#"cx="1828800" cy="1219200""#,
        r#"cx="914400" cy="609600""#,
        r#"cx="28575" cy="19050""#,
        r#"title="中文 &amp; desc""#,
    ] {
        assert!(body.contains(expected), "{expected}");
    }
    let odt = fixture_picture(Format::Odt, md);
    let epub = fixture_picture(Format::Epub, md);
    for (ext, bytes) in [("docx", docx), ("odt", odt), ("epub", epub)] {
        let draft = import(ext, &bytes).unwrap();
        let dom = dom_query::Document::from(draft.as_str());
        assert_eq!(
            dom.select("img[width='192']").attr("alt").as_deref(),
            Some("样图"),
            "{ext}: {draft}"
        );
        assert_eq!(
            dom.select("img[width='192']").attr("title").as_deref(),
            Some("中文 & desc"),
            "{ext}: {draft}"
        );
        assert_eq!(
            dom.select("img[width='96']").attr("alt").as_deref(),
            Some("第二张"),
            "{ext}: {draft}"
        );
        assert!(
            draft.contains("![原图](data:image/png;base64,"),
            "{ext}: {draft}"
        );
        assert!(!draft.contains("background"));
        let roundtrip = fixture_picture(Format::Docx, &draft);
        let xml = unpack(&roundtrip);
        assert!(
            xml["word/document.xml"].contains(r#"cx="1828800" cy="1219200""#),
            "{ext}"
        );
    }
}

#[test]
fn paragraph_wrap_is_preserved_per_picture_and_rejects_untyped_css() {
    let html = r#"<p><img src="photo.png" alt="左图" width="136" style="float: left; margin: 0 12pt 0 0; background: url(bad);"> 左侧</p>
        <p><img src="photo.png" alt="右图" width="184" align="right" style="margin-left: 9pt" onclick="bad()"> 右侧</p>
        <p>行内 <img src="photo.png" alt="图标" width="24" style="float: var(--bad);margin-left: 9pt"> 文字</p>"#;
    let input = import("html", html.as_bytes()).unwrap();
    assert!(!input.contains("bad"), "{input}");
    let check = |md: &str| {
        assert_eq!(md.matches("float:").count(), 2, "{md}");
        assert!(md.contains("float: left;margin-right: 12pt;"), "{md}");
        assert!(md.contains("float: right;margin-left: 9pt;"), "{md}");
        assert!(md.contains(r#"alt="图标" width="24""#), "{md}");
    };
    check(&input);
    for (fmt, ext) in [
        (Format::Docx, "docx"),
        (Format::Odt, "odt"),
        (Format::Epub, "epub"),
    ] {
        let data = fixture_picture(fmt, &input);
        let packed = unpack(&data);
        if fmt == Format::Docx {
            let body = &packed["word/document.xml"];
            assert_eq!(body.matches("<wp:anchor ").count(), 2);
            assert_eq!(body.matches("<wp:inline>").count(), 1);
            assert_eq!(body.matches("<wp:wrapSquare ").count(), 2);
            assert!(body.contains(r#"distR="152400""#) && body.contains(r#"distL="114300""#));
            assert_eq!(
                packed
                    .keys()
                    .filter(|path| path.starts_with("word/media/"))
                    .count(),
                1
            );
        }
        let draft = import(ext, &data).unwrap();
        check(&draft);
        check(&import(ext, &fixture_picture(fmt, &draft)).unwrap());
    }
    let rtf = String::from_utf8(fixture_picture(Format::Rtf, &input)).unwrap();
    assert_eq!(rtf.matches(r"\shpinst").count(), 2);
    assert_eq!(rtf.matches(r"\pict\pngblip").count(), 3);
    assert!(rtf.contains(r"\sn dxWrapDistRight}{\sv 152400}"));
    assert!(rtf.contains(r"\sn dxWrapDistLeft}{\sv 114300}"));
}

#[test]
fn column_and_cell_widths_constrain_drawings_without_affecting_the_next_section() {
    let source = r#"---
page-size: "600pt 800pt"
page-margins: "72pt 88pt 72pt 88pt"
page-columns: "2"
page-column-gap: "24pt"
---

# 双栏测试

<img src="photo.png" alt="宽图" width="1024">

<table><colgroup><col style="width:30%"><col style="width:70%"></colgroup><thead><tr><th>序号</th><th>图</th></tr></thead><tbody><tr><td>A01</td><td><img src="photo.png" alt="格内" width="1024"></td></tr><tr><td colspan="2"><img src="photo.png" alt="跨列" width="1024"></td></tr></tbody></table>

<div class="page-break" style="page-break-after: always;" data-page-section="nextPage" data-page-size="842pt 595pt" data-page-margins="60pt 61pt 60pt 61pt"></div>

# 横向附录

<img src="photo.png" alt="横向百分比" width="75%">

<table><colgroup><col style="width:30%"><col style="width:70%"></colgroup><thead><tr><th>名称</th><th>详情</th></tr></thead><tbody><tr><td>结果</td><td>大表</td></tr></tbody></table>"#;
    let docx = fixture_picture(Format::Docx, source);
    let parts = unpack(&docx);
    let xml = &parts["word/document.xml"];
    for (pixels, raw) in [
        (200., 2540000),
        (129.2, 1640840),
        (189.2, 2402840),
        (540., 6858000),
    ] {
        assert!(
            xml.contains(&format!(r#"cx="{raw}""#)),
            "expected {pixels}pt in {xml}"
        );
    }
    for token in [
        r#"w:tblW w:w="4000""#,
        r#"w:tblW w:w="14400""#,
        r#"w:gridCol w:w="1200""#,
        r#"w:gridCol w:w="10080""#,
    ] {
        assert!(xml.contains(token), "{token}");
    }
    let odt = fixture_picture(Format::Odt, source);
    let odt_parts = unpack(&odt);
    let content = &odt_parts["content.xml"];
    for width in ["200.00pt", "134.00pt", "194.00pt", "540.00pt"] {
        assert!(
            content.contains(&format!(r#"svg:width="{width}""#)),
            "{width} in {content}"
        );
    }
    let rtf = String::from_utf8(fixture_picture(Format::Rtf, source)).unwrap();
    for token in [
        r"\cellx1200",
        r"\cellx4000",
        r"\cellx4320",
        r"\cellx14400",
        r"\picwgoal4000",
        r"\picwgoal2620",
        r"\picwgoal3820",
        r"\picwgoal10800",
    ] {
        assert!(rtf.contains(token), "{token}");
    }
    for (ext, bytes) in [("docx", docx), ("odt", odt)] {
        let draft = import(ext, &bytes).unwrap();
        let again = fixture_picture(Format::Docx, &draft);
        assert!(
            unpack(&again)["word/document.xml"].contains(r#"cx="6858000""#),
            "{draft}"
        );
    }
}

#[test]
fn rst_relative_image_widths_and_safe_html_style_are_preserved() {
    let rst = ".. image:: photo.png\n   :alt: 说明\n   :width: 12em\n";
    let draft = import("rst", rst.as_bytes()).unwrap();
    assert!(
        draft.contains("12em") && draft.contains("width=\"192\""),
        "{draft}"
    );
    let text = String::from_utf8(fixture_picture(Format::Rst, &draft)).unwrap();
    assert!(text.contains(":width: 12em"), "{text}");
    assert!(import("rst", text.as_bytes()).unwrap().contains("12em"));
    let html = r#"<img src="photo.png" alt="x" onerror="bad()" style="width: 40%;height:auto; color:red; background:url(evil)">"#;
    let clean = import("html", html.as_bytes()).unwrap();
    assert!(
        clean.contains("40%") && !clean.contains("url(") && !clean.contains("bad()"),
        "{clean}"
    );
    let word = fixture_picture(Format::Docx, &clean);
    assert!(unpack(&word)["word/document.xml"].contains(r#"cx="2194560""#));
}

fn figure_sample() -> String {
    format!(
        r#"<p>开始</p><figure><img alt="地图" width="120" src="{}"><figcaption>图一 <strong>范围</strong></figcaption></figure>
    <dl><dt>方位</dt><dd>东</dd><dd><em>南</em></dd><dt>地名</dt><dd>上海</dd></dl>
    <div style="page-break-after: always;"></div><p>结束</p>"#,
        crate::media::data_url(&png()).unwrap()
    )
}
fn check_figure(draft: &str) {
    let dom = dom_query::Document::from(draft);
    assert_eq!(
        dom.select("figure img").attr("alt").as_deref(),
        Some("地图"),
        "{draft}"
    );
    assert_eq!(
        dom.select("figure img").attr("width").as_deref(),
        Some("120")
    );
    assert_eq!(
        dom.select("figure figcaption strong").text().as_ref(),
        "范围",
        "{draft}"
    );
    assert_eq!(dom.select("dl dt").length(), 2, "{draft}");
    assert_eq!(dom.select("dl dd").length(), 3);
    assert_eq!(dom.select("dl dd em").text().as_ref(), "南", "{draft}");
    assert_eq!(dom.select(".page-break").length(), 1, "{draft}");
    assert!(draft.contains("开始") && draft.contains("结束"));
}
#[test]
fn captions_definition_groups_and_page_boundaries_survive() {
    let source = figure_sample();
    let draft = import("html", source.as_bytes()).unwrap();
    check_figure(&draft);
    for (f, ext, part, marks) in [
        (
            Format::Docx,
            "docx",
            "word/document.xml",
            ["ImageCaption", "DefinitionTerm", r#"w:type="page""#],
        ),
        (
            Format::Odt,
            "odt",
            "content.xml",
            ["FigureCaption", "DefinitionTerm", "PageBreak"],
        ),
        (
            Format::Epub,
            "epub",
            "EPUB/text.xhtml",
            ["<figcaption>", "<dt>", "page-break"],
        ),
    ] {
        let bytes = fixture_picture(f, &draft);
        let xml = unpack(&bytes);
        for token in marks {
            assert!(xml[part].contains(token), "{ext} {token}");
        }
        let read = import(ext, &bytes).unwrap();
        check_figure(&read);
    }
    let rtf = String::from_utf8(fixture_picture(Format::Rtf, &draft)).unwrap();
    assert!(rtf.contains(r"\page"));
}
#[test]
fn definition_lists_preserve_multiple_meanings_in_text_formats() {
    let sample = "<dl><dt>颜色</dt><dd>红色</dd><dd>橙色</dd><dt>方向</dt><dd>北</dd></dl>";
    for (fmt, ext) in [
        (Format::Rst, "rst"),
        (Format::Latex, "tex"),
        (Format::Textile, "textile"),
        (Format::MediaWiki, "wiki"),
        (Format::Org, "org"),
    ] {
        let data = convert(fmt, sample);
        let draft = import(ext, &data).unwrap();
        let dom = dom_query::Document::from(draft.as_str());
        assert_eq!(
            dom.select("dl dt").text().as_ref(),
            "颜色方向",
            "{ext} {draft}"
        );
        assert_eq!(
            dom.select("dl dd").text().as_ref(),
            "红色橙色北",
            "{ext} {draft}"
        );
    }
}

#[test]
fn conflicting_cell_alignment_survives_instead_of_inheriting_the_first_value() {
    let input = r#"<table><tr><th>值</th></tr><tr><td align="left">甲</td></tr><tr><td style="text-align:right">乙</td></tr></table>"#;
    let md = import("html", input.as_bytes()).unwrap();
    assert!(md.contains(r#"<td align="right">乙</td>"#), "{md}");
    for (format, ext) in [
        (Format::Docx, "docx"),
        (Format::Odt, "odt"),
        (Format::Epub, "epub"),
        (Format::Latex, "tex"),
        (Format::MediaWiki, "wiki"),
        (Format::Textile, "textile"),
    ] {
        let draft = import(ext, &convert(format, &md)).unwrap();
        for item in [
            r#"<td align="left">甲</td>"#,
            r#"<td align="right">乙</td>"#,
        ] {
            assert!(draft.contains(item), "{ext} {draft}");
        }
    }
}

#[test]
fn css_page_breaks_keep_headings_and_do_not_double_between_sections() {
    let original = r#"<p style="page-break-after: always">前言</p><h2 style="break-before:page;">新章</h2>
      <div style="break-after: page !important"><strong>章末</strong></div>
      <p style="page-break-before:always;break-before:auto">下一页</p>"#;
    let draft = import("html", original.as_bytes()).unwrap();
    for source in [
        &draft,
        &import(
            "docx",
            &Export::new(Format::Docx, &draft, "chapters", "zh", options())
                .unwrap()
                .render()
                .unwrap(),
        )
        .unwrap(),
    ] {
        let pages: Vec<_> = source
            .split(crate::model::PAGE_BREAK)
            .map(str::trim)
            .collect();
        assert_eq!(pages, ["前言", "## 新章\n\n**章末**", "下一页"], "{source}");
    }
}

#[test]
fn org_grid_borders_replace_coordinates_and_old_documents_still_open() {
    let text = String::from_utf8(convert(Format::Org, MERGED)).unwrap();
    assert!(text.starts_with("#+CAPTION: 分区汇总 & 单价\n+"), "{text}");
    assert!(!text.contains("mdRE table spans"), "{text}");
    check_merged(&import("org", text.as_bytes()).unwrap());
    let simple =
        String::from_utf8(convert(Format::Org, "| A | B |\n| - | - |\n| 1 | 2 |")).unwrap();
    assert!(simple.starts_with("| A | B |\n|---+---|"), "{simple}");
    let legacy = "# mdRE table spans (row,column,height,width) 2,1,2,1\n#+CAPTION: 旧表\n| 名称 | 地区 |\n|---+---|\n| 门店 | 上海 |\n|  | 绍兴 |";
    let md = import("org", legacy.as_bytes()).unwrap();
    assert!(
        md.contains(r#"<td rowspan="2">门店</td>"#) && md.contains("绍兴"),
        "{md}"
    );
    assert!(
        import(
            "org",
            legacy.replace("|  | 绍兴", "| 新内容 | 绍兴").as_bytes()
        )
        .is_err()
    );
}
