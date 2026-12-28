//! Read tabular/longtable structure at group depth zero. In particular,
//! delimiters in a URL, a nested command or a comment are not cell breaks.
use super::super::tables::count;
use super::{Tex, arg, group, invalid, md, split_fields};
use crate::model::{Alignment, Cell, MAX_CELLS, MAX_COLUMNS};
use std::io::Result;

fn lines(input: &str) -> Result<Vec<&str>> {
    let mut rows = Vec::new();
    let mut start = 0;
    let mut depth = 0usize;
    let mut i = 0;
    while i < input.len() {
        match input.as_bytes()[i] {
            b'\\' => {
                if depth == 0 {
                    let rest = &input[i..];
                    if let Some(cmd) = [r"\\", r"\tabularnewline", r"\cr"].into_iter().find(|cmd| {
                        rest.starts_with(cmd)
                            && (*cmd == r"\\"
                                || !rest
                                    .as_bytes()
                                    .get(cmd.len())
                                    .is_some_and(u8::is_ascii_alphabetic))
                    }) {
                        rows.push(&input[start..i]);
                        if rows.len() > MAX_CELLS {
                            return Err(invalid("Too many LaTeX rows"));
                        }
                        i += cmd.len();
                        let mut after = &input[i..];
                        if after.starts_with('[') {
                            group(&mut after, '[', ']');
                        }
                        i = input.len() - after.len();
                        start = i;
                        continue;
                    }
                }
                i += 1;
            }
            b'%' => {
                let rest = &input[i..];
                i += rest.find('\n').unwrap_or(rest.len());
            }
            b'{' => depth += 1,
            b'}' => depth = depth.saturating_sub(1),
            _ => {}
        }
        i += 1;
    }
    if start < input.len() {
        rows.push(&input[start..]);
    }
    Ok(rows)
}
fn align(c: char) -> Option<Alignment> {
    match c {
        'r' => Some(Alignment::Right),
        'c' => Some(Alignment::Center),
        'l' => Some(Alignment::Left),
        'p' | 'm' | 'b' | 'X' => Some(Alignment::Default),
        _ => None,
    }
}
#[derive(Default, Clone)]
struct Columns {
    align: Vec<Alignment>,
    widths: Vec<f64>,
    relative: Option<bool>,
    mixed: bool,
}

fn width(value: &str) -> Option<(bool, f64)> {
    let s = value.trim();
    for unit in [r"\linewidth", r"\textwidth", r"\columnwidth"] {
        if let Some(factor) = s.strip_suffix(unit) {
            return Some((true, factor.trim().parse().ok()?));
        }
    }
    // A common longtable preamble uses (\linewidth - N\tabcolsep) *
    // \real{fraction}. Read the constant ratio without evaluating TeX.
    if s.starts_with(r"(\linewidth")
        && let Some((_, factor)) = s.rsplit_once(r"\real{")
    {
        return Some((true, factor.strip_suffix('}')?.trim().parse().ok()?));
    }
    Some((false, crate::model::Length::parse(s)?.points(432.)))
}

fn columns(mut spec: &str, level: usize) -> Result<Columns> {
    if level > 8 {
        return Err(invalid("Nested LaTeX column definitions"));
    }
    let mut result = Columns::default();
    let mut next = None;
    while let Some(c) = spec.chars().next() {
        if c == '{' && group(&mut spec, '{', '}').is_some() {
            continue;
        }
        spec = &spec[c.len_utf8()..];
        if c == '>' {
            let modifier = group(&mut spec, '{', '}').unwrap_or_default();
            next = if modifier.contains(r"\centering") {
                Some(Alignment::Center)
            } else if modifier.contains(r"\raggedleft") {
                Some(Alignment::Right)
            } else if modifier.contains(r"\raggedright") {
                Some(Alignment::Left)
            } else {
                None
            };
        } else if c == '*' {
            let n = count(arg(&mut spec)?, MAX_COLUMNS)?;
            let nested = columns(arg(&mut spec)?, level + 1)?;
            if result.align.len() + n * nested.align.len() > MAX_COLUMNS {
                return Err(invalid("Too many LaTeX columns"));
            }
            result.mixed |= nested.mixed
                || matches!((result.relative, nested.relative), (Some(a),Some(b)) if a != b);
            result.relative = result.relative.or(nested.relative);
            for _ in 0..n {
                result.align.extend_from_slice(&nested.align);
                result.widths.extend_from_slice(&nested.widths);
            }
        } else if let Some(a) = align(c) {
            if result.align.len() >= MAX_COLUMNS {
                return Err(invalid("Too many LaTeX columns"));
            }
            result.align.push(next.take().unwrap_or(a));
            let size = if matches!(c, 'p' | 'm' | 'b') {
                group(&mut spec, '{', '}').and_then(width)
            } else {
                None
            };
            if let Some((relative, value)) = size {
                result.mixed |= result.relative.is_some_and(|v| v != relative);
                result.relative = Some(relative);
                result.widths.push(value);
            } else {
                result.widths.push(0.);
            }
        }
    }
    Ok(result)
}
fn trim(mut s: &str) -> &str {
    loop {
        s = s.trim();
        if !s.starts_with('%') {
            return s;
        }
        s = s.split_once('\n').map_or("", |(_, s)| s);
    }
}
fn properties<'a>(field: &'a str, cell: &mut Cell<String>) -> Result<&'a str> {
    let mut s = trim(field);
    for _ in 0..2 {
        if let Some(mut rest) = s.strip_prefix(r"\multicolumn") {
            cell.colspan = count(arg(&mut rest)?, MAX_COLUMNS)?;
            cell.align = columns(arg(&mut rest)?, 0)?
                .align
                .into_iter()
                .next()
                .unwrap_or_default();
            s = trim(arg(&mut rest)?);
            if !rest.trim().is_empty() {
                return Err(invalid("Unexpected content after multicolumn"));
            }
        } else if let Some(mut rest) = s.strip_prefix(r"\multirow") {
            group(&mut rest, '[', ']');
            cell.rowspan = count(arg(&mut rest)?, MAX_CELLS)?;
            group(&mut rest, '[', ']');
            arg(&mut rest)?;
            group(&mut rest, '[', ']');
            s = trim(arg(&mut rest)?);
            if !rest.trim().is_empty() {
                return Err(invalid("Unexpected content after multirow"));
            }
        } else {
            break;
        }
    }
    Ok(s)
}
impl Tex {
    pub(super) fn table(&mut self, mut body: &str, depth: usize) -> Result<String> {
        group(&mut body, '[', ']');
        let spec = group(&mut body, '{', '}').unwrap_or_default();
        let cols = columns(spec, 0)?;
        let align = cols.align;
        let mut caption = String::new();
        let mut rows: Vec<Vec<Cell<String>>> = Vec::new();
        let mut skip_repeated_head = false;
        let mut header_end = 0;
        let mut until = [0usize; MAX_COLUMNS];
        let mut total = 0usize;
        for raw in lines(body)? {
            let mut line = trim(raw);
            while let Some(cmd) = [
                r"\hline",
                r"\toprule",
                r"\bottomrule",
                r"\midrule",
                r"\endfirsthead",
                r"\endhead",
                r"\endlastfoot",
                r"\endfoot",
                r"\noalign",
                r"\cline",
                r"\addlinespace",
                r"\caption",
            ]
            .into_iter()
            .find(|c| line.starts_with(c))
            {
                line = &line[cmd.len()..];
                match cmd {
                    r"\endfirsthead" => {
                        header_end = rows.len();
                        skip_repeated_head = true;
                    }
                    r"\endhead" => {
                        if !skip_repeated_head {
                            header_end = rows.len();
                        }
                        skip_repeated_head = false;
                    }
                    r"\midrule" if header_end == 0 => header_end = rows.len(),
                    r"\noalign" | r"\cline" => {
                        arg(&mut line)?;
                    }
                    r"\caption" => {
                        group(&mut line, '[', ']');
                        let text = arg(&mut line)?;
                        if !skip_repeated_head {
                            caption = self.parse(text, depth + 1, None)?;
                        }
                    }
                    _ => {
                        group(&mut line, '[', ']');
                    }
                }
                line = trim(line);
            }
            if line.is_empty() || skip_repeated_head {
                continue;
            }
            let y = rows.len();
            let mut x = 0usize;
            let mut row = Vec::new();
            for field in split_fields(line) {
                let mut c = Cell::new(String::new());
                c.align = align.get(x).copied().unwrap_or(Alignment::Default);
                let text = properties(field, &mut c)?;
                let end = x + c.colspan;
                if end > MAX_COLUMNS {
                    return Err(invalid("LaTeX table too wide"));
                }
                if until[x] > y {
                    if !text.is_empty() || until[x..end].iter().any(|v| *v <= y) {
                        return Err(invalid("Conflicting LaTeX multirow cells"));
                    }
                } else {
                    if until[x..end].iter().any(|v| *v > y) {
                        return Err(invalid("Overlapping LaTeX cells"));
                    }
                    until[x..end].fill(y + c.rowspan);
                    c.body = self.parse(text, depth + 1, None)?;
                    row.push(c);
                }
                x = end;
            }
            total += x;
            if total > MAX_CELLS {
                return Err(invalid("Too many LaTeX cells"));
            }
            rows.push(row);
        }
        for cell in rows.iter_mut().take(header_end).flatten() {
            cell.header = true;
        }
        let mut table = crate::model::Table::layout(rows, caption)?;
        if !cols.mixed {
            table.set_widths(&cols.widths);
        }
        md::render_grid(table)
    }
}
