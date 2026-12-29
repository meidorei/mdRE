use super::{Format, convert, fixture_picture, import, unpack};
use crate::tests::readers::package;

#[test]
fn vml_text_boxes_keep_their_text_and_visible_graphic_style() {
    let src = package(&[(
        "word/document.xml",
        r##"<document><body>
      <p><r><pict><shape alt="旁注 &amp; 说明" style="position:absolute;margin-left:100pt;margin-top:58pt;width:156pt;height:64pt;z-index:251658240;mso-wrap-distance-left:7pt;mso-wrap-distance-right:8pt;mso-position-horizontal-relative:page;mso-position-vertical-relative:page" fillcolor="#ddebff" strokecolor="#346fa3" strokeweight="1.5pt">
       <textbox inset="8.5pt,4pt,8.5pt,4pt"><txbxContent>
        <p><r><rPr><b/><color val="556622"/></rPr><t>要点</t></r></p>
        <p><r><t>请核对内容</t></r></p>
       </txbxContent></textbox><wrap type="square"/><anchorlock/></shape></pict><t>正文第一段。</t></r></p>
       <p><r><pict><shape style="position:absolute;margin-left:200pt;margin-top:116pt;width:156pt;height:64pt;z-index:251659264" filled="f" stroked="f"><textbox><txbxContent><p><r><rPr><i/></rPr><t>附加说明</t></r></p></txbxContent></textbox></shape></pict></r></p></body></document>"##,
    )]);
    let input = import("docx", &src).unwrap();
    let check = |s: &str| {
        for word in [
            "**要点**",
            "请核对内容",
            "正文第一段",
            "*附加说明*",
            r##"data-box-fill="#DDEBFF""##,
            r#"data-box-border="1.5pt #346FA3""#,
            r#"data-box-padding="4pt 8.5pt 4pt 8.5pt""#,
            r#"data-box-alt="旁注 &amp; 说明""#,
            r#"data-anchor-x="page 100pt" data-anchor-y="page 58pt""#,
        ] {
            assert_eq!(s.matches(word).count(), 1, "{word}: {s}");
        }
        assert_eq!(s.matches(r#"class="text-box""#).count(), 2, "{s}");
    };
    check(&input);
    for (kind, ext) in [
        (Format::Docx, "docx"),
        (Format::Odt, "odt"),
        (Format::Epub, "epub"),
    ] {
        let output = convert(kind, &input);
        let md = import(ext, &output).unwrap();
        check(&md);
        let doc = convert(Format::Docx, &md);
        let body = &unpack(&doc)["word/document.xml"];
        assert_eq!(body.matches("<wps:txbx>").count(), 2, "{ext}: {body}");
        assert_eq!(body.matches("<w:txbxContent>").count(), 2);
        assert!(
            body.contains(r#"<a:ln w="19050">"#) && body.contains(r#"<a:srgbClr val="DDEBFF"/>"#)
        );
        assert!(!body.contains("text-box"));
        if kind == Format::Odt {
            let content = &unpack(&output)["content.xml"];
            assert!(
                content.contains("draw:stroke=\"solid\"")
                    && content.contains("draw:fill-color=\"#DDEBFF\"")
            );
        }
    }
    let rtf = String::from_utf8(convert(Format::Rtf, &input)).unwrap();
    assert_eq!(rtf.matches(r"\shptxt").count(), 2);
    assert!(rtf.contains(r"\sn fillColor}{\sv 16772061"));
    let invalid = input
        .replace("156pt", "1e400pt")
        .replace("#DDEBFF", "url(evil)");
    let doc = convert(Format::Docx, &invalid);
    let xml = &unpack(&doc)["word/document.xml"];
    assert!(
        !xml.contains("evil")
            && !xml.contains("<wps:wsp")
            && xml.contains("附加说明")
            && xml.contains("请核对内容")
    );
}

#[test]
fn grouped_text_frames_do_not_drop_siblings_or_double_read_fallback_text() {
    let doc = package(&[(
        "word/document.xml",
        r#"<document><body><p><r>
       <AlternateContent><Choice><drawing><anchor><graphic><wgp>
         <wsp><txbx><txbxContent><p><r><t>第一组</t></r></p></txbxContent></txbx></wsp>
         <grpSp><wsp><txbx><txbxContent><p><r><t>第二组</t></r></p></txbxContent></txbx></wsp></grpSp>
       </wgp></graphic></anchor></drawing></Choice>
       <Fallback><pict><shape><textbox><txbxContent><p><r><t>重复副本</t></r></p></txbxContent></textbox></shape></pict></Fallback></AlternateContent>
       </r></p></body></document>"#,
    )]);
    let md = import("docx", &doc).unwrap();
    assert!(
        md.contains("第一组<br>第二组") && !md.contains("重复副本"),
        "{md}"
    );
}

#[test]
fn word_floating_tables_keep_absolute_width_and_resolve_the_one_twip_bias() {
    let input = package(&[(
        "word/document.xml",
        r#"<document><body><tbl><tblPr>
        <tblpPr leftFromText="160" rightFromText="180" topFromText="100" bottomFromText="140" vertAnchor="text" tblpX="-159" tblpY="81"/>
        <tblOverlap val="never"/><tblW w="0" type="auto"/></tblPr><tblGrid><gridCol w="2190"/><gridCol w="1370"/></tblGrid>
        <tr><trPr><tblHeader/></trPr><tc><p><r><t>甲</t></r></p></tc><tc><p><r><t>乙</t></r></p></tc></tr>
        <tr><tc><tcPr><gridSpan val="2"/></tcPr><p><r><t>说明</t></r></p></tc></tr></tbl>
        <p><r><t>跟随段落</t></r></p>
        <tbl><tblPr><tblpPr horzAnchor="margin" tblpXSpec="right" tblpY="501"/><tblW w="3240" type="dxa"/></tblPr>
        <tr><tc><p><r><t>定位</t></r></p></tc></tr></tbl></body></document>"#,
    )]);
    let md = import("docx", &input).unwrap();
    let check = |s: &str| {
        for k in [
            r#"data-anchor-x="column -8pt" data-anchor-y="paragraph 4pt""#,
            r#"data-wrap-distance="5pt 9pt 7pt 8pt""#,
            r#"data-table-width="178pt""#,
            r#"data-anchor-x="margin right" data-anchor-y="margin 25pt""#,
            r#"data-table-width="162pt""#,
            r#"colspan="2""#,
            "float: right;",
            "说明",
            "跟随段落",
            "定位",
        ] {
            assert!(s.contains(k), "{k} in {s}");
        }
        assert_eq!(s.matches("data-allow-overlap").count(), 1);
    };
    check(&md);
    for (format, ext) in [
        (Format::Docx, "docx"),
        (Format::Epub, "epub"),
        (Format::Odt, "odt"),
    ] {
        let b = convert(format, &md);
        let reopened = import(ext, &b).unwrap();
        check(&reopened);
        let doc = convert(Format::Docx, &reopened);
        let xml = &unpack(&doc)["word/document.xml"];
        for k in [
            r#"w:tblpX="-159""#,
            r#"w:tblpY="81""#,
            r#"w:tblpXSpec="right""#,
            r#"<w:tblOverlap w:val="never"/>"#,
            r#"<w:gridCol w:w="2190"/>"#,
            r#"<w:tblW w:w="3240" w:type="dxa"/>"#,
        ] {
            assert!(xml.contains(k), "{ext}: {k} in {xml}");
        }
    }
    let rtf = String::from_utf8(convert(Format::Rtf, &md)).unwrap();
    assert_eq!(
        rtf.matches(r"\tpvpara\tphcol\tposnegx-160\tposy80").count(),
        2
    );
    assert!(rtf.contains(r"\tphmrg\tposxr\tposy500"));
    let invalid = md
        .replace("column -8pt", "bad <x>")
        .replace("margin 25pt", "margin 1e200pt");
    let fallback = convert(Format::Docx, &invalid);
    let xml = &unpack(&fallback)["word/document.xml"];
    assert!(!xml.contains("<w:tblpPr") && xml.contains("说明") && xml.contains("定位"));
}

const FLOATS: &str = r#"<img src="photo.png" alt="跨栏" width="600" height="112" data-anchor-x="page -11.9pt" data-anchor-y="margin 25.6pt" data-wrap="square" data-wrap-side="left" data-wrap-distance="1pt 10pt 2pt 4pt" data-layer="41232" data-anchor-lock="true" data-allow-overlap="true"> 文一

<img src="photo.png" alt="水印" width="68" height="90" data-anchor-x="margin center" data-anchor-y="page bottom" data-wrap="none" data-behind="true" data-rotation="24.5" data-flip="xy" data-effect-extent="6pt 0pt 7.5pt 7.5pt"> 文二

<img src="photo.png" alt="轮廓" width="70" height="56" data-anchor-x="character 20.2pt" data-anchor-y="line 12.05pt" data-wrap="through" data-wrap-side="right" data-wrap-edited="true" data-wrap-polygon="1252,0 0,12706 0,20647 20035,20647 18157,2382 17530,0 1252,0" data-crop="2777 0 0 4166"> 文三

<img src="photo.png" alt="上下" width="80" data-anchor-x="column right" data-anchor-y="paragraph 16pt" data-wrap="top-bottom"> 文四

<img src="photo.png" alt="紧密" width="120" data-anchor-x="column left" data-anchor-y="paragraph -3pt" data-wrap="tight" data-wrap-side="largest" data-wrap-distance="4pt 13pt 8pt 7pt"> 文五"#;

#[test]
fn floating_pictures_retain_per_occurrence_coordinates_contours_and_layering() {
    for (format, ext) in [
        (Format::Docx, "docx"),
        (Format::Odt, "odt"),
        (Format::Epub, "epub"),
    ] {
        let export = fixture_picture(format, FLOATS);
        let md = import(ext, &export).unwrap();
        for needle in [
            "page -11.9pt",
            "character 20.2pt",
            "paragraph -3pt",
            "1252,0 0,12706",
            "margin center",
            "page bottom",
            "data-wrap=\"top-bottom\"",
            "data-anchor-lock=\"true\"",
            "data-flip=\"xy\"",
            "data-rotation=\"24.5\"",
            "data-layer=\"41232\"",
            "data-crop=\"2777 0 0 4166\"",
        ] {
            assert!(md.contains(needle), "{ext} missing {needle}: {md}");
        }
        let saved = fixture_picture(Format::Docx, &md);
        let parts = unpack(&saved);
        let xml = &parts["word/document.xml"];
        assert_eq!(xml.matches("<wp:anchor ").count(), 5, "{xml}");
        for needle in [
            r#"relativeHeight="41232" behindDoc="0" locked="1" layoutInCell="1" allowOverlap="1""#,
            "<wp:posOffset>-151130</wp:posOffset>",
            r#"<wp:extent cx="5715000" cy="1066800""#,
            r#"<wp:wrapTight wrapText="largest">"#,
            r#"<wp:wrapThrough wrapText="right"><wp:wrapPolygon edited="1">"#,
            r#"<wp:effectExtent l="95250" t="76200" r="0" b="95250"/>"#,
            r#"<wp:lineTo x="20035" y="20647"/>"#,
            r#"<a:srcRect l="4166" t="2777" r="0" b="0"/>"#,
            r#"<a:xfrm rot="1470000" flipH="1" flipV="1">"#,
            "<wp:wrapTopAndBottom/>",
            "<wp:wrapNone/>",
            "<wp:align>bottom</wp:align>",
        ] {
            assert!(xml.contains(needle), "{ext}: {needle} in {xml}");
        }
        assert_eq!(
            parts
                .keys()
                .filter(|k| k.starts_with("word/media/"))
                .count(),
            1
        );
    }
    let rtf = String::from_utf8(fixture_picture(Format::Rtf, FLOATS)).unwrap();
    assert_eq!(rtf.matches(r"\shpinst").count(), 5);
    for needle in [
        r"\shpleft-238",
        r"\shpwr1",
        r"\shpwr3\shpwrk0\shpfblwtxt1",
        r"\shpwr5\shpwrk2",
        r"\sn pWrapPolygonVertices}{\sv 8;7;(1252,0)",
        r"\sn dhgt}{\sv 41232",
        r"\sn rotation}{\sv 1605632",
        r"\sn cropFromLeft}{\sv 2730",
    ] {
        assert!(rtf.contains(needle), "{needle}");
    }
}

#[test]
fn unsupported_positioning_cannot_inject_markup_or_explode_the_polygon() {
    let oversized = "1,1 ".repeat(1100);
    let input = format!(
        r#"<img src="photo.png" alt="X" data-anchor-x="column var(bad)" data-anchor-y="page -10pt" data-wrap="none" data-rotation="NaN" data-crop="0 60000 0 60000" data-flip="evil()">

<img src="photo.png" alt="Y" data-anchor-x="column 0pt" data-anchor-y="page 2pt" data-wrap="tight" data-wrap-side="evil" data-wrap-polygon="{oversized}" data-layer="99999999999" data-wrap-distance="-123pt 0pt 12pt NaNpt">"#
    );
    let doc = fixture_picture(Format::Docx, &input);
    let parts = unpack(&doc);
    let xml = &parts["word/document.xml"];
    assert_eq!(xml.matches("<wp:anchor ").count(), 1);
    assert_eq!(xml.matches("<wp:inline>").count(), 1);
    assert_eq!(xml.matches("<wp:lineTo ").count(), 4);
    for bad in ["<a:srcRect", "evil", "NaN", "99999999999", "var(bad)"] {
        assert!(!xml.contains(bad), "{xml}");
    }
}

#[test]
fn percent_position_and_size_keep_separate_references_and_absolute_fallbacks() {
    let md = r#"<img src="photo.png" alt="变幅" width="150" height="92" data-anchor-x="page 94.2pt" data-anchor-y="margin -5.75pt" data-wrap="square" data-relative-x="15.4%" data-relative-y="-1.125%" data-relative-width="margin 10.8%" data-relative-height="bottomMargin 6.1%" data-unlock-aspect="true">正文"#;
    for (format, ext) in [
        (Format::Docx, "docx"),
        (Format::Odt, "odt"),
        (Format::Epub, "epub"),
    ] {
        let out = fixture_picture(format, md);
        let draft = import(ext, &out).unwrap();
        for key in [
            r#"data-relative-x="15.4%""#,
            r#"data-relative-y="-1.125%""#,
            r#"data-relative-width="margin 10.8%""#,
            r#"data-relative-height="bottomMargin 6.1%""#,
            r#"data-unlock-aspect="true""#,
            r#"data-anchor-x="page 94.2pt""#,
            r#"data-anchor-y="margin -5.75pt""#,
        ] {
            assert_eq!(draft.matches(key).count(), 1, "{ext}: {key} in {draft}");
        }
        let output = convert(Format::Docx, &draft);
        let xml = &unpack(&output)["word/document.xml"];
        for key in [
            r#"<wp:positionH relativeFrom="page"><wp14:pctPosHOffset>15400</wp14:pctPosHOffset>"#,
            r#"<wp:positionV relativeFrom="margin"><wp14:pctPosVOffset>-1125</wp14:pctPosVOffset>"#,
            r#"<mc:Fallback><wp:positionH relativeFrom="page"><wp:posOffset>1196340</wp:posOffset>"#,
            r#"<mc:Fallback><wp:positionV relativeFrom="margin"><wp:posOffset>-73025</wp:posOffset>"#,
            r#"<wp14:sizeRelH relativeFrom="margin"><wp14:pctWidth>10800</wp14:pctWidth>"#,
            r#"<wp14:sizeRelV relativeFrom="bottomMargin"><wp14:pctHeight>6100</wp14:pctHeight>"#,
            r#"<a:graphicFrameLocks noChangeAspect="0"/>"#,
        ] {
            assert!(xml.contains(key), "{key} in {xml}");
        }
    }
    let rtf = String::from_utf8(fixture_picture(Format::Rtf, md)).unwrap();
    for key in [
        r"\shpleft0\shptop0\shpright2250\shpbottom1380",
        r"\nouicompat",
        r"\sn pctHorizPos}{\sv 154}",
        r"\sn pctVertPos}{\sv -11}",
        r"\sn pctHoriz}{\sv 108}",
        r"\sn sizerelh}{\sv 0}",
        r"\sn pctVert}{\sv 61}",
        r"\sn sizerelv}{\sv 3}",
        r"\sn fLockAspectRatio}{\sv 0}",
    ] {
        assert!(rtf.contains(key), "{key}");
    }
}

#[test]
fn invalid_relative_values_keep_the_fixed_size_and_offset() {
    let md = r#"<img src="photo.png" alt="保留" width="56" data-anchor-x="page center" data-anchor-y="margin -3pt" data-wrap="none" data-relative-x="15%" data-relative-y="-1e300%" data-relative-width="topMargin 25%" data-relative-height="margin NaN%">文"#;
    let out = fixture_picture(Format::Docx, md);
    let xml = &unpack(&out)["word/document.xml"];
    assert!(
        xml.contains("<wp:posOffset>-38100</wp:posOffset>")
            && xml.contains("<wp:align>center</wp:align>")
    );
    assert!(!xml.contains("wp14:") && !xml.contains("NaN"));
    let text = import("docx", &out).unwrap();
    assert!(text.contains("保留") && text.contains("文") && !text.contains("data-relative-"));
}
