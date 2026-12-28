//! Drawing groups use one anchor and one child coordinate system in Word.
//! Store member bounds in the enclosing page coordinates. Readers without
//! grouping support can place the same items independently, and editing a
//! member does not leave a second, stale copy of its size in the group tag.
use super::{
    Picture, Run, Size,
    anchor::{Anchor, Axis, Flow, MAX_DISTANCE, PER_PT, Position, Transform, distance, points},
};
use crate::xml::escape;
use dom_query::NodeRef;
use std::fmt::Write;

#[derive(Debug, Clone, PartialEq)]
pub struct Group {
    pub anchor: Anchor,
    pub width: i32,
    pub height: i32,
    pub transform: Transform,
    pub alt: String,
}

pub fn measure(size: Size) -> Option<[i32; 2]> {
    let emu = |v: super::Length| (v.points(432.) * f64::from(PER_PT)).round() as i32;
    let pair = [emu(size.width?), emu(size.height?)];
    pair.iter()
        .all(|v| (1..=MAX_DISTANCE).contains(v))
        .then_some(pair)
}

impl Group {
    pub fn from_picture(p: Picture) -> Option<Self> {
        let [width, height] = measure(p.size)?;
        Self {
            anchor: *p.anchor?,
            width,
            height,
            transform: p.transform,
            alt: p.alt,
        }
        .checked()
    }

    pub fn checked(mut self) -> Option<Self> {
        if !(PER_PT..=MAX_DISTANCE).contains(&self.width)
            || !(PER_PT..=MAX_DISTANCE).contains(&self.height)
        {
            return None;
        }
        self.alt = self
            .alt
            .chars()
            .filter(|c| !c.is_control())
            .take(512)
            .collect();
        self.transform = Transform {
            crop: [0; 4],
            ..self.transform
        }
        .checked();
        Some(self)
    }

    pub fn read(n: NodeRef<'_>) -> Option<Self> {
        if !n.has_class("drawing-group") {
            return None;
        }
        Self {
            anchor: Anchor::from_html(n)?,
            width: distance(&n.attr("data-group-width")?)?,
            height: distance(&n.attr("data-group-height")?)?,
            transform: Transform::from_html(n),
            alt: n
                .attr("data-group-alt")
                .map(|s| s.to_string())
                .unwrap_or_default(),
        }
        .checked()
    }

    pub fn supported(line: &[Run]) -> bool {
        let positioned = |anchor: &Anchor| {
            matches!(anchor.x.position, Position::Offset(_))
                && matches!(anchor.y.position, Position::Offset(_))
        };
        let mut count = 0;
        for item in line {
            let ok = match item {
                Run::Image { info, .. } => {
                    info.anchor.as_deref().is_some_and(positioned) && measure(info.size).is_some()
                }
                Run::TextBox(frame, _) => positioned(&frame.anchor),
                Run::Group(group, _) => positioned(&group.anchor),
                Run::Text(s) if s.trim().is_empty() => continue,
                _ => false,
            };
            if !ok {
                return false;
            }
            count += 1;
        }
        (2..=256).contains(&count)
    }

    pub fn open(&self) -> String {
        let mut out = String::from(r#"<span class="drawing-group""#);
        self.anchor.attrs(&mut out);
        self.transform.attrs(&mut out);
        write!(
            out,
            r#" data-group-width="{}" data-group-height="{}""#,
            points(self.width),
            points(self.height)
        )
        .unwrap();
        if !self.alt.is_empty() {
            write!(out, r#" data-group-alt="{}""#, escape(&self.alt)).unwrap();
        }
        out.push('>');
        out
    }
    pub fn wrap(&self, contents: &str) -> String {
        format!("{}{contents}</span>", self.open())
    }

    /// Rotate about the group centre, accounting for a possible reflection.
    /// Child centres, not top-left corners, follow the parent's rotation.
    fn map(&self, at: [i32; 2], size: [i32; 2], inverse: bool) -> [i32; 2] {
        let tr = self.transform;
        let (s, c) = (f64::from(tr.rotation) / 60000.).to_radians().sin_cos();
        let [u, v] = [tr.flip_h, tr.flip_v].map(|yes| if yes { -1. } else { 1. });
        let [dx, dy] = [self.anchor.x.offset(), self.anchor.y.offset()].map(f64::from);
        let cx = f64::from(self.width - size[0]) / 2.;
        let cy = f64::from(self.height - size[1]) / 2.;
        let x = f64::from(at[0]) - cx;
        let y = f64::from(at[1]) - cy;
        let result = if inverse {
            [
                cx + u * ((x - dx) * c + (y - dy) * s),
                cy + v * ((y - dy) * c - (x - dx) * s),
            ]
        } else {
            [
                dx + cx + u * x * c - v * y * s,
                dy + cy + u * x * s + v * y * c,
            ]
        };
        result.map(|n| (n.round() as i32).clamp(-MAX_DISTANCE, MAX_DISTANCE))
    }

    fn orientation(&self, tr: Transform, inverse: bool) -> Transform {
        let m = self.transform;
        let tr = tr.checked();
        let sign = m.handedness();
        Transform {
            rotation: if inverse {
                sign * (tr.rotation - m.rotation)
            } else {
                m.rotation + sign * tr.rotation
            },
            flip_h: m.flip_h ^ tr.flip_h,
            flip_v: m.flip_v ^ tr.flip_v,
            crop: tr.crop,
        }
        .checked()
    }

    pub fn project(&self, at: [i32; 2], size: [i32; 2], tr: Transform) -> (Anchor, Transform) {
        let [x, y] = self.map(at, size, false);
        let mut a = Anchor::new(
            Axis {
                from: self.anchor.x.from,
                position: Position::Offset(x),
            },
            Axis {
                from: self.anchor.y.from,
                position: Position::Offset(y),
            },
            Flow::None,
        );
        a.layer = self.anchor.layer;
        a.overlap = true;
        a.behind = self.anchor.behind;
        a.in_cell = self.anchor.in_cell;
        (a, self.orientation(tr, false))
    }

    pub fn local(&self, a: &Anchor, size: [i32; 2], tr: Transform) -> ([i32; 2], Transform) {
        let mut at = self.map([a.x.offset(), a.y.offset()], size, true);
        // Rounding the two rotated coordinates to whole EMUs may put a
        // member on the group boundary one unit off, e.g. at y = -1.
        for (axis, extent) in [self.width, self.height].into_iter().enumerate() {
            let end = extent - size[axis];
            if at[axis].abs() <= 1 {
                at[axis] = 0;
            } else if (at[axis] - end).abs() <= 1 {
                at[axis] = end;
            }
        }
        (at, self.orientation(tr, true))
    }
}
