//! Portable character attributes. Keep the script-specific fonts separately:
//! Word can change the CJK face without affecting Latin or complex scripts.
//! Never copy unparsed CSS, arbitrary font data or Office attributes.
use crate::xml::escape;
use dom_query::NodeRef;
use std::fmt::{self, Write};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct Rgb(pub u32);

impl Rgb {
    pub fn hex(value: &str) -> Option<Self> {
        let value = value.trim().strip_prefix('#').unwrap_or(value.trim());
        (value.len() == 6 && value.as_bytes().iter().all(u8::is_ascii_hexdigit))
            .then(|| Self(u32::from_str_radix(value, 16).unwrap()))
    }

    fn css(value: &str) -> Option<Self> {
        if value.len() > 96 {
            return None;
        }
        if let Some(params) = value.strip_prefix("rgb(").and_then(|s| s.strip_suffix(')')) {
            let mut it = params.split(',');
            let mut n = 0u32;
            for _ in 0..3 {
                n = 256 * n + u32::from(it.next()?.trim().parse::<u8>().ok()?);
            }
            return it.next().is_none().then_some(Self(n));
        }
        let Some(short) = value.strip_prefix('#') else {
            return Some(Self(match value.to_ascii_lowercase().as_str() {
                "red" => 0xff0000,
                "blue" => 0x0000ff,
                "green" => 0x008000,
                "lime" => 0x00ff00,
                "black" => 0,
                "white" => 0xffffff,
                "gray" | "grey" => 0x808080,
                "yellow" => 0xffff00,
                "purple" => 0x800080,
                "aqua" | "cyan" => 0x00ffff,
                "magenta" | "fuchsia" => 0xff00ff,
                "navy" => 0x000080,
                "teal" => 0x008080,
                "maroon" => 0x800000,
                "orange" => 0xffa500,
                "silver" => 0xc0c0c0,
                "olive" => 0x808000,
                _ => return None,
            }));
        };
        if short.len() == 3 && short.bytes().all(|c| c.is_ascii_hexdigit()) {
            let mut it = short.chars();
            let (r, g, b) = (it.next()?, it.next()?, it.next()?);
            Self::hex(&format!("{r}{r}{g}{g}{b}{b}"))
        } else {
            Self::hex(value)
        }
    }
}

impl fmt::Display for Rgb {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{:06X}", self.0)
    }
}

const HIGHLIGHTS: &[(&str, u32)] = &[
    ("black", 0x000000),
    ("blue", 0x0000ff),
    ("cyan", 0x00ffff),
    ("green", 0x00ff00),
    ("magenta", 0xff00ff),
    ("red", 0xff0000),
    ("yellow", 0xffff00),
    ("white", 0xffffff),
    ("darkBlue", 0x000080),
    ("darkCyan", 0x008080),
    ("darkGreen", 0x008000),
    ("darkMagenta", 0x800080),
    ("darkRed", 0x800000),
    ("darkYellow", 0x808000),
    ("darkGray", 0x808080),
    ("lightGray", 0xc0c0c0),
];

pub fn highlight(name: &str) -> Option<&'static str> {
    HIGHLIGHTS.iter().find(|v| v.0 == name).map(|v| v.0)
}

pub fn font_name(s: &str) -> Option<String> {
    let name = s.trim().trim_matches(['\'', '"']).trim();
    // Keep names representable as both quoted CSS families and RTF
    // font table entries. Never interpret a URL or a control word.
    (!name.is_empty()
        && name.len() <= 256
        && name.encode_utf16().count() <= 64
        && name
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, ' ' | '.' | '-' | '_' | '@' | '+')))
    .then(|| name.to_owned())
}

pub fn half_points(value: &str) -> Option<u16> {
    let n = value.parse::<u16>().ok()?;
    (2..=1638).contains(&n).then_some(n)
}

pub fn css_size(value: &str) -> Option<u16> {
    let points = if let Some(s) = value.strip_suffix("pt") {
        s.trim().parse::<f64>().ok()?
    } else {
        value.strip_suffix("px")?.trim().parse::<f64>().ok()? * 0.75
    };
    (1.0..=819.0)
        .contains(&points)
        .then(|| (points * 2.).round() as u16)
}

#[derive(Default, Clone, Debug, Eq, PartialEq, Hash)]
pub struct Typeface {
    /// ascii, hAnsi, eastAsia, cs, in that order.
    pub fonts: [Option<String>; 4],
    /// Sizes in half points.
    pub size: Option<u16>,
    pub complex_size: Option<u16>,
    pub color: Option<Rgb>,
    pub auto: bool,
    pub highlight: Option<&'static str>,
    pub fill: Option<Rgb>,
}

impl Typeface {
    pub fn is_empty(&self) -> bool {
        self == &Self::default()
    }

    pub fn inherit(&mut self, parent: &Self) {
        for (mine, base) in self.fonts.iter_mut().zip(&parent.fonts) {
            if mine.is_none() {
                mine.clone_from(base);
            }
        }
        if !self.auto && self.color.is_none() {
            self.color = parent.color;
            self.auto = parent.auto;
        }
        self.size = self.size.or(parent.size);
        self.complex_size = self.complex_size.or(parent.complex_size);
        self.highlight = self.highlight.or(parent.highlight);
        self.fill = self.fill.or(parent.fill);
    }

    pub fn family(&self) -> Option<&str> {
        self.fonts.iter().flatten().next().map(String::as_str)
    }

    pub fn background(&self) -> Option<Rgb> {
        HIGHLIGHTS
            .iter()
            .find(|x| Some(x.0) == self.highlight)
            .map(|x| Rgb(x.1))
            .or(self.fill)
    }

    pub(crate) fn css(&self) -> String {
        let mut css = String::new();
        if let Some(font) = self.family() {
            write!(css, "font-family: '{font}';").unwrap();
        }
        if let Some(size) = self.size {
            write!(css, "font-size: {}pt;", f64::from(size) / 2.).unwrap();
        }
        if let Some(color) = self.color {
            write!(css, "color: #{color};").unwrap();
        } else if self.auto {
            css.push_str("color: initial;");
        }
        if let Some(color) = self.background() {
            write!(css, "background-color: #{color};").unwrap();
        }
        css
    }

    pub fn attrs(&self, before: bool) -> String {
        if self.is_empty() {
            return String::new();
        }
        let mut out = String::new();
        let prefix = if before { "data-before-" } else { "data-" };
        let css = self.css();
        if !css.is_empty() {
            let name = if before { "data-before-style" } else { "style" };
            write!(out, r#" {name}="{}""#, escape(&css)).unwrap();
        }
        if self.fonts.iter().any(|face| face != &self.fonts[0]) {
            let names = self
                .fonts
                .each_ref()
                .map(|v| v.as_deref().unwrap_or(""))
                .join("|");
            write!(out, r#" {prefix}fonts="{}""#, escape(&names)).unwrap();
        }
        if let Some(v) = self.complex_size {
            write!(out, r#" {prefix}size-cs="{v}""#).unwrap();
        }
        if let Some(v) = self.highlight {
            write!(out, r#" {prefix}highlight="{v}""#).unwrap();
            if let Some(c) = self.fill {
                write!(out, r#" {prefix}shading="{c}""#).unwrap();
            }
        }
        out
    }

    pub fn wrap(&self, body: String) -> String {
        if self.is_empty() || body.is_empty() {
            return body;
        }
        format!("<span{}>{body}</span>", self.attrs(false))
    }

    pub fn read(n: NodeRef<'_>, before: bool) -> Self {
        let mut style = Self::default();
        if let Some(s) = n.attr(if before { "data-before-style" } else { "style" }) {
            for field in s.split(';') {
                let Some((key, v)) = field.split_once(':') else {
                    continue;
                };
                let value = v.trim();
                match key.trim().to_ascii_lowercase().as_str() {
                    "font-family" => {
                        if let Some(f) = font_name(value.split(',').next().unwrap_or("")) {
                            style.fonts = std::array::from_fn(|_| Some(f.clone()));
                        }
                    }
                    "font-size" => style.size = css_size(value),
                    "color" => {
                        style.auto = value == "initial" || value == "auto";
                        style.color = Rgb::css(value);
                    }
                    "background-color" => style.fill = Rgb::css(value),
                    _ => (),
                }
            }
        }
        let get = |a, b| n.attr(if before { a } else { b });
        if let Some(values) = get("data-before-fonts", "data-fonts").filter(|s| s.len() <= 1027) {
            let mut it = values.split('|');
            let mut names: [Option<String>; 4] = Default::default();
            let valid = names.iter_mut().all(|dest| {
                let Some(v) = it.next() else { return false };
                *dest = font_name(v);
                v.is_empty() || dest.is_some()
            });
            if valid
                && it.next().is_none()
                && names.iter().flatten().next().map(String::as_str) == style.family()
            {
                style.fonts = names;
            }
        }
        style.complex_size =
            get("data-before-size-cs", "data-size-cs").and_then(|s| half_points(&s));
        if let Some(h) = get("data-before-highlight", "data-highlight").and_then(|s| highlight(&s))
        {
            style.highlight = Some(h);
            if style.background() == style.fill {
                style.fill = get("data-before-shading", "data-shading").and_then(|s| Rgb::hex(&s));
            } else {
                style.highlight = None;
            }
        }
        style
    }
}
