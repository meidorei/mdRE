//! Static, self-contained vector pictures only. The same validation applies
//! to archive media, data URIs, linked files and the Windows RTF rasterizer.
use crate::invalid;
use roxmltree::{Document, ParsingOptions};
use std::io::Result;

pub(super) const MIME: &str = "image/svg+xml";
const NS: &str = "http://www.w3.org/2000/svg";

fn dimension(input: Option<&str>) -> Result<Option<f64>> {
    let Some(s) = input.map(str::trim) else {
        return Ok(None);
    };
    if s.ends_with('%') {
        return Ok(None);
    }
    let (value, scale) = [
        ("px", 1.),
        ("cm", 96. / 2.54),
        ("mm", 96. / 25.4),
        ("in", 96.),
        ("pt", 96. / 72.),
        ("pc", 16.),
    ]
    .into_iter()
    .find_map(|(unit, factor)| s.strip_suffix(unit).map(|v| (v.trim(), factor)))
    .unwrap_or((s, 1.));
    let n = value
        .parse::<f64>()
        .map_err(|_| invalid("Invalid SVG size"))?
        * scale;
    if !n.is_finite() || n <= 0. || n > 32768. {
        return Err(invalid("Invalid SVG size"));
    }
    Ok(Some(n))
}

fn local_value(value: &str) -> bool {
    // Block CSS escapes, imports and URL-bearing styles. A paint server may
    // refer to a gradient within this picture, never to an external document.
    if value.contains(['\\', '@']) || value.contains("/*") {
        return false;
    }
    let lower = value.to_ascii_lowercase();
    if lower.contains("expression(")
        || lower.contains("javascript:")
        || lower.contains("data:")
        || lower.contains("://")
    {
        return false;
    }
    let mut rest = lower.as_str();
    while let Some((_, after)) = rest.split_once("url") {
        if let Some(reference) = after.trim_start().strip_prefix('(') {
            let Some((key, tail)) = reference.split_once(')') else {
                return false;
            };
            if !key.trim().trim_matches(['\'', '"']).starts_with('#') {
                return false;
            }
            rest = tail;
        } else {
            rest = after;
        }
    }
    true
}

pub(super) fn dimensions(bytes: &[u8]) -> Result<(u32, u32)> {
    if bytes.len() > 4 * 1024 * 1024 {
        return Err(invalid("Unrecognized picture or oversized SVG"));
    }
    let input = std::str::from_utf8(bytes)
        .map_err(|_| invalid("Unrecognized picture"))?
        .trim_start_matches('\u{feff}');
    let doc = Document::parse_with_options(
        input,
        ParsingOptions {
            allow_dtd: false,
            nodes_limit: 80_000,
            ..Default::default()
        },
    )
    .map_err(|_| invalid("Unrecognized image or invalid SVG"))?;
    let root = doc.root_element();
    if !root.has_tag_name((NS, "svg")) {
        return Err(invalid("Expected a self-contained SVG picture"));
    }
    for node in doc.descendants() {
        if node.is_pi() || node.ancestors().nth(48).is_some() {
            return Err(invalid("Unsupported SVG processing instruction or depth"));
        }
        if !node.is_element() {
            continue;
        }
        if node.tag_name().namespace() != Some(NS)
            || !matches!(
                node.tag_name().name(),
                "svg"
                    | "g"
                    | "defs"
                    | "title"
                    | "desc"
                    | "path"
                    | "rect"
                    | "circle"
                    | "line"
                    | "ellipse"
                    | "polyline"
                    | "polygon"
                    | "text"
                    | "tspan"
                    | "linearGradient"
                    | "radialGradient"
                    | "stop"
                    | "clipPath"
                    | "marker"
                    | "style"
            )
        {
            return Err(invalid("SVG contains an active or unsupported element"));
        }
        if node.has_tag_name("style") && !node.children().filter_map(|n| n.text()).all(local_value)
        {
            return Err(invalid("Unsupported SVG stylesheet"));
        }
        for a in node.attributes() {
            let key = a.name().to_ascii_lowercase();
            if key.starts_with("on")
                || matches!(key.as_str(), "href" | "src" | "base" | "action")
                || !local_value(a.value())
            {
                return Err(invalid("SVG references an external or active resource"));
            }
        }
    }
    let view = root.attribute("viewBox").and_then(|v| {
        let mut parts = v
            .split(|c: char| c == ',' || c.is_whitespace())
            .filter(|s| !s.is_empty())
            .map(|s| s.parse::<f64>().ok());
        let (_, _, w, h) = (
            parts.next()??,
            parts.next()??,
            parts.next()??,
            parts.next()??,
        );
        (w.is_finite() && h.is_finite() && w > 0. && h > 0. && parts.next().is_none())
            .then_some((w, h))
    });
    let (vw, vh) = view.unwrap_or((300., 150.));
    let (w, h) = match (
        dimension(root.attribute("width"))?,
        dimension(root.attribute("height"))?,
    ) {
        (Some(w), Some(h)) => (w, h),
        (Some(w), None) => (w, w * vh / vw),
        (None, Some(h)) => (h * vw / vh, h),
        (None, None) => (vw, vh),
    };
    if !(w > 0. && h > 0. && w <= 32768. && h <= 32768. && w * h <= 40_000_000.) {
        return Err(invalid("Invalid or oversized SVG dimensions"));
    }
    Ok((w.ceil() as u32, h.ceil() as u32))
}
