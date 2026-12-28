use super::literal;
use crate::model::anchor::{Anchor, Axis, Flow, Position, Transform};
use crate::model::{Group, TextBox};
use std::fmt::Write;

pub(super) fn table(out: &mut String, p: &crate::model::TablePosition) {
    use crate::model::TablePosition;
    out.push_str(match p.y.from {
        "page" => r"\tpvpg",
        "paragraph" => r"\tpvpara",
        _ => r"\tpvmrg",
    });
    out.push_str(match p.x.from {
        "page" => r"\tphpg",
        "margin" => r"\tphmrg",
        _ => r"\tphcol",
    });
    for (key, axis) in [("x", p.x), ("y", p.y)] {
        match axis.position {
            Position::Align(name) => {
                let suffix = match name {
                    "top" => "t",
                    "bottom" => "b",
                    "left" => "l",
                    "right" => "r",
                    "inside" => "i",
                    "outside" => "o",
                    _ => "c",
                };
                write!(out, r"\tpos{key}{suffix}").unwrap();
            }
            Position::Offset(v) => {
                let value = TablePosition::twips(v);
                let prefix = if value < 0 { "neg" } else { "" };
                write!(out, r"\tpos{prefix}{key}{value}").unwrap();
            }
        }
    }
    let [t, r, b, l] = p.margins.map(TablePosition::twips);
    write!(
        out,
        r"\tdfrmtxtLeft{l}\tdfrmtxtRight{r}\tdfrmtxtTop{t}\tdfrmtxtBottom{b}"
    )
    .unwrap();
    if !p.overlap {
        out.push_str(r"\tabsnoovrlp1");
    }
}

fn position(axis: Axis) -> i32 {
    match axis.position {
        Position::Offset(_) => 0,
        Position::Align("left" | "top") => 1,
        Position::Align("center") => 2,
        Position::Align("right" | "bottom") => 3,
        Position::Align("inside") => 4,
        Position::Align(_) => 5,
    }
}

fn relative(axis: Axis) -> i32 {
    match axis.from {
        "margin" => 0,
        "page" => 1,
        "character" | "line" => 3,
        "leftMargin" | "topMargin" => 4,
        "rightMargin" | "bottomMargin" => 5,
        "insideMargin" => 6,
        "outsideMargin" => 7,
        _ => 2,
    }
}

// RTF shpz is a dense, zero-based drawing order. Word's dhgt is
// a relative height and can be in the hundreds of millions. Reserve a
// fixed-width field and fill it once we have visited all pictures.
#[derive(Default)]
pub(super) struct Layers {
    order: Vec<(u32, usize)>,
    id: usize,
    pub(super) relative_size: bool,
}
impl Layers {
    fn push(&mut self, out: &mut String, height: u32) {
        out.push_str(r"\shpz");
        self.order.push((height, out.len()));
        out.push_str("0000000000");
    }
    pub(super) fn finish(&mut self, out: &mut String) {
        self.order.sort_unstable();
        for (rank, (_, offset)) in self.order.iter().copied().enumerate() {
            out.replace_range(offset..offset + 10, &format!("{rank:010}"));
        }
    }
}

pub(super) enum Shape<'a> {
    Group(&'a Group),
    Text(&'a TextBox),
    Image(&'a str, Transform, (f64, f64)),
}

fn placement(out: &mut String, layers: &mut Layers, anchor: &Anchor, (width, height): (f64, f64)) {
    let twips = |p| (f64::from(p) / 635.).round() as i32;
    // Word uses zero absolute offsets with pctHorizPos/pctVertPos in RTF.
    // The fixed offsets are for DrawingML's alternate content only.
    let [x, y] = std::array::from_fn(|i| {
        if anchor.relative.position[i].is_some() {
            0
        } else {
            twips([anchor.x, anchor.y][i].offset())
        }
    });
    let x2 = x + (width * 20.).round() as i32;
    let y2 = y + (height * 20.).round() as i32;
    let bx = match anchor.x.from {
        "margin" => "margin",
        "page" => "page",
        _ => "column",
    };
    let by = match anchor.y.from {
        "margin" => "margin",
        "page" => "page",
        _ => "para",
    };
    let kind = match anchor.flow {
        Flow::TopBottom => 1,
        Flow::Square => 2,
        Flow::None => 3,
        Flow::Tight => 4,
        Flow::Through => 5,
    };
    let side = match anchor.side {
        "left" => 1,
        "right" => 2,
        "largest" => 3,
        _ => 0,
    };
    let behind = u8::from(anchor.behind);
    write!(out, r"\shpleft{x}\shptop{y}\shpright{x2}\shpbottom{y2}\shpfhdr0\shpbx{bx}\shpbxignore\shpby{by}\shpbyignore\shpwr{kind}\shpwrk{side}\shpfblwtxt{behind}").unwrap();
    layers.push(out, anchor.layer);
    if anchor.locked {
        out.push_str(r"\shplockanchor");
    }
    layers.relative_size |= anchor.relative.size != [None; 2];
    // RTF shape properties use tenths of a percent. Size references do
    // not use the same codes as position references (no column or line).
    for (i, axis, key) in [(0, "Horiz", "sizerelh"), (1, "Vert", "sizerelv")] {
        let tenths = |v| (f64::from(v) / 100.).round() as i32;
        if let Some(v) = anchor.relative.position[i] {
            write!(out, r"{{\sp{{\sn pct{axis}Pos}}{{\sv {}}}}}", tenths(v)).unwrap();
        }
        if let Some(s) = anchor.relative.size[i] {
            let base = match s.from {
                "margin" => 0,
                "page" => 1,
                "leftMargin" | "topMargin" => 2,
                "rightMargin" | "bottomMargin" => 3,
                "insideMargin" => 4,
                _ => 5,
            };
            write!(
                out,
                r"{{\sp{{\sn pct{axis}}}{{\sv {}}}}}{{\sp{{\sn {key}}}{{\sv {base}}}}}",
                tenths(s.value).max(1)
            )
            .unwrap();
        }
    }
    let [t, r, b, l] = anchor.margins;
    for (key, value) in [
        ("dxWrapDistLeft", l),
        ("dyWrapDistTop", t),
        ("dxWrapDistRight", r),
        ("dyWrapDistBottom", b),
        ("posh", position(anchor.x)),
        ("posv", position(anchor.y)),
        ("posrelh", relative(anchor.x)),
        ("posrelv", relative(anchor.y)),
        ("fLayoutInCell", i32::from(anchor.in_cell)),
        ("fBehindDocument", i32::from(anchor.behind)),
        ("dhgt", anchor.layer.min(i32::MAX as u32) as i32),
        ("fAllowOverlap", i32::from(anchor.overlap)),
    ] {
        write!(out, r"{{\sp{{\sn {key}}}{{\sv {value}}}}}").unwrap();
    }
}

// A group has a page position, while every child uses coordinates relative
// to its parent. Avoid shprslt: readers may treat its preview as a second image.
pub(super) fn start(
    out: &mut String,
    layers: &mut Layers,
    anchor: &Anchor,
    shape: Shape<'_>,
    parent: Option<&Group>,
) {
    let size_pt = |w, h| (f64::from(w) / 12700., f64::from(h) / 12700.);
    let (alt, mut transform, size, textbox) = match shape {
        Shape::Group(g) => (
            g.alt.as_str(),
            g.transform,
            size_pt(g.width, g.height),
            None,
        ),
        Shape::Text(b) => (
            b.alt.as_str(),
            Transform {
                rotation: b.rotation,
                ..Default::default()
            },
            size_pt(b.width, b.height),
            Some(b),
        ),
        Shape::Image(alt, tr, size) => (alt, tr, size, None),
    };
    let [w, h] = [size.0, size.1].map(|v| (v * 12700.).round() as i32);
    let group = matches!(shape, Shape::Group(_));
    out.push_str(if group {
        r"{\shpgrp{\*\shpinst"
    } else {
        r"{\shp{\*\shpinst"
    });
    layers.id += 1;
    write!(out, r"\shplid{}", 2048 + layers.id).unwrap();
    if let Some(parent) = parent {
        let ([x, y], local) = parent.local(anchor, [w, h], transform);
        transform = local;
        for (key, value) in [
            ("relLeft", x),
            ("relTop", y),
            ("relRight", x + w),
            ("relBottom", y + h),
        ] {
            write!(out, r"{{\sp{{\sn {key}}}{{\sv {value}}}}}").unwrap();
        }
    } else {
        placement(out, layers, anchor, size);
    }
    if group {
        for (key, value) in [
            ("groupLeft", 0),
            ("groupTop", 0),
            ("groupRight", w),
            ("groupBottom", h),
        ] {
            write!(out, r"{{\sp{{\sn {key}}}{{\sv {value}}}}}").unwrap();
        }
    } else {
        for (key, value) in [
            ("shapeType", if textbox.is_some() { 202 } else { 75 }),
            (
                "fLine",
                i32::from(textbox.is_some_and(|b| b.border.is_some())),
            ),
            (
                "fLockAspectRatio",
                i32::from(textbox.is_none() && !anchor.relative.unlocked),
            ),
        ] {
            write!(out, r"{{\sp{{\sn {key}}}{{\sv {value}}}}}").unwrap();
        }
    }
    let angle = transform.handedness() * transform.rotation;
    let signed = (angle + 180 * 60000).rem_euclid(360 * 60000) - 180 * 60000;
    let (horizontal, vertical) = if parent.is_some() {
        ("fRelFlipH", "fRelFlipV")
    } else {
        ("fFlipH", "fFlipV")
    };
    for (key, value) in [
        (horizontal, i32::from(transform.flip_h)),
        (vertical, i32::from(transform.flip_v)),
        (
            "rotation",
            (f64::from(signed) * 65536. / 60000.).round() as i32,
        ),
    ] {
        write!(out, r"{{\sp{{\sn {key}}}{{\sv {value}}}}}").unwrap();
    }
    for (edge, n) in ["Top", "Right", "Bottom", "Left"]
        .iter()
        .zip(transform.crop)
    {
        if n != 0 {
            let value = (f64::from(n) * 65536. / 100000.).round() as i32;
            write!(out, r"{{\sp{{\sn cropFrom{edge}}}{{\sv {value}}}}}").unwrap();
        }
    }
    if anchor.flow.contour() && !anchor.polygon.is_empty() {
        write!(
            out,
            r"{{\sp{{\sn pWrapPolygonVertices}}{{\sv 8;{}",
            anchor.polygon.len()
        )
        .unwrap();
        for (x, y) in &anchor.polygon {
            write!(out, ";({x},{y})").unwrap();
        }
        out.push_str("}}");
    }
    out.push_str(r"{\sp{\sn wzDescription}{\sv ");
    literal(out, alt);
    out.push_str("}}");
    if group {
        return;
    }
    if let Some(b) = textbox {
        let bgr = |c: crate::model::typeface::Rgb| c.0.swap_bytes() >> 8;
        let [t, r, bottom, l] = b.padding;
        let (width, line) = b.border.unwrap_or((0, crate::model::typeface::Rgb(0)));
        for (name, value) in [
            ("dxTextLeft", l as u32),
            ("dxTextRight", r as u32),
            ("dyTextTop", t as u32),
            ("dyTextBottom", bottom as u32),
            ("WrapText", 1),
            ("fFitShapeToText", 0),
            ("fFilled", u32::from(b.fill.is_some())),
            ("fillColor", b.fill.map_or(0, bgr)),
            ("lineColor", bgr(line)),
            ("lineWidth", width as u32),
        ] {
            write!(out, r"{{\sp{{\sn {name}}}{{\sv {value}}}}}").unwrap();
        }
        out.push_str(r"{\shptxt\pard\plain ");
    } else {
        out.push_str(r"{\sp{\sn pib}{\sv ");
    }
}
