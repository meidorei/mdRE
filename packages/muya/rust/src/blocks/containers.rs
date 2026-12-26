//! Complete Markdown containers. Lazy continuation lines and ambiguous
//! indentation go to Muya's full lexer, including the surrounding document.
use super::{BlockOptions, Line, MAX_BLOCKS, PARAGRAPH, paragraph_or_heading};
use std::iter::Peekable;

const QUOTE: usize = 10;
const LIST: usize = 11;
const LOOSE_LIST: usize = 12;
const TABLE: usize = 13;
const DOLLAR_MATH: usize = 15;
const ALERT: usize = 17;
const FENCED_QUOTE: usize = 18;
const MAX_DEPTH: usize = 16;

pub(super) enum Opening {
    Quote,
    Alert,
    FencedQuote,
    Math,
    List(u8),
    Table,
}

fn list_marker(line: &str) -> Option<(&str, u8)> {
    let (marker, _) = line.split_once(' ')?;
    let (&delimiter, digits) = marker.as_bytes().split_last()?;
    match delimiter {
        b'*' | b'+' | b'-' if digits.is_empty() => Some((marker, delimiter)),
        b'.' | b')' if (1..=9).contains(&digits.len()) && digits.iter().all(u8::is_ascii_digit) => {
            Some((marker, delimiter))
        }
        _ => None,
    }
}

pub(super) fn opening(line: &str, options: BlockOptions) -> Option<Opening> {
    if options.alerts
        && matches!(
            line,
            "> [!NOTE]" | "> [!TIP]" | "> [!IMPORTANT]" | "> [!WARNING]" | "> [!CAUTION]"
        )
    {
        return Some(Opening::Alert);
    }
    match line.as_bytes().first()? {
        b'>' if options.fenced_quotes && line == ">>>" => Some(Opening::FencedQuote),
        b'>' => Some(Opening::Quote),
        b'$' if options.dollar_math && matches!(line, "$" | "$$") => Some(Opening::Math),
        b'|' => Some(Opening::Table),
        b'*' | b'+' | b'-' | b'0'..=b'9' => Some(Opening::List(list_marker(line)?.1)),
        _ => None,
    }
}

fn plain(text: &str) -> bool {
    !text.ends_with(char::is_whitespace)
        && !text.ends_with('\u{feff}')
        && paragraph_or_heading(text) == Some(PARAGRAPH)
}

fn item(line: Line, delimiter: u8) -> Option<([usize; 3], usize)> {
    let (marker, suffix) = list_marker(line.text)?;
    if suffix != delimiter {
        return None;
    }
    let mut start = marker.len() + 1;
    let status = match line.text[start..].as_bytes() {
        [b'[', b' ', b']', b' ', ..] => 1,
        [b'[', b'x' | b'X', b']', b' ', ..] => 2,
        _ => 0,
    };
    if status != 0 {
        start += 4;
    }
    // All removed prefixes are ASCII, so their byte and UTF-16 lengths agree.
    plain(&line.text[start..]).then_some(([line.start + start, line.end, status], marker.len() + 1))
}

fn indentation(line: Line) -> usize {
    line.text.len() - line.text.trim_start_matches(' ').len()
}

fn dedent(line: Line, indent: usize) -> Line {
    Line {
        text: &line.text[indent..],
        start: line.start + indent,
        end: line.end,
    }
}

// A nested list follows its owning item's text and has its own extent.
// Only exact marker-width indentation is accepted. In particular, "2. ..."
// can be a continuation of a paragraph even where "1. ..." opens a list.
fn list<'a>(
    first: Line<'a>,
    delimiter: u8,
    depth: usize,
    lines: &mut Peekable<impl Iterator<Item = Line<'a>>>,
    spans: &mut Vec<[usize; 3]>,
) -> Option<usize> {
    if depth > MAX_DEPTH || spans.len() >= MAX_BLOCKS {
        return None;
    }
    let indent = indentation(first);
    let index = spans.len();
    spans.push([first.start + indent, first.end, LIST]);
    let mut line = first;
    let mut loose = false;
    let mut end;
    loop {
        if spans.len() >= MAX_BLOCKS || indentation(line) != indent {
            return None;
        }
        let (entry, width) = item(dedent(line, indent), delimiter)?;
        spans.push(entry);
        end = line.end;
        if let Some(child) = lines.next_if(|next| indentation(*next) > indent) {
            if indentation(child) != indent + width {
                return None;
            }
            let (marker, suffix) = list_marker(&child.text[indent + width..])?;
            if marker.len() > 1 && !matches!(marker, "1." | "1)") {
                return None;
            }
            end = list(child, suffix, depth + 1, lines, spans)?;
        }
        if depth > 1 {
            if lines.peek().is_none_or(|next| indentation(*next) < indent) {
                break;
            }
        } else {
            let mut gap = false;
            while lines.next_if(|next| next.text.is_empty()).is_some() {
                gap = true;
            }
            if gap
                && !matches!(lines.peek().and_then(|next| list_marker(next.text)), Some((_, d)) if d == delimiter)
            {
                // An indented continuation after a blank belongs to this list.
                if lines.peek().is_some_and(|next| indentation(*next) != 0) {
                    return None;
                }
                break;
            }
            loose |= gap;
        }
        let Some(next) = lines.next() else { break };
        line = next;
    }
    spans[index][1] = end;
    if loose {
        spans[index][2] = LOOSE_LIST;
    }
    Some(end)
}

fn alignment(cell: &str) -> Option<usize> {
    let trimmed = cell.trim_matches(' ');
    let dashes = trimmed.trim_start_matches(':').trim_end_matches(':');
    if dashes.is_empty() || !dashes.bytes().all(|b| b == b'-') {
        return None;
    }
    let align = usize::from(trimmed.starts_with(':')) + 2 * usize::from(trimmed.ends_with(':'));
    (trimmed.len() == dashes.len() + align.count_ones() as usize).then_some(align)
}

fn row(line: Line, separator: bool, spans: &mut Vec<[usize; 3]>) -> Option<usize> {
    let cells = line.text.strip_prefix('|')?.strip_suffix('|')?;
    let mut start = line.start + 1;
    let mut cursor = 0;
    let before = spans.len();
    for stop in cells
        .match_indices('|')
        .map(|(index, _)| index)
        .chain([cells.len()])
    {
        let cell = &cells[cursor..stop];
        if cell.ends_with('\\') {
            // A single backslash quotes the pipe even inside inline code.
            // The final pipe must delimit the row, never be part of a cell.
            if stop == cells.len() || cell.ends_with("\\\\") {
                return None;
            }
            continue;
        }
        cursor = stop + 1;
        if spans.len() >= MAX_BLOCKS {
            return None;
        }
        let end = start + cell.encode_utf16().count();
        let kind = if separator { alignment(cell)? } else { 0 };
        spans.push([start, end, kind]);
        start = end + 1;
    }
    Some(spans.len() - before)
}

/// Consume the complete section. Never resume the outer parser in the middle
/// of a list, quote or table even if a line could look like another block.
pub(super) fn parse<'a>(
    opening: Opening,
    first: Line<'a>,
    lines: &mut Peekable<impl Iterator<Item = Line<'a>>>,
    spans: &mut Vec<[usize; 3]>,
) -> Option<usize> {
    let mut end;
    let kind = match opening {
        Opening::Quote | Opening::Alert => {
            let alert = matches!(opening, Opening::Alert);
            let mut line = if alert { lines.next()? } else { first };
            let mut blank = true;
            let mut depth = 1;
            loop {
                if !blank && depth == 1 && line.text == ">" {
                    blank = true;
                } else {
                    let mut text = line.text;
                    let mut current = 0;
                    while let Some(body) = text.strip_prefix("> ") {
                        current += 1;
                        if current > MAX_DEPTH {
                            return None;
                        }
                        text = body;
                    }
                    // Without an explicit quoted blank line the next line
                    // can be a lazy continuation in the inner quote.
                    if current == 0 || (!blank && current != depth) || !plain(text) {
                        return None;
                    }
                    depth = current;
                    blank = false;
                }
                end = line.end;
                let Some(next) = lines.next_if(|next| !next.text.is_empty()) else {
                    break;
                };
                line = next;
            }
            if blank {
                return None;
            }
            if alert { ALERT } else { QUOTE }
        }
        Opening::Math | Opening::FencedQuote => {
            let math = matches!(opening, Opening::Math);
            loop {
                let line = lines.next()?;
                if line.text == first.text {
                    if line.start <= first.end + 2
                        || lines.peek().is_some_and(|l| !l.text.is_empty())
                    {
                        return None;
                    }
                    end = line.end;
                    break;
                }
                // Escaped newlines affect the math delimiter. A fenced quote
                // is handled here only when its body is one plain paragraph.
                if line.text.trim_end_matches(' ') == first.text
                    || (math && line.text.ends_with('\\'))
                    || (!math && !plain(line.text))
                {
                    return None;
                }
            }
            if math { DOLLAR_MATH } else { FENCED_QUOTE }
        }
        Opening::List(delimiter) => return list(first, delimiter, 1, lines, spans),
        Opening::Table => {
            let index = spans.len();
            spans.push([first.start, first.end, TABLE]);
            let width = row(first, false, spans)?;
            let separator = lines.next()?;
            if row(separator, true, spans)? != width {
                return None;
            }
            end = separator.end;
            while let Some(line) = lines.next_if(|next| !next.text.is_empty()) {
                if row(line, false, spans)? != width {
                    return None;
                }
                end = line.end;
            }
            spans[index][1] = end;
            return Some(end);
        }
    };
    spans.push([first.start, end, kind]);
    Some(end)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::block_spans;

    #[test]
    fn preserves_item_text_checkbox_state_and_list_boundaries() {
        let source =
            "# 开头\n\n007. 甲\n008. [ ] 乙\n\n010. [X] 📝 text\n\n> quote\n>\n> line\n\n尾";
        let spans = block_spans(source).unwrap();
        let units: Vec<_> = source.encode_utf16().collect();
        let contents = |i: usize| {
            let [start, end, _] = spans[i];
            String::from_utf16(&units[start..end]).unwrap()
        };
        assert_eq!(
            spans.iter().map(|span| span[2]).collect::<Vec<_>>(),
            [1, LOOSE_LIST, 0, 1, 2, QUOTE, PARAGRAPH]
        );
        assert_eq!(contents(2), "甲");
        assert_eq!(contents(3), "乙");
        assert_eq!(contents(4), "📝 text");
        assert_eq!(contents(5), "> quote\n>\n> line");
        assert_eq!(contents(6), "尾");
        assert_eq!(block_spans("- a\n- b\n\n").unwrap()[0][2], LIST);
    }

    #[test]
    fn table_cells_exclude_pipes_and_keep_source_whitespace() {
        let source = "| 名 | 🐬 | c | d |\n|:---|---:|:--:|--|\n|| b |c|d|";
        let spans = block_spans(source).unwrap();
        let units: Vec<_> = source.encode_utf16().collect();
        assert_eq!(spans[0], [0, units.len(), TABLE]);
        assert_eq!(spans.len(), 13);
        let [start, end, _] = spans[2];
        assert_eq!(String::from_utf16(&units[start..end]).unwrap(), " 🐬 ");
        assert_eq!(
            &spans[5..9].iter().map(|s| s[2]).collect::<Vec<_>>(),
            &[1, 2, 3, 0]
        );
        assert_eq!(spans[9][0], spans[9][1]);
    }

    #[test]
    fn child_indices_belong_to_their_parent_items() {
        let source = "- item\n  - nested";
        assert_eq!(
            block_spans(source).unwrap(),
            [[0, 17, LIST], [2, 6, 0], [9, 17, LIST], [11, 17, 0]]
        );
        for text in [
            "> > nested",
            "> quote\n>\n> > first\n> > second",
            "- a\n  1. one\n  2. [x] two\n- b",
            "1. head\n   - child\n     - leaf\n2. tail",
            "| a | b |\n|---|---|\n| a\\|b | c |",
        ] {
            assert!(block_spans(text).is_some(), "{text:?}");
        }
        let indents = |depth| {
            (0..depth)
                .map(|level| format!("{}- item\n", "  ".repeat(level)))
                .collect::<String>()
        };
        assert!(block_spans(&indents(MAX_DEPTH)).is_some());
        assert!(block_spans(&indents(MAX_DEPTH + 1)).is_none());
        assert!(block_spans(&format!("{}text", "> ".repeat(MAX_DEPTH + 1))).is_none());
    }

    #[test]
    fn leaves_ambiguous_or_incomplete_sections_to_muya() {
        for text in [
            "text\n1. a",
            "- item\n  2. continuation",
            "- item\n - nested",
            "- item\n   - nested",
            "- item\n\n  - nested",
            "- item\n  - nested\n   - ambiguous",
            "- a\nlazy",
            "- one\n+ two",
            "- [ ]",
            "- [x]  task",
            "1234567890. long",
            "1. x\n2) y",
            "> quote\nmore",
            "> [!NOTE]\n> abc",
            "> > nested\n> lazy",
            "> outer\n> > nested",
            "> # title",
            "| a | b |\n| --- |",
            "| a | b |\n| --- | --- |\n| c |",
            "| a | b |\n| ::--- | --- |",
            "| a | b |\n|---|---|\n| a\\\\|b | c |",
            "| a | b |\n|---|---|\n| a | c\\|",
        ] {
            assert!(block_spans(text).is_none(), "{text:?}");
        }
        assert!(block_spans(&"- abc\n".repeat(MAX_BLOCKS)).is_none());
    }
}
