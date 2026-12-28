//! A rectangular floating annotation, with editable inline text. Geometry
//! shares the same bounded units as a picture. No source XML or CSS survives.
use super::{
    Picture, Run,
    anchor::{Anchor, MAX_DISTANCE, PER_PT, Transform, distance, points},
    typeface::Rgb,
};
use crate::xml::escape;
use dom_query::NodeRef;
use std::fmt::Write;

#[derive(Debug, Clone, PartialEq)]
pub struct TextBox {
    pub anchor: Anchor,
    pub width: i32,
    pub height: i32,
    pub padding: [i32; 4],
    pub fill: Option<Rgb>,
    pub border: Option<(i32, Rgb)>,
    pub rotation: i32,
    pub alt: String,
}

impl TextBox {
    pub const INSETS: [i32; 4] = [45720, 91440, 45720, 91440];

    pub fn from_picture(info: Picture) -> Option<Self> {
        let measure = |v: super::Length| (v.points(432.) * f64::from(PER_PT)).round() as i32;
        Self {
            anchor: *info.anchor?,
            width: measure(info.size.width?),
            height: measure(info.size.height?),
            padding: Self::INSETS,
            fill: None,
            border: None,
            rotation: info.transform.rotation,
            alt: info.alt,
        }
        .checked()
    }

    pub fn checked(mut self) -> Option<Self> {
        if !(PER_PT..=MAX_DISTANCE).contains(&self.width)
            || !(PER_PT..=MAX_DISTANCE).contains(&self.height)
        {
            return None;
        }
        self.padding = self.padding.map(|v| v.clamp(0, MAX_DISTANCE));
        if self.padding[0] + self.padding[2] >= self.height
            || self.padding[1] + self.padding[3] >= self.width
        {
            self.padding = [0; 4];
        }
        self.border = self.border.filter(|(w, _)| (1..=96 * PER_PT).contains(w));
        self.alt = self
            .alt
            .chars()
            .filter(|c| !c.is_control())
            .take(512)
            .collect();
        self.rotation = self.rotation.rem_euclid(360 * 60000);
        Some(self)
    }

    pub fn read(n: NodeRef<'_>) -> Option<Self> {
        if !n.has_class("text-box") {
            return None;
        }
        let border = n.attr("data-box-border").and_then(|v| {
            let (w, c) = v.split_once(' ')?;
            Some((distance(w)?, Rgb::hex(c)?))
        });
        let mut padding = Self::INSETS;
        if let Some(raw) = n.attr("data-box-padding") {
            let mut it = raw.split_whitespace();
            for v in &mut padding {
                *v = distance(it.next()?)?;
            }
            if it.next().is_some() {
                return None;
            }
        }
        Self {
            anchor: Anchor::from_html(n)?,
            width: distance(&n.attr("data-box-width")?)?,
            height: distance(&n.attr("data-box-height")?)?,
            padding,
            fill: n.attr("data-box-fill").and_then(|s| Rgb::hex(&s)),
            border,
            rotation: Transform::from_html(n).rotation,
            alt: n
                .attr("data-box-alt")
                .map(|s| s.to_string())
                .unwrap_or_default(),
        }
        .checked()
    }

    /// Drawings inside text boxes and notes are not portable across office
    /// readers. If the contents need those, leave the complete line in flow.
    pub fn supports(line: &[Run]) -> bool {
        line.iter().all(|r| match r {
            Run::Image { .. } | Run::TextBox(..) | Run::Group(..) | Run::Note { .. } => false,
            Run::Span(_, s)
            | Run::Styled(_, s)
            | Run::Review(_, s)
            | Run::Link { label: s, .. } => Self::supports(s),
            _ => true,
        })
    }

    pub fn open(&self) -> String {
        let mut out = String::from(r#"<span class="text-box""#);
        self.anchor.attrs(&mut out);
        Transform {
            rotation: self.rotation,
            ..Default::default()
        }
        .attrs(&mut out);
        let (w, h) = (points(self.width), points(self.height));
        let inset = self.padding.map(points).join(" ");
        write!(
            out,
            r#" data-box-width="{w}" data-box-height="{h}" data-box-padding="{inset}""#
        )
        .unwrap();
        if !self.alt.is_empty() {
            write!(out, r#" data-box-alt="{}""#, escape(&self.alt)).unwrap();
        }
        let mut style = format!(
            "display: inline-block;box-sizing: border-box;max-width: 100%;width: {w};min-height: {h};padding: {inset};"
        );
        if let Some(c) = self.fill {
            write!(out, r##" data-box-fill="#{c}""##).unwrap();
            write!(style, "background-color: #{c};").unwrap();
        }
        if let Some((w, c)) = self.border {
            let w = points(w);
            write!(out, r##" data-box-border="{w} #{c}""##).unwrap();
            write!(style, "border: {w} solid #{c};").unwrap();
        }
        if let Some(wrap) = self.anchor.preview() {
            style.push_str(&wrap.css());
        }
        write!(out, r#" style="{style}">"#).unwrap();
        out
    }

    pub fn wrap(&self, content: &str) -> String {
        format!("{}{content}</span>", self.open())
    }
}
