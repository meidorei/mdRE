//! Resolve only literal colour definitions. Never carry a TeX expression
//! or source CSS into a style, and keep names local to their group.
use super::group;
use crate::model::{
    Typeface,
    typeface::{self, Rgb},
};
use std::collections::HashMap;

fn components<const N: usize>(s: &str, max: f64) -> Option<[f64; N]> {
    let mut fields = s.split(',');
    let mut out = [0.; N];
    for n in &mut out {
        *n = fields.next()?.trim().parse::<f64>().ok()?;
        if !(0.0..=max).contains(n) {
            return None;
        }
    }
    fields.next().is_none().then_some(out)
}

fn rgb(values: [f64; 3]) -> Rgb {
    Rgb(values.into_iter().fold(0, |n, v| {
        n * 256 + (v * 255.).round().clamp(0., 255.) as u32
    }))
}

#[derive(Default)]
pub(super) struct Names {
    global: HashMap<String, Rgb>,
    local: Vec<HashMap<String, Rgb>>,
}

impl Names {
    pub(super) fn push(&mut self) {
        self.local.push(HashMap::new());
    }
    pub(super) fn pop(&mut self) {
        self.local.pop();
    }
    fn color(&self, key: &str) -> Option<Rgb> {
        if let Some(c) = self
            .local
            .iter()
            .rev()
            .find_map(|s| s.get(key))
            .or_else(|| self.global.get(key))
        {
            return Some(*c);
        }
        Some(Rgb(match key {
            "red" => 0xff0000,
            "green" => 0x00ff00,
            "blue" => 0x0000ff,
            "black" => 0,
            "white" => 0xffffff,
            "cyan" => 0x00ffff,
            "magenta" => 0xff00ff,
            "yellow" => 0xffff00,
            "orange" => 0xff8000,
            "gray" => 0x808080,
            "lightgray" => 0xbfbfbf,
            "darkgray" => 0x404040,
            "purple" => 0xbf0040,
            "teal" => 0x008080,
            "violet" => 0x800080,
            _ => return None,
        }))
    }
    pub(super) fn resolve(&self, model: &str, value: &str) -> Option<Rgb> {
        let value = value.trim();
        if value.len() > 256 {
            return None;
        }
        match model.trim() {
            "HTML" => Rgb::hex(value),
            "rgb" => Some(rgb(components(value, 1.)?)),
            "RGB" => Some(rgb(components::<3>(value, 255.)?.map(|v| v / 255.))),
            "gray" => Some(rgb([components::<1>(value, 1.)?[0]; 3])),
            "cmyk" => {
                let [c, m, y, k] = components(value, 1.)?;
                Some(rgb([c, m, y].map(|v| (1. - v - k).max(0.))))
            }
            "" | "named" => {
                let mut parts = value.split('!');
                let mut color = self.color(parts.next()?.trim())?.0;
                while let Some(ratio) = parts.next() {
                    let a = ratio.trim().parse::<f64>().ok()? / 100.;
                    if !(0.0..=1.).contains(&a) {
                        return None;
                    }
                    let other = self.color(parts.next().unwrap_or("white").trim())?.0;
                    let channel = |v: u32, i| f64::from((v >> i) & 255u32);
                    color = rgb([16, 8, 0]
                        .map(|i| (channel(color, i) * a + channel(other, i) * (1. - a)) / 255.))
                    .0;
                }
                Some(Rgb(color))
            }
            _ => None,
        }
    }

    pub(super) fn define(&mut self, kind: &str, input: &mut &str) -> bool {
        let mut s = *input;
        group(&mut s, '[', ']');
        let Some(key) = group(&mut s, '{', '}') else {
            return false;
        };
        let model = if kind == "colorlet" {
            ""
        } else if let Some(m) = group(&mut s, '{', '}') {
            m
        } else {
            return false;
        };
        let Some(body) = group(&mut s, '{', '}') else {
            return false;
        };
        *input = s;
        if key.is_empty()
            || key.len() > 64
            || !key
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
        {
            return false;
        }
        if kind == "providecolor" && self.color(key).is_some() {
            return true;
        }
        let Some(value) = self.resolve(model, body) else {
            return false;
        };
        let target = self.local.last_mut().unwrap_or(&mut self.global);
        if target.len() >= 256 {
            return false;
        }
        target.insert(key.into(), value);
        true
    }

    pub(super) fn declarations<'a>(&self, value: &'a str) -> Option<(Typeface, &'a str)> {
        let strip = |value: &'a str, prefix: &str| {
            value
                .strip_prefix(prefix)
                .filter(|v| !v.starts_with(|c: char| c.is_ascii_alphabetic() || c == '@'))
        };
        let mut rest = value.trim_start();
        let mut font = Typeface::default();
        loop {
            if let Some(s) = strip(rest, r"\fontsize") {
                rest = s;
                let size = group(&mut rest, '{', '}')?;
                font.size = Some(
                    typeface::css_size(size)
                        .or_else(|| typeface::css_size(&format!("{size}pt")))?,
                );
                group(&mut rest, '{', '}')?;
                rest = rest.trim_start().strip_prefix(r"\selectfont")?;
                if rest.starts_with(|c: char| c.is_ascii_alphabetic()) {
                    return None;
                }
                rest = rest.trim_start();
            } else if let Some(s) = strip(rest, r"\color") {
                rest = s;
                let model = group(&mut rest, '[', ']').unwrap_or_default();
                font.color = Some(self.resolve(model, group(&mut rest, '{', '}')?)?);
                rest = rest.trim_start();
            } else {
                break;
            }
        }
        (!font.is_empty()).then_some((font, rest))
    }
}
