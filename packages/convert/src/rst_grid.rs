//! reStructuredText and Org table.el grids encode spans in their borders.
//! Count display columns (especially Han and kana), not UTF-8 bytes.
use crate::{
    invalid,
    model::{Cell, Line, MAX_CELLS, MAX_COLUMNS, Table},
};
use std::{collections::BTreeSet, fmt::Write, io::Result};

pub(crate) fn columns(c: char) -> usize {
    match c as u32 {
        0x300..=0x36f
        | 0x1ab0..=0x1aff
        | 0x1dc0..=0x1dff
        | 0x200b..=0x200f
        | 0x20d0..=0x20ff
        | 0xfe00..=0xfe0f
        | 0xfe20..=0xfe2f => 0,
        0x1100..=0x115f
        | 0x2329..=0x232a
        | 0x2e80..=0x303e
        | 0x3040..=0xa4cf
        | 0xac00..=0xd7a3
        | 0xf900..=0xfaff
        | 0xfe10..=0xfe19
        | 0xfe30..=0xfe6f
        | 0xff01..=0xff60
        | 0xffe0..=0xffe6
        | 0x1f300..=0x1faff
        | 0x20000..=0x3fffd => 2,
        _ => 1,
    }
}
fn width(s: &str) -> usize {
    s.chars().map(columns).sum()
}

fn border(t: &Table, y: usize, widths: &[usize], out: &mut String) {
    let n = widths.len();
    let line = if y > 0 && y == t.headers { '=' } else { '-' };
    let edges = |x: usize| y == 0 || y == t.rows.len() || t.rows[y][x].dy == 0;
    // A row entirely covered from above has no horizontal stroke. Keep
    // the corner '+' markers so it is not parsed as a blank line in a cell.
    let covered = y < t.rows.len() && t.rows[y].iter().all(|c| c.dy > 0);
    for x in 0..=n {
        let vertical = x == 0
            || x == n
            // If every row spans this edge, only the outer borders can
            // communicate the number and positions of the physical columns.
            || ((y==0 || y==t.rows.len()) && t.rows.iter().all(|row|row[x].dx!=0))
            || (y > 0 && t.rows[y - 1][x].dx == 0)
            || (y < t.rows.len() && t.rows[y][x].dx == 0);
        let horizontal = (x > 0 && edges(x - 1)) || (x < n && edges(x));
        out.push(match (vertical, horizontal) {
            (true, true) => '+',
            (true, false) if covered => '+',
            (true, false) => '|',
            (false, true) => line,
            (false, false) => ' ',
        });
        if let Some(w) = widths.get(x) {
            out.extend(std::iter::repeat_n(if edges(x) { line } else { ' ' }, *w));
        }
    }
    out.push('\n');
}

pub fn column_option(t: &Table) -> String {
    if t.widths.is_empty() {
        return String::new();
    }
    let mut option = String::from("   :widths:");
    let divisor = if t.widths.iter().all(|w| w % 100 == 0) {
        100
    } else {
        1
    };
    for width in &t.widths {
        write!(option, " {}", width / divisor).unwrap();
    }
    option.push('\n');
    option
}

pub fn write(
    t: &Table,
    caption: &str,
    org: bool,
    mut render: impl FnMut(&Line) -> Result<String>,
) -> Result<String> {
    let mut widths = vec![3; t.columns.len()];
    let mut bodies = Vec::new();
    for row in &t.rows {
        for (x, c) in row.iter().enumerate().filter(|(_, c)| c.origin()) {
            let text = render(&c.body)?.replace(['\r', '\n', '\t'], " ");
            let size = width(&text);
            let span = &mut widths[x..x + c.colspan];
            let available = span.iter().sum::<usize>() + c.colspan - 1;
            let extra = (size + 2).saturating_sub(available);
            if extra > 0 {
                for w in span {
                    *w += extra.div_ceil(c.colspan);
                }
            }
            bodies.push((text, size));
        }
    }
    let row_len = widths.iter().sum::<usize>() + widths.len() + 5;
    if row_len.saturating_mul(2 * t.rows.len() + 1) > 64 * 1024 * 1024 {
        return Err(invalid("Grid table would exceed the text size limit"));
    }
    let mut bodies = bodies.into_iter();
    let mut out = String::new();
    for (y, row) in t.rows.iter().enumerate() {
        border(t, y, &widths, &mut out);
        for (x, c) in row.iter().enumerate().filter(|(_, c)| c.dx == 0) {
            let size = widths[x..x + c.colspan].iter().sum::<usize>() + c.colspan - 1;
            out.push('|');
            if c.dy == 0 {
                let (text, n) = bodies.next().unwrap();
                // In a multi-row Org cell a trailing blank before the
                // continuation can make a closing emphasis marker literal.
                let left = if org && c.rowspan > 1 { size - n } else { 1 };
                out.extend(std::iter::repeat_n(' ', left));
                out.push_str(&text);
                out.extend(std::iter::repeat_n(' ', size - n - left));
            } else {
                out.extend(std::iter::repeat_n(' ', size));
            }
        }
        out.push_str("|\n");
    }
    border(t, t.rows.len(), &widths, &mut out);
    out.pop();
    if caption.is_empty() && (org || t.widths.is_empty()) {
        return Ok(out);
    }
    if org {
        return Ok(format!("#+CAPTION: {caption}\n{out}"));
    }
    let mut table = format!(
        "{}\n{}",
        format!(".. table:: {caption}").trim_end(),
        column_option(t)
    );
    for line in out.lines() {
        write!(table, "\n   {line}").unwrap();
    }
    Ok(table)
}

fn divider(s: &str) -> bool {
    s.contains('+')
        && (s.contains(['-', '=']) || s.starts_with('+') && s.ends_with('+') && s.contains(' '))
        && s.bytes()
            .all(|c| matches!(c, b'+' | b'-' | b'=' | b' ' | b'|' | b':'))
}
fn fields<'a>(line: &'a str, edges: &[usize]) -> Result<Vec<(usize, usize, &'a str)>> {
    for wide in [true, false] {
        let mut out = Vec::new();
        let mut column = 0usize;
        let mut last = None;
        let mut x = 0;
        for (i, ch) in line.char_indices() {
            if ch == '|'
                && let Ok(k) = edges.binary_search(&column)
            {
                if let Some(start) = last {
                    out.push((x, k, line[start..i].trim()));
                }
                last = Some(i + 1);
                x = k;
            }
            column += if wide { columns(ch) } else { 1 };
        }
        if last == Some(line.len()) && x + 1 == edges.len() && !out.is_empty() {
            return Ok(out);
        }
    }
    Err(invalid("Misaligned grid table"))
}

pub fn read(
    lines: &[&str],
    caption: String,
    mut parse: impl FnMut(&str) -> Result<String>,
) -> Result<Table<String>> {
    let lines = lines.iter().map(|l| l.trim()).collect::<Vec<_>>();
    let mut cuts = Vec::new();
    let mut edges = BTreeSet::new();
    for (i, line) in lines.iter().enumerate().filter(|(_, s)| divider(s)) {
        cuts.push(i);
        for (k, _) in line.match_indices('+') {
            edges.insert(k);
            if edges.len() > MAX_COLUMNS + 1 {
                return Err(invalid("Grid table is too wide"));
            }
        }
    }
    if cuts.len() < 2 || cuts[0] != 0 || cuts.last() != Some(&(lines.len() - 1)) || edges.len() < 2
    {
        return Err(invalid("Incomplete grid table"));
    }
    let edges: Vec<_> = edges.into_iter().collect();
    let n = edges.len() - 1;
    if n * (cuts.len() - 1) > MAX_CELLS {
        return Err(invalid("Grid table is too large"));
    }
    let mut rows: Vec<Vec<Cell<String>>> = Vec::new();
    let mut previous: Vec<(usize, usize)> = Vec::new();
    let mut header = 0;
    for range in cuts.windows(2) {
        let (start, end) = (range[0], range[1]);
        if start + 1 == end {
            return Err(invalid("Missing grid table row"));
        }
        let bar = lines[start].as_bytes();
        if bar.len() != edges[n] + 1 {
            return Err(invalid("Inconsistent grid borders"));
        }
        let mut row = Vec::new();
        let mut positions = Vec::new();
        let mut parts = Vec::new();
        for line in &lines[start + 1..end] {
            if !line.starts_with('|') {
                return Err(invalid("Invalid grid cell"));
            }
            let values = fields(line, &edges)?;
            if parts.is_empty() {
                for (x, k, s) in values {
                    parts.push((x, k, s.to_owned()));
                }
            } else {
                if parts.len() != values.len() {
                    return Err(invalid("Inconsistent grid row"));
                }
                for ((x, k, text), (a, b, value)) in parts.iter_mut().zip(values) {
                    if *x != a || *k != b {
                        return Err(invalid("Inconsistent grid column"));
                    }
                    if !value.is_empty() {
                        if !text.is_empty() {
                            text.push(' ');
                        }
                        text.push_str(value);
                    }
                }
            }
        }
        for (x, k, s) in parts {
            let value = parse(&s)?;
            if bar[edges[x] + 1] == b' ' {
                let &(r, col) = previous
                    .get(x)
                    .ok_or_else(|| invalid("Missing grid origin"))?;
                let origin = &mut rows[r][col];
                if origin.colspan != k - x {
                    return Err(invalid("Invalid grid continuation"));
                }
                origin.rowspan += 1;
                if !value.is_empty() {
                    if !origin.body.is_empty() {
                        origin.body.push(' ');
                    }
                    origin.body.push_str(&value);
                }
                positions.resize(k, (r, col));
            } else {
                positions.resize(k, (rows.len(), row.len()));
                row.push(Cell {
                    colspan: k - x,
                    ..Cell::new(value)
                });
            }
        }
        rows.push(row);
        previous = positions;
        if lines[end].contains('=') {
            header = rows.len();
        }
    }
    for cell in rows.iter_mut().take(header).flatten() {
        cell.header = true;
    }
    Table::layout(rows, caption)
}
