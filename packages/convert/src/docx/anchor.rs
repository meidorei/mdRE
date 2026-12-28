//! Recreate DrawingML from bounded coordinates and enumerated values.
//! Never splice source XML into a package.
use crate::model::anchor::{Anchor, Flow, Position, Transform};
use std::fmt::Write;

use crate::model::{Group, TextBox};
use crate::xml::escape;

pub(super) fn group_start(out: &mut String, id: usize, group: &Group, parent: Option<&Group>) {
    const URI: &str = "http://schemas.microsoft.com/office/word/2010/wordprocessingGroup";
    let (cx, cy) = (group.width, group.height);
    let alt = escape(&group.alt);
    let ([x, y], tr) = if let Some(p) = parent {
        write!(
            out,
            r#"<wpg:grpSp><wpg:cNvPr id="{id}" name="Group {id}" descr="{alt}"/>"#
        )
        .unwrap();
        p.local(&group.anchor, [cx, cy], group.transform)
    } else {
        out.push_str("<w:r><w:drawing>");
        start(out, &group.anchor, cx as u32, cy as u32);
        write!(out, r#"<wp:docPr id="{id}" name="Group {id}" descr="{alt}"/><wp:cNvGraphicFramePr/><a:graphic><a:graphicData uri="{URI}"><wpg:wgp xmlns:wpg="{URI}">"#).unwrap();
        ([0; 2], group.transform)
    };
    let (_, attrs) = transform(tr);
    write!(out, r#"<wpg:cNvGrpSpPr/><wpg:grpSpPr><a:xfrm{attrs}><a:off x="{x}" y="{y}"/><a:ext cx="{cx}" cy="{cy}"/><a:chOff x="0" y="0"/><a:chExt cx="{cx}" cy="{cy}"/></a:xfrm></wpg:grpSpPr>"#).unwrap();
}

pub(super) fn group_end(out: &mut String, group: &Group, nested: bool) {
    if nested {
        out.push_str("</wpg:grpSp>");
    } else {
        out.push_str("</wpg:wgp>");
        end(out, Some(&group.anchor));
    }
}

pub(super) fn textbox_start(out: &mut String, id: usize, frame: &TextBox, parent: Option<&Group>) {
    let (cx, cy) = (frame.width, frame.height);
    let alt = escape(&frame.alt);
    let ns = "http://schemas.microsoft.com/office/word/2010/wordprocessingShape";
    let mut rotation = frame.rotation;
    let [x, y] = if let Some(p) = parent {
        write!(
            out,
            r#"<wps:wsp xmlns:wps="{ns}"><wps:cNvPr id="{id}" name="Text Box {id}" descr="{alt}"/>"#
        )
        .unwrap();
        let (pos, tr) = p.local(
            &frame.anchor,
            [cx, cy],
            Transform {
                rotation,
                ..Default::default()
            },
        );
        rotation = tr.rotation;
        pos
    } else {
        out.push_str("<w:r><w:drawing>");
        start(out, &frame.anchor, cx as u32, cy as u32);
        write!(out,r#"<wp:docPr id="{id}" name="Text Box {id}" descr="{alt}"/><wp:cNvGraphicFramePr/><a:graphic><a:graphicData uri="{ns}"><wps:wsp xmlns:wps="{ns}">"#).unwrap();
        [0; 2]
    };
    write!(out,r#"<wps:cNvSpPr txBox="1"/><wps:spPr><a:xfrm rot="{rotation}"><a:off x="{x}" y="{y}"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>"#).unwrap();
    if let Some(c) = frame.fill {
        write!(out, r#"<a:solidFill><a:srgbClr val="{c}"/></a:solidFill>"#).unwrap();
    } else {
        out.push_str("<a:noFill/>");
    }
    if let Some((w, c)) = frame.border {
        write!(
            out,
            r#"<a:ln w="{w}"><a:solidFill><a:srgbClr val="{c}"/></a:solidFill></a:ln>"#
        )
        .unwrap();
    } else {
        out.push_str(r#"<a:ln w="9525"><a:noFill/></a:ln>"#);
    }
    out.push_str("</wps:spPr><wps:txbx><w:txbxContent>");
}

pub(super) fn textbox_end(out: &mut String, frame: &TextBox, nested: bool) {
    let [t, r, b, l] = frame.padding;
    write!(out,r#"</w:txbxContent></wps:txbx><wps:bodyPr lIns="{l}" tIns="{t}" rIns="{r}" bIns="{b}" anchor="t" wrap="square"><a:noAutofit/></wps:bodyPr></wps:wsp>"#).unwrap();
    if !nested {
        end(out, Some(&frame.anchor));
    }
}

pub(super) fn table(out: &mut String, p: &crate::model::TablePosition) {
    use crate::model::TablePosition;
    let [t, r, b, l] = p.margins.map(TablePosition::twips);
    write!(out,r#"<w:tblpPr w:leftFromText="{l}" w:rightFromText="{r}" w:topFromText="{t}" w:bottomFromText="{b}""#).unwrap();
    for (key, dir, axis) in [("horz", "X", p.x), ("vert", "Y", p.y)] {
        let reference = match axis.from {
            "column" | "paragraph" => "text",
            v => v,
        };
        write!(out, r#" w:{key}Anchor="{reference}""#).unwrap();
        match axis.position {
            Position::Align(name) => write!(out, r#" w:tblp{dir}Spec="{name}""#).unwrap(),
            Position::Offset(n) => {
                write!(out, r#" w:tblp{dir}="{}""#, TablePosition::twips(n) + 1).unwrap()
            }
        }
    }
    out.push_str("/>");
    if !p.overlap {
        out.push_str(r#"<w:tblOverlap w:val="never"/>"#);
    }
}

pub(super) fn end(out: &mut String, anchor: Option<&Anchor>) {
    out.push_str("</a:graphicData></a:graphic>");
    if let Some(a) = anchor {
        for ((dim, axis), extent) in [("H", "Width"), ("V", "Height")]
            .into_iter()
            .zip(a.relative.size)
        {
            if let Some(sz) = extent {
                write!(out,r#"<wp14:sizeRel{dim} relativeFrom="{}"><wp14:pct{axis}>{}</wp14:pct{axis}></wp14:sizeRel{dim}>"#,sz.from,sz.value).unwrap();
            }
        }
    }
    out.push_str("</wp:anchor></w:drawing></w:r>");
}

pub(super) fn start(out: &mut String, a: &Anchor, cx: u32, cy: u32) {
    let [t, r, b, l] = a.margins;
    let layer = a.layer;
    let [behind, locked, cell, overlap] = [a.behind, a.locked, a.in_cell, a.overlap].map(u8::from);
    let ns = if a.relative.size != [None; 2] || a.relative.position != [None; 2] {
        r#" xmlns:wp14="http://schemas.microsoft.com/office/word/2010/wordprocessingDrawing" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" mc:Ignorable="wp14""#
    } else {
        ""
    };
    write!(out,r#"<wp:anchor distT="{t}" distB="{b}" distL="{l}" distR="{r}" simplePos="0" relativeHeight="{layer}" behindDoc="{behind}" locked="{locked}" layoutInCell="{cell}" allowOverlap="{overlap}"{ns}><wp:simplePos x="0" y="0"/>"#).unwrap();
    for ((dim, axis), percent) in [("H", a.x), ("V", a.y)]
        .into_iter()
        .zip(a.relative.position)
    {
        if let Some(p) = percent {
            write!(out,r#"<mc:AlternateContent><mc:Choice Requires="wp14"><wp:position{dim} relativeFrom="{}"><wp14:pctPos{dim}Offset>{p}</wp14:pctPos{dim}Offset></wp:position{dim}></mc:Choice><mc:Fallback>"#,axis.from).unwrap();
        }
        write!(out, r#"<wp:position{dim} relativeFrom="{}">"#, axis.from).unwrap();
        match axis.position {
            Position::Align(v) => write!(out, "<wp:align>{v}</wp:align>").unwrap(),
            Position::Offset(v) => write!(out, "<wp:posOffset>{v}</wp:posOffset>").unwrap(),
        }
        write!(out, "</wp:position{dim}>").unwrap();
        if percent.is_some() {
            out.push_str("</mc:Fallback></mc:AlternateContent>");
        }
    }
    write!(out, r#"<wp:extent cx="{cx}" cy="{cy}"/>"#).unwrap();
    if a.effect != [0; 4] {
        let [t, r, b, l] = a.effect;
        write!(out, r#"<wp:effectExtent l="{l}" t="{t}" r="{r}" b="{b}"/>"#).unwrap();
    }
    match a.flow {
        Flow::None => out.push_str("<wp:wrapNone/>"),
        Flow::TopBottom => out.push_str("<wp:wrapTopAndBottom/>"),
        Flow::Square => write!(out, r#"<wp:wrapSquare wrapText="{}"/>"#, a.side).unwrap(),
        Flow::Tight | Flow::Through => {
            let tag = if a.flow == Flow::Tight {
                "wrapTight"
            } else {
                "wrapThrough"
            };
            write!(
                out,
                r#"<wp:{tag} wrapText="{}"><wp:wrapPolygon edited="{}">"#,
                a.side,
                u8::from(a.edited)
            )
            .unwrap();
            for (i, (x, y)) in a.geometry().iter().enumerate() {
                let point = if i == 0 { "start" } else { "lineTo" };
                write!(out, r#"<wp:{point} x="{x}" y="{y}"/>"#).unwrap();
            }
            write!(out, "</wp:wrapPolygon></wp:{tag}>").unwrap();
        }
    }
}

pub(super) fn transform(transform: Transform) -> (String, String) {
    let (mut crop, mut attrs) = (String::new(), String::new());
    if transform.crop != [0; 4] {
        let [t, r, b, l] = transform.crop;
        write!(crop, r#"<a:srcRect l="{l}" t="{t}" r="{r}" b="{b}"/>"#).unwrap();
    }
    if transform.rotation != 0 {
        write!(attrs, r#" rot="{}""#, transform.rotation).unwrap();
    }
    if transform.flip_h {
        attrs.push_str(r#" flipH="1""#);
    }
    if transform.flip_v {
        attrs.push_str(r#" flipV="1""#);
    }
    (crop, attrs)
}
