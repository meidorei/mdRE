//! Translate only local layout features which have a portable equivalent.
//! Lists and table cells carry their own structural indentation/alignment.
use super::{attr, child, tag};
use crate::model::{Layout, twips};
use roxmltree::Node;
use std::io::Result;

fn numeric(n: Node<'_, '_>, key: &str) -> Option<i32> {
    attr(n, key)?
        .parse::<i32>()
        .ok()
        .filter(|v| (0..=7200).contains(v))
}

pub(super) fn word(mut layout: Layout, p: Node<'_, '_>) -> Layout {
    if let Some(value) = child(p, "jc").and_then(|c| attr(c, "val")) {
        layout.set_align(value);
    }
    for (tag, target) in [
        ("bidi", &mut layout.rtl),
        ("keepNext", &mut layout.keep_next),
    ] {
        if let Some(v) = child(p, tag) {
            *target = !matches!(attr(v, "val"), Some("false" | "0" | "off"));
        }
    }
    if let Some(ind) = child(p, "ind") {
        let start = numeric(ind, "start");
        let end = numeric(ind, "end");
        layout.left = numeric(ind, "left")
            .or(if layout.rtl { end } else { start })
            .unwrap_or(layout.left);
        layout.right = numeric(ind, "right")
            .or(if layout.rtl { start } else { end })
            .unwrap_or(layout.right);
        layout.first = numeric(ind, "hanging")
            .map(|x| -x)
            .or_else(|| numeric(ind, "firstLine"))
            .unwrap_or(layout.first);
    }
    if let Some(space) = child(p, "spacing") {
        layout.before = numeric(space, "before").unwrap_or(layout.before);
        layout.after = numeric(space, "after").unwrap_or(layout.after);
        if let Some(line) = numeric(space, "line") {
            match attr(space, "lineRule") {
                Some("exact") if line >= 20 => {
                    layout.line = line;
                    layout.exact = true;
                }
                None | Some("auto") if (120..=2400).contains(&line) => {
                    layout.line = line;
                    layout.exact = false;
                }
                _ => (),
            }
        }
    }
    layout
}

pub(super) fn odt(p: Node<'_, '_>) -> Layout {
    let mut layout = Layout::default();
    if let Some(a) = attr(p, "text-align") {
        layout.set_align(a);
    }
    layout.rtl = matches!(attr(p, "writing-mode"), Some("rl-tb" | "rl"));
    layout.keep_next = attr(p, "keep-with-next") == Some("always");
    let get = |k| attr(p, k).and_then(twips).unwrap_or_default();
    layout.left = get("margin-left").max(0);
    layout.right = get("margin-right").max(0);
    layout.before = get("margin-top").max(0);
    layout.after = get("margin-bottom").max(0);
    layout.first = get("text-indent");
    if let Some(height) = attr(p, "line-height") {
        layout.set_line(height);
    }
    layout
}

/// Convert an aligned block after the input dialect has parsed its inline
/// markup. Leave nested block structure intact instead of flattening tables,
/// source code or lists into a single paragraph.
pub(super) fn aligned(text: &str, align: &str) -> Result<String> {
    let mut layout = Layout::default();
    layout.set_align(align);
    use crate::{
        markdown::{Options, parse},
        model::Block,
    };
    let Ok(doc) = parse(text, Options::imported()) else {
        return Ok(text.to_owned());
    };
    if !doc.metadata.is_empty() || !doc.notes.is_empty() {
        return Ok(text.to_owned());
    }
    let mut blocks = Vec::new();
    for block in &doc.blocks {
        let (heading, line) = match block {
            Block::Heading(level, line) => (Some(*level), line),
            Block::Paragraph(line) => (None, line),
            _ => return Ok(text.to_owned()),
        };
        let html = crate::html::structure::inline(line, &doc.images);
        blocks.push(layout.html(heading, &html));
    }
    Ok(blocks.join("\n\n"))
}

pub(super) fn formatted(
    node: Node<'_, '_>,
    mut layout: Layout,
    heading: Option<u8>,
    text: &str,
) -> Result<Option<String>> {
    if text.trim().is_empty()
        || text.contains("\n\n")
        || layout.is_empty()
        || node.ancestors().any(|n| {
            matches!(
                tag(n),
                "tc" | "table-cell"
                    | "list-item"
                    | "footnote"
                    | "endnote"
                    | "note-body"
                    | "comment"
            )
        })
    {
        return Ok(None);
    }
    // Direct default properties from office templates should not turn
    // ordinary Markdown paragraphs into opaque raw blocks.
    if layout.align == Some("left") && !layout.rtl {
        layout.align = None;
    }
    if layout.line == 240 && !layout.exact {
        layout.line = 0;
    }
    if layout.is_empty() {
        return Ok(None);
    }
    let body = crate::markdown::inline_html(text)?;
    Ok(Some(layout.html(heading, &body)))
}
