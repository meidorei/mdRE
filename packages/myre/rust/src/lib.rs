//! Text semantics shared with MyRE's UTF-16 editor. No UI, filesystem or IPC.

mod blocks;
mod fence;
mod inline;
#[cfg(any(test, target_arch = "wasm32"))]
mod transaction;
#[cfg(target_arch = "wasm32")]
mod wasm;

pub use blocks::{BlockOptions, block_spans, block_spans_with_options};
pub use fence::fence_width;
pub use inline::{InlineScan, backtick_runs, inline_runs};

// Preserve the editor's existing FNV-1a identity over UTF-16 units. The save
// pipeline normalizes trailing CR/LF, but no other whitespace is insignificant.
const OFFSET: u64 = 0xcbf29ce484222325;

fn advance(hash: u64, unit: u16) -> u64 {
    (hash ^ u64::from(unit)).wrapping_mul(0x100000001b3)
}

fn content_end<T: Copy + Into<u16>>(units: &[T]) -> usize {
    units
        .iter()
        .rposition(|&unit| !matches!(unit.into(), 10 | 13))
        .map_or(0, |index| index + 1)
}

pub fn content_key<T: Copy + Into<u16>>(units: &[T]) -> u64 {
    units[..content_end(units)]
        .iter()
        .copied()
        .map(Into::into)
        .fold(OFFSET, advance)
}

/// Count the text and update its save key together for a rendered edit.
/// Newlines count towards length even when excluded from the final key.
pub fn analyze<T: Copy + Into<u16>>(units: &[T]) -> (WordCount, u64) {
    // Locate the trailing line endings once instead of tracking the last
    // non-newline hash on every character of the document.
    let (body, endings) = units.split_at(content_end(units));
    let mut hash = OFFSET;
    let keyed = body.iter().copied().map(Into::into).inspect(|&unit| {
        hash = advance(hash, unit);
    });
    let count = word_count(keyed.chain(endings.iter().copied().map(Into::into)));
    (count, hash)
}

#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub struct WordCount {
    pub word: usize,
    pub paragraph: usize,
    pub character: usize,
    pub all: usize,
}

// Match ECMAScript \s, including BOM but excluding NEL (U+0085).
fn is_space(unit: u16) -> bool {
    // Keep ordinary Latin text out of the Unicode whitespace checks.
    if (0x21..0xa0).contains(&unit) {
        return false;
    }
    matches!(
        unit,
        0x09..=0x0d | 0x20 | 0xa0 | 0x1680 | 0x2000..=0x200a | 0x2028 | 0x2029
            | 0x202f | 0x205f | 0x3000 | 0xfeff
    )
}

/// Count UTF-16 units, including unpaired surrogates, just like JS String.length.
/// A Chinese character counts separately without splitting a surrounding token.
pub fn word_count(units: impl IntoIterator<Item = u16>) -> WordCount {
    let mut count = WordCount::default();
    let mut in_token = false;
    let mut in_paragraph = false;
    let mut last_lf = false;
    // for_each lets the chained iterators in analyze run as separate loops.
    units.into_iter().for_each(|unit| {
        count.all += 1;
        if unit == 10 {
            in_paragraph &= !last_lf;
            in_token = false;
            last_lf = true;
            return;
        }
        last_lf = false;
        count.paragraph += usize::from(!in_paragraph);
        in_paragraph = true;
        // A space starts a paragraph but ends a word. Keep this common
        // boundary out of the CJK and Unicode whitespace checks in WASM.
        if unit == 0x20 {
            in_token = false;
        } else if (0x4e00..=0x9fa5).contains(&unit) {
            count.word += 1;
            count.character += 1;
        } else if is_space(unit) {
            in_token = false;
        } else {
            count.word += usize::from(!in_token);
            in_token = true;
            count.character += 1;
        }
    });
    // Splitting on \n{2,} keeps a lone LF as one nonempty paragraph.
    if last_lf && count.all == 1 {
        count.paragraph = 1;
    }
    count
}

#[cfg(test)]
mod tests {
    use super::*;

    fn counts(text: &str) -> [usize; 4] {
        let c = word_count(text.encode_utf16());
        [c.word, c.paragraph, c.character, c.all]
    }

    #[test]
    fn save_keys_ignore_only_trailing_cr_lf() {
        let key = |s: &str| content_key(&s.encode_utf16().collect::<Vec<_>>());
        assert_eq!(key(""), OFFSET);
        assert_eq!(key("a"), 0xaf63dc4c8601ec8c);
        assert_eq!(key("a"), key("a\n\r\n"));
        assert_ne!(key("a"), key("a \n"));
        assert_ne!(key("xy"), key("x\r\ny"));
        for text in ["", "\r\n\n", "\n", "文📝\n\n", "a\r\n \n", "\u{feff}é"] {
            let (count, combined) = analyze(&text.encode_utf16().collect::<Vec<_>>());
            assert_eq!(count, word_count(text.encode_utf16()));
            assert_eq!(combined, key(text));
        }
        let units: Vec<_> = (0..=u16::MAX).collect();
        assert_eq!(analyze(&units).1, content_key(&units));
    }

    #[test]
    fn only_runs_of_lf_separate_paragraphs() {
        assert_eq!(counts(""), [0, 0, 0, 0]);
        assert_eq!(counts("\n"), [0, 1, 0, 1]);
        assert_eq!(counts("\n\n\n"), [0, 0, 0, 3]);
        assert_eq!(counts("\n\n \n\n"), [0, 1, 0, 5]);
        assert_eq!(counts("a\r\n\r\nb"), [2, 1, 2, 6]);
        assert_eq!(counts("\n a\n\n\nb\n\n"), [2, 2, 2, 9]);
    }

    #[test]
    fn uses_the_editor_chinese_range_and_token_rules() {
        assert_eq!(counts("a文b"), [2, 1, 3, 3]);
        assert_eq!(counts("a中b 汉字 c"), [5, 1, 6, 8]);
        assert_eq!(counts("\u{4dff}\u{4e00}\u{9fa5}\u{9fa6}"), [3, 1, 4, 4]);
        assert_eq!(counts("a\u{a0}b\u{3000}c\u{200b}d\u{feff}e"), [4, 1, 6, 9]);
        assert_eq!(counts("a\u{85}b\u{2028}c"), [2, 1, 4, 5]);
    }

    #[test]
    fn counts_code_units_without_normalizing() {
        assert_eq!(counts("📖 e\u{301}"), [2, 1, 4, 5]);
        let c = word_count([0xd800, 0x20, 0xdfff]);
        assert_eq!([c.word, c.paragraph, c.character, c.all], [2, 1, 2, 3]);
        let c = word_count("a中b 📝\n\n".repeat(10_000).encode_utf16());
        assert_eq!(
            [c.word, c.paragraph, c.character, c.all],
            [30_000, 10_000, 50_000, 80_000]
        );
    }
}
