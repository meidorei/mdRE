//! MS-OE376 §2.1.163. Word stores a floating table offset one twip
//! above the real distance, including when that distance is zero.
use super::{Node, attr, child, val};
use crate::model::{TablePosition, anchor::Axis};

pub(super) fn position(props: Node<'_, '_>) -> Option<TablePosition> {
    let p = child(props, "tblpPr")?;
    let h = attr(p, "horzAnchor").unwrap_or("text");
    let v = attr(p, "vertAnchor").unwrap_or("margin");
    if p.attributes().len() == 0
        || attr(p, "tblpYSpec") == Some("inline")
        || (h == "text"
            && v != "text"
            && attr(p, "tblpX") == Some("0")
            && attr(p, "tblpY") == Some("0")
            && attr(p, "tblpXSpec").is_none()
            && attr(p, "tblpYSpec").is_none())
    {
        return None;
    }
    let offset = |name| match attr(p, name) {
        None => Some(0),
        Some(value) => value.parse::<i32>().ok()?.checked_sub(1)?.checked_mul(635),
    };
    let x = Axis::new(
        true,
        if h == "text" { "column" } else { h },
        attr(p, "tblpXSpec"),
        offset("tblpX"),
    )?;
    let y = Axis::new(
        false,
        if v == "text" { "paragraph" } else { v },
        attr(p, "tblpYSpec"),
        offset("tblpY"),
    )?;
    let margins = [
        "topFromText",
        "rightFromText",
        "bottomFromText",
        "leftFromText",
    ]
    .map(|k| {
        attr(p, k)
            .and_then(|s| s.parse::<i32>().ok())
            .filter(|n| (0..=31680).contains(n))
            .unwrap_or_default()
            * 635
    });
    let width = child(props, "tblW")
        .filter(|n| attr(*n, "type") == Some("dxa"))
        .and_then(|n| attr(n, "w")?.parse().ok());
    TablePosition::new(
        x,
        y,
        margins,
        val(props, "tblOverlap") != Some("never"),
        width,
    )
}
