//! Presentation belongs to an image occurrence. The media bytes are shared.
//! Only numeric lengths with known units may be serialized as CSS or TeX.
use super::anchor::{Anchor, Transform};
use crate::{html, xml::escape};
use dom_query::NodeRef;
use std::fmt::{self, Write};

const PAGE_WIDTH: f64 = 432.;
const PAGE_HEIGHT: f64 = 648.;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Length {
    value: f64,
    unit: &'static str,
}
impl Length {
    pub fn parse(s: &str) -> Option<Self> {
        let s = s.trim();
        if s.len() > 32 {
            return None;
        }
        let k = s
            .bytes()
            .take_while(|c| c.is_ascii_digit() || *c == b'.')
            .count();
        let value = s[..k].parse::<f64>().ok()?;
        let unit = match s[k..].trim().to_ascii_lowercase().as_str() {
            "" | "px" => "px",
            "pt" => "pt",
            "in" => "in",
            "mm" => "mm",
            "cm" => "cm",
            "pc" => "pc",
            "em" => "em",
            "rem" => "rem",
            "%" => "%",
            _ => return None,
        };
        (0.01..=100000.)
            .contains(&value)
            .then_some(Self { value, unit })
    }
    pub fn emu(s: &str) -> Option<Self> {
        let value = s.parse::<u64>().ok()? as f64 / 9525.;
        (0.01..=100000.).contains(&value).then_some(Self {
            value: (value * 100000.).round() / 100000.,
            unit: "px",
        })
    }
    pub(crate) fn points(self, page: f64) -> f64 {
        self.value
            * match self.unit {
                "in" => 72.,
                "cm" => 72. / 2.54,
                "mm" => 72. / 25.4,
                "pt" => 1.,
                "pc" | "em" | "rem" => 12.,
                "%" => page / 100.,
                _ => 0.75,
            }
    }
    pub fn pixels(self) -> u32 {
        (self.points(PAGE_WIDTH) / 0.75).round().clamp(1., 32768.) as u32
    }
    pub fn tex(self, axis: &str) -> String {
        if self.unit == "%" {
            format!("{}\\{}", self.value / 100., axis)
        } else if self.unit == "px" || self.unit == "rem" {
            format!("{}bp", self.points(PAGE_WIDTH))
        } else {
            self.to_string()
        }
    }
    pub fn from_tex(s: &str) -> Option<Self> {
        let s = s.trim();
        for suffix in [
            r"\linewidth",
            r"\textwidth",
            r"\columnwidth",
            r"\textheight",
        ] {
            if let Some(value) = s.strip_suffix(suffix) {
                let number = if value.is_empty() {
                    1.
                } else {
                    value.trim().parse::<f64>().ok()?
                };
                return Self::parse(&format!("{}%", 100. * number));
            }
        }
        if let Some(value) = s.strip_suffix("bp") {
            return Self::parse(&format!("{value}pt"));
        }
        Self::parse(s)
    }
}
impl fmt::Display for Length {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}{}", self.value, self.unit)
    }
}
#[derive(Default, Clone, Copy, Debug, PartialEq)]
pub struct Size {
    pub width: Option<Length>,
    pub height: Option<Length>,
}
impl Size {
    pub fn from_html(n: NodeRef<'_>) -> Self {
        let get = |key| n.attr(key).and_then(|s| Length::parse(&s));
        let mut result = Self {
            width: get("width"),
            height: get("height"),
        };
        if let Some(style) = n.attr("style") {
            for prop in style.split(';') {
                if let Some((key, value)) = prop.split_once(':') {
                    let dest = match key.trim().to_ascii_lowercase().as_str() {
                        "width" => &mut result.width,
                        "height" => &mut result.height,
                        _ => continue,
                    };
                    if value.trim().eq_ignore_ascii_case("auto") {
                        *dest = None;
                    } else if let Some(v) = Length::parse(value) {
                        *dest = Some(v);
                    }
                }
            }
        }
        result
    }
    pub fn within(self, w: u32, h: u32, area: super::page::Area) -> (f64, f64) {
        self.points(w, h, area.width as f64 / 20., area.height as f64 / 20.)
    }
    fn points(self, w: u32, h: u32, width: f64, height: f64) -> (f64, f64) {
        let (w, h) = (f64::from(w), f64::from(h));
        let x = self.width.map(|v| v.points(width));
        let y = self.height.map(|v| v.points(height));
        let (w, h) = match (x, y) {
            (Some(x), Some(y)) => (x, y),
            (Some(x), None) => (x, x * h / w),
            (None, Some(y)) => (y * w / h, y),
            _ => (w * 0.75, h * 0.75),
        };
        let scale = 1f64.min(width / w).min(height / h);
        ((w * scale).max(0.01), (h * scale).max(0.01))
    }
    pub fn natural(self, w: u32, h: u32) -> bool {
        if self
            .width
            .is_some_and(|v| v.points(PAGE_WIDTH) > PAGE_WIDTH)
            || self
                .height
                .is_some_and(|v| v.points(PAGE_HEIGHT) > PAGE_HEIGHT)
        {
            return false;
        }
        let (x, y) = Self::default().points(w, h, PAGE_WIDTH, PAGE_HEIGHT);
        let (cx, cy) = self.points(w, h, PAGE_WIDTH, PAGE_HEIGHT);
        (cx - x).abs() < 0.05 && (cy - y).abs() < 0.05
    }
    fn attrs(self, wrap: Option<Wrap>) -> String {
        let mut out = String::new();
        let mut style = String::new();
        for (key, dim, limit) in [
            ("width", self.width, PAGE_WIDTH),
            ("height", self.height, PAGE_HEIGHT),
        ] {
            if let Some(dim) = dim {
                // MyRE reads integer HTML dimensions. Keep the source unit for
                // layouts that understand CSS and for subsequent conversions.
                let pixels = (dim.points(limit) / 0.75).round().clamp(1., 32768.) as u32;
                write!(out, r#" {key}="{pixels}""#).unwrap();
                if dim.unit != "px" || dim.value != f64::from(pixels) {
                    write!(style, "{key}: {dim};").unwrap();
                }
            }
        }
        if let Some(wrap) = wrap {
            style.push_str(&wrap.css());
        }
        if !style.is_empty() {
            write!(out, r#" style="{style}""#).unwrap();
        }
        out
    }
}
/// A simple left/right wrap. This is also the preview of an aligned anchor.
#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
pub struct Wrap {
    pub left: bool,
    pub gap: i32,
}

impl Wrap {
    pub fn css(self) -> String {
        format!(
            "float: {};margin-{}: {};",
            self.side(),
            self.opposite(),
            super::points(self.gap)
        )
    }
    pub fn new(side: &str, gap: Option<i32>) -> Option<Self> {
        let left = if side.eq_ignore_ascii_case("left") {
            true
        } else if side.eq_ignore_ascii_case("right") {
            false
        } else {
            return None;
        };
        Some(Self {
            left,
            gap: gap.filter(|v| (0..=2880).contains(v)).unwrap_or(180),
        })
    }

    pub fn side(self) -> &'static str {
        if self.left { "left" } else { "right" }
    }

    pub fn opposite(self) -> &'static str {
        if self.left { "right" } else { "left" }
    }

    pub fn distances(self) -> (i32, i32) {
        // DrawingML and Office drawing shape properties use EMUs.
        if self.left {
            (0, self.gap * 635)
        } else {
            (self.gap * 635, 0)
        }
    }

    pub fn from_html(n: NodeRef<'_>) -> Option<Self> {
        let align = n.attr("align");
        let style = n.attr("style").unwrap_or_default();
        let mut side = align.as_deref().unwrap_or_default();
        let (mut left, mut right) = (None, None);
        for prop in style.split(';') {
            let Some((name, value)) = prop.split_once(':') else {
                continue;
            };
            let value = value.trim();
            match name.trim().to_ascii_lowercase().as_str() {
                "float" => side = value,
                "margin-right" => right = super::page::distance(value),
                "margin-left" => left = super::page::distance(value),
                "margin" => {
                    let dims = value.split_whitespace().take(5).collect::<Vec<_>>();
                    if let [one] | [_, one] | [_, one, _] = dims.as_slice() {
                        right = super::page::distance(one);
                        left = right;
                    } else if let [_, r, _, l] = dims.as_slice() {
                        right = super::page::distance(r);
                        left = super::page::distance(l);
                    }
                }
                _ => {}
            }
        }
        Self::new(
            side,
            if side.eq_ignore_ascii_case("left") {
                right
            } else {
                left
            },
        )
    }
}

#[derive(Debug, Default, PartialEq)]
pub struct Picture {
    pub alt: String,
    pub title: String,
    pub size: Size,
    pub wrap: Option<Wrap>,
    pub anchor: Option<Box<Anchor>>,
    pub transform: Transform,
}
impl Picture {
    pub fn from_html(n: NodeRef<'_>) -> Self {
        let anchor = Anchor::from_html(n).map(Box::new);
        Self {
            alt: n.attr("alt").unwrap_or_default().to_string(),
            title: n.attr("title").unwrap_or_default().to_string(),
            size: Size::from_html(n),
            wrap: Wrap::from_html(n).or_else(|| anchor.as_ref()?.preview()),
            anchor,
            transform: Transform::from_html(n),
        }
    }
    pub fn attrs(&self) -> String {
        let mut out = self.size.attrs(self.wrap);
        if let Some(anchor) = &self.anchor {
            anchor.attrs(&mut out);
        }
        self.transform.attrs(&mut out);
        out
    }
    pub fn has_presentation(&self) -> bool {
        self.size != Size::default()
            || !self.title.is_empty()
            || self.wrap.is_some()
            || self.anchor.is_some()
            || self.transform != Transform::default()
    }
    pub fn dimensions(&self, w: u32, h: u32, mut area: super::page::Area) -> (f64, f64) {
        // A page-sized watermark or picture across multiple columns may be
        // larger than the paragraph containing its anchor.
        if let Some(anchor) = &self.anchor
            && (!area.in_cell || !anchor.in_cell)
        {
            if !matches!(anchor.x.from, "column" | "character") {
                area.width = area.page_width;
            }
            if !matches!(anchor.y.from, "paragraph" | "line") {
                area.height = area.page_height;
            }
        }
        self.size.within(w, h, area)
    }
    pub fn wrapping(&self, area: super::page::Area, in_note: bool) -> Option<Wrap> {
        self.wrap.filter(|_| !in_note && !area.in_cell)
    }
    pub fn markup(&self, src: &str) -> String {
        let attr = |s: &str| escape(s).replace('\n', "&#10;").replace('\r', "&#13;");
        if src.is_empty() || !(html::safe_link(src) || src.starts_with("data:image/")) {
            return attr(&self.alt);
        }
        let mut img = format!(r#"<img src="{}" alt="{}""#, attr(src), attr(&self.alt));
        if !self.title.is_empty() {
            write!(img, r#" title="{}""#, attr(&self.title)).unwrap();
        }
        img.push_str(&self.attrs());
        img.push('>');
        img
    }
}
