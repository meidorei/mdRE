//! Table dialects with explicit cell markers. Read only structural properties,
//! never retain producer-provided style, class or active attributes.
use super::{Kind::*, Reader, invalid, md, pipe_cells};
use crate::model::{Alignment, Cell, MAX_CELLS, MAX_COLUMNS};
use regex::Regex;
use std::{io::Result, sync::LazyLock};

pub(super) fn count(s: &str, max: usize) -> Result<usize> {
    s.trim()
        .parse::<usize>()
        .ok()
        .filter(|v| *v > 0 && *v <= max)
        .ok_or_else(|| invalid("Invalid table span"))
}

fn percentage(value: &str) -> f64 {
    value
        .trim()
        .strip_suffix('%')
        .and_then(|n| n.trim().parse().ok())
        .unwrap_or_default()
}

fn style(props: &str, c: &mut Cell<String>, width: &mut f64) {
    for (name, value) in props.split(';').filter_map(|p| p.split_once(':')) {
        if name.trim().eq_ignore_ascii_case("text-align") {
            c.align = Alignment::parse(value);
        } else if name.trim().eq_ignore_ascii_case("width") {
            *width = percentage(value);
        }
    }
}

fn textile<'a>(s: &'a str, c: &mut Cell<String>, width: &mut f64) -> Result<&'a str> {
    let Some((meta, body)) = s.split_once(". ") else {
        return Ok(s);
    };
    if meta.is_empty() {
        return Ok(s);
    }
    let (meta, css) = meta
        .strip_suffix('}')
        .and_then(|s| s.split_once('{'))
        .unwrap_or((meta, ""));
    if (meta.is_empty() && css.is_empty())
        || !meta
            .chars()
            .all(|ch| matches!(ch, '<' | '>' | '=' | '_' | '/' | '\\' | '0'..='9'))
    {
        return Ok(s);
    }
    style(css, c, width);
    let mut props = meta;
    while let Some(first) = props.chars().next() {
        props = &props[1..];
        match first {
            '_' => c.header = true,
            '<' => c.align = Alignment::Left,
            '>' => c.align = Alignment::Right,
            '=' => c.align = Alignment::Center,
            '/' | '\\' => {
                let digits = props.bytes().take_while(u8::is_ascii_digit).count();
                let (n, tail) = props.split_at(digits);
                if first == '/' {
                    c.rowspan = count(n, MAX_CELLS)?;
                } else {
                    c.colspan = count(n, MAX_COLUMNS)?;
                }
                props = tail;
            }
            _ => return Err(invalid("Invalid Textile table properties")),
        }
    }
    Ok(body)
}
fn wiki<'a>(s: &'a str, c: &mut Cell<String>, width: &mut f64) -> Result<&'a str> {
    let Some((props, body)) = s
        .split_once('|')
        .filter(|(a, _)| a.contains('=') && !a.contains(['[', '{']))
    else {
        return Ok(s);
    };
    static PROP: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(
            r#"(?i)(?:^|\s)(colspan|rowspan|align|style|width)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s]+))"#,
        )
        .unwrap()
    });
    for cap in PROP.captures_iter(props) {
        let value = cap.iter().skip(2).flatten().next().unwrap().as_str();
        match cap[1].to_ascii_lowercase().as_str() {
            "colspan" => c.colspan = count(value, MAX_COLUMNS)?,
            "rowspan" => c.rowspan = count(value, MAX_CELLS)?,
            "align" => c.align = Alignment::parse(value),
            "style" => style(value, c, width),
            "width" => *width = percentage(value),
            _ => {}
        }
    }
    Ok(body)
}

/// An Org alignment/width cookie occupies a whole metadata row. Never
/// consume a row containing prose or a literal tag in a different cell.
fn org_columns(fields: &[&str]) -> Option<Vec<(Alignment, f64)>> {
    let mut seen = false;
    let mut columns = vec![];
    for field in fields {
        let field = field.trim();
        if field.is_empty() {
            columns.push((Alignment::Default, 0.));
            continue;
        }
        let value = field.strip_prefix('<')?.strip_suffix('>')?;
        let (align, count) = match value.as_bytes().first()? {
            b'l' => (Alignment::Left, &value[1..]),
            b'r' => (Alignment::Right, &value[1..]),
            b'c' => (Alignment::Center, &value[1..]),
            _ => (Alignment::Default, value),
        };
        let width = if count.is_empty() {
            0
        } else {
            count.parse::<u16>().ok()?
        };
        columns.push((align, f64::from(width)));
        seen = true;
    }
    seen.then_some(columns)
}

impl Reader {
    pub(super) fn pipe_table(
        &mut self,
        input: &[&str],
        caption: String,
        spans: Option<&str>,
    ) -> Result<String> {
        let mut rows: Vec<Vec<Cell<String>>> = Vec::new();
        let mut previous: Vec<(usize, usize)> = Vec::new();
        let mut widths = Vec::new();
        let mut cookies = None;
        let mut total = 0usize;
        for line in input {
            let line = line.trim();
            if line
                .chars()
                .all(|c| matches!(c, '-' | '|' | '+' | ':' | ' '))
            {
                if self.kind == Org && !rows.is_empty() {
                    for cell in rows.iter_mut().flatten() {
                        cell.header = true;
                    }
                }
                continue;
            }
            let middle = &line[1..line.len() - 1];
            let mut row: Vec<Cell<String>> = Vec::new();
            let mut positions = Vec::new();
            let mut pos = 0usize;
            let fields = pipe_cells(middle, self.kind);
            total += fields.len();
            if fields.len() > MAX_COLUMNS || total > MAX_CELLS {
                return Err(invalid("Oversized table"));
            }
            if self.kind == Org
                && cookies.is_none()
                && let Some(found) = org_columns(&fields)
            {
                cookies = Some(found);
                continue;
            }
            let mut fields = fields.into_iter().peekable();
            while let Some(field) = fields.next() {
                let mut c = Cell::new(String::new());
                let mut s = field.trim();
                if self.kind == Textile {
                    let mut width = 0.;
                    s = textile(field.trim_start(), &mut c, &mut width)?.trim();
                    if rows.is_empty() {
                        widths.push(width);
                    }
                } else if self.kind == Doku {
                    c.header = line.as_bytes()[pos] == b'^';
                    pos += field.len() + 1;
                    c.align = match (field.starts_with("  "), field.ends_with("  ")) {
                        (true, true) => Alignment::Center,
                        (true, false) => Alignment::Right,
                        (false, true) => Alignment::Left,
                        _ => Alignment::Default,
                    };

                    while fields.peek().is_some_and(|s| s.is_empty()) {
                        fields.next();
                        pos += 1;
                        c.colspan += 1;
                    }

                    if s == ":::" {
                        let x = positions.len();
                        let &(y, i) = previous
                            .get(x)
                            .ok_or_else(|| invalid("Orphan DokuWiki continuation"))?;
                        let origin = &mut rows[y][i];
                        if origin.colspan != c.colspan {
                            return Err(invalid("Inconsistent DokuWiki span"));
                        }
                        origin.rowspan += 1;
                        positions.resize(x + c.colspan, (y, i));
                        continue;
                    }
                    positions.resize(positions.len() + c.colspan, (rows.len(), row.len()));
                }
                c.body = self.inline(&s.replace("\\vert{}", "|"))?;
                row.push(c);
            }
            previous = positions;
            rows.push(row);
        }
        if let Some(spans) = spans {
            restore_org_spans(&mut rows, spans)?;
        }
        if rows.is_empty() {
            return Ok(caption);
        }
        let mut table = crate::model::Table::layout(rows, caption)?;
        if let Some(cols) = cookies.filter(|cols| cols.len() == table.columns.len()) {
            for (x, (a, w)) in cols.into_iter().enumerate() {
                table.columns[x] = a;
                for row in &mut table.rows {
                    row[x].align = a;
                }
                widths.push(w);
            }
        }
        table.set_widths(&widths);
        md::render_grid(table)
    }

    pub(super) fn wiki_table(&mut self, lines: &[&str]) -> Result<String> {
        let mut rows = Vec::new();
        let mut row: Vec<Cell<String>> = Vec::new();
        let mut caption = String::new();
        let mut count = 0;
        let mut started = false;
        let mut widths = Vec::new();
        for line in lines {
            let line = line.trim();
            if line.starts_with("|-") {
                if started || !row.is_empty() {
                    rows.push(std::mem::take(&mut row));
                }
                started = true;
            } else if let Some(title) = line.strip_prefix("|+") {
                caption =
                    self.inline(wiki(title, &mut Cell::new(String::new()), &mut 0.)?.trim())?;
            } else if line.starts_with(['!', '|']) {
                let header = line.starts_with('!');
                let split = if header { "!!" } else { "||" };
                for field in line[1..].split(split) {
                    count += 1;
                    if count > MAX_CELLS || row.len() >= MAX_COLUMNS {
                        return Err(invalid("Oversized wiki table"));
                    }
                    let mut c = Cell {
                        header,
                        ..Cell::new(String::new())
                    };
                    let mut width = 0.;
                    let text = wiki(field, &mut c, &mut width)?;
                    widths.push(width);
                    c.body = self.inline(text.trim())?;
                    row.push(c);
                }
            } else if !line.is_empty()
                && let Some(last) = row.last_mut()
            {
                last.body.push_str("<br>");
                last.body.push_str(&self.inline(line)?);
            }
        }
        if started || !row.is_empty() {
            rows.push(row);
        }
        if rows.is_empty() {
            return Ok(caption);
        }
        let mut table = crate::model::Table::layout(rows, caption)?;
        let mut widths = widths.into_iter();
        let mut columns = vec![0.; table.columns.len()];
        for row in &table.rows {
            for (x, cell) in row.iter().enumerate().filter(|(_, c)| c.origin()) {
                let w = widths.next().unwrap_or_default();
                if w > 0. && cell.colspan == 1 && columns[x] == 0. {
                    columns[x] = w;
                }
            }
        }
        table.set_widths(&columns);
        md::render_grid(table)
    }
}
/// Read older mdRE exports. New documents use a table.el grid. Validate
/// old coordinates against the current table so edits cannot hide text.
pub(super) fn restore_org_spans(rows: &mut [Vec<Cell<String>>], spans: &str) -> Result<()> {
    let mut covered: Vec<_> = rows.iter().map(|row| vec![false; row.len()]).collect();
    for item in spans.split_whitespace() {
        let mut fields = item.split(',');
        let mut next = |max| count(fields.next().unwrap_or(""), max);
        let y = next(rows.len())? - 1;
        let x = next(rows[y].len())? - 1;
        let height = next(rows.len() - y)?;
        let width = next(rows[y].len() - x)?;
        if fields.next().is_some() || width * height < 2 {
            return Err(invalid("Invalid Org table span"));
        }
        for dy in 0..height {
            for dx in 0..width {
                let c = rows[y + dy]
                    .get_mut(x + dx)
                    .ok_or_else(|| invalid("Truncated Org table span"))?;
                if covered[y + dy][x + dx] || c.rowspan > 1 || c.colspan > 1 {
                    return Err(invalid("Overlapping Org table spans"));
                }
                if dx == 0 && dy == 0 {
                    c.rowspan = height;
                    c.colspan = width;
                } else {
                    if !c.body.is_empty() {
                        return Err(invalid(
                            "An Org cell inside a recorded span has been edited",
                        ));
                    }
                    covered[y + dy][x + dx] = true;
                }
            }
        }
    }
    for (row, mask) in rows.iter_mut().zip(covered) {
        let mut mask = mask.into_iter();
        row.retain(|_| !mask.next().unwrap());
    }
    Ok(())
}
