//! draw:g contains already-placed frames. Word does not store the group's
//! bounding rectangle when saving ODT. Recover it from member centres in
//! the common rotated axes, without another rotation of the children.
use super::{
    Anchor, Flow, MAX_DISTANCE, Picture, Position, Style, Transform, attr, child, distance,
    rotation,
};
use crate::import::{check_len, children, tag};
use crate::model::{Group, Length, Size, group::measure};
use roxmltree::Node;

pub(super) fn member(parent: &Anchor) -> Anchor {
    let mut a = Anchor::new(parent.x, parent.y, Flow::None);
    a.layer = parent.layer;
    a.x.position = Position::Offset(0);
    a.y.position = Position::Offset(0);
    a.overlap = true;
    a.behind = parent.behind;
    a.in_cell = parent.in_cell;
    a
}

fn bounds(n: Node<'_, '_>) -> Option<([i32; 4], Transform)> {
    if let (Some(x), Some(y), Some(w), Some(h)) = (
        attr(n, "group-x").and_then(distance),
        attr(n, "group-y").and_then(distance),
        attr(n, "group-width").and_then(distance),
        attr(n, "group-height").and_then(distance),
    ) {
        return Some((
            [x, y, w, h],
            Transform {
                rotation: attr(n, "group-rotation")
                    .and_then(|s| s.parse().ok())
                    .unwrap_or(0),
                flip_h: attr(n, "group-flip-h") == Some("true"),
                flip_v: attr(n, "group-flip-v") == Some("true"),
                ..Default::default()
            }
            .checked(),
        ));
    }
    let mut members = Vec::new();
    for item in children(n).filter(|c| tag(*c) == "frame") {
        if members.len() == 256 {
            return None;
        }
        let size = Size {
            width: attr(item, "width").and_then(Length::parse),
            height: attr(item, "height").and_then(Length::parse),
        };
        let [w, h] = measure(size)?.map(f64::from);
        let (x, y, r) = if let Some(input) = attr(item, "transform") {
            rotation(
                input,
                &Picture {
                    size,
                    ..Default::default()
                },
            )?
        } else {
            (
                attr(item, "x").and_then(distance).unwrap_or(0),
                attr(item, "y").and_then(distance).unwrap_or(0),
                0,
            )
        };
        members.push((
            f64::from(x) + w / 2.,
            f64::from(y) + h / 2.,
            w / 2.,
            h / 2.,
            r,
        ));
    }
    let mut angle = members.first()?.4;
    if members.iter().any(|m| m.4 != angle) {
        angle = 0;
    }
    let (s, c) = (f64::from(angle) / 60000.).to_radians().sin_cos();
    let (mut left, mut top) = (f64::INFINITY, f64::INFINITY);
    let (mut right, mut bottom) = (f64::NEG_INFINITY, f64::NEG_INFINITY);
    for (x, y, w, h, rotation) in members {
        let (u, v) = (c * x + s * y, c * y - s * x);
        let (sa, ca) = (f64::from(rotation - angle) / 60000.)
            .to_radians()
            .sin_cos();
        let (a, b) = (ca.abs() * w + sa.abs() * h, sa.abs() * w + ca.abs() * h);
        left = left.min(u - a);
        top = top.min(v - b);
        right = right.max(u + a);
        bottom = bottom.max(v + b);
    }
    let (u, v) = ((left + right) / 2., (top + bottom) / 2.);
    let (w, h) = (right - left, bottom - top);
    let rect = [c * u - s * v - w / 2., s * u + c * v - h / 2., w, h].map(|n| n.round() as i32);
    rect.iter()
        .all(|v| v.unsigned_abs() <= MAX_DISTANCE as u32)
        .then_some((
            rect,
            Transform {
                rotation: angle,
                ..Default::default()
            },
        ))
}

fn layout(n: Node<'_, '_>, style: Option<&Style>, parent: Option<&Anchor>) -> Option<Group> {
    let mut anchor = parent.map(member).or_else(|| style?.anchor.clone())?;
    let ([x, y, width, height], transform) = bounds(n)?;
    if matches!(anchor.x.position, Position::Offset(_)) {
        anchor.x.position = Position::Offset(x);
    }
    if matches!(anchor.y.position, Position::Offset(_)) {
        anchor.y.position = Position::Offset(y);
    }
    anchor.layer = attr(n, "z-index")
        .and_then(|s| s.parse().ok())
        .unwrap_or(anchor.layer);
    if let Some(pts) = attr(n, "polygon").filter(|_| anchor.flow.contour()) {
        anchor.edited = attr(n, "edited") == Some("true");
        anchor.polygon = Anchor::polygon(pts.split_whitespace().map(|p| {
            let (a, b) = p.split_once(',')?;
            Some((a.parse().ok()?, b.parse().ok()?))
        }));
    }
    let alt = child(n, "desc")
        .and_then(|c| c.text())
        .or_else(|| attr(n, "name"))
        .unwrap_or_default()
        .to_owned();
    Group {
        anchor,
        width,
        height,
        transform,
        alt,
    }
    .checked()
}

impl crate::import::odt::Reader<'_> {
    pub(in crate::import::odt) fn drawing_group(
        &mut self,
        n: Node<'_, '_>,
        parent: Option<&Anchor>,
    ) -> crate::Result<String> {
        let style = attr(n, "style-name").and_then(|s| self.styles.graphics.get(s));
        let group = layout(n, style, parent);
        let reference = group.as_ref().map(|g| &g.anchor).or(parent);
        let mut out = String::new();
        for item in children(n) {
            let text = match tag(item) {
                "frame" => self.independent(|reader| reader.frame(item, reference))?,
                "g" => self.drawing_group(item, reference)?,
                "desc" | "title" | "event-listeners" => continue,
                _ => self.inline(item, false)?,
            };
            if !text.is_empty() {
                if group.is_none() && !out.is_empty() {
                    out.push_str("<br>");
                }
                out.push_str(&text);
                check_len(out.len())?;
            }
        }
        if !out.is_empty()
            && let Some(group) = group
        {
            return Ok(group.wrap(&out));
        }
        Ok(out)
    }
}
