//! Keep Word's percentages alongside the ordinary fallback coordinates.
//! A width relative to the margin area can have a page-relative position.
use super::{Axis, Position, keyword};
use std::fmt::Write;

#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
pub struct Extent {
    pub from: &'static str,
    pub value: i32,
}

impl Extent {
    pub fn new(horizontal: bool, reference: &str, value: i32) -> Option<Self> {
        // In Word a zero percentage requests the fixed size in wp:extent.
        if !(1..=1_000_000).contains(&value) {
            return None;
        }
        let from = keyword(
            reference,
            &["margin", "page", "insideMargin", "outsideMargin"],
        )
        .or_else(|| {
            if horizontal {
                keyword(reference, &["leftMargin", "rightMargin"])
            } else {
                keyword(reference, &["topMargin", "bottomMargin"])
            }
        })?;
        Some(Self { from, value })
    }
}

#[derive(Clone, Copy, Debug, Default, Eq, Hash, PartialEq)]
pub struct Relative {
    /// Thousandths of a percent, like DrawingML.
    pub position: [Option<i32>; 2],
    pub size: [Option<Extent>; 2],
    pub unlocked: bool,
}

fn percent(raw: &str) -> Option<i32> {
    let p = raw.trim().strip_suffix('%')?.parse::<f64>().ok()?;
    (p.abs() <= 1000.).then(|| (p * 1000.).round() as i32)
}

impl Relative {
    pub fn offset(axis: Axis, value: i32) -> Option<i32> {
        (matches!(axis.position, Position::Offset(_)) && value.unsigned_abs() <= 1_000_000)
            .then_some(value)
    }

    pub fn read(get: impl Fn(&str) -> Option<String>, axes: [Axis; 2]) -> Self {
        let position = ["relative-x", "relative-y"].map(|k| get(k).and_then(|s| percent(&s)));
        let size = |key, horizontal| {
            let s = get(key)?;
            let (reference, value) = s.split_once(' ')?;
            Extent::new(horizontal, reference, percent(value)?)
        };
        Self {
            size: [size("relative-width", true), size("relative-height", false)],
            position: std::array::from_fn(|i| Self::offset(axes[i], position[i]?)),
            unlocked: get("unlock-aspect").as_deref() == Some("true"),
        }
    }

    pub fn attrs(self, out: &mut String, prefix: &str) {
        for (axis, value) in ["x", "y"].into_iter().zip(self.position) {
            if let Some(p) = value {
                write!(
                    out,
                    r#" {prefix}relative-{axis}="{}%""#,
                    f64::from(p) / 1000.
                )
                .unwrap();
            }
        }
        for (dim, size) in ["width", "height"].into_iter().zip(self.size) {
            if let Some(s) = size {
                write!(
                    out,
                    r#" {prefix}relative-{dim}="{} {}%""#,
                    s.from,
                    f64::from(s.value) / 1000.
                )
                .unwrap();
            }
        }
        if self.unlocked {
            write!(out, r#" {prefix}unlock-aspect="true""#).unwrap();
        }
    }
}
