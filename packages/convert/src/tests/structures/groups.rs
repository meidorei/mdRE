//! Derived from independently saved Word group, VML fallback and ODT frames.
//! Normalized bounds are exact even when the source group was resized.
use super::{Format, fixture_picture, import, png, unpack};
use crate::package::Package;

fn fixture(ext: &str, xml: &str) -> Vec<u8> {
    let mut archive = Package::default();
    if ext == "docx" {
        archive.xml("word/_rels/document.xml.rels",r#"<Relationships><Relationship Id="rId7" Target="media/item.png" Type="image"/></Relationships>"#).unwrap();
        archive.xml("word/document.xml", &format!("<document><body><p><r><t>组合开始</t>{xml}<t>组合结束</t></r></p></body></document>")).unwrap();
        archive.image("word/media/item.png", &png()).unwrap();
    } else {
        archive.xml("content.xml", xml).unwrap();
        archive.image("item.png", &png()).unwrap();
    }
    archive.finish().unwrap()
}

const DRAWING: &str = r#"<drawing><anchor allowOverlap="1" relativeHeight="251658240">
<positionH relativeFrom="page"><posOffset>1270000</posOffset></positionH><positionV relativeFrom="page"><posOffset>1778000</posOffset></positionV>
<extent cx="3738880" cy="1051560"/><wrapSquare wrapText="bothSides"/><docPr descr="组图"/>
<graphic><wgp><grpSpPr><xfrm rot="1080000"><off x="0" y="0"/><ext cx="3738880" cy="1051560"/><chOff x="-100" y="100"/><chExt cx="3251200" cy="914400"/></xfrm></grpSpPr>
<pic><nvPicPr><cNvPr descr="左图"/></nvPicPr><blipFill><blip embed="rId7"/></blipFill><spPr><xfrm><off x="-100" y="100"/><ext cx="1003300" cy="914400"/></xfrm></spPr></pic>
<wsp><cNvPr descr="说明文字"/><spPr><xfrm><off x="1269900" y="101700"/><ext cx="1981200" cy="812800"/></xfrm><solidFill><srgbClr val="DDEBFF"/></solidFill></spPr>
<txbx><txbxContent><p><r><t>要点</t></r></p><p><r><t>请核对内容</t></r></p></txbxContent></txbx></wsp></wgp></graphic></anchor></drawing>"#;

const VML: &str = r##"<pict><group alt="组图" style="position:absolute;margin-left:100pt;margin-top:140pt;width:294.4pt;height:82.8pt;rotation:18;z-index:251658240;mso-position-horizontal-relative:page;mso-position-vertical-relative:page" coordsize="32512,9144">
<shape alt="左图" style="position:absolute;width:10033;height:9144"><imagedata id="rId7"/></shape>
<shape alt="说明文字" style="position:absolute;left:12700;top:1016;width:19812;height:8128" fillcolor="#ddebff">
<textbox><txbxContent><p><r><t>要点</t></r></p><p><r><t>请核对内容</t></r></p></txbxContent></textbox></shape>
<wrap type="square"/></group></pict>"##;

fn check(md: &str) {
    for part in [
        "组图",
        "要点",
        "请核对内容",
        "说明文字",
        "data:image/png",
        "组合开始",
        "组合结束",
        r#"class="drawing-group""#,
        r#"data-group-width="294.4pt" data-group-height="82.8pt""#,
        r#"data-box-width="179.4pt" data-box-height="73.6pt""#,
        r#"data-anchor-x="page 100pt" data-anchor-y="page 140pt""#,
        r##"data-box-fill="#DDEBFF""##,
        "background-color: #DDEBFF;",
    ] {
        assert_eq!(md.matches(part).count(), 1, "{part} in {md}");
    }
    assert_eq!(md.matches(r#"data-rotation="18""#).count(), 3, "{md}");
}

#[test]
fn rotated_word_groups_keep_children_and_geometry_through_office_and_epub() {
    for drawing in [DRAWING, VML] {
        let src = fixture("docx", drawing);
        let mut md = import("docx", &src).unwrap();
        check(&md);
        for (kind, ext) in [
            (Format::Docx, "docx"),
            (Format::Odt, "odt"),
            (Format::Epub, "epub"),
            (Format::Docx, "docx"),
        ] {
            let bytes = fixture_picture(kind, &md);
            let files = unpack(&bytes);
            if kind == Format::Docx {
                let body = &files["word/document.xml"];
                assert_eq!(body.matches("<wp:anchor ").count(), 1, "{body}");
                for s in [
                    "<wpg:wgp ",
                    r#"<a:xfrm rot="1080000">"#,
                    r#"<a:off x="0" y="0"/><a:ext cx="1153795" cy="1051560"/>"#,
                    r#"<a:off x="1460500" y="116840"/><a:ext cx="2278380" cy="934720"/>"#,
                    "<wps:txbx>",
                    "<pic:pic>",
                ] {
                    assert!(body.contains(s), "{s}: {body}");
                }
            }
            if kind == Format::Odt {
                let xml = &files["content.xml"];
                assert!(
                    xml.contains("<draw:g ")
                        && xml.contains("<draw:text-box>")
                        && xml.contains("rotate(-0.314"),
                    "{xml}"
                );
            }
            md = import(ext, &bytes).unwrap();
            check(&md);
        }
    }
}

#[test]
fn odt_groups_without_private_bounds_recover_the_common_rotation() {
    let data = fixture(
        "odt",
        r##"<document><automatic-styles>
     <style name="a"><graphic-properties wrap="parallel" horizontal-rel="page" vertical-rel="page" horizontal-pos="from-left" vertical-pos="from-top"/></style>
     <style name="b"><graphic-properties fill="solid" fill-color="#ddebff"/></style>
     </automatic-styles><body><text><p>前<g anchor-type="paragraph" style-name="a"><desc>混合</desc>
     <frame transform="translate(-20pt -20pt) rotate(-90deg) translate(170pt 180pt)" width="40pt" height="40pt"><image href="item.png"/><desc>左图</desc></frame>
     <frame style-name="b" transform="translate(-40pt -20pt) rotate(-90deg) translate(170pt 260pt)" width="80pt" height="40pt"><text-box><p>题注</p></text-box><desc>右栏</desc></frame>
     </g>后</p></text></body></document>"##,
    );
    let md = import("odt", &data).unwrap();
    for part in [
        "题注",
        "左图",
        "混合",
        "右栏",
        r#"data-group-width="140pt" data-group-height="40pt""#,
        r#"data-anchor-x="page 100pt" data-anchor-y="page 210pt""#,
    ] {
        assert!(md.contains(part), "{part}: {md}");
    }
    assert_eq!(md.matches(r#"data-rotation="90""#).count(), 3);
}

#[test]
fn nested_groups_and_bad_measurements_keep_all_visible_members() {
    let md = import("docx", &fixture("docx", DRAWING)).unwrap();
    let nested = md
        .split_once("组合开始")
        .unwrap()
        .1
        .split_once("组合结束")
        .unwrap()
        .0;
    let image = nested
        .split_once("<img ")
        .unwrap()
        .1
        .split_once('>')
        .unwrap()
        .0;
    let src = format!(
        r#"起<span class="drawing-group" data-anchor-x="page 15pt" data-anchor-y="page 90pt" data-group-width="412pt" data-group-height="189pt" data-rotation="6" data-flip="x" data-wrap="through"><img {image}>{nested}</span>止"#
    );
    for (fmt, ext) in [
        (Format::Docx, "docx"),
        (Format::Odt, "odt"),
        (Format::Epub, "epub"),
    ] {
        let data = fixture_picture(fmt, &src);
        let back = import(ext, &data).unwrap();
        for (part, count) in [
            ("drawing-group", 2),
            ("data:image/png", 2),
            ("请核对内容", 1),
            ("data-flip=\"x\"", 1),
        ] {
            assert_eq!(back.matches(part).count(), count, "{part}: {back}");
        }
        let docx = fixture_picture(Format::Docx, &back);
        let files = unpack(&docx);
        let xml = &files["word/document.xml"];
        assert!(
            xml.contains("<wpg:grpSp>") && xml.contains("flipH=\"1\""),
            "{xml}"
        );
    }
    let no_group = src.replace("412pt", "1e300pt").replace("294.4pt", "NaN");
    let data = fixture_picture(Format::Docx, &no_group);
    let files = unpack(&data);
    let xml = &files["word/document.xml"];
    assert!(!xml.contains("wpg:") && !xml.contains("NaN") && xml.contains("请核对内容"));
    assert_eq!(xml.matches("<pic:pic>").count(), 2);
    for invalid in [DRAWING.replace("3251200", "0"), VML.replace("32512", "-15")] {
        let content = import("docx", &fixture("docx", &invalid)).unwrap();
        assert!(
            content.contains("请核对内容")
                && content.contains("data:image/png")
                && !content.contains("drawing-group"),
            "{content}"
        );
    }
}

#[test]
fn rtf_uses_member_coordinates_and_the_sign_of_the_local_reflection() {
    let md = import("docx", &fixture("docx", DRAWING)).unwrap();
    let src = md.replacen(
        r#"data-rotation="18""#,
        r#"data-rotation="18" data-flip="x""#,
        1,
    );
    let out = String::from_utf8(fixture_picture(Format::Rtf, &src)).unwrap();
    assert_eq!(out.matches(r"{\shpgrp").count(), 1);
    assert_eq!(out.matches(r"{\shp{").count(), 2);
    for key in [
        r"\sn groupRight}{\sv 3738880",
        r"\sn groupBottom}{\sv 1051560",
        r"\sn relLeft}{\sv 2585085",
        r"\sn relRight}{\sv 2278380",
        r"\sn relTop}{\sv 116840",
        r"\sn fFlipH}{\sv 1",
        r"\sn rotation}{\sv -1179648",
        r"\sn pib",
        r"\shptxt",
    ] {
        assert!(out.contains(key), "{key}");
    }
    assert_eq!(out.matches(r"\sn fRelFlipH}{\sv 1").count(), 2);
    let src=["x","y","xy",""].map(|flip|format!(r#"<img src="photo.png" width="60" height="50" data-anchor-x="page 70pt" data-anchor-y="page 150pt" data-wrap="square" data-rotation="24.5" data-flip="{flip}">"#)).join("\n\n");
    let out = String::from_utf8(fixture_picture(Format::Rtf, &src)).unwrap();
    assert_eq!(out.matches(r"\sn rotation}{\sv -1605632").count(), 2);
    assert_eq!(out.matches(r"\sn rotation}{\sv 1605632").count(), 2);
}
