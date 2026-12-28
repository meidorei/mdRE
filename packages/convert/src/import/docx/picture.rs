//! Word uses DrawingML for new images, but may keep VML when saving a
//! legacy document (including RTF) as DOCX. Only use local presentation
//! attributes. The caller resolves the image through the package relations.
use super::{Node, attr, child, children, descendant, tag};
use crate::model::anchor::relative::{Extent, Relative};
use crate::model::anchor::{Anchor, Axis, Flow, MAX_DISTANCE, Transform};
use crate::model::{Length, Picture, Size, TextBox, Wrap, anchor::distance, typeface::Rgb};

mod group;
pub(super) use group::Coordinates;

pub(super) fn textbox(
    n: Node<'_, '_>,
    content: Node<'_, '_>,
    parent: Option<&Coordinates>,
) -> Option<TextBox> {
    let container = content.parent_element()?;
    if tag(container) == "textbox" {
        let shape = container.parent_element()?;
        let mut info = legacy(shape, container);
        if let Some(parent) = parent {
            parent.place_legacy(shape, &mut info)?;
        }
        let mut frame = TextBox::from_picture(info)?;
        let color = |k| attr(shape, k).and_then(|v| Rgb::hex(v.split_whitespace().next()?));
        let visible = |k| attr(shape, k).is_none_or(|v| on(Some(v)));
        if visible("filled") {
            frame.fill = color("fillcolor").or(Some(Rgb(0xffffff)));
        }
        if visible("stroked") {
            frame.border = Some((
                attr(shape, "strokeweight")
                    .and_then(distance)
                    .unwrap_or(12700),
                color("strokecolor").unwrap_or(Rgb(0)),
            ));
        }
        if let Some(raw) = attr(container, "inset") {
            for (index, value) in [3, 0, 1, 2].into_iter().zip(raw.split(',')) {
                if let Some(d) = distance(value) {
                    frame.padding[index] = d;
                }
            }
        }
        return frame.checked();
    }
    let shape = container.parent_element().filter(|s| tag(*s) == "wsp")?;
    let mut frame = TextBox::from_picture(read(n, parent))?;
    if let Some(props) = child(shape, "spPr") {
        let solid = |p| attr(child(child(p, "solidFill")?, "srgbClr")?, "val").and_then(Rgb::hex);
        frame.fill = solid(props);
        if let Some(line) = child(props, "ln")
            && let Some(rgb) = solid(line)
        {
            frame.border = Some((attr(line, "w").and_then(bounded).unwrap_or(12700), rgb));
        }
        if parent.is_none() {
            frame.rotation = child(props, "xfrm")
                .and_then(|p| attr(p, "rot")?.parse().ok())
                .unwrap_or_default();
        }
    }
    if let Some(body) = child(shape, "bodyPr") {
        for (slot, key) in frame
            .padding
            .iter_mut()
            .zip(["tIns", "rIns", "bIns", "lIns"])
        {
            if let Some(value) = attr(body, key).and_then(bounded) {
                *slot = value;
            }
        }
    }
    frame.checked()
}

pub(super) fn read(n: Node<'_, '_>, parent: Option<&Coordinates>) -> Picture {
    if let Some(image) = descendant(n, "imagedata")
        && let Some(shape) = image.parent_element()
        && matches!(tag(shape), "shape" | "rect" | "image")
        && descendant(n, "blip").is_none()
    {
        let mut info = legacy(shape, image);
        if let Some(parent) = parent
            && parent.place_legacy(shape, &mut info).is_none()
        {
            info.anchor = None;
            info.size = Size::default();
        }
        return info;
    }
    let props = if parent.is_some() {
        child(n, "cNvPr").or_else(|| child(child(n, "nvPicPr")?, "cNvPr"))
    } else {
        descendant(n, "docPr")
    };
    let title = props.and_then(|p| attr(p, "title")).unwrap_or_default();
    let alt = props
        .and_then(|p| attr(p, "descr"))
        .filter(|s| !s.is_empty())
        .unwrap_or(title);
    let extent = descendant(n, "extent");
    let size = Size {
        width: extent.and_then(|e| attr(e, "cx")).and_then(Length::emu),
        height: extent.and_then(|e| attr(e, "cy")).and_then(Length::emu),
    };
    let mut info = picture(alt, title, size, None);
    if let Some(a) = descendant(n, "anchor").and_then(read_anchor) {
        info.wrap = a.preview();
        info.anchor = Some(Box::new(a));
    }
    if !matches!(tag(n), "wgp" | "grpSp")
        && let Some(shape) = descendant(n, "pic")
    {
        let xfrm = descendant(shape, "xfrm");
        let crop = descendant(shape, "srcRect");
        let prop = |key| xfrm.and_then(|node| attr(node, key));
        info.transform = Transform {
            crop: ["t", "r", "b", "l"].map(|key| {
                crop.and_then(|c| attr(c, key))
                    .and_then(percent)
                    .unwrap_or_default()
            }),
            rotation: prop("rot").and_then(|s| s.parse().ok()).unwrap_or_default(),
            flip_h: on(prop("flipH")),
            flip_v: on(prop("flipV")),
        }
        .checked();
    }
    if let Some(parent) = parent {
        parent.place(n, &mut info);
    }
    info
}

fn on(v: Option<&str>) -> bool {
    matches!(v, Some("1" | "true" | "on" | "t"))
}

fn percent(s: &str) -> Option<i32> {
    if let Some(p) = s.strip_suffix('%') {
        let n = p.parse::<f64>().ok()?;
        return n.is_finite().then(|| (n * 1000.).round() as i32);
    }
    s.parse().ok()
}

fn bounded(s: &str) -> Option<i32> {
    s.parse::<i32>()
        .ok()
        .filter(|v| v.unsigned_abs() <= MAX_DISTANCE as u32)
}

fn drawing_axis(n: Node<'_, '_>, horizontal: bool) -> Option<(Axis, Option<i32>)> {
    if on(attr(n, "simplePos")) {
        let p = child(n, "simplePos")?;
        let v = attr(p, if horizontal { "x" } else { "y" }).and_then(bounded)?;
        return Some((Axis::new(horizontal, "page", None, Some(v))?, None));
    }
    // Word writes each percentage in its own Choice, with a positional
    // fallback for older readers. Do not scan into a group's child drawings.
    let (key, pct) = if horizontal {
        ("positionH", "pctPosHOffset")
    } else {
        ("positionV", "pctPosVOffset")
    };
    let mut preferred = child(n, key);
    let mut backup = None;
    if preferred.is_none() {
        for wrapper in children(n).filter(|v| tag(*v) == "AlternateContent") {
            let choice = children(wrapper)
                .filter(|v| tag(*v) == "Choice")
                .find_map(|c| child(c, key));
            let fallback = child(wrapper, "Fallback").and_then(|f| child(f, key));
            if choice.is_some() || fallback.is_some() {
                preferred = choice;
                backup = fallback;
                break;
            }
        }
    }
    let fixed = |p| {
        Axis::new(
            horizontal,
            attr(p, "relativeFrom")?,
            child(p, "align").and_then(|v| v.text()),
            child(p, "posOffset").and_then(|v| bounded(v.text()?.trim())),
        )
    };
    let fallback = backup.and_then(fixed);
    let Some(p) = preferred else {
        return Some((fallback?, None));
    };
    if let Some(value) = child(p, pct).and_then(|c| percent(c.text()?.trim()))
        && let Some(from) = attr(p, "relativeFrom")
        && let Some(axis) = Axis::new(
            horizontal,
            from,
            None,
            Some(
                fallback
                    .filter(|a| a.from == from)
                    .map_or(0, |a| a.offset()),
            ),
        )
        && let Some(offset) = Relative::offset(axis, value)
    {
        return Some((axis, Some(offset)));
    }
    Some((fixed(p).or(fallback)?, None))
}

fn read_anchor(n: Node<'_, '_>) -> Option<Anchor> {
    let (x, px) = drawing_axis(n, true)?;
    let (y, py) = drawing_axis(n, false)?;
    let (wrap, flow) = children(n).find_map(|c| {
        Some((
            c,
            match tag(c) {
                "wrapTight" => Flow::Tight,
                "wrapThrough" => Flow::Through,
                "wrapTopAndBottom" => Flow::TopBottom,
                "wrapSquare" => Flow::Square,
                "wrapNone" => Flow::None,
                _ => return None,
            },
        ))
    })?;
    let mut a = Anchor::new(x, y, flow);
    let size = |horizontal, key, dimension| {
        let parent = child(n, key)?;
        Extent::new(
            horizontal,
            attr(parent, "relativeFrom")?,
            percent(child(parent, dimension)?.text()?.trim())?,
        )
    };
    a.relative = Relative {
        position: [px, py],
        size: [
            size(true, "sizeRelH", "pctWidth"),
            size(false, "sizeRelV", "pctHeight"),
        ],
        unlocked: child(n, "cNvGraphicFramePr")
            .and_then(|v| child(v, "graphicFrameLocks"))
            .is_some_and(|v| !on(attr(v, "noChangeAspect"))),
    };
    a.side = Anchor::wrap_side(attr(wrap, "wrapText").unwrap_or_default());
    a.margins = ["distT", "distR", "distB", "distL"].map(|key| {
        attr(wrap, key)
            .or_else(|| attr(n, key))
            .and_then(bounded)
            .unwrap_or_default()
            .max(0)
    });
    if let Some(ext) = child(n, "effectExtent") {
        a.effect =
            ["t", "r", "b", "l"].map(|key| attr(ext, key).and_then(bounded).unwrap_or_default());
    }
    a.layer = attr(n, "relativeHeight")
        .and_then(|s| s.parse().ok())
        .unwrap_or_default();
    a.behind = on(attr(n, "behindDoc"));
    a.in_cell = attr(n, "layoutInCell").is_none() || on(attr(n, "layoutInCell"));
    a.overlap = on(attr(n, "allowOverlap"));
    a.locked = on(attr(n, "locked"));
    if flow.contour()
        && let Some(p) = child(wrap, "wrapPolygon")
    {
        a.edited = on(attr(p, "edited"));
        a.polygon = Anchor::polygon(
            children(p)
                .filter(|c| matches!(tag(*c), "start" | "lineTo"))
                .map(|v| Some((attr(v, "x")?.parse().ok()?, attr(v, "y")?.parse().ok()?))),
        );
    }
    Some(a)
}

fn picture(alt: &str, title: &str, size: Size, wrap: Option<Wrap>) -> Picture {
    Picture {
        alt: alt.to_owned(),
        title: if title == alt {
            String::new()
        } else {
            title.to_owned()
        },
        size,
        wrap,
        ..Picture::default()
    }
}

fn vml_number(raw: &str) -> Option<f64> {
    // Word also uses signed 16.16 fixed point (e.g. 32768f = 1/2).
    let (number, unit) = raw.strip_suffix('f').map_or((raw, 1.), |v| (v, 65536.));
    let n = number.parse::<f64>().ok()?;
    n.is_finite().then_some(n / unit)
}

fn property<'a>(shape: Node<'a, '_>, key: &str) -> Option<&'a str> {
    attr(shape, "style")
        .filter(|s| s.len() <= 8192)?
        .rsplit(';')
        .filter_map(|s| s.split_once(':'))
        .find(|(k, _)| k.trim().eq_ignore_ascii_case(key))
        .map(|(_, v)| v.trim())
}

fn legacy(shape: Node<'_, '_>, image: Node<'_, '_>) -> Picture {
    let get = |key: &str| property(shape, key);
    let size = Size {
        width: get("width").and_then(Length::parse),
        height: get("height").and_then(Length::parse),
    };
    let title = attr(image, "title").unwrap_or_default();
    let alt = attr(shape, "alt")
        .filter(|v| !v.is_empty())
        .unwrap_or(title);
    let mut info = picture(alt, title, size, None);
    let flip = get("flip").unwrap_or_default();
    info.transform = Transform {
        crop: ["croptop", "cropright", "cropbottom", "cropleft"].map(|k| {
            let Some(v) = attr(image, k) else { return 0 };
            if v.ends_with('%') {
                percent(v).unwrap_or_default()
            } else {
                vml_number(v).map_or(0, |n| (n * 100000.).round() as i32)
            }
        }),
        rotation: get("rotation")
            .and_then(vml_number)
            .filter(|v| v.abs() <= 360.)
            .map_or(0, |v| (v * 60000.).round() as i32),
        flip_h: matches!(flip, "x" | "xy" | "x y" | "yx" | "y x"),
        flip_v: matches!(flip, "y" | "xy" | "x y" | "yx" | "y x"),
    };
    info.transform.rotation *= info.transform.handedness();
    info.transform = info.transform.checked();
    let wrap = child(shape, "wrap");
    let prop = |name| wrap.and_then(|n| attr(n, name));
    let flow = match prop("type") {
        Some("tight") => Flow::Tight,
        Some("through") => Flow::Through,
        Some("topAndBottom" | "top-and-bottom") => Flow::TopBottom,
        Some("square") => Flow::Square,
        _ => Flow::None,
    };
    let margins = [
        "mso-wrap-distance-top",
        "mso-wrap-distance-right",
        "mso-wrap-distance-bottom",
        "mso-wrap-distance-left",
    ]
    .map(|key| get(key).and_then(distance).map(|n| n.max(0)));
    let alignment = get("mso-position-horizontal");
    if let Some(side) = alignment
        && !matches!(flow, Flow::None | Flow::TopBottom)
    {
        let gap = margins[if side.eq_ignore_ascii_case("left") {
            1
        } else {
            3
        }];
        info.wrap = Wrap::new(side, gap.map(|v| (v + 317) / 635));
    }
    if !get("position").is_some_and(|s| s.eq_ignore_ascii_case("absolute")) {
        return info;
    }
    let axis = |horizontal| {
        let (align, reference, margin, origin) = if horizontal {
            (
                alignment,
                get("mso-position-horizontal-relative").or_else(|| prop("anchorx")),
                "margin-left",
                "left",
            )
        } else {
            (
                get("mso-position-vertical"),
                get("mso-position-vertical-relative").or_else(|| prop("anchory")),
                "margin-top",
                "top",
            )
        };
        let basis = match reference.unwrap_or("text") {
            "text" if horizontal => "column",
            "text" => "paragraph",
            "char" => "character",
            "left-margin-area" => "leftMargin",
            "right-margin-area" => "rightMargin",
            "top-margin-area" => "topMargin",
            "bottom-margin-area" => "bottomMargin",
            v => v,
        };
        let named = align.filter(|s| !matches!(*s, "absolute" | "relative"));
        let offset = get(margin)
            .or_else(|| get(origin))
            .map_or(Some(0), distance);
        Axis::new(horizontal, basis, named, offset)
    };
    let (Some(x), Some(y)) = (axis(true), axis(false)) else {
        return info;
    };
    let mut a = Anchor::new(x, y, flow);
    a.margins = margins.map(Option::unwrap_or_default);
    a.side = Anchor::wrap_side(prop("side").unwrap_or_default());
    a.in_cell = attr(shape, "allowincell").is_none_or(|v| on(Some(v)));
    a.overlap = attr(shape, "allowoverlap").is_none_or(|v| on(Some(v)));
    a.locked = child(shape, "anchorlock").is_some();
    if let Some(z) = get("z-index").and_then(|s| s.parse::<i32>().ok()) {
        a.behind = z < 0;
        // Word moves VML's background layer below zero. Restore its
        // DrawingML relative height without inverting its stacking order.
        a.layer = if z < 0 {
            (z + 0x1e000000).max(0) as u32
        } else {
            z as u32
        };
    }
    if flow.contour()
        && let Some(raw) = attr(shape, "wrapcoords")
    {
        let mut numbers = raw
            .split(|c: char| c.is_ascii_whitespace() || c == ',')
            .filter(|s| !s.is_empty());
        a.polygon = Anchor::polygon(std::iter::from_fn(|| {
            let x = numbers.next()?;
            let y = numbers.next().unwrap_or_default();
            Some(x.parse().ok().zip(y.parse().ok()))
        }));
    }
    info.wrap = a.preview();
    info.anchor = Some(Box::new(a));
    info
}
