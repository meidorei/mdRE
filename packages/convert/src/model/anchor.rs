//! Floating images are document metadata, not screen coordinates. Retain a
//! typed anchor, with a simple CSS float only for true left/right alignment.
//! Distances are EMUs (12700 per point), crop in thousandths of a percent.
pub mod relative;
use super::Wrap;
use dom_query::NodeRef;
use relative::Relative;
use std::fmt::Write;

pub const PER_PT: i32 = 12700;
pub const MAX_DISTANCE: i32 = 1584 * PER_PT;
pub const MAX_POLYGON: usize = 1024;
pub const RECTANGLE: &[(i32, i32)] = &[(0, 0), (0, 21600), (21600, 21600), (21600, 0), (0, 0)];

pub fn points(value: i32) -> String {
    let n = format!("{:.6}", f64::from(value) / f64::from(PER_PT));
    format!("{}pt", n.trim_end_matches('0').trim_end_matches('.'))
}

pub fn distance(raw: &str) -> Option<i32> {
    emu(raw).map(|v| v.round() as i32)
}
pub fn emu(raw: &str) -> Option<f64> {
    let s = raw.trim();
    if s.len() > 40 {
        return None;
    }
    let (units, scale) = ["pt", "px", "in", "mm", "cm", "pc"]
        .into_iter()
        .zip([12700., 9525., 914400., 36000., 360000., 152400.])
        .find_map(|(unit, scale)| s.strip_suffix(unit).map(|value| (value, scale)))
        .unwrap_or((s, 0.));
    let n = units.trim().parse::<f64>().ok()?;
    if scale == 0. && n != 0. {
        return None;
    }
    let emu = n * scale;
    (emu.abs() <= f64::from(MAX_DISTANCE)).then_some(emu)
}

fn keyword(text: &str, choices: &[&'static str]) -> Option<&'static str> {
    choices
        .iter()
        .find(|s| s.eq_ignore_ascii_case(text.trim()))
        .copied()
}

#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
pub enum Position {
    Offset(i32),
    Align(&'static str),
}
#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
pub struct Axis {
    pub from: &'static str,
    pub position: Position,
}

impl Axis {
    pub fn new(
        horizontal: bool,
        reference: &str,
        align: Option<&str>,
        offset: Option<i32>,
    ) -> Option<Self> {
        let (bases, alignment): (&[_], &[_]) = if horizontal {
            (
                &[
                    "page",
                    "margin",
                    "column",
                    "character",
                    "leftMargin",
                    "rightMargin",
                    "insideMargin",
                    "outsideMargin",
                ],
                &["left", "right", "center", "inside", "outside"],
            )
        } else {
            (
                &[
                    "page",
                    "margin",
                    "paragraph",
                    "line",
                    "topMargin",
                    "bottomMargin",
                    "insideMargin",
                    "outsideMargin",
                ],
                &["top", "bottom", "center", "inside", "outside"],
            )
        };
        let from = keyword(reference, bases)?;
        let position = if let Some(name) = align {
            Position::Align(keyword(name, alignment)?)
        } else {
            Position::Offset(offset.filter(|n| n.unsigned_abs() <= MAX_DISTANCE as u32)?)
        };
        Some(Self { from, position })
    }

    pub fn read(horizontal: bool, text: &str) -> Option<Self> {
        let (from, v) = text.split_once(' ')?;
        let offset = distance(v);
        Self::new(horizontal, from, offset.is_none().then_some(v), offset)
    }

    pub fn value(self) -> String {
        let val = match self.position {
            Position::Align(v) => v.to_owned(),
            Position::Offset(n) => points(n),
        };
        format!("{} {val}", self.from)
    }

    pub fn offset(self) -> i32 {
        match self.position {
            Position::Offset(v) => v,
            _ => 0,
        }
    }
}

#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
pub enum Flow {
    Square,
    Tight,
    Through,
    TopBottom,
    None,
}
impl Flow {
    fn name(self) -> &'static str {
        match self {
            Self::Square => "square",
            Self::Tight => "tight",
            Self::Through => "through",
            Self::TopBottom => "top-bottom",
            Self::None => "none",
        }
    }
    pub fn contour(self) -> bool {
        matches!(self, Self::Tight | Self::Through)
    }
}

#[derive(Clone, Debug, Eq, Hash, PartialEq)]
pub struct Anchor {
    pub x: Axis,
    pub y: Axis,
    pub flow: Flow,
    pub relative: Relative,
    pub side: &'static str,
    /// top, right, bottom, left
    pub margins: [i32; 4],
    pub effect: [i32; 4],
    pub layer: u32,
    pub behind: bool,
    pub locked: bool,
    pub in_cell: bool,
    pub overlap: bool,
    pub polygon: Vec<(i32, i32)>,
    pub edited: bool,
}

impl Anchor {
    pub fn new(x: Axis, y: Axis, flow: Flow) -> Self {
        Self {
            x,
            y,
            flow,
            relative: Relative::default(),
            side: "bothSides",
            margins: [0; 4],
            effect: [0; 4],
            layer: 0,
            behind: false,
            locked: false,
            in_cell: true,
            overlap: false,
            polygon: vec![],
            edited: false,
        }
    }
    pub fn simple(wrap: Wrap) -> Self {
        let (l, r) = wrap.distances();
        let mut a = Self::new(
            Axis {
                from: "column",
                position: Position::Align(wrap.side()),
            },
            Axis {
                from: "paragraph",
                position: Position::Offset(0),
            },
            Flow::Square,
        );
        a.margins = [0, r, 0, l];
        a
    }
    pub fn wrap_side(text: &str) -> &'static str {
        keyword(text, &["bothSides", "left", "right", "largest"]).unwrap_or("bothSides")
    }

    pub fn preview(&self) -> Option<Wrap> {
        if matches!(self.flow, Flow::None | Flow::TopBottom) {
            return None;
        }
        let Position::Align(side) = self.x.position else {
            return None;
        };
        let gap = self.margins[if side == "left" { 1 } else { 3 }];
        Wrap::new(side, Some((gap + 317) / 635))
    }

    pub fn geometry(&self) -> &[(i32, i32)] {
        if self.polygon.len() < 3 {
            RECTANGLE
        } else {
            &self.polygon
        }
    }

    pub fn polygon(points: impl Iterator<Item = Option<(i32, i32)>>) -> Vec<(i32, i32)> {
        let mut out = Vec::new();
        for pair in points {
            let Some((x, y)) = pair else {
                return Vec::new();
            };
            if out.len() >= MAX_POLYGON || x.unsigned_abs() > 216000 || y.unsigned_abs() > 216000 {
                return Vec::new();
            }
            out.push((x, y));
        }
        if out.len() < 3 {
            return Vec::new();
        }
        if out.first() != out.last() {
            if out.len() >= MAX_POLYGON {
                return Vec::new();
            }
            out.push(out[0]);
        }
        out
    }

    pub fn attrs(&self, out: &mut String) {
        let x = self.x.value();
        let y = self.y.value();
        write!(
            out,
            r#" data-anchor-x="{x}" data-anchor-y="{y}" data-wrap="{}""#,
            self.flow.name()
        )
        .unwrap();
        self.relative.attrs(out, "data-");
        if self.side != "bothSides" {
            write!(out, r#" data-wrap-side="{}""#, self.side).unwrap();
        }
        for (key, values) in [
            ("wrap-distance", self.margins),
            ("effect-extent", self.effect),
        ] {
            if values != [0; 4] {
                write!(out, r#" data-{key}="{}""#, values.map(points).join(" ")).unwrap();
            }
        }
        if self.layer != 0 {
            write!(out, r#" data-layer="{}""#, self.layer).unwrap();
        }
        for (key, flag) in [
            ("behind", self.behind),
            ("anchor-lock", self.locked),
            ("allow-overlap", self.overlap),
            ("outside-cell", !self.in_cell),
            ("wrap-edited", self.edited),
        ] {
            if flag {
                write!(out, r#" data-{key}="true""#).unwrap();
            }
        }
        if !self.polygon.is_empty() {
            out.push_str(" data-wrap-polygon=\"");
            for (i, (x, y)) in self.polygon.iter().enumerate() {
                if i > 0 {
                    out.push(' ')
                }
                write!(out, "{x},{y}").unwrap();
            }
            out.push('"');
        }
    }

    pub fn from_html(n: NodeRef<'_>) -> Option<Self> {
        let x = Axis::read(true, &n.attr("data-anchor-x")?)?;
        let y = Axis::read(false, &n.attr("data-anchor-y")?)?;
        let flow = match &*n.attr("data-wrap")? {
            "square" => Flow::Square,
            "tight" => Flow::Tight,
            "through" => Flow::Through,
            "top-bottom" => Flow::TopBottom,
            "none" => Flow::None,
            _ => return None,
        };
        let mut a = Self::new(x, y, flow);
        let on = |key| matches!(n.attr(key).as_deref(), Some("true" | "1"));
        a.relative = Relative::read(
            |key| {
                n.attr(&format!("data-{key}"))
                    .filter(|s| s.len() <= 64)
                    .map(|v| v.to_string())
            },
            [x, y],
        );
        a.behind = on("data-behind");
        a.locked = on("data-anchor-lock");
        a.overlap = on("data-allow-overlap");
        a.in_cell = !on("data-outside-cell");
        a.layer = n
            .attr("data-layer")
            .and_then(|s| s.parse().ok())
            .unwrap_or_default();
        if let Some(v) = n.attr("data-wrap-side") {
            a.side = Self::wrap_side(&v);
        }
        let four = |key| {
            n.attr(key)
                .and_then(|s| quad(&s, distance))
                .unwrap_or_default()
        };
        a.margins = four("data-wrap-distance").map(|n| n.max(0));
        a.effect = four("data-effect-extent");
        if flow.contour()
            && let Some(v) = n
                .attr("data-wrap-polygon")
                .filter(|s| s.len() <= MAX_POLYGON * 18)
        {
            a.polygon = Self::polygon(v.split_whitespace().map(|pair| {
                let (x, y) = pair.split_once(',')?;
                Some((x.parse().ok()?, y.parse().ok()?))
            }));
            a.edited = on("data-wrap-edited");
        }
        Some(a)
    }
}

fn quad(s: &str, parse: impl Fn(&str) -> Option<i32>) -> Option<[i32; 4]> {
    let mut it = s.split_whitespace();
    let mut values = [0; 4];
    for n in &mut values {
        *n = parse(it.next()?)?;
    }
    it.next().is_none().then_some(values)
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub struct Transform {
    pub crop: [i32; 4],
    pub rotation: i32,
    pub flip_h: bool,
    pub flip_v: bool,
}
impl Transform {
    // DrawingML reflects before rotation, VML and RTF reflect afterwards.
    // A single reflection reverses orientation, two preserve it.
    pub fn handedness(self) -> i32 {
        if self.flip_h ^ self.flip_v { -1 } else { 1 }
    }

    pub fn checked(mut self) -> Self {
        self.rotation = self.rotation.rem_euclid(360 * 60000);
        let [t, r, b, l] = self.crop;
        if self.crop.iter().any(|v| v.unsigned_abs() > 100000) || l + r >= 100000 || t + b >= 100000
        {
            self.crop = [0; 4];
        }
        self
    }
    pub fn from_html(n: NodeRef<'_>) -> Self {
        Self {
            crop: n
                .attr("data-crop")
                .and_then(|s| quad(&s, |v| v.parse().ok()))
                .unwrap_or_default(),
            rotation: n
                .attr("data-rotation")
                .and_then(|s| s.parse::<f64>().ok())
                .filter(|v| v.is_finite() && v.abs() <= 360.)
                .map(|v| (v * 60000.).round() as i32)
                .unwrap_or_default(),
            flip_h: matches!(n.attr("data-flip").as_deref(), Some("x" | "xy")),
            flip_v: matches!(n.attr("data-flip").as_deref(), Some("y" | "xy")),
        }
        .checked()
    }
    pub fn attrs(self, out: &mut String) {
        if self.crop != [0; 4] {
            let [t, r, b, l] = self.crop;
            write!(out, r#" data-crop="{t} {r} {b} {l}""#).unwrap();
        }
        if self.rotation != 0 {
            let degrees = format!("{:.6}", f64::from(self.rotation) / 60000.);
            write!(
                out,
                r#" data-rotation="{}""#,
                degrees.trim_end_matches('0').trim_end_matches('.')
            )
            .unwrap();
        }
        let flip = match (self.flip_h, self.flip_v) {
            (true, true) => "xy",
            (true, false) => "x",
            (false, true) => "y",
            _ => return,
        };
        write!(out, r#" data-flip="{flip}""#).unwrap();
    }
}
