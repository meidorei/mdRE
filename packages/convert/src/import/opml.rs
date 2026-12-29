//! OPML notes can be HTML or separate Markdown fragments. Normalize each
//! fragment before combining them into one editor buffer.
use super::{attr, check_len, child, children, html, invalid, markdown, tag, xml};
use crate::{
    model::{HeadingIds, MAX_CELLS, MAX_COLUMNS},
    rst_grid::columns,
};
use pulldown_cmark::{Event, Options, Parser, Tag};
use regex::Regex;
use roxmltree::Node;
use std::{collections::HashMap, fmt::Write, io::Result, sync::LazyLock};

fn is_html(input: &str) -> bool {
    input.contains('<')
        && Parser::new_ext(input, Options::ENABLE_MATH)
            .any(|event| matches!(event, Event::Html(_) | Event::InlineHtml(_)))
}

// A Pandoc OPML outline starts its own note numbering at one. Use
// parser offsets to rename references and declarations together without
// interpreting examples in verbatim text or fenced code.
fn notes(input: &str, ids: &mut HeadingIds) -> Result<String> {
    if !input.contains("[^") {
        return Ok(input.to_owned());
    }
    let mut out = String::new();
    let mut names = HashMap::new();
    let mut last = 0;
    let parser = Parser::new_ext(input, Options::ENABLE_FOOTNOTES | Options::ENABLE_MATH);
    for (event, range) in parser.into_offset_iter() {
        let name = match event {
            Event::FootnoteReference(name) | Event::Start(Tag::FootnoteDefinition(name)) => name,
            _ => continue,
        };
        let Some(rest) = input[range.clone()].strip_prefix("[^") else {
            continue;
        };
        let Some(end) = rest.find(']') else { continue };
        let label = names.entry(name.to_lowercase()).or_insert_with(|| {
            let base: String = name
                .chars()
                .filter(|c| c.is_alphanumeric() || matches!(c, '-' | '_'))
                .take(120)
                .collect();
            ids.next(if base.is_empty() { "note" } else { &base })
        });
        let start = range.start + 2;
        out.push_str(&input[last..start]);
        out.push_str(label);
        last = start + end;
        check_len(out.len())?;
    }
    out.push_str(&input[last..]);
    Ok(out)
}

// The dash row in a Pandoc simple table describes display columns.
// If a separator cuts through a word, leave the entire paragraph alone.
fn simple_table(block: &str) -> Result<Option<String>> {
    static RULE: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"^ {0,3}---+( +---+)+ *$").unwrap());
    static COLUMN: LazyLock<Regex> = LazyLock::new(|| Regex::new("-+").unwrap());
    let Some(rule) = block.lines().nth(1).filter(|s| RULE.is_match(s)) else {
        return Ok(None);
    };
    let fields: Vec<_> = COLUMN
        .find_iter(rule)
        .take(MAX_COLUMNS + 1)
        .map(|m| m.range())
        .collect();
    if fields.len() > MAX_COLUMNS {
        return Err(invalid("Too many outline table columns"));
    }
    let mut rows = Vec::new();
    let mut align = Vec::new();
    for (i, line) in block.lines().enumerate() {
        if i == 1 {
            continue;
        }
        if (rows.len() + 1) * fields.len() > MAX_CELLS {
            return Err(invalid("Too many outline table cells"));
        }
        let mut cells = vec![String::new(); fields.len()];
        let mut col = 0;
        let mut x = 0;
        for c in line.chars() {
            let width = columns(c);
            if width > 0 {
                while col < fields.len() && x >= fields[col].end {
                    col += 1;
                }
            }
            if col < fields.len()
                && (x >= fields[col].start || width == 0)
                && x + width <= fields[col].end
            {
                cells[col].push(c);
            } else if c != ' ' {
                return Ok(None);
            }
            x += width;
        }
        for (j, cell) in cells.iter_mut().enumerate() {
            if i == 0 {
                let left = cell.starts_with(' ');
                let right = cell.ends_with(' ')
                    || cell.chars().map(columns).sum::<usize>() < fields[j].len();
                align.push(match (left, right) {
                    (true, true) => "center",
                    (true, false) => "right",
                    (false, true) => "left",
                    (false, false) => "",
                });
            }
            *cell = cell.trim().replace("\\|", "|");
        }
        rows.push(cells);
    }
    if rows.len() < 2 || rows[0].iter().all(String::is_empty) {
        return Ok(None);
    }
    Ok(Some(markdown::table(&rows, &align)?))
}

fn note(raw: &str, ids: &mut HeadingIds) -> Result<String> {
    let html;
    let input = if is_html(raw) {
        html = html::markdown(raw)?;
        &html
    } else {
        raw
    };
    if !input.contains("--- ---") && !input.contains("---  ") {
        return notes(input, ids);
    }
    let mut code = Parser::new(input)
        .into_offset_iter()
        .filter_map(|(event, range)| {
            matches!(event, Event::Start(Tag::CodeBlock(_))).then_some(range)
        })
        .peekable();
    let mut body = String::new();
    let mut pos = 0;
    for block in input.split("\n\n") {
        if pos > 0 {
            body.push_str("\n\n");
        }
        while code.peek().is_some_and(|r| r.end <= pos) {
            code.next();
        }
        if code.peek().is_none_or(|r| r.start >= pos + block.len())
            && let Some(table) = simple_table(block)?
        {
            body.push_str(&table);
        } else {
            body.push_str(block);
        }
        pos += block.len() + 2;
        check_len(body.len())?;
    }
    notes(&body, ids)
}

pub(super) fn read(input: &str) -> Result<String> {
    fn outline(
        out: &mut String,
        n: Node<'_, '_>,
        level: usize,
        ids: &mut HeadingIds,
    ) -> Result<()> {
        let raw = attr(n, "text").or_else(|| attr(n, "title")).unwrap_or("");
        let mut label = if is_html(raw) {
            html::markdown(raw)?
        } else {
            markdown::escape(raw)
        };
        if let Some(url) = attr(n, "_url")
            .or_else(|| attr(n, "url"))
            .or_else(|| attr(n, "htmlUrl"))
        {
            label = markdown::link(&label, url);
        }
        if !label.is_empty() {
            if level <= 6 {
                writeln!(out, "{} {label}\n", "#".repeat(level)).unwrap();
            } else {
                writeln!(out, "{}- {label}", "  ".repeat(level - 7)).unwrap();
            }
        }
        if let Some(raw) = attr(n, "_note").or_else(|| attr(n, "note")) {
            let body = note(raw, ids)?;
            writeln!(out, "{body}\n").unwrap();
        }
        check_len(out.len())?;
        for node in children(n).filter(|n| tag(*n) == "outline") {
            outline(out, node, level + 1, ids)?;
        }
        Ok(())
    }
    let doc = xml(input)?;
    let root = doc.root_element();
    if tag(root) != "opml" {
        return Err(invalid("Expected an OPML document"));
    }
    let body = child(root, "body").ok_or_else(|| invalid("Missing outline body"))?;
    let mut out = String::new();
    if let Some(title) = child(root, "head")
        .and_then(|h| child(h, "title"))
        .and_then(|n| n.text())
    {
        markdown::metadata(&mut out, [("title", title)]);
    }
    let mut ids = HeadingIds::default();
    for n in children(body).filter(|n| tag(*n) == "outline") {
        outline(&mut out, n, 1, &mut ids)?;
    }
    Ok(out)
}
