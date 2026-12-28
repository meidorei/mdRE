//! The portable subset of paragraph formatting. Dimensions are twips,
//! relative line spacing is in 240ths of a line. Never store raw CSS.
use super::{Length, Line};
use dom_query::NodeRef;
use std::fmt::Write;

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Hash)]
pub struct Layout {
    pub align: Option<&'static str>,
    pub rtl: bool,
    pub keep_next: bool,
    pub left: i32,
    pub right: i32,
    pub first: i32,
    pub before: i32,
    pub after: i32,
    pub line: i32,
    pub exact: bool,
}

#[derive(Debug, PartialEq)]
pub struct Paragraph {
    pub runs: Line,
    pub layout: Layout,
}

impl From<Line> for Paragraph {
    fn from(runs: Line) -> Self {
        Self {
            runs,
            layout: Layout::default(),
        }
    }
}
impl std::ops::Deref for Paragraph {
    type Target = Line;
    fn deref(&self) -> &Line {
        &self.runs
    }
}

pub fn points(twips: i32) -> String {
    format!("{}pt", f64::from(twips) / 20.)
}

pub fn twips(text: &str) -> Option<i32> {
    let value = text.trim();
    if value == "0" || value == "0pt" || value == "0px" {
        return Some(0);
    }
    if value.ends_with('%') {
        return None;
    }
    let sign = if value.starts_with('-') { -1 } else { 1 };
    let n = Length::parse(value.strip_prefix('-').unwrap_or(value))?.points(432.);
    (n <= 360.).then(|| sign * (n * 20.).round() as i32)
}

impl Layout {
    pub fn set_align(&mut self, raw: &str) {
        self.align = match raw.trim().to_ascii_lowercase().as_str() {
            "left" | "start" => Some("left"),
            "right" | "end" => Some("right"),
            "center" | "centre" => Some("center"),
            "justify" | "both" => Some("justify"),
            _ => self.align,
        };
    }
    pub fn set_line(&mut self, s: &str) {
        let s = s.trim();
        let relative = s.strip_suffix('%').map_or_else(
            || s.parse::<f64>().ok(),
            |p| p.parse::<f64>().ok().map(|n| n / 100.),
        );
        if let Some(multiple) = relative.filter(|v| (0.5..=10.).contains(v)) {
            self.line = (multiple * 240.).round() as i32;
            self.exact = false;
        } else if let Some(height) = twips(s).filter(|&v| v >= 20) {
            self.line = height;
            self.exact = true;
        }
    }
    pub fn is_empty(self) -> bool {
        self == Layout::default()
    }
    pub fn from_html(n: NodeRef<'_>) -> Self {
        let mut layout = Self::default();
        if let Some(a) = n.attr("align") {
            layout.set_align(&a);
        }
        layout.rtl = n.attr("dir").is_some_and(|s| s.eq_ignore_ascii_case("rtl"));
        if let Some(style) = n.attr("style") {
            layout.apply_css(&style);
        }
        layout
    }
    pub fn apply_css(&mut self, style: &str) {
        for key in style.split(';') {
            let Some((k, val)) = key.split_once(':') else {
                continue;
            };
            let val = val.trim();
            let size = twips(val);
            match k.trim().to_ascii_lowercase().as_str() {
                "text-align" => self.set_align(val),
                "direction" => self.rtl = val == "rtl",
                "margin-left" => self.left = size.unwrap_or(self.left).max(0),
                "margin-right" => self.right = size.unwrap_or(self.right).max(0),
                "text-indent" => self.first = size.unwrap_or(self.first),
                "margin-top" => self.before = size.unwrap_or(self.before).max(0),
                "margin-bottom" => self.after = size.unwrap_or(self.after).max(0),
                "line-height" => self.set_line(val),
                "page-break-after" | "break-after" => {
                    self.keep_next = matches!(val, "avoid" | "avoid-page")
                }
                _ => (),
            }
        }
    }
    pub fn css(self) -> String {
        let mut out = String::new();
        if let Some(a) = self.align {
            write!(out, "text-align: {a};").unwrap();
        }
        for (key, val) in [
            ("margin-left", self.left),
            ("margin-right", self.right),
            ("text-indent", self.first),
            ("margin-top", self.before),
            ("margin-bottom", self.after),
        ] {
            if val != 0 {
                write!(out, "{key}: {};", points(val)).unwrap();
            }
        }
        if self.line > 0 {
            let line = if self.exact {
                points(self.line)
            } else {
                format!("{:.4}", f64::from(self.line) / 240.)
                    .trim_end_matches('0')
                    .trim_end_matches('.')
                    .into()
            };
            write!(out, "line-height: {line};").unwrap();
        }
        if self.keep_next {
            out.push_str("page-break-after: avoid;");
        }
        out
    }
    pub fn attributes(self) -> String {
        let mut attrs = String::new();
        let style = self.css();
        if !style.is_empty() {
            write!(attrs, r#" style="{style}""#).unwrap();
        }
        if self.rtl {
            attrs.push_str(r#" dir="rtl""#);
        }
        attrs
    }
    pub fn html(self, heading: Option<u8>, body: &str) -> String {
        let tag = heading.map_or_else(|| "p".into(), |level| format!("h{}", level.clamp(1, 6)));
        format!("<{tag}{}>{body}</{tag}>", self.attributes())
    }
}
