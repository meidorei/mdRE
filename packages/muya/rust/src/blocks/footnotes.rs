//! Muya's optional footnote definitions. Keep the source ranges for the
//! complete definition, its label, and each plain paragraph in that order.
use super::{Line, MAX_BLOCKS, containers::plain};
use std::iter::Peekable;

const FOOTNOTE: usize = 23;
const LABEL: usize = 24;
const BODY: usize = 25;

fn marker(line: &str) -> Option<(&str, &str)> {
    let (id, body) = line.strip_prefix("[^")?.split_once("]:")?;
    if id.is_empty()
        || id.contains(['^', '[', ']', '\\', '\u{feff}'])
        || id.contains(char::is_whitespace)
    {
        return None;
    }
    Some((id, body.trim_start_matches(' ')))
}

fn paragraph(spans: &mut Vec<[usize; 3]>, start: usize, end: usize) -> Option<()> {
    if spans.len() >= MAX_BLOCKS {
        return None;
    }
    spans.push([start, end, BODY]);
    Some(())
}

pub(super) fn parse<'a>(
    first: Line<'a>,
    lines: &mut Peekable<impl Iterator<Item = Line<'a>>>,
    spans: &mut Vec<[usize; 3]>,
) -> Option<usize> {
    let (id, body) = marker(first.text)?;
    let index = spans.len();
    if index + 2 > MAX_BLOCKS {
        return None;
    }
    let label = first.start + 2;
    spans.push([first.start, first.end, FOOTNOTE]);
    spans.push([label, label + id.encode_utf16().count(), LABEL]);
    if !body.is_empty() {
        if !plain(body) {
            return None;
        }
        paragraph(spans, first.end - body.encode_utf16().count(), first.end)?;
    }

    let mut end = first.end;
    while let Some(line) = lines.peek().copied() {
        if marker(line.text).is_some() {
            break; // a sibling definition, even without a blank line
        }
        let new_paragraph = line.text.is_empty();
        if new_paragraph {
            lines.next();
            // A single empty line followed by four spaces stays inside
            // the footnote. Two empty lines terminate it even before code.
            if !lines
                .peek()
                .is_some_and(|next| next.text.starts_with("    "))
            {
                break;
            }
        }
        let next = lines.next()?;
        let text = next.text.strip_prefix("    ").unwrap_or(next.text);
        if !plain(text) {
            return None; // nested blocks need the configured marked lexer
        }
        if new_paragraph || spans.len() == index + 2 {
            paragraph(spans, next.start + (next.text.len() - text.len()), next.end)?;
        } else {
            spans.last_mut()?[1] = next.end;
        }
        end = next.end;
    }
    spans[index][1] = end;
    Some(end)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{BlockOptions, block_spans, block_spans_with_options};

    #[test]
    fn consecutive_definitions_keep_labels_paragraphs_and_empty_bodies() {
        let text = "a\n[^📝]: 首行\n    续行\n\n    第二段\n[^b]:\n\n尾";
        let options = BlockOptions {
            footnotes: true,
            ..Default::default()
        };
        assert!(block_spans(text).is_none());
        let spans = block_spans_with_options(text, options).unwrap();
        let source: Vec<_> = text.encode_utf16().collect();
        let parts: Vec<_> = spans
            .iter()
            .map(|&[a, b, k]| (String::from_utf16(&source[a..b]).unwrap(), k))
            .collect();
        assert_eq!(parts.len(), 8);
        assert_eq!(
            parts[1],
            ("[^📝]: 首行\n    续行\n\n    第二段".into(), FOOTNOTE)
        );
        assert_eq!(parts[2], ("📝".into(), LABEL));
        assert_eq!(parts[3], ("首行\n    续行".into(), BODY));
        assert_eq!(parts[4], ("第二段".into(), BODY));
        assert_eq!(parts[5], ("[^b]:".into(), FOOTNOTE));
        assert_eq!(parts[6], ("b".into(), LABEL));
        for s in [
            "[^]:",
            "[^id\\]: no",
            "[^a]: - x",
            "[^a]: x\n    # h",
            "[^a]: x\n    [^b]: nested",
        ] {
            assert!(block_spans_with_options(s, options).is_none(), "{s:?}");
        }
        assert!(
            block_spans_with_options(&"[^a]: x\n".repeat(MAX_BLOCKS / 3 + 1), options).is_none()
        );
    }
}
