//! Parse signatures once. All matching is on the current argument prefix,
//! never a regex supplied by the document. A missing argument, an empty
//! pair of delimiters and a false switch are three distinct values.
use super::{MAX_PARAMS, argument, group};
mod process;
use process::Processor;
use std::{borrow::Cow, io::Result};

pub(super) enum Signature<'a> {
    Classic(usize, Option<&'a str>),
    Document(&'a str),
    Plain(&'a str),
}

#[derive(Clone)]
enum Kind {
    One,
    Flag(char),
    Group(char, char, bool),
    Until(String),
    Decoration(Vec<char>, Vec<String>),
    Body,
}

#[derive(Clone)]
struct Param {
    kind: Kind,
    default: Option<String>,
    adjacent: bool,
    processors: Vec<Processor>,
}

#[derive(Clone, Default)]
pub(super) struct Parameters {
    prefix: String,
    args: Vec<Param>,
}

#[derive(Clone)]
pub(super) enum Value<'a> {
    Text(Cow<'a, str>),
    Flag(bool),
    Missing,
}
impl<'a> Value<'a> {
    fn raw(text: &'a str) -> Self {
        match text {
            r"\NoValue" => Self::Missing,
            r"\BooleanTrue" => Self::Flag(true),
            r"\BooleanFalse" => Self::Flag(false),
            _ => Self::Text(Cow::Borrowed(text)),
        }
    }
    pub(super) fn text(&self) -> &str {
        match self {
            Self::Text(s) => s,
            Self::Flag(true) => r"\BooleanTrue",
            Self::Flag(false) => r"\BooleanFalse",
            Self::Missing => "-NoValue-",
        }
    }
}

fn delimiter(input: &mut &str) -> Option<char> {
    let token = input.chars().next()?;
    if !token.is_ascii_punctuation() || matches!(token, '\\' | '{' | '}' | '#' | '%' | '$' | '&') {
        return None;
    }
    *input = &input[1..];
    Some(token)
}

fn safe_separator(s: &str) -> bool {
    if s.len() > 64 {
        return false;
    }
    if let Some(key) = s.strip_prefix('\\') {
        return super::available(key)
            || matches!(
                key,
                "and" | "to" | "mid" | "vert" | "quad" | "times" | "cdot" | "colon"
            );
    }
    !s.chars()
        .any(|c| c.is_control() || matches!(c, '#' | '%' | '{' | '}' | '\\' | '$' | '&'))
}

impl Signature<'_> {
    pub(super) fn parameters(&self, environment: bool) -> Option<Parameters> {
        let mut p = Parameters::default();
        match *self {
            Self::Classic(n, first) => {
                if n > MAX_PARAMS || (n == 0 && first.is_some()) {
                    return None;
                }
                for i in 0..n {
                    let default = if i == 0 {
                        first.map(String::from)
                    } else {
                        None
                    };
                    let kind = if default.is_some() {
                        Kind::Group('[', ']', false)
                    } else {
                        Kind::One
                    };
                    p.args.push(Param {
                        kind,
                        default,
                        adjacent: false,
                        processors: Vec::new(),
                    });
                }
            }
            Self::Plain(s) => {
                let mut parts = s.split('#');
                let prefix = parts.next()?;
                if !safe_separator(prefix) {
                    return None;
                }
                p.prefix = prefix.into();
                for (i, part) in parts.enumerate() {
                    if i >= MAX_PARAMS || part.as_bytes().first() != Some(&(b'1' + i as u8)) {
                        return None;
                    }
                    let after = &part[1..];
                    if !safe_separator(after) {
                        return None;
                    }
                    let kind = if after.is_empty() {
                        Kind::One
                    } else {
                        Kind::Until(after.into())
                    };
                    p.args.push(Param {
                        kind,
                        default: None,
                        adjacent: false,
                        processors: Vec::new(),
                    });
                }
            }
            Self::Document(mut s) => {
                if s.len() > 4096 {
                    return None;
                }
                while !s.trim_start().is_empty() {
                    if p.count() >= MAX_PARAMS {
                        return None;
                    }
                    s = s.trim_start();
                    // Only built-in, side-effect-free processors. Never
                    // evaluate the user-supplied text as a control sequence.
                    let mut processors = Vec::new();
                    while let Some(rest) = s.strip_prefix('>') {
                        if processors.len() >= 8 {
                            return None;
                        }
                        s = rest;
                        processors.push(Processor::parse(group(&mut s, '{', '}')?)?);
                        s = s.trim_start();
                    }
                    let adjacent = s.starts_with('!');
                    s = s.strip_prefix('!').unwrap_or(s).trim_start();
                    s = s.strip_prefix('+').unwrap_or(s).trim_start();
                    let code = s.chars().next()?;
                    s = s[code.len_utf8()..].trim_start();
                    let mut default = None;
                    let kind = match code {
                        'm' => Kind::One,
                        's' => Kind::Flag('*'),
                        't' => Kind::Flag(delimiter(&mut s)?),
                        'o' | 'O' => {
                            if code == 'O' {
                                default = Some(group(&mut s, '{', '}')?.to_owned());
                            }
                            Kind::Group('[', ']', false)
                        }
                        'g' | 'G' => {
                            if code == 'G' {
                                default = Some(group(&mut s, '{', '}')?.to_owned());
                            }
                            Kind::Group('{', '}', false)
                        }
                        'r' | 'R' | 'd' | 'D' => {
                            let left = delimiter(&mut s)?;
                            s = s.trim_start();
                            let right = delimiter(&mut s)?;
                            if matches!(code, 'D' | 'R') {
                                default = Some(group(&mut s, '{', '}')?.to_owned());
                            }
                            Kind::Group(left, right, matches!(code, 'r' | 'R'))
                        }
                        'u' => {
                            let stop = group(&mut s, '{', '}')?;
                            if stop.is_empty() || !safe_separator(stop) {
                                return None;
                            }
                            Kind::Until(stop.into())
                        }
                        'e' | 'E' => {
                            let mut tokens = group(&mut s, '{', '}')?;
                            let mut marks = Vec::new();
                            while !tokens.is_empty() {
                                let ch = delimiter(&mut tokens)?;
                                if marks.contains(&ch) || marks.len() >= MAX_PARAMS {
                                    return None;
                                }
                                marks.push(ch);
                            }
                            if marks.is_empty() || p.count() + marks.len() > MAX_PARAMS {
                                return None;
                            }
                            let mut values = Vec::new();
                            if code == 'E' {
                                let mut raw = group(&mut s, '{', '}')?;
                                while !raw.trim_start().is_empty() {
                                    if values.len() >= marks.len() {
                                        return None;
                                    }
                                    values.push(group(&mut raw, '{', '}')?.to_owned());
                                }
                            }
                            Kind::Decoration(marks, values)
                        }
                        'b' if environment && s.is_empty() => Kind::Body,
                        _ => return None,
                    };
                    p.args.push(Param {
                        kind,
                        default,
                        adjacent,
                        processors,
                    });
                }
            }
        }
        Some(p)
    }
}

impl Parameters {
    pub(super) fn count(&self) -> usize {
        self.args
            .iter()
            .map(|p| match &p.kind {
                Kind::Decoration(set, _) => set.len(),
                _ => 1,
            })
            .sum()
    }
    pub(super) fn takes_body(&self) -> bool {
        self.args
            .last()
            .is_some_and(|p| matches!(p.kind, Kind::Body))
    }
    pub(super) fn defaults(&self) -> impl Iterator<Item = &str> {
        self.args.iter().flat_map(|p| {
            let extra = match &p.kind {
                Kind::Decoration(_, values) => values.as_slice(),
                _ => &[],
            };
            p.default.iter().chain(extra).map(String::as_str)
        })
    }
    pub(super) fn expandable(&self) -> bool {
        self.args.iter().all(|p| p.processors.is_empty())
            && self
                .args
                .last()
                .is_none_or(|p| matches!(p.kind, Kind::One | Kind::Group(_, _, true)))
    }
    pub(super) fn read<'a>(
        &'a self,
        input: &mut &'a str,
        volume: &mut usize,
    ) -> Result<Option<Vec<Value<'a>>>> {
        let mut pending = [None; MAX_PARAMS];
        let Some(mut values) = self.collect(input, &mut pending) else {
            return Ok(None);
        };
        if values.iter().any(|v| v.text().len() > 4096)
            || !process::defaults(&mut values, pending, volume)?
        {
            return Ok(None);
        }
        let mut at = 0;
        for arg in &self.args {
            let count = match &arg.kind {
                Kind::Decoration(tokens, _) => tokens.len(),
                _ => 1,
            };
            for value in &mut values[at..at + count] {
                for processor in arg.processors.iter().rev() {
                    if !processor.apply(value, volume)? {
                        return Ok(None);
                    }
                }
            }
            at += count;
        }
        Ok(Some(values))
    }

    fn collect<'a>(
        &'a self,
        input: &mut &'a str,
        pending: &mut [Option<&'a str>; MAX_PARAMS],
    ) -> Option<Vec<Value<'a>>> {
        let mut args = Vec::with_capacity(self.count());
        let mut s = *input;
        if !self.prefix.is_empty() {
            s = strip_separator(s.trim_start(), &self.prefix)?;
        }
        for p in &self.args {
            let start = if p.adjacent { s } else { s.trim_start() };
            let value = match &p.kind {
                Kind::One => Value::raw(argument(&mut s)?),
                Kind::Flag(ch) => {
                    let tail = start.strip_prefix(*ch);
                    if let Some(after) = tail {
                        s = after;
                    }
                    Value::Flag(tail.is_some())
                }
                Kind::Group(left, right, required) => {
                    if start.starts_with(*left) {
                        Value::raw(between(&mut s, *left, *right)?)
                    } else if *required && p.default.is_none() {
                        return None;
                    } else {
                        pending[args.len()] = p.default.as_deref();
                        Value::Missing
                    }
                }
                Kind::Until(stop) => Value::raw(until(&mut s, stop)?),
                Kind::Decoration(marks, defaults) => {
                    let base = args.len();
                    args.resize(base + marks.len(), Value::Missing);
                    for _ in 0..marks.len() {
                        let rest = if p.adjacent { s } else { s.trim_start() };
                        let Some(ch) = rest.chars().next() else { break };
                        let Some(i) = marks.iter().position(|&m| m == ch) else {
                            break;
                        };
                        if !matches!(args[base + i], Value::Missing) {
                            break;
                        }
                        s = &rest[ch.len_utf8()..];
                        args[base + i] = Value::raw(argument(&mut s)?);
                    }
                    for (i, slot) in args[base..].iter_mut().enumerate() {
                        if matches!(*slot, Value::Missing)
                            && let Some(d) = defaults.get(i)
                        {
                            pending[base + i] = Some(d);
                        }
                    }
                    continue;
                }
                Kind::Body => {
                    let b = s;
                    s = "";
                    Value::raw(b)
                }
            };
            args.push(value);
        }
        *input = s;
        Some(args)
    }
}

fn between<'a>(s: &mut &'a str, left: char, right: char) -> Option<&'a str> {
    if left == '{' || left == '[' && right == ']' {
        return group(s, left, right);
    }
    let rest = s.trim_start().strip_prefix(left)?;
    let (mut braces, mut nested, mut escape) = (0usize, 0usize, false);
    for (i, c) in rest.char_indices() {
        if i > 4096 {
            return None;
        }
        if escape {
            escape = false;
            continue;
        }
        match c {
            '\\' => escape = true,
            '{' => braces += 1,
            '}' => braces = braces.checked_sub(1)?,
            _ if braces != 0 => (),
            _ if c == right => {
                if nested == 0 {
                    *s = &rest[i + c.len_utf8()..];
                    return Some(&rest[..i]);
                }
                nested -= 1;
            }
            _ if c == left => nested += 1,
            _ => (),
        }
    }
    None
}

fn strip_separator<'a>(text: &'a str, stop: &str) -> Option<&'a str> {
    let after = text.strip_prefix(stop)?;
    if stop.starts_with('\\') {
        if after.starts_with(|c: char| c.is_ascii_alphabetic()) {
            return None;
        }
        // The space ending a control word is not part of the next argument.
        return Some(after.trim_start_matches([' ', '\t']));
    }
    Some(after)
}

/// Match a delimiter only between tokens, outside groups. For example,
/// "it" can terminate an argument, but not in the middle of \textit.
/// SplitList and delimited macro arguments use the same lexical rules.
fn split_at_separator<'a>(text: &'a str, stop: &str) -> Option<(&'a str, Option<&'a str>)> {
    let mut braces = 0usize;
    let mut chars = text.char_indices().peekable();
    while let Some((i, c)) = chars.next() {
        if i > 4096 {
            return None;
        }
        if braces == 0
            && let Some(after) = strip_separator(&text[i..], stop)
        {
            return Some((&text[..i], Some(after)));
        }
        match c {
            '\\' => {
                if chars.next()?.1.is_ascii_alphabetic() {
                    while let Some((offset, _)) = chars.next_if(|(_, c)| c.is_ascii_alphabetic()) {
                        if offset > 4096 {
                            return None;
                        }
                    }
                }
            }
            '{' => braces += 1,
            '}' => braces = braces.checked_sub(1)?,
            _ => (),
        }
    }
    (braces == 0).then_some((text, None))
}

fn until<'a>(s: &mut &'a str, stop: &str) -> Option<&'a str> {
    let (value, after) = split_at_separator(s, stop)?;
    *s = after?;
    let mut inner = value;
    if value.starts_with('{')
        && let Some(text) = group(&mut inner, '{', '}')
        && inner.is_empty()
    {
        return Some(text);
    }
    Some(value)
}
