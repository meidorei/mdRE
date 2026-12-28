//! Shared Markdown emission for office and text readers.
use super::{check_len, invalid};
use crate::{
    html, media,
    model::{Mark, Picture, Run, Size, Table},
};
use std::{fmt::Write, io::Result};

pub(super) fn metadata<'a>(out: &mut String, fields: impl IntoIterator<Item = (&'a str, &'a str)>) {
    let start = out.len();
    for (key, value) in fields {
        if !value.trim().is_empty() {
            if out.len() == start {
                out.push_str("---\n");
            }
            let s = value
                .replace('\\', "\\\\")
                .replace('"', "\\\"")
                .replace(['\r', '\n'], " ");
            writeln!(out, "{key}: \"{s}\"").unwrap();
        }
    }
    if out.len() > start {
        out.push_str("---\n\n");
    }
}

pub(crate) fn escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars().peekable();
    while let Some(c) = chars.next() {
        // Both \[...\] and \\[...\\] can be display math in mdRE. An
        // ordinary escaped bracket must remain text with either option.
        if matches!(c, '[' | ']') {
            out.push_str(if c == '[' { "&#91;" } else { "&#93;" });
            continue;
        }
        if matches!(c, '\\' | '`' | '*' | '_' | '<' | '>' | '~' | '$')
            || c == '=' && chars.peek() == Some(&'=')
            || c == '{' && matches!(chars.peek(), Some('+' | '-'))
        {
            out.push('\\');
        }
        out.push(c);
    }
    out
}

pub(super) fn escape_block(text: &str) -> String {
    let s = text.trim_start();
    if ["# ", "- ", "+ ", "---", "===", "```"]
        .iter()
        .any(|m| s.starts_with(m))
        || (s.starts_with('#') && s.trim_start_matches('#').starts_with(' '))
    {
        return format!("\\{text}");
    }
    let rest = s.trim_start_matches(|c: char| c.is_ascii_digit());
    if s.len() != rest.len() && (rest.starts_with(". ") || rest.starts_with(") ")) {
        let pos = text.len() - rest.len();
        return format!("{}\\{}", &text[..pos], rest);
    }
    text.to_owned()
}

pub(super) fn wrap(s: &str, left: &str, right: &str) -> String {
    let value = s.trim();
    if value.is_empty() {
        return s.to_owned();
    }
    let prefix = &s[..s.len() - s.trim_start().len()];
    let suffix = &s[s.trim_end().len()..];
    format!("{prefix}{left}{value}{right}{suffix}")
}

fn ticks(value: &str, min: usize) -> String {
    let longest = value
        .split(|c| c != '`')
        .map(str::len)
        .max()
        .unwrap_or_default();
    "`".repeat(min.max(longest + 1))
}

pub(super) fn code(s: &str) -> String {
    let delimiter = ticks(s, 1);
    let pad = if s.starts_with('`') || s.ends_with('`') || s.starts_with(' ') && s.ends_with(' ') {
        " "
    } else {
        ""
    };
    format!("{delimiter}{pad}{s}{pad}{delimiter}")
}
pub(super) fn fence(s: &str, language: &str) -> String {
    let delimiter = ticks(s, 3);
    let language = language
        .split_whitespace()
        .next()
        .unwrap_or("")
        .replace('`', "");
    format!("{delimiter}{language}\n{s}\n{delimiter}")
}
pub(super) fn quote(s: &str) -> String {
    s.lines()
        .map(|l| {
            if l.is_empty() {
                ">".to_owned()
            } else {
                format!("> {l}")
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}
fn href(s: &str) -> String {
    s.replace(' ', "%20")
        .replace('(', "%28")
        .replace(')', "%29")
        .replace('<', "%3C")
        .replace('>', "%3E")
        .replace('\\', "%5C")
}
pub(super) fn link(label: &str, url: &str) -> String {
    titled_link(label, url, None)
}
pub(super) fn titled_link(label: &str, url: &str, title: Option<&str>) -> String {
    if !html::safe_link(url) || url.is_empty() {
        return label.to_owned();
    }
    let url = href(url);
    if let Some(value) = title.filter(|s| !s.is_empty()) {
        let safe = value
            .replace('\\', "\\\\")
            .replace('"', "\\\"")
            .replace(['\r', '\n'], " ")
            .replace('&', "&amp;");
        format!(r#"[{label}]({url} "{safe}")"#)
    } else {
        format!("[{label}]({url})")
    }
}
pub(super) fn picture(info: Picture, data: &[u8], total: &mut usize) -> Result<String> {
    picture_with_clip(info, data, total, None)
}
pub(super) fn picture_with_clip(
    mut info: Picture,
    data: &[u8],
    total: &mut usize,
    clip: Option<[f64; 4]>,
) -> Result<String> {
    *total = total.saturating_add(data.len());
    if *total > super::MAX_MARKDOWN / 4 * 3 {
        return Err(invalid("Repeated images exceed the import limit"));
    }
    let (src, (w, h)) = media::data_and_dimensions(data)?;
    if let Some([t, r, b, l]) = clip {
        let percent = |v: f64, n| (v * 100000. / (9525. * f64::from(n))).round() as i32;
        info.transform.crop = [percent(t, h), percent(r, w), percent(b, h), percent(l, w)];
        info.transform = info.transform.checked();
    }
    if info.anchor.is_none() && info.size.natural(w, h) {
        info.size = Size::default();
    }
    Ok(image(&info, &src))
}
pub(crate) fn image(info: &Picture, src: &str) -> String {
    if !html::safe_link(src) && !src.starts_with("data:image/") {
        return escape(&info.alt);
    }
    if info.has_presentation() {
        return info.markup(src);
    }
    format!("![{}]({})", escape(&info.alt), href(src))
}

// Pipe tables stay directly editable. Switch to a small, sanitized HTML
// vocabulary when merging cells, keeping a caption or multiple header rows.
pub(super) fn render_grid(grid: Table<String>) -> Result<String> {
    if grid.needs_html() || !grid.caption.is_empty() {
        return html::structure::markup(&grid, |s| crate::markdown::inline_html(s));
    }
    let align: Vec<_> = grid
        .columns
        .iter()
        .map(|a| a.value().unwrap_or(""))
        .collect();
    let rows: Vec<_> = grid
        .rows
        .into_iter()
        .map(|r| r.into_iter().map(|c| c.body).collect())
        .collect();
    table(&rows, &align)
}

pub(crate) fn pipe_table(grid: &Table, images: &[String]) -> Result<String> {
    let align: Vec<_> = grid
        .columns
        .iter()
        .map(|a| a.value().unwrap_or(""))
        .collect();
    let rows: Vec<_> = grid
        .rows
        .iter()
        .map(|r| r.iter().map(|c| line(&c.body, images)).collect())
        .collect();
    table(&rows, &align)
}

fn line(runs: &[Run], images: &[String]) -> String {
    let mut out = String::new();
    for run in runs {
        let s = match run {
            Run::Text(s) => escape(s),
            Run::Code(s) => code(s),
            Run::Review(change, body) => change.span(&line(body, images)),
            Run::Styled(font, body) => font.wrap(line(body, images)),
            Run::Group(group, body) => group.wrap(&line(body, images)),
            Run::TextBox(frame, body) => frame.wrap(&line(body, images)),
            Run::Link { label, href, title } => {
                titled_link(&line(label, images), href, Some(title))
            }
            Run::Image { info, index } => image(info, &images[*index]),
            Run::Span(mark, body) => {
                let (a, b) = match mark {
                    Mark::Strong => ("**", "**"),
                    Mark::Emphasis => ("*", "*"),
                    Mark::Strike => ("~~", "~~"),
                    Mark::Subscript => ("<sub>", "</sub>"),
                    Mark::Superscript => ("<sup>", "</sup>"),
                    Mark::Underline => ("<u>", "</u>"),
                    Mark::Highlight | Mark::Addition | Mark::Removal => mark.html(),
                };
                wrap(&line(body, images), a, b)
            }
            Run::Break => "<br>".into(),
            Run::Math { tex, display } => crate::math::literal(tex, *display),
            Run::Note { id, .. } => format!("[^{id}]"),
        };
        out.push_str(&s);
    }
    out
}

pub(super) fn table(rows: &[Vec<String>], align: &[&str]) -> Result<String> {
    let width = rows.iter().map(Vec::len).max().unwrap_or(0);
    if width > 256 || width * rows.len() > 250_000 {
        return Err(invalid("Table exceeds the import limits"));
    }
    if width == 0 {
        return Ok(String::new());
    }
    let mut out = String::new();
    for (i, row) in rows.iter().enumerate() {
        out.push('|');
        for j in 0..width {
            let cell = row
                .get(j)
                .map_or("", String::as_str)
                .trim()
                .replace('|', "\\|")
                .replace('\n', "<br>");
            write!(out, " {cell} |").unwrap();
        }
        out.push('\n');
        if i == 0 {
            out.push('|');
            for j in 0..width {
                let mark = match align.get(j).copied() {
                    Some("center") => ":---:",
                    Some("left" | "start") => ":---",
                    Some("right" | "end") => "---:",
                    _ => "---",
                };
                write!(out, " {mark} |").unwrap();
            }
            out.push('\n');
        }
        check_len(out.len())?;
    }
    out.pop();
    Ok(out)
}

pub(super) fn marker_width(marker: &str) -> usize {
    // A GFM checkbox belongs to the text, not the list marker.
    if marker.starts_with('-') {
        2
    } else {
        marker.chars().count() + 1
    }
}

pub(super) fn item(marker: &str, value: &str) -> String {
    let indent = " ".repeat(marker_width(marker));
    let mut lines = value.lines();
    let mut out = format!("{marker} {}", lines.next().unwrap_or(""));
    for line in lines {
        out.push('\n');
        if !line.is_empty() {
            out.push_str(&indent);
            out.push_str(line);
        }
    }
    out
}
/// The office formats represent each definition and each caption as a
/// paragraph with a named style. Keep the group when the target is Markdown.
pub(super) fn definition_style(name: &str) -> Option<bool> {
    match name
        .replace("_20_", "")
        .replace([' ', '_'], "")
        .to_ascii_lowercase()
        .as_str()
    {
        "definitionterm" | "definitiontermtight" => Some(true),
        "definitiondefinition" | "definitiondefinitiontight" | "definition" => Some(false),
        _ => None,
    }
}
pub(super) fn definitions(parts: &[(bool, String)]) -> Result<String> {
    let mut out = String::from("<dl>");
    for (term, text) in parts {
        let tag = if *term { "dt" } else { "dd" };
        write!(
            out,
            "<{tag}>{}</{tag}>",
            crate::markdown::inline_html(text)?
        )
        .unwrap();
        check_len(out.len())?;
    }
    out.push_str("</dl>");
    Ok(out)
}
pub(super) fn figure(body: &str, caption: &str) -> Result<String> {
    Ok(html::structure::figure(
        &crate::markdown::inline_html(body)?,
        &crate::markdown::inline_html(caption)?,
    ))
}
pub(super) fn figure_caption(name: &str) -> bool {
    matches!(
        name.replace("_20_", "")
            .replace([' ', '_'], "")
            .to_ascii_lowercase()
            .as_str(),
        "imagecaption" | "figurecaption" | "caption" | "题注"
    )
}
pub(super) fn table_caption(name: &str) -> bool {
    matches!(
        name.replace("_20_", "")
            .replace([' ', '_'], "")
            .to_ascii_lowercase()
            .as_str(),
        "tablecaption" | "caption" | "题注"
    )
}
