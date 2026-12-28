//! TeX comments end at the line boundary, even inside arguments. Remove
//! them before looking for braces and math delimiters, but never inside
//! verbatim samples or URL arguments that use different catcodes.
use super::{environment, group, templates};
use std::borrow::Cow;

pub(super) fn verbatim(name: &str) -> bool {
    matches!(
        name,
        "verbatim" | "Verbatim" | "lstlisting" | "minted" | "Highlighting"
    )
}

/// Consume a literal argument without interpreting its characters as TeX.
/// Captions / link labels following that argument remain ordinary text.
pub(super) fn skip_literal(cmd: &str, s: &mut &str) -> bool {
    match cmd {
        "verb" => {
            let rest = s.strip_prefix('*').unwrap_or(s);
            if let Some(c) = rest.chars().next()
                && let Some((_, tail)) = rest[c.len_utf8()..].split_once(c)
            {
                *s = tail;
            }
        }
        "href" | "url" | "includegraphics" | "nolinkurl" => {
            let mut rest = s.strip_prefix('*').unwrap_or(s);
            group(&mut rest, '[', ']');
            if group(&mut rest, '{', '}').is_some() {
                *s = rest;
            }
        }
        _ => return false,
    }
    true
}

pub(super) fn uncomment(source: &str) -> Cow<'_, str> {
    if !source.contains('%') {
        return Cow::Borrowed(source);
    }
    let mut out = String::new();
    let mut kept = source;
    let mut s = source;
    while let Some(i) = s.find(['\\', '%']) {
        s = &s[i..];
        if let Some(comment) = s.strip_prefix('%') {
            out.push_str(&kept[..kept.len() - s.len()]);
            s = comment
                .split_once('\n')
                .map_or("", |(_, tail)| tail.trim_start_matches([' ', '\t']));
            // Joining two lines must not accidentally form a control word.
            templates::separate(&mut out, s.chars().next());
            kept = s;
            continue;
        }
        s = &s[1..];
        let n = s.bytes().take_while(u8::is_ascii_alphabetic).count();
        if n == 0 {
            if let Some(c) = s.chars().next() {
                s = &s[c.len_utf8()..];
            }
            continue;
        }
        let cmd = &s[..n];
        s = &s[n..];
        if cmd == "begin" {
            let mut rest = s;
            if let Some(name) = group(&mut rest, '{', '}')
                && verbatim(name)
                && environment(&mut rest, name).is_ok()
            {
                s = rest;
            }
        } else {
            skip_literal(cmd, &mut s);
        }
    }
    if kept.len() == source.len() {
        return Cow::Borrowed(source);
    }
    out.push_str(kept);
    Cow::Owned(out)
}

/// An escaped dollar and the backslash of a matrix row break cannot
/// close the surrounding math. Skip a control symbol as a single token.
pub(super) fn formula<'a>(source: &'a str, delimiter: &str) -> Option<(&'a str, &'a str)> {
    let mut s = source;
    let mut depth = 0usize;
    while let Some(i) = s.find(['\\', '$', '{', '}']) {
        s = &s[i..];
        if depth == 0
            && let Some(tail) = s.strip_prefix(delimiter)
        {
            return Some((&source[..source.len() - s.len()], tail));
        }
        match s.as_bytes()[0] {
            b'\\' => {
                s = &s[1..];
                s = &s[s.chars().next()?.len_utf8()..];
                continue;
            }
            b'{' => depth += 1,
            b'}' => depth = depth.saturating_sub(1),
            _ => (),
        }
        s = &s[1..];
    }
    None
}
