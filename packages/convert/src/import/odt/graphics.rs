//! Read the positioning style separately from the frame. Multiple image
//! occurrences can share that style, with different offsets and rotations.
use super::{Node, Picture, attr, child};
mod group;
use crate::model::anchor::{self, Anchor, Axis, Flow, MAX_DISTANCE, Position, Transform, distance};
use crate::model::{TextBox, typeface::Rgb};

#[derive(Default)]
pub(super) struct Style {
    anchor: Option<Anchor>,
    transform: Transform,
    pub(super) clip: Option<[f64; 4]>,
    padding: [i32; 4],
    fill: Option<Rgb>,
    border: Option<(i32, Rgb)>,
}

fn four(value: &str) -> Option<[f64; 4]> {
    let mut it = value
        .split(|c: char| c.is_whitespace() || c == ',')
        .filter(|v| !v.is_empty());
    let mut out = [0.; 4];
    for n in &mut out {
        *n = anchor::emu(it.next()?)?;
    }
    it.next().is_none().then_some(out)
}

pub(super) fn table_position(n: Node<'_, '_>) -> Option<crate::model::TablePosition> {
    use crate::model::TablePosition;
    let extra = |key| n.attribute(("urn:mdre:document:1.0", key));
    let x = Axis::read(true, extra("anchor-x")?)?;
    let y = Axis::read(false, extra("anchor-y")?)?;
    let margins = extra("wrap-distance")
        .and_then(four)
        .unwrap_or_default()
        .map(|n| n.round().max(0.) as i32);
    let width = attr(n, "width")
        .and_then(distance)
        .map(|v| TablePosition::twips(v) as usize);
    TablePosition::new(x, y, margins, extra("allow-overlap") == Some("true"), width)
}

fn axis(g: Node<'_, '_>, h: bool) -> Option<Axis> {
    let relative = if h {
        attr(g, "horizontal-ref").unwrap_or(match attr(g, "horizontal-rel") {
            Some("page") => "page",
            Some("page-content") => "margin",
            Some("page-start-margin") => "leftMargin",
            Some("page-end-margin") => "rightMargin",
            Some("char") => "character",
            _ => "column",
        })
    } else {
        attr(g, "vertical-ref").unwrap_or(match attr(g, "vertical-rel") {
            Some("page") => "page",
            Some("page-content") => "margin",
            Some("line" | "char" | "baseline" | "text") => "line",
            _ => "paragraph",
        })
    };
    let pos = if h {
        attr(g, "horizontal-pos")
    } else {
        attr(g, "vertical-align").or_else(|| attr(g, "vertical-pos"))
    };
    let align = match pos {
        Some("middle") => Some("center"),
        Some("from-left" | "from-inside" | "from-top" | "below" | "") => None,
        v => v,
    };
    Axis::new(h, relative, align, Some(0))
}

fn positioning(g: Node<'_, '_>) -> Option<Anchor> {
    let wrap = attr(g, "wrap")?;
    let flow = match wrap {
        "run-through" => Flow::None,
        "none" => Flow::TopBottom,
        "left" | "right" | "biggest" | "parallel" | "dynamic" => {
            match (attr(g, "wrap-contour"), attr(g, "wrap-contour-mode")) {
                (Some("true"), Some("full")) => Flow::Through,
                (Some("true"), _) => Flow::Tight,
                _ => Flow::Square,
            }
        }
        _ => return None,
    };
    let mut a = Anchor::new(axis(g, true)?, axis(g, false)?, flow);
    a.relative = anchor::relative::Relative::read(
        |key| {
            g.attribute(("urn:mdre:document:1.0", key))
                .filter(|v| v.len() <= 64)
                .map(str::to_owned)
        },
        [a.x, a.y],
    );
    a.side = match wrap {
        "biggest" | "dynamic" => "largest",
        text => Anchor::wrap_side(text),
    };
    a.behind = attr(g, "run-through") == Some("background");
    a.locked = attr(g, "anchor-lock") == Some("true");
    a.overlap = attr(g, "allow-overlap") != Some("false");
    a.in_cell = attr(g, "flow-with-text") != Some("false");
    a.effect = attr(g, "effect-extent")
        .and_then(four)
        .unwrap_or_default()
        .map(|v| v.round() as i32);
    let default = attr(g, "margin").and_then(distance);
    a.margins = ["margin-top", "margin-right", "margin-bottom", "margin-left"].map(|name| {
        attr(g, name)
            .and_then(distance)
            .or(default)
            .unwrap_or_else(|| {
                if matches!(name, "margin-left" | "margin-right") {
                    9 * anchor::PER_PT
                } else {
                    0
                }
            })
            .max(0)
    });
    Some(a)
}

// Accept only the non-executable translation/rotation sequence. Transform
// the centre in document order to recover DrawingML's unrotated origin.
fn rotation(input: &str, info: &Picture) -> Option<(i32, i32, i32)> {
    if input.len() > 1024 {
        return None;
    }
    let width = info.size.width?.points(432.) * 6350.;
    let height = info.size.height?.points(648.) * 6350.;
    let (mut x, mut y, mut angle) = (width, height, 0.);
    let mut s = input.trim();
    while !s.is_empty() {
        let (op, rest) = s.split_once('(')?;
        let (args, rest) = rest.split_once(')')?;
        let mut it = args
            .split(|c: char| c.is_whitespace() || c == ',')
            .filter(|v| !v.is_empty());
        match op.trim() {
            "translate" => {
                x += f64::from(distance(it.next()?)?);
                if let Some(v) = it.next() {
                    y += f64::from(distance(v)?);
                }
            }
            "rotate" => {
                let value = it.next()?;
                let a = if let Some(v) = value.strip_suffix("deg") {
                    v.parse::<f64>().ok()?.to_radians()
                } else {
                    value.parse::<f64>().ok()?
                };
                if !a.is_finite() || a.abs() > std::f64::consts::TAU {
                    return None;
                }
                let (sin, cos) = a.sin_cos();
                (x, y) = (x * cos + y * sin, -x * sin + y * cos);
                angle -= a;
            }
            _ => return None,
        }
        if it.next().is_some() {
            return None;
        }
        s = rest.trim();
    }
    let (u, v) = (x - width, y - height);
    if u.abs().max(v.abs()) > f64::from(MAX_DISTANCE) {
        return None;
    }
    Some((
        u.round() as i32,
        v.round() as i32,
        (angle.to_degrees().rem_euclid(360.) * 60000.).round() as i32,
    ))
}

fn polygon(node: Node<'_, '_>) -> Option<Vec<(i32, i32)>> {
    let mut view = attr(node, "viewBox")
        .unwrap_or("0 0 21600 21600")
        .split_whitespace();
    let mut dims = [0.; 4];
    for value in &mut dims {
        *value = view.next()?.parse::<f64>().ok()?;
    }
    let [x, y, w, h] = dims;
    if !dims.iter().all(|v| v.is_finite()) || w <= 0. || h <= 0. {
        return None;
    }
    let values = attr(node, "points")?.split_whitespace().map(|pair| {
        let (u, v) = pair.split_once(',')?;
        let u = (u.parse::<f64>().ok()? - x) * 21600. / w;
        let v = (v.parse::<f64>().ok()? - y) * 21600. / h;
        (u.is_finite() && v.is_finite()).then_some((u.round() as i32, v.round() as i32))
    });
    Some(Anchor::polygon(values))
}

impl Style {
    pub(super) fn read(g: Node<'_, '_>) -> Self {
        let mut transform = Transform::default();
        for dir in attr(g, "mirror").unwrap_or_default().split_whitespace() {
            if dir == "horizontal" {
                transform.flip_h = true
            }
            if dir == "vertical" {
                transform.flip_v = true
            }
        }
        let clip = attr(g, "clip").and_then(|s| four(s.strip_prefix("rect(")?.strip_suffix(')')?));
        let padding = [
            "padding-top",
            "padding-right",
            "padding-bottom",
            "padding-left",
        ]
        .map(|k| {
            attr(g, k)
                .or_else(|| attr(g, "padding"))
                .and_then(distance)
                .unwrap_or_default()
        });
        let border = match attr(g, "stroke") {
            Some("none") => None,
            Some("solid") => attr(g, "stroke-width")
                .and_then(distance)
                .zip(attr(g, "stroke-color").and_then(Rgb::hex)),
            _ => attr(g, "border").and_then(|raw| {
                let mut it = raw.split_whitespace();
                let width = distance(it.next()?)?;
                if it.next()? != "solid" {
                    return None;
                }
                Some((width, Rgb::hex(it.next()?)?))
            }),
        };
        Self {
            transform,
            clip,
            anchor: positioning(g),
            padding,
            fill: match attr(g, "fill") {
                Some("none") => None,
                Some("solid") => attr(g, "fill-color").and_then(Rgb::hex),
                _ => attr(g, "background-color").and_then(Rgb::hex),
            },
            border,
        }
    }
    pub(super) fn textbox(&self, n: Node<'_, '_>, parent: Option<&Anchor>) -> Option<TextBox> {
        let mut info = Picture {
            size: crate::model::Size {
                width: attr(n, "width").and_then(crate::model::Length::parse),
                height: attr(n, "height").and_then(crate::model::Length::parse),
            },
            alt: child(n, "desc")
                .and_then(|n| n.text())
                .or_else(|| attr(n, "name"))
                .unwrap_or_default()
                .to_owned(),
            ..Picture::default()
        };
        self.apply(n, &mut info, parent);
        let mut frame = TextBox::from_picture(info)?;
        frame.border = self.border;
        frame.fill = self.fill;
        frame.padding = self.padding;
        frame.checked()
    }
    pub(super) fn apply(&self, n: Node<'_, '_>, info: &mut Picture, parent: Option<&Anchor>) {
        let mut tr = self.transform;
        let mut x = attr(n, "x").and_then(distance).unwrap_or(0);
        let mut y = attr(n, "y").and_then(distance).unwrap_or(0);
        if let Some(v) = attr(n, "transform").and_then(|s| rotation(s, info)) {
            (x, y, tr.rotation) = v;
        }
        info.transform = tr.checked();
        if parent.is_none()
            && !matches!(
                attr(n, "anchor-type"),
                Some("paragraph" | "char" | "page" | "frame")
            )
        {
            return;
        }
        let Some(mut a) = parent.map(group::member).or_else(|| self.anchor.clone()) else {
            return;
        };
        if matches!(a.x.position, Position::Offset(_)) {
            a.x.position = Position::Offset(x);
        }
        if matches!(a.y.position, Position::Offset(_)) {
            a.y.position = Position::Offset(y);
        }
        if a.flow.contour()
            && let Some(p) = child(n, "contour-polygon")
        {
            a.polygon = polygon(p).unwrap_or_default();
            a.edited = attr(p, "recreate-on-edit") != Some("true");
        }
        a.layer = attr(n, "z-index")
            .and_then(|s| s.parse().ok())
            .unwrap_or(a.layer);
        info.wrap = a.preview();
        info.anchor = Some(Box::new(a));
    }
}
