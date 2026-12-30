//! Width of a Markdown code fence that cannot close inside its own body.
use crate::is_space;

/// Match the editor's LF splitting and ECMAScript trim without allocating a
/// string per line. A closing run must contain only the selected character.
pub fn fence_width<T: Copy + Into<u16>>(text: &[T], tilde: bool) -> usize {
    let marker = u16::from(if tilde { b'~' } else { b'`' });
    let mut width = 3;
    for line in text.split(|&unit| unit.into() == 10) {
        if line.len() < width {
            continue;
        }
        let mut length = 0;
        let mut trailing = false;
        for &unit in line {
            let unit = unit.into();
            if !trailing && unit == marker {
                length += 1;
            } else if is_space(unit) {
                trailing = length != 0;
            } else {
                length = 0;
                break;
            }
        }
        width = width.max(length + 1);
    }
    width
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_whole_trimmed_lines_can_close_the_fence() {
        assert_eq!(
            fence_width(b"above\n  ```` \r\n````` text\nbelow", false),
            5
        );
        assert_eq!(fence_width(b"~~~~~\n````\n ~~~~ ~~~", true), 6);
        assert_eq!(fence_width(b"``````\n` `\n``", true), 3);
        for (text, width) in [
            ("\u{feff}```\u{3000}", 4),
            ("```\u{a0}`", 3),
            ("\u{85}```", 3),
            ("📝\n\n`````", 6),
            ("``` 文\n````\n```", 5),
        ] {
            assert_eq!(
                fence_width(&text.encode_utf16().collect::<Vec<_>>(), false),
                width
            );
        }
        assert_eq!(fence_width(&[0xd800u16, 96, 96, 96], false), 3);
    }
}
