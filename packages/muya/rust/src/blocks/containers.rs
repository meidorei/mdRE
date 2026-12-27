//! Complete Markdown containers. Ambiguous indentation and unfinished lazy
//! continuations go to Muya's full lexer, including the surrounding document.
use super::{BlockOptions, Line, MAX_BLOCKS, PARAGRAPH, paragraph_or_heading};
use std::iter::Peekable;

mod quotes;

const QUOTE: usize = 10;
const LIST: usize = 11;
const LOOSE_LIST: usize = 12;
const TABLE: usize = 13;
const DOLLAR_MATH: usize = 15;
const ALERT: usize = 17;
const FENCED_QUOTE: usize = 18;
const CONTINUATION: usize = 22;
const QUOTED_ITEM: usize = 3;
const LAZY_CONTINUATION: usize = 29;
// The span contains the marker itself, optionally followed by one space.
const EMPTY_ITEM: usize = 30;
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
    let marker = line.split_once(' ').map_or(line, |(marker, _)| marker);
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

pub(super) fn plain(text: &str) -> bool {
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
    if start >= line.text.len() {
        return Some(([line.start, line.end, EMPTY_ITEM], start));
    }
    let status = match line.text[start..].as_bytes() {
        [b'[', b' ', b']', b' ', ..] => 1,
        [b'[', b'x' | b'X', b']', b' ', ..] => 2,
        [b'>', b' ', ..] => QUOTED_ITEM,
        _ => 0,
    };
    start += match status {
        QUOTED_ITEM => 2,
        1 | 2 => 4,
        _ => 0,
    };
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

// Before accepting another lazy line, marked checks the preceding line
// *after* slicing off the item's width, even when that line had no indent.
// A fence, thematic break, HTML, heading or code indent can appear there.
// Count UTF-16 units just like String.slice, never UTF-8 byte offsets.
fn can_continue_lazy(text: &str, width: usize) -> bool {
    text.encode_utf16().nth(width).is_none_or(|unit| {
        !matches!(
            u8::try_from(unit),
            Ok(b' ' | b'#' | b'*' | b'-' | b'<' | b'_' | b'`' | b'~')
        )
    })
}

// Blank lines between items belong to the list at the following marker's
// depth. Keep them pending across dedents so a loose child does not make
// its parent loose (or swallow a blank line between parent items).
struct ListEnd {
    offset: usize,
    blank: bool,
    padded: bool,
}

fn blank(line: Line) -> bool {
    line.text.bytes().all(|b| b == b' ')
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
) -> Option<ListEnd> {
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
        end = ListEnd {
            offset: line.end,
            blank: false,
            padded: false,
        };
        // A soft wrap belongs to the item's first paragraph. The marker
        // determines its indent, including in task lists (the checkbox does
        // not add four columns). A child list may follow the last wrap.
        while let Some(child) = lines.peek().copied() {
            if entry[2] == EMPTY_ITEM || blank(child) {
                break;
            }
            if depth == 1 && entry[2] != QUOTED_ITEM && plain(child.text) {
                // An unindented line may still be the start of a marker as
                // the user types. Require a following line to bound it.
                lines.next();
                let next = lines.peek()?;
                if spans.len() == MAX_BLOCKS
                    || (plain(next.text) && !can_continue_lazy(child.text, width))
                {
                    return None;
                }
                spans.push([child.start, child.end, LAZY_CONTINUATION]);
                end.offset = child.end;
                continue;
            }
            if indentation(child) <= indent {
                break;
            }
            lines.next();
            if entry[2] == QUOTED_ITEM || indentation(child) != indent + width {
                return None;
            }
            let body = dedent(child, indent + width);
            if plain(body.text) {
                if spans.len() >= MAX_BLOCKS {
                    return None;
                }
                spans.push([body.start, body.end, CONTINUATION]);
                end.offset = body.end;
                continue;
            }
            let (marker, suffix) = list_marker(body.text)?;
            // An empty marker cannot interrupt the parent's paragraph.
            if body.text.len() <= marker.len() + 1
                || (marker.len() > 1 && !matches!(marker, "1." | "1)"))
            {
                return None;
            }
            end = list(child, suffix, depth + 1, lines, spans)?;
            break;
        }
        while let Some(gap) = lines.next_if(|next| blank(*next)) {
            // After an empty item a second blank may end this list even
            // when the following marker has the same delimiter.
            if entry[2] == EMPTY_ITEM && end.blank {
                return None;
            }
            end.blank = true;
            end.padded |= !gap.text.is_empty();
        }
        if depth > 1 {
            if lines.peek().is_none_or(|next| indentation(*next) < indent) {
                break;
            }
        } else if let Some(next) = lines.peek() {
            // Changing the marker at the left margin starts another list.
            // Spaces are only allowed in a gap *within* the current list.
            if let Some((_, suffix)) = list_marker(next.text) {
                if suffix != delimiter {
                    if end.padded {
                        return None;
                    }
                    break;
                }
            } else if end.blank && !end.padded && indentation(*next) == 0 {
                break;
            } else {
                return None;
            }
        } else if end.padded {
            return None;
        }
        let Some(next) = lines.next() else { break };
        loose |= end.blank;
        line = next;
    }
    spans[index][1] = end.offset;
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
            return quotes::parse(matches!(opening, Opening::Alert), first, lines, spans);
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
        Opening::List(delimiter) => {
            let mut tail = list(first, delimiter, 1, lines, spans)?;
            // Only a marker change can immediately follow a complete list.
            // Consume the sequence here, without recursing per sibling.
            while !tail.blank
                && let Some(next) = lines.next()
            {
                let (_, suffix) = list_marker(next.text)?;
                tail = list(next, suffix, 1, lines, spans)?;
            }
            return Some(tail.offset);
        }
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
    fn empty_items_retain_their_markers_and_do_not_hide_paragraphs() {
        let source = "📝\n\n02. a\n03.\n04. \n05. b";
        let spans = block_spans(source).unwrap();
        assert_eq!(spans[1], [4, source.encode_utf16().count(), LIST]);
        assert_eq!(spans[3], [10, 13, EMPTY_ITEM]);
        assert_eq!(spans[4], [14, 18, EMPTY_ITEM]);
        assert_eq!(
            block_spans("-").unwrap(),
            [[0, 1, LIST], [0, 1, EMPTY_ITEM]]
        );
        for text in [
            "-\n\n\n-",
            "- a\n- \n  line",
            "-\ntext",
            "- a\n  -",
            "- a\n \nend",
        ] {
            assert!(block_spans(text).is_none(), "{text:?}");
        }
    }

    #[test]
    fn blank_lines_belong_to_siblings_at_their_own_depth() {
        for (between, after, parent, nested) in [
            ("\n", "\n", LIST, LIST),
            ("\n\n", "\n", LIST, LOOSE_LIST),
            ("\n  \n", "\n", LIST, LOOSE_LIST),
            ("\n", "\n \n", LOOSE_LIST, LIST),
            ("\n   \n", "\n\n", LOOSE_LIST, LOOSE_LIST),
        ] {
            let input = format!("- a\n  - b{between}  - c{after}- d");
            let spans = block_spans(&input).unwrap();
            assert_eq!(spans[0][2], parent);
            assert_eq!(spans[2][2], nested);
            assert_eq!(spans[2][1], input.find("- c").unwrap() + 3);
            assert_eq!(spans[0][1], input.len());
            assert_eq!(spans.len(), 6);
        }
    }

    #[test]
    fn adjacent_markers_split_at_the_left_margin_without_recursing() {
        // These two cases used to require a full re-parse. Require both
        // markers and the exact corresponding item ranges in the index.
        assert_eq!(
            block_spans("- one\n+ two").unwrap(),
            [[0, 5, LIST], [2, 5, 0], [6, 11, LIST], [8, 11, 0]]
        );
        assert_eq!(
            block_spans("1. x\n2) y").unwrap(),
            [[0, 4, LIST], [3, 4, 0], [5, 9, LIST], [8, 9, 0]]
        );
        let input = "- a\n+ b\n* c\n1. d\n2) e";
        let spans = block_spans(input).unwrap();
        assert_eq!(spans.len(), 10);
        for (pair, line) in spans.chunks_exact(2).zip(input.split('\n')) {
            let [start, end, kind] = pair[0];
            assert_eq!(kind, LIST);
            assert_eq!(&input[start..end], line);
        }
        assert!(block_spans(&"- a\n+ b\n".repeat(256)).is_some());
        assert!(block_spans(&"- a\n+ b\n".repeat(MAX_BLOCKS / 4 + 1)).is_none());
    }

    #[test]
    fn list_wraps_use_marker_width_and_keep_their_utf16_source_ranges() {
        let input = "12. [x] 📝\n    续行\n    - child\n      末尾\n13. next";
        let spans = block_spans(input).unwrap();
        let source: Vec<_> = input.encode_utf16().collect();
        let slices: Vec<_> = spans
            .iter()
            .map(|&[start, end, kind]| (String::from_utf16(&source[start..end]).unwrap(), kind))
            .collect();
        assert_eq!(slices[0], (input.to_owned(), LIST));
        assert_eq!(slices[1], ("📝".to_owned(), 2));
        assert_eq!(slices[2], ("续行".to_owned(), CONTINUATION));
        assert_eq!(slices[3], ("- child\n      末尾".to_owned(), LIST));
        assert_eq!(slices[4], ("child".to_owned(), 0));
        assert_eq!(slices[5], ("末尾".to_owned(), CONTINUATION));
        assert_eq!(slices[6], ("next".to_owned(), 0));
        for text in [
            "- a\n b",
            "- a\n   b",
            "- a\n\n  b",
            "- a\n  # b",
            "- a\n  ---",
        ] {
            assert!(block_spans(text).is_none(), "{text:?}");
        }
        assert!(block_spans(&format!("- a{}", "\n  b".repeat(MAX_BLOCKS))).is_none());
    }

    #[test]
    fn lazy_lines_must_not_hide_block_markers_after_slicing() {
        for text in [
            "- a\nab---\nnext\n- end",
            "- a\n📝***\nnext\n- end",
            "10. a\nfoo <!ELEMENT br EMPTY>\nbaz\n10. next",
            "1) abc\na------\n😀\n   abc",
            "- 😀\n*````\n[q][ref]\n中文",
        ] {
            assert!(block_spans(text).is_none(), "{text:?}");
        }
        assert!(block_spans("- a\nplain\n中文\n- next").is_some());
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
            "- one\n+  two",
            "- [ ]",
            "- [x]  task",
            "1234567890. long",
            "1. x\n2)  y",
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
