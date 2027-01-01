//! Complete Markdown containers. Ambiguous indentation and unfinished lazy
//! continuations go to MyRE's full lexer, including the surrounding document.
use super::{BlockOptions, Line, MAX_BLOCKS, PARAGRAPH, paragraph_or_heading};
use std::iter::Peekable;

mod quotes;

const QUOTE: usize = 10;
const LIST: usize = 11;
const LOOSE_LIST: usize = 12;
pub(super) const TABLE: usize = 13;
const DOLLAR_MATH: usize = 15;
const ALERT: usize = 17;
const FENCED_QUOTE: usize = 18;
const CONTINUATION: usize = 22;
const QUOTED_ITEM: usize = 3;
const LAZY_CONTINUATION: usize = 29;
// The span contains the original marker line, even if its text starts later.
const EMPTY_ITEM: usize = 30;
// First line after an item-internal blank or block, distinct from a soft wrap.
const ITEM_PARAGRAPH: usize = 31;
// Includes the explicit "> " so the decoder can verify it on every line.
pub(super) const ITEM_QUOTE: usize = 32;
// A first fence uses the plain item span itself.
// Subsequent fences have one span each, including both delimiters.
const ITEM_FENCE: usize = 33;
const ITEM_HEADING: usize = 34;
// A final paragraph line in a quote inside a quoted list item. It can
// omit the outer marker, the item's indentation and the inner marker.
const LAZY_ITEM_QUOTE: usize = 35;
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
    let marker = line
        .split_once([' ', '\t'])
        .map_or(line, |(marker, _)| marker);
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
        b' ' | b'*' | b'+' | b'-' | b'0'..=b'9' => {
            let marker = line.trim_start_matches(' ');
            if line.len() - marker.len() > 3 {
                return None;
            }
            Some(Opening::List(list_marker(marker)?.1))
        }
        _ => None,
    }
}

fn simple_line(text: &str) -> bool {
    !text.contains('\t') && !text.ends_with(char::is_whitespace) && !text.ends_with('\u{feff}')
}

pub(super) fn plain(text: &str) -> bool {
    simple_line(text) && paragraph_or_heading(text) == Some(PARAGRAPH)
}

// The last list item can lose trailing whitespace during tokenization.
// Keep the complete ATX source, including any optional closing hashes.
fn item_heading(text: &str) -> bool {
    text.starts_with('#') && simple_line(text) && matches!(paragraph_or_heading(text), Some(1..=6))
}

// Only structural whitespace is expanded. Its length in the original
// UTF-16 input can be smaller than the number of columns it occupies.
fn spacing(text: &str, start_column: usize) -> (usize, usize) {
    let mut column = start_column;
    let mut units = 0;
    for byte in text.bytes() {
        column += match byte {
            b' ' => 1,
            b'\t' => 4 - column % 4,
            _ => break,
        };
        units += 1;
    }
    (units, column - start_column)
}

struct ListItem {
    span: [usize; 3],
    width: usize,
    padding: usize,
}

fn item(line: Line, delimiter: u8, relative_indent: usize) -> Option<ListItem> {
    let (marker, suffix) = list_marker(line.text)?;
    if suffix != delimiter {
        return None;
    }
    let rest = &line.text[marker.len()..];
    if matches!(rest, "" | " " | "\t") {
        return Some(ListItem {
            span: [line.start, line.end, EMPTY_ITEM],
            width: marker.len() + 1,
            padding: 1,
        });
    }
    // Marked tokenizes the child after stripping its parent's content
    // column. A tab after the marker is relative to that local origin.
    let (gap, padding) = spacing(rest, relative_indent + marker.len());
    if !(1..=4).contains(&padding) {
        return None; // possible indented code
    }
    let mut start = marker.len() + gap;
    let status = match &line.text.as_bytes()[start..] {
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
    Some(ListItem {
        span: [line.start + start, line.end, status],
        width: marker.len() + padding,
        padding,
    })
}

fn fence_end<'a>(
    opening: &str,
    column: usize,
    lines: &mut Peekable<impl Iterator<Item = Line<'a>>>,
) -> Option<usize> {
    if !opening.starts_with("```") && !opening.starts_with("~~~") {
        return None;
    }
    // Option-dependent math fences stay with the full lexer. A literal
    // blank belongs to the code, not to the tight/loose list decision.
    let (marker, _) = super::fence_marker(opening, BlockOptions::default())?;
    for line in lines {
        if line.text.is_empty() {
            continue;
        }
        if line.text.contains('\t') || !line.text.get(..column)?.bytes().all(|b| b == b' ') {
            return None;
        }
        let code = &line.text[column..];
        if code.trim_start_matches(' ').starts_with(marker) {
            return super::closes_fence(code, marker).then_some(line.end);
        }
    }
    None
}

fn indented(line: Line) -> (Line, usize) {
    let (units, column) = spacing(line.text, 0);
    (
        Line {
            text: &line.text[units..],
            start: line.start + units,
            end: line.end,
        },
        column,
    )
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

impl ListEnd {
    fn at(offset: usize) -> Self {
        Self {
            offset,
            blank: false,
            padded: false,
        }
    }
}

// Only a paragraph can introduce a child list or absorb an unmarked line.
// A quote must repeat its marker at the same column on every line.
#[derive(Clone, Copy, PartialEq, Eq)]
enum ItemBody {
    Empty,
    Paragraph,
    Quote,
    Leaf,
}

impl ItemBody {
    fn next_line(self, line: &str, blank: bool, depth: usize) -> Option<(Self, usize)> {
        if let Some(text) = line.strip_prefix("> ") {
            if matches!(self, Self::Empty | Self::Leaf)
                || (self == Self::Quote && blank)
                || depth == MAX_DEPTH
            {
                return None;
            }
            return plain(text).then_some((Self::Quote, ITEM_QUOTE));
        }
        // Unmarked text immediately after a quote may be a lazy continuation.
        // Only a blank ends it before an ordinary paragraph at the item column.
        if self == Self::Quote {
            return (blank && plain(line)).then_some((Self::Paragraph, ITEM_PARAGRAPH));
        }
        if self == Self::Empty && blank {
            return None;
        }
        if !plain(line) {
            if self == Self::Empty {
                return None;
            }
            if item_heading(line) {
                return Some((Self::Leaf, ITEM_HEADING));
            }
            return line
                .starts_with(['`', '~'])
                .then_some((Self::Leaf, ITEM_FENCE));
        }
        let kind = if blank || self == Self::Leaf {
            ITEM_PARAGRAPH
        } else {
            CONTINUATION
        };
        Some((Self::Paragraph, kind))
    }
}

// Indentation is measured from the start of the outer list. A child
// marker may have up to three extra columns relative to the item text.
fn list<'a>(
    first: Line<'a>,
    delimiter: u8,
    depth: usize,
    parent_column: usize,
    quoted: bool,
    lines: &mut Peekable<impl Iterator<Item = Line<'a>>>,
    spans: &mut Vec<[usize; 3]>,
) -> Option<ListEnd> {
    if depth > MAX_DEPTH || spans.len() >= MAX_BLOCKS {
        return None;
    }
    let (mut line, mut indent) = indented(first);
    if indent.checked_sub(parent_column)? > 3 {
        return None;
    }
    // Marked's Setext lookahead stops at "- " but not "-\t". With
    // paragraph text before such a child, a later bare dash can be an
    // underline for the entire paragraph instead of an empty sibling.
    let possible_underline = depth > 1 && line.text.starts_with("-\t");
    let index = spans.len();
    // The outer range owns any leading spaces. A nested list starts at
    // its marker; its indentation is already owned by the parent item.
    let start = if depth == 1 { first.start } else { line.start };
    spans.push([start, line.end, LIST]);
    let mut loose = false;
    let mut end;
    loop {
        if spans.len() >= MAX_BLOCKS {
            return None;
        }
        let mut entry = item(line, delimiter, indent - parent_column)?;
        let content_column = indent + entry.width;
        let first = &line.text[entry.span[0] - line.start..];
        let mut current = match entry.span[2] {
            EMPTY_ITEM if possible_underline => return None,
            EMPTY_ITEM => ItemBody::Empty,
            QUOTED_ITEM if depth == MAX_DEPTH || !plain(first) => return None,
            QUOTED_ITEM => ItemBody::Quote,
            _ if plain(first) => ItemBody::Paragraph,
            // Tab recovery uses the physical column of the original
            // marker. A nested tab can leave extra literal code spaces.
            0 if !line.text.contains('\t') => {
                if !item_heading(first) {
                    entry.span[1] = fence_end(first, content_column, lines)?;
                }
                ItemBody::Leaf
            }
            // Marked removes a task checkbox after tokenizing the first
            // line. A block immediately after it can be paragraph text.
            _ => return None,
        };
        spans.push(entry.span);
        end = ListEnd::at(entry.span[1]);
        // A soft wrap belongs to the item's current paragraph. The marker
        // determines its indent, including in task lists (the checkbox does
        // not add four columns). A child list may follow the last wrap.
        while let Some(child) = lines.peek().copied() {
            let (body, mut column) = indented(child);
            if quoted && child.text[..body.start - child.start].contains('\t') {
                // The outer "> " is gone from the body, but it determined
                // the physical tab stops written by the Markdown exporter.
                if depth != 1
                    || current != ItemBody::Quote
                    || end.blank
                    || !body.text.starts_with("> ")
                {
                    return None;
                }
                column = spacing(child.text, 2).1;
            }
            if body.text.is_empty() {
                // Two blanks after an empty marker may end the list.
                if current == ItemBody::Empty && end.blank {
                    return None;
                }
                end.blank = true;
                end.padded |= !child.text.is_empty();
                lines.next();
                continue;
            }
            if quoted && depth == 1 && current == ItemBody::Quote && !end.blank && plain(child.text)
            {
                if entry.padding == 4 || spans.len() >= MAX_BLOCKS {
                    return None;
                }
                lines.next();
                if lines.peek().is_some() {
                    return None;
                }
                spans.push([child.start, child.end, LAZY_ITEM_QUOTE]);
                end.offset = child.end;
                continue;
            }
            if depth == 1 && current == ItemBody::Paragraph && !end.blank && plain(child.text) {
                // On the opening line Marked checks the padding itself for
                // a code indent before deciding whether a lazy line belongs.
                if entry.padding == 4 && end.offset == line.end {
                    return None;
                }
                // An unindented line may still be the start of a marker as
                // the user types. Require a following line to bound it.
                lines.next();
                let next = lines.peek()?;
                if spans.len() == MAX_BLOCKS
                    || (plain(next.text) && !can_continue_lazy(child.text, entry.width))
                {
                    return None;
                }
                spans.push([child.start, child.end, LAZY_CONTINUATION]);
                end.offset = child.end;
                continue;
            }
            if depth == 1 && column > 3 && (column < content_column || column >= content_column + 4)
            {
                // Four literal spaces prevent a marker from interrupting a
                // paragraph. On reopen its line may also include the item
                // indent. Strip that indent only when it is fully present.
                if end.blank {
                    if column < content_column {
                        break;
                    }
                    return None;
                }
                if current != ItemBody::Paragraph
                    || end.offset != line.end
                    || entry.padding == 4
                    || child.text.contains('\t')
                    || list_marker(body.text)?.1 != delimiter
                    || !plain(body.text.split_once(' ')?.1)
                    || spans.len() >= MAX_BLOCKS
                {
                    return None;
                }
                lines.next();
                if lines.peek().is_none_or(|next| !next.text.is_empty()) {
                    return None;
                }
                let skip = if column < content_column {
                    0
                } else {
                    content_column
                };
                spans.push([child.start + skip, child.end, LAZY_CONTINUATION]);
                end.offset = child.end;
                continue;
            }
            if column <= indent || (depth == 1 && column < content_column) {
                break;
            }
            lines.next();
            if column < content_column || spans.len() >= MAX_BLOCKS {
                return None;
            }
            if column == content_column
                && let Some((next, kind)) = current.next_line(body.text, end.blank, depth)
            {
                loose |= end.blank;
                current = next;
                let stop = if kind == ITEM_FENCE {
                    fence_end(body.text, content_column, lines)?
                } else {
                    body.end
                };
                spans.push([body.start, stop, kind]);
                end = ListEnd::at(stop);
                continue;
            }
            let (marker, suffix) = list_marker(body.text)?;
            // An empty marker cannot interrupt the parent's paragraph.
            if current != ItemBody::Paragraph
                || body.text.len() <= marker.len() + 1
                || (marker.len() > 1 && !matches!(marker, "1." | "1)"))
            {
                return None;
            }
            // A blank before a child belongs to the parent. Blanks inside
            // the child are accounted for recursively at their own depth.
            loose |= end.blank;
            end = list(
                child,
                suffix,
                depth + 1,
                content_column,
                quoted,
                lines,
                spans,
            )?;
            // A paragraph after the child belongs to this item only at
            // its exact content column. Do not absorb a new marker here.
            if !end.blank
                || !lines.peek().is_some_and(|&next| {
                    let (text, column) = indented(next);
                    column == content_column && plain(text.text)
                })
            {
                break;
            }
        }
        let Some(next) = lines.peek().copied() else {
            if end.padded {
                return None;
            }
            break;
        };
        let (next_line, column) = indented(next);
        // The child's marker can be flush with its parent's text. Leave
        // the blank for the parent instead of making this child loose.
        if depth > 1
            && (column < indent || (end.blank && column == parent_column && plain(next_line.text)))
        {
            break;
        }
        if depth > 1 && column != indent {
            return None;
        }
        if depth == 1 {
            // A dedent from a nested list can still be inside this item.
            // Never reinterpret it as a sibling at the outer level.
            if column >= content_column {
                return None;
            }
            if column > 3 && end.blank && !end.padded {
                break;
            }
            // Changing the marker at the left margin starts another list.
            // Spaces are only allowed in a gap *within* the current list.
            if let Some((_, suffix)) = list_marker(next_line.text) {
                if suffix != delimiter {
                    if end.padded {
                        return None;
                    }
                    break;
                }
            } else if !end.padded && (end.blank || super::interrupts_list(next.text)) {
                break;
            } else {
                return None;
            }
        }
        lines.next();
        if indent != column {
            // Do not guess at an unfinished shift of a marker, or at
            // the tab stops of a nested list.
            if column > 3 || lines.peek().is_none() || next.text.starts_with('\t') {
                return None;
            }
            indent = column;
        }
        loose |= end.blank;
        line = next_line;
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

pub(super) fn table_separator(line: &str) -> bool {
    line.contains(['|', ':'])
        && line.contains('-')
        && line
            .bytes()
            .all(|byte| matches!(byte, b'|' | b' ' | b':' | b'-'))
}

fn row(line: Line, separator: bool, spans: &mut Vec<[usize; 3]>) -> Option<usize> {
    // The leading and trailing pipes are independent. Leave whitespace
    // outside a possible edge pipe to the full parser.
    let raw = line.text;
    if raw.starts_with(' ') || raw.ends_with(' ') || raw == "|" {
        return None;
    }
    let inner = raw.strip_prefix('|').unwrap_or(raw);
    let cells = inner.strip_suffix('|').unwrap_or(inner);
    let mut start = line.start + (raw.len() - inner.len());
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
            let mut tail = list(first, delimiter, 1, 0, false, lines, spans)?;
            // Leave an interrupting heading or rule for the outer parser.
            // Consume the sequence here, without recursing per sibling.
            while !tail.blank
                && let Some(next) = lines.peek().copied()
                && !super::interrupts_list(next.text)
            {
                let (_, suffix) = list_marker(indented(next).0.text)?;
                lines.next();
                tail = list(next, suffix, 1, 0, false, lines, spans)?;
            }
            return Some(tail.offset);
        }
        Opening::Table => {
            let index = spans.len();
            spans.push([first.start, first.end, TABLE]);
            let width = row(first, false, spans)?;
            let separator = lines.next()?;
            if !table_separator(separator.text)
                || (!separator.text.ends_with('|') && lines.peek().is_none())
                || row(separator, true, spans)? != width
            {
                return None;
            }
            end = separator.end;
            let mut cells = width;
            while let Some(line) =
                lines.next_if(|next| !next.text.is_empty() && !next.text.starts_with("> "))
            {
                if !line.text.starts_with('|') && !plain(line.text) {
                    return None;
                }
                // Count implicit padding too: a narrow body in a wide
                // table must not expand past the document budget.
                cells += width;
                // An unfinished unpiped or ragged line at EOF can still
                // acquire columns. A newline bounds the final cell.
                if cells > MAX_BLOCKS
                    || ((row(line, false, spans)? != width || !line.text.ends_with('|'))
                        && lines.peek().is_none())
                {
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
    fn first_marker_column_and_padding_determine_the_following_block() {
        assert_eq!(
            block_spans(" -    甲📝\n\n     乙\n").unwrap(),
            [[0, 9, LIST], [6, 9, 0], [11, 17, 19]]
        );
        assert_eq!(
            block_spans(" -    甲📝\n\n      乙\n").unwrap(),
            [[0, 18, LOOSE_LIST], [6, 9, 0], [17, 18, ITEM_PARAGRAPH]]
        );
        let stepped = "- a\n - b\n  - c\n   - d\n    - e\n";
        let spans = block_spans(stepped).unwrap();
        assert_eq!(spans.len(), 6);
        assert_eq!(spans.last(), Some(&[22, 29, LAZY_CONTINUATION]));
    }

    #[test]
    fn saved_item_wraps_keep_literal_spaces_and_use_physical_tab_stops() {
        let stepped = "- a\n- b\n- c\n- d\n      - e\n";
        let spans = block_spans(stepped).unwrap();
        assert_eq!(spans.last(), Some(&[18, 25, LAZY_CONTINUATION]));
        let quoted = "> 1. > 引用📝\n> \t > 末段📝\n";
        let spans = block_spans(quoted).unwrap();
        assert_eq!(spans.last(), Some(&[16, 22, ITEM_QUOTE]));
        for ambiguous in [
            "> 1. > 引用\n> \t> 未对齐\n",
            "> 1. > 引用\n> \t > 正\t文\n",
            "> 1. > 引用\n> \t > 正文\n\n另\t一段\n",
            "- d\n      - e",
            "- d\n      - e\n  继续\n",
        ] {
            assert!(block_spans(ambiguous).is_none(), "{ambiguous:?}");
        }
    }

    #[test]
    fn lazy_line_of_a_quoted_item_is_always_the_final_span() {
        for prefix in ["> ", ""] {
            let source = format!("> 1. > 引用📝\n{prefix}末段📝\n");
            let spans = block_spans(&source).unwrap();
            let end = source.encode_utf16().count() - 1;
            assert_eq!(spans.last(), Some(&[end - 4, end, LAZY_ITEM_QUOTE]));
            assert_eq!(spans[2], [7, 11, QUOTED_ITEM]);
        }
    }

    #[test]
    fn irregular_rows_index_real_cells_and_bound_implicit_padding() {
        let source = "A | B\n:-: | ---:\n短行\n甲 | 乙 | 余📝\n";
        let spans = block_spans(source).unwrap();
        let end = source.encode_utf16().count() - 1;
        assert_eq!(spans[0], [0, end, TABLE]);
        assert_eq!(spans.len(), 9);
        assert_eq!(spans.last(), Some(&[end - 4, end, 0]));
        assert!(block_spans("a | b\n---\nshort\n").is_none_or(|s| s[0][2] != TABLE));
        let header = format!("{}|\n{}|\n", "| a ".repeat(256), "| --- ".repeat(256));
        assert!(block_spans(&(header + &"x\n".repeat(129))).is_none());
    }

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
            "- a\n- \n line",
            "-\ntext",
            "- a\n  -",
            "- a\n \nend",
        ] {
            assert!(block_spans(text).is_none(), "{text:?}");
        }
    }

    #[test]
    fn empty_marker_and_first_line_have_distinct_utf16_ranges() {
        assert_eq!(
            block_spans("📝\n\n12.\n\t正文\n\t续行\n13. 尾").unwrap(),
            [
                [0, 2, PARAGRAPH],
                [4, 21, LIST],
                [4, 7, EMPTY_ITEM],
                [9, 11, CONTINUATION],
                [13, 15, CONTINUATION],
                [20, 21, 0],
            ]
        );
        assert_eq!(
            block_spans("- a\n- \n  line").unwrap(),
            [
                [0, 13, LIST],
                [2, 3, 0],
                [4, 6, EMPTY_ITEM],
                [9, 13, CONTINUATION]
            ]
        );
        for text in ["-\n\n  a", "-\n  [x] task", "-\n  - nested", "123.\n\tline"] {
            assert!(block_spans(text).is_none(), "{text:?}");
        }
    }

    #[test]
    fn tab_stops_use_the_local_origin_after_the_parent_indent_is_removed() {
        // First expand the tab to four columns. After removing two columns
        // of parent indentation, the next marker ends at local column three.
        let md = "- outer\n\t-\tinner\n\t  wrap\n- end";
        let spans = block_spans(md).unwrap();
        assert_eq!(spans[2], [9, 24, LIST]);
        assert_eq!(spans[3], [11, 16, 0]);
        assert_eq!(spans[4], [20, 24, CONTINUATION]);
        for text in [
            "-\tparent\n   - too shallow",
            "- parent\n\t- first\n  - different column",
            "- parent\n\t\t- code",
            "- text\tpayload",
            "-\t\tcode",
            "12. item\n\t~~~\n\t\tpass\n\t~~~",
        ] {
            assert!(block_spans(text).is_none(), "{text:?}");
        }
    }

    #[test]
    fn dash_after_a_tabbed_child_may_underline_the_parent_paragraph() {
        for text in [
            "- a\n  -\tb\n  -",
            "12. 📝\n\t-\tchild\n\t- \n\t  more",
            "- a\n  - b\n\t-\tc\n\t-\t",
        ] {
            assert!(block_spans(text).is_none(), "{text:?}");
        }
        for text in ["- a\n  -\tb\n  - c", "- a\n  - b\n  -", "-\tb\n-"] {
            assert!(block_spans(text).is_some(), "{text:?}");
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
            ("\n\t\n", "\n", LIST, LOOSE_LIST),
            ("\n", "\n \t\n", LOOSE_LIST, LIST),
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
    fn blank_before_the_first_child_makes_only_its_parent_loose() {
        for gap in ["\n\n", "\n   \n", "\n\t\n"] {
            let md = format!("1. parent{gap}   - child\n   - another\n2. tail");
            let spans = block_spans(&md).unwrap();
            assert_eq!(spans[0], [0, md.len(), LOOSE_LIST]);
            assert_eq!(
                spans[2],
                [md.find("- child").unwrap(), md.find("\n2.").unwrap(), LIST]
            );
        }
        for text in ["- item\n   - nested", "- item\n\n  - nested"] {
            let spans = block_spans(text).unwrap();
            assert_eq!(spans[2], [text.find("- nested").unwrap(), text.len(), LIST]);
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
        assert_eq!(
            block_spans("1. x\n2)  y").unwrap(),
            [[0, 4, LIST], [3, 4, 0], [5, 10, LIST], [9, 10, 0]]
        );
        assert_eq!(
            block_spans("- one\n+  two").unwrap(),
            [[0, 5, LIST], [2, 5, 0], [6, 12, LIST], [9, 12, 0]]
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
        // A heading at the exact item column is not a soft wrap.
        assert_eq!(
            block_spans("- a\n  # b").unwrap(),
            [[0, 9, LIST], [2, 3, 0], [6, 9, ITEM_HEADING]]
        );
        for text in [
            "- a\n b",
            "- a\n   b",
            "- a\n\n   b",
            "- a\n   # b",
            "- a\n  ---",
        ] {
            assert!(block_spans(text).is_none(), "{text:?}");
        }
        assert!(block_spans(&format!("- a{}", "\n  b".repeat(MAX_BLOCKS))).is_none());
    }

    #[test]
    fn item_paragraphs_mark_only_their_own_list_loose() {
        assert_eq!(
            block_spans("- a\n\n  b").unwrap(),
            [[0, 8, LOOSE_LIST], [2, 3, 0], [7, 8, ITEM_PARAGRAPH]]
        );
        let md = "- parent\n  - 📝\n\n    more\n    wrap\n- tail";
        let spans = block_spans(md).unwrap();
        assert_eq!(spans[0][2], LIST);
        assert_eq!(spans[2][2], LOOSE_LIST);
        assert_eq!(spans[4], [21, 25, ITEM_PARAGRAPH]);
        assert_eq!(spans[5], [30, 34, CONTINUATION]);
        let md = "- parent\n  - child\n\n  last\n- tail";
        let spans = block_spans(md).unwrap();
        assert_eq!(spans[0][2], LOOSE_LIST);
        assert_eq!(spans[2], [11, 18, LIST]);
        assert_eq!(spans[4], [22, 26, ITEM_PARAGRAPH]);
        for text in [
            "-\n\n  b",
            "- a\n\n b",
            "- a\n  - b\n  c",
            "- a\n\n      code",
        ] {
            assert!(block_spans(text).is_none(), "{text:?}");
        }
        assert!(block_spans(&format!("- a{}", "\n\n  b".repeat(MAX_BLOCKS))).is_none());
    }

    #[test]
    fn explicit_item_quote_lines_keep_markers_and_utf16_positions() {
        assert_eq!(
            block_spans("- 甲📝\n\n  > 乙\n  > 丙📝\n- 丁").unwrap(),
            [
                [0, 24, LOOSE_LIST],
                [2, 5, 0],
                [9, 12, ITEM_QUOTE],
                [15, 20, ITEM_QUOTE],
                [23, 24, 0],
            ]
        );
        assert_eq!(
            block_spans("1. > a\n   > b\n2. end").unwrap(),
            [
                [0, 20, LIST],
                [5, 6, QUOTED_ITEM],
                [10, 13, ITEM_QUOTE],
                [17, 20, 0],
            ]
        );
        for source in [
            "- a\n   > b",
            "- a\n  > b\n  lazy",
            "- a\n  > b\nlazy\n- z",
            "- a\n  > b\n  >",
            "- a\n  > b\n\n  > c",
            "- a\n  > # heading",
            "- a\n  > [!NOTE]\n  > b",
            "- a\n  > > b",
            "-\n  > b",
        ] {
            assert!(block_spans(source).is_none(), "{source:?}");
        }
        assert!(block_spans(&format!("- a{}", "\n  > b".repeat(MAX_BLOCKS))).is_none());
    }

    #[test]
    fn only_a_blank_and_an_aligned_paragraph_leave_an_item_quote() {
        assert_eq!(
            block_spans("- > 甲📝\n  > 乙\n\n  后文\n\n- 末").unwrap(),
            [
                [0, 24, LOOSE_LIST],
                [4, 7, QUOTED_ITEM],
                [10, 13, ITEM_QUOTE],
                [17, 19, ITEM_PARAGRAPH],
                [23, 24, 0],
            ]
        );
        let nested = block_spans("- a\n  - b\n    > c\n\n    d\n\n  e\n- f").unwrap();
        assert_eq!(nested[0], [0, 33, LOOSE_LIST]);
        assert_eq!(nested[2], [6, 24, LOOSE_LIST]);
        assert_eq!(nested[4], [14, 17, ITEM_QUOTE]);
        assert_eq!(nested[5], [23, 24, ITEM_PARAGRAPH]);
        assert_eq!(nested[6], [28, 29, ITEM_PARAGRAPH]);

        for source in [
            "- > a\n  lazy",
            "- a\n  > b\n\n   extra",
            "- a\n  > b\n\n  - child",
            "- > a\n\n  # heading",
            "- > a\n\n  ~~~\n  body\n  ~~~",
        ] {
            assert!(block_spans(source).is_none(), "{source:?}");
        }
    }

    #[test]
    fn item_headings_keep_original_hashes_and_utf16_ranges() {
        assert_eq!(
            block_spans("- ## 甲📝\n  body\n  ### 乙 ###\n  tail\n- done").unwrap(),
            [
                [0, 41, LIST],
                [2, 8, 0],
                [11, 15, ITEM_PARAGRAPH],
                [18, 27, ITEM_HEADING],
                [30, 34, ITEM_PARAGRAPH],
                [37, 41, 0],
            ]
        );
        assert_eq!(
            block_spans("1. 甲\n\n   # 子项\n   详细\n2. 乙").unwrap(),
            [
                [0, 24, LOOSE_LIST],
                [3, 4, 0],
                [9, 13, ITEM_HEADING],
                [17, 19, ITEM_PARAGRAPH],
                [23, 24, 0],
            ]
        );
        for text in [
            "- [x] ## task",
            "- a\n  ##\ttitle",
            "- a\n  ## trailing  ",
            "- a\n   ## deeper",
            "- a\n  > quote\n  # other",
            "- ## title\nlazy\n- b",
        ] {
            assert!(block_spans(text).is_none(), "{text:?}");
        }
        assert!(block_spans(&format!("- a{}", "\n  ## title".repeat(MAX_BLOCKS))).is_none());
    }

    #[test]
    fn item_fences_own_their_code_but_not_the_following_paragraph() {
        assert_eq!(
            block_spans("- 📝\n  ```sh\n  甲📝\n\n  ```\n  tail\n- done").unwrap(),
            [
                [0, 39, LIST],
                [2, 4, 0],
                [7, 25, ITEM_FENCE],
                [28, 32, ITEM_PARAGRAPH],
                [35, 39, 0],
            ]
        );
        assert_eq!(
            block_spans("- ~~~~txt\n    x  \n  ~~~~\n- [ ] done").unwrap(),
            [[0, 35, LIST], [2, 24, 0], [31, 35, 1]]
        );
        assert_eq!(
            block_spans("- plain\n\n  ~~~\n  ~~~\n- b").unwrap(),
            [
                [0, 24, LOOSE_LIST],
                [2, 7, 0],
                [11, 20, ITEM_FENCE],
                [23, 24, 0]
            ]
        );
        assert_eq!(
            block_spans("- a\n  ```\n  x\n  ````").unwrap(),
            [[0, 20, LIST], [2, 3, 0], [6, 20, ITEM_FENCE]]
        );
        for text in [
            "- ```\n  text",
            "- [x] ~~~~txt\n    x  \n  ~~~~\n- [ ] done",
            "- parent\n  -\t```js\n      x\n      ```\n- 末",
            "- ```\n x\n  ```",
            "- a\n  ```\n  x\n   ```",
            "- a\n  ```\n  x\n  ````~",
            "- a\n  ```\n  x\n  ``` end\n  ```",
            "- a\n  ~~~math\n  x\n  ~~~",
            "- a\n  ~~~\n  \tpass\n  ~~~",
        ] {
            assert!(block_spans(text).is_none(), "{text:?}");
        }
        assert!(block_spans(&format!("- a{}", "\n  ~~~\n  ~~~".repeat(MAX_BLOCKS))).is_none());
    }

    #[test]
    fn lazy_lines_must_not_hide_block_markers_after_slicing() {
        for text in [
            "-    a\nb\n- c",
            "-\t [x] 文字📝\n正文\n- tail",
            "- a\nab---\nnext\n- end",
            "- a\n📝***\nnext\n- end",
            "10. a\nfoo <!ELEMENT br EMPTY>\nbaz\n10. next",
            "1) abc\na------\n😀\n   abc",
            "- 😀\n*````\n[q][ref]\n中文",
        ] {
            assert!(block_spans(text).is_none(), "{text:?}");
        }
        assert!(block_spans("- a\nplain\n中文\n- next").is_some());
        assert!(block_spans("-    a\n     wrapped\nlazy\n- c").is_some());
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
        let final_quote = |depth| {
            let prefix = indents(depth - 1);
            format!("{prefix}{}- > quote", "  ".repeat(depth - 1))
        };
        assert!(block_spans(&final_quote(MAX_DEPTH - 1)).is_some());
        assert!(block_spans(&final_quote(MAX_DEPTH)).is_none());
        assert!(block_spans(&format!("{}text", "> ".repeat(MAX_DEPTH + 1))).is_none());
    }

    #[test]
    fn leaves_ambiguous_or_incomplete_sections_to_myre() {
        for text in [
            "text\n2. a",
            "- item\n  2. continuation",
            "- item\n - nested",
            "- item\n      - nested",
            "- item\n\n - nested",
            "- item\n  - nested\n   - ambiguous",
            "- a\nlazy",
            "- one\n+     two",
            "- [ ]",
            "- [x]  task",
            "1234567890. long",
            "1. x\n2)     y",
            "> quote\nmore",
            "> [!NOTE]\n> abc",
            "> > nested\n> lazy",
            "> outer\n> > nested",
            "> # title\n> > nested\n> outside",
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
