//! Parse explicitly prefixed lines using their original UTF-16 coordinates.
//! A quoted list uses the same item, task, indentation and loose-list rules
//! as an ordinary list. Its source ranges still include the intervening "> ".
use super::super::{interrupts_list, setext_marker, starts_adjacent_list};
use super::{
    ALERT, Line, MAX_BLOCKS, MAX_DEPTH, PARAGRAPH, QUOTE, list, list_marker, paragraph_or_heading,
    plain,
};
use std::iter::Peekable;

const QUOTED_BLOCKS: usize = 26;
const ALERT_BLOCKS: usize = 27;
const LAZY_QUOTE: usize = 28;

fn paragraph_depth(mut text: &str) -> Option<usize> {
    let mut depth = 1;
    while let Some(body) = text.strip_prefix("> ") {
        depth += 1;
        if depth > MAX_DEPTH {
            return None;
        }
        text = body;
    }
    plain(text).then_some(depth)
}

fn body_line(line: Line) -> Option<Line> {
    let text = if line.text == ">" {
        ""
    } else {
        line.text.strip_prefix("> ")?
    };
    if text.is_empty() && line.text != ">" {
        return None;
    }
    Some(Line {
        text,
        start: line.start + line.text.len() - text.len(),
        end: line.end,
    })
}

fn lazy_underline(text: &str) -> bool {
    match setext_marker(text) {
        Some(b'=') => true,
        Some(b'-') => text.trim_matches(' ') == "--",
        _ => false,
    }
}

pub(super) fn parse<'a>(
    alert: bool,
    first: Line<'a>,
    lines: &mut Peekable<impl Iterator<Item = Line<'a>>>,
    spans: &mut Vec<[usize; 3]>,
) -> Option<usize> {
    let mut first_body = body_line(if alert { lines.next()? } else { first })?;
    let marker_gap = alert && first_body.text.is_empty();
    if marker_gap {
        first_body = body_line(lines.next()?)?;
    }
    if first_body.text.is_empty() {
        return None;
    }
    let mut body = vec![first_body];
    let mut lazy_start = None;
    while let Some(line) =
        lines.next_if(|next| !next.text.is_empty() && (alert || !interrupts_list(next.text)))
    {
        let stripped = if let Some(stripped) = body_line(line) {
            stripped
        } else if !alert && (plain(line.text) || lazy_underline(line.text)) {
            lazy_start.get_or_insert(body.len());
            line
        } else {
            return None;
        };
        if body.len() >= MAX_BLOCKS || (stripped.text.is_empty() && body.last()?.text.is_empty()) {
            return None;
        }
        body.push(stripped);
    }
    let last = body.last()?;
    if last.text.is_empty() {
        return None;
    }
    let end = last.end;
    if let Some(at) = lazy_start {
        // A bare underline is paragraph text, never a quoted heading.
        // Require a following line to distinguish unfinished markers.
        lines.peek()?;
        if body.iter().enumerate().all(|(i, line)| {
            plain(line.text)
                || (i > 0 && line.start == body[i - 1].end + 1 && lazy_underline(line.text))
        }) {
            spans.push([first.start, end, LAZY_QUOTE]);
            return Some(end);
        }
        // In a structured quote require an explicitly marked paragraph
        // or quoted item before a final unmarked continuation.
        if at + 1 != body.len()
            || !plain(last.text)
            || body[at - 1].text.is_empty()
            || matches!(paragraph_or_heading(body[at - 1].text), Some(1..=6))
        {
            return None;
        }
    }
    let index = spans.len();
    spans.push([
        first.start,
        end,
        if alert { ALERT_BLOCKS } else { QUOTED_BLOCKS },
    ]);
    let mut body = body.into_iter().peekable();
    // Keep the alert separator even when the body is just a paragraph.
    let mut structured = marker_gap || lazy_start.is_some();
    while let Some(line) = body.next() {
        if spans.len() >= MAX_BLOCKS {
            return None;
        }
        if let Some((_, delimiter)) = list_marker(line.text) {
            // The alert marker is the first line of a paragraph. Only a
            // non-empty bullet or a decimal list starting with 1 can interrupt it.
            if alert
                && !marker_gap
                && line.start == first_body.start
                && !starts_adjacent_list(Some(PARAGRAPH), line.text)
            {
                return None;
            }
            // list already consumes wraps, blank lines and same-marker items.
            // A new delimiter or an ATX heading can follow it directly.
            list(line, delimiter, 1, 0, true, &mut body, spans)?;
            structured = true;
        } else if let Some(level @ 1..=6) = paragraph_or_heading(line.text) {
            body.next_if(|next| next.text.is_empty());
            spans.push([line.start, line.end, level]);
            structured = true;
        } else {
            let depth = paragraph_depth(line.text)?;
            let mut stop = line.end;
            let mut kind = QUOTE;
            while let Some(next) = body.peek() {
                if next.text.is_empty()
                    || (depth == 1
                        && (starts_adjacent_list(Some(PARAGRAPH), next.text)
                            || (next.text.starts_with('#')
                                && matches!(paragraph_or_heading(next.text), Some(1..=6)))))
                {
                    break;
                }
                if paragraph_depth(next.text)? != depth {
                    return None; // ambiguous lazy continuation in a nested quote
                }
                if next.start == stop + 1 {
                    kind = LAZY_QUOTE;
                }
                stop = body.next()?.end;
            }
            if body.next_if(|next| next.text.is_empty()).is_some() && depth != 1 {
                return None;
            }
            spans.push([line.start, stop, kind]);
        }
    }
    if !structured {
        // Preserve the compact single span for plain and nested paragraphs.
        spans.truncate(index + 1);
        spans[index][2] = if alert { ALERT } else { QUOTE };
    }
    Some(end)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::block_spans;

    #[test]
    fn quoted_interruptions_and_final_headings_keep_utf16_offsets() {
        assert_eq!(
            block_spans("> # title").unwrap(),
            [[0, 9, QUOTED_BLOCKS], [2, 9, 1]]
        );
        let input = "> 📝\n> 1. one\n> - two\n> ## end";
        assert_eq!(
            block_spans(input).unwrap(),
            [
                [0, 30, QUOTED_BLOCKS],
                [2, 4, QUOTE],
                [7, 13, super::super::LIST],
                [10, 13, 0],
                [16, 21, super::super::LIST],
                [18, 21, 0],
                [24, 30, 2],
            ]
        );
        for input in [
            "> text\n> 2. ambiguous",
            "> text\n> -",
            "> # title\n> > nested\n> lazy",
            "> # title\n> - one\noutside",
            "> # title\n>\n>",
        ] {
            assert!(block_spans(input).is_none(), "{input:?}");
        }
    }

    #[test]
    fn headings_and_lists_retain_source_coordinates_inside_quotes() {
        let input =
            "> ## 标题📝\n>\n> text\n> second\n>\n> - first\n>   more\n>   - inner\n> - last";
        let spans = block_spans(input).unwrap();
        let units: Vec<_> = input.encode_utf16().collect();
        let part = |i: usize| {
            let [a, b, _] = spans[i];
            String::from_utf16(&units[a..b]).unwrap()
        };
        assert_eq!(spans[0], [0, units.len(), QUOTED_BLOCKS]);
        assert_eq!(part(1), "## 标题📝");
        assert_eq!(part(2), "text\n> second");
        assert_eq!(part(4), "first");
        assert_eq!(part(5), "more");
        assert_eq!(part(7), "inner");
        assert_eq!(part(8), "last");
        assert!(block_spans("> - one\n>   two\noutside").is_none());
        let loose = block_spans("> - one\n>\n>   - ambiguous").unwrap();
        assert_eq!(loose[1][2], super::super::LOOSE_LIST);
        assert_eq!(loose[3][2], super::super::LIST);
        assert!(block_spans("> - one\n>\n>  - ambiguous").is_none());
    }
}
