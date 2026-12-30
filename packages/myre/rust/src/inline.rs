//! Partition source into literal runs and possible inline Markdown.
//! Grammar, precedence, nested frames and token ownership stay with MyRE.

use super::is_space;

/// Tiny runs cost more to transfer than the JS lexer saves.
const MIN_RUN: usize = 4;
const MAX_RUNS: usize = 32_768;

#[derive(Debug, Eq, PartialEq)]
pub enum InlineScan {
    Literal,
    Mixed,
    FullLexer,
}

// Possible openers in inline/parser/{lexer,rules,brackets}. The block prefix
// is matched first by the caller. Keep '#' for an ATX heading's closing run.
fn opener(unit: u16) -> bool {
    unit < 128 && b"`$=:[!&\\*_~^<{\n#".contains(&(unit as u8))
}

fn url_prefix<T: Copy + Into<u16>>(text: &[T], first: u16) -> bool {
    // Stop before the possible start. The original lexer checks boundaries,
    // validates the domain and decides whether punctuation belongs to the URL.
    if first >= 128 {
        return false;
    }
    let suffix: &[u8] = match (first as u8).to_ascii_lowercase() {
        b'h' => b"ttp",
        b'f' => b"tp:",
        b'w' => b"ww.",
        _ => return false,
    };
    text.len() > suffix.len()
        && text[1..].iter().zip(suffix).all(|(&c, &expected)| {
            let unit: u16 = c.into();
            unit < 128 && (unit as u8).eq_ignore_ascii_case(&expected)
        })
}

/// Every returned interval can extend the current pending text without
/// starting a token. Offsets are local UTF-16 indices including any surrogates.
pub fn inline_runs<T: Copy + Into<u16>>(text: &[T], runs: &mut Vec<[usize; 2]>) -> InlineScan {
    runs.clear();
    let mut start = 0;
    let mut non_space_end = 0;
    for (index, &raw) in text.iter().enumerate() {
        let unit = raw.into();
        // The local part of a GFM email has no fixed opening sequence.
        if unit == b'@' as u16 {
            runs.clear();
            return InlineScan::FullLexer;
        }
        if !opener(unit) && !url_prefix(&text[index..], unit) {
            if !is_space(unit) {
                non_space_end = index + 1;
            }
            continue;
        }
        // A break or tail_header can consume whitespace before its marker.
        let end = if unit == 10 || unit == b'#' as u16 {
            non_space_end
        } else {
            index
        };
        if end >= start + MIN_RUN {
            if runs.len() == MAX_RUNS {
                runs.clear();
                return InlineScan::FullLexer;
            }
            runs.push([start, end]);
        }
        start = index + 1;
        non_space_end = start;
    }
    if start == 0 {
        return InlineScan::Literal;
    }
    if text.len() >= start + MIN_RUN && runs.len() < MAX_RUNS {
        runs.push([start, text.len()]);
    }
    if runs.is_empty() {
        InlineScan::FullLexer
    } else {
        InlineScan::Mixed
    }
}

/// Index each maximal backtick run and the next run of equal width. Escapes
/// affect openers only. A zero closing offset denotes an unmatched run.
/// Entries are [start, end, closer end, closer end for the escaped suffix].
/// A leading escape removes exactly one backtick from an opening run.
pub fn backtick_runs<T: Copy + Into<u16>>(text: &[T], index: &mut Vec<[usize; 4]>) -> bool {
    index.clear();
    let mut position = 0;
    while position < text.len() {
        if text[position].into() != u16::from(b'`') {
            position += 1;
            continue;
        }
        if index.len() == MAX_RUNS {
            index.clear();
            return false;
        }
        let start = position;
        while position < text.len() && text[position].into() == u16::from(b'`') {
            position += 1;
        }
        index.push([start, position, 0, 0]);
    }
    // Use the actual distinct widths. One long unmatched marker must not
    // allocate an array proportional to the size of the entire paragraph.
    let mut next = std::collections::BTreeMap::new();
    for [start, end, closer, escaped] in index.iter_mut().rev() {
        let width = *end - *start;
        if width > 1 {
            *escaped = next.get(&(width - 1)).copied().unwrap_or(0);
        }
        *closer = next.insert(width, *end).unwrap_or(0);
    }
    !index.is_empty()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn offsets_preserve_whitespace_consumed_by_breaks_and_heading_tails() {
        let mut runs = Vec::new();
        for (s, expected) in [
            ("a📝b  \nnext", vec![[0, 4], [7, 11]]),
            ("标题文字\u{3000}### ", vec![[0, 4]]),
            ("abcde\t  \n", vec![[0, 5]]),
            ("**first** and $second$", vec![[2, 7], [9, 14], [15, 21]]),
        ] {
            let units: Vec<_> = s.encode_utf16().collect();
            assert_eq!(inline_runs(&units, &mut runs), InlineScan::Mixed);
            assert_eq!(runs, expected, "{s:?}");
        }
        assert_eq!(
            inline_runs(b"literal text  ", &mut runs),
            InlineScan::Literal
        );
        assert!(runs.is_empty());
        assert_eq!(
            inline_runs(&[0xd800_u16, 0x20, 0xdfff], &mut runs),
            InlineScan::Literal
        );
    }

    #[test]
    fn pairs_backticks_by_run_length_in_utf16_order() {
        let mut index = Vec::new();
        let text = "📝`a``b\\`c``d```";
        assert!(backtick_runs(
            &text.encode_utf16().collect::<Vec<_>>(),
            &mut index
        ));
        assert_eq!(
            index,
            [
                [2, 3, 9, 0],
                [4, 6, 12, 9],
                [8, 9, 0, 0],
                [10, 12, 0, 0],
                [13, 16, 0, 0]
            ]
        );
        assert!(!backtick_runs(b"plain", &mut index));
        assert!(index.is_empty());
        assert!(backtick_runs(b"`x`y`", &mut index));
        assert_eq!(index, [[0, 1, 3, 0], [2, 3, 5, 0], [4, 5, 0, 0]]);
        assert!(!backtick_runs(&b"`x".repeat(MAX_RUNS + 1), &mut index));
        assert!(index.is_empty());
    }

    #[test]
    fn never_consumes_a_possible_inline_opener() {
        let mut runs = Vec::new();
        for marker in "`$=:[!&\\*_~^<{\n#".chars() {
            let input = format!("abcd{marker}efgh");
            assert_eq!(inline_runs(input.as_bytes(), &mut runs), InlineScan::Mixed);
            assert_eq!(runs, [[0, 4], [5, 9]]);
        }
        assert_eq!(
            inline_runs(b"note abc+name@example.test", &mut runs),
            InlineScan::FullLexer
        );
        assert!(runs.is_empty());
        for url in [
            "www.example.test",
            "ftp://127.0.0.1",
            "https://a.b",
            "http://localhost",
        ] {
            let input = format!("note {url} here");
            assert_eq!(inline_runs(input.as_bytes(), &mut runs), InlineScan::Mixed);
            assert_eq!(runs[0], [0, 5]);
            assert!(runs.iter().all(|[start, end]| *start > 5 || *end <= 5));
        }
        let large = "word*".repeat(MAX_RUNS + 1);
        assert_eq!(
            inline_runs(large.as_bytes(), &mut runs),
            InlineScan::FullLexer
        );
        assert!(runs.is_empty());
    }
}
