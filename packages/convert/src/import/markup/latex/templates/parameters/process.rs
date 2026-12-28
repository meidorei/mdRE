//! A bounded subset of the standard argument processors. User-provided
//! control sequences are never run as processors. Delimiters are literal.
use super::super::{branches, invalid, name};
use super::{MAX_PARAMS, Value, group, safe_separator, split_at_separator};
use std::{borrow::Cow, io::Result};

#[derive(Clone)]
pub(super) enum Processor {
    Trim,
    Reverse,
    Split {
        delimiter: String,
        pieces: Option<usize>,
    },
}

impl Processor {
    pub(super) fn parse(spec: &str) -> Option<Self> {
        match spec.trim() {
            r"\TrimSpaces" => return Some(Self::Trim),
            r"\ReverseBoolean" => return Some(Self::Reverse),
            _ => (),
        }
        let raw = spec.trim().strip_prefix('\\')?;
        let kind = name(raw);
        let mut rest = &raw[kind.len()..];
        let pieces = match kind {
            "SplitList" => None,
            "SplitArgument" => {
                let cuts = group(&mut rest, '{', '}')?.trim().parse::<usize>().ok()?;
                if cuts >= MAX_PARAMS {
                    return None;
                }
                Some(cuts + 1)
            }
            _ => return None,
        };
        let delim = group(&mut rest, '{', '}')?;
        if !rest.trim().is_empty() || delim.is_empty() || !safe_separator(delim) {
            return None;
        }
        Some(Self::Split {
            delimiter: delim.into(),
            pieces,
        })
    }

    pub(super) fn apply(&self, value: &mut Value<'_>, volume: &mut usize) -> Result<bool> {
        match (self, value) {
            (_, Value::Missing) => (),
            (Self::Trim, Value::Text(text)) => {
                *text = match text {
                    Cow::Borrowed(raw) => Cow::Borrowed(raw.trim()),
                    Cow::Owned(raw) => Cow::Owned(raw.trim().to_owned()),
                };
            }
            (Self::Reverse, Value::Flag(flag)) => *flag = !*flag,
            (Self::Split { delimiter, pieces }, Value::Text(text)) => {
                let Some(out) = split(text, delimiter, *pieces) else {
                    return Ok(false);
                };
                charge(volume, out.len())?;
                *text = Cow::Owned(out);
            }
            _ => return Ok(false),
        }
        Ok(true)
    }
}

/// Match only at brace depth zero. All scans advance, including when the
/// delimiter is several UTF-8 bytes or the final item is empty.
fn split(text: &str, delimiter: &str, pieces: Option<usize>) -> Option<String> {
    if text.len() > 4096 {
        return None;
    }
    let mut input = text;
    let mut out = String::new();
    let mut count = 0;
    loop {
        let (part, remaining) = split_at_separator(input, delimiter)?;
        count += 1;
        if count > pieces.unwrap_or(256) {
            return None;
        }
        let mut item = part.trim();
        let mut wrapped = item;
        if let Some(inner) = group(&mut wrapped, '{', '}')
            && wrapped.is_empty()
        {
            item = inner;
        }
        out.push('{');
        out.push_str(item);
        out.push('}');
        let Some(next) = remaining else { break };
        input = next;
    }
    if let Some(target) = pieces {
        for _ in count..target {
            out.push_str(r"{\NoValue}");
        }
    }
    Some(out)
}

fn charge(volume: &mut usize, bytes: usize) -> Result<()> {
    *volume = volume.saturating_add(bytes);
    if *volume > super::super::MAX_OUTPUT {
        return Err(invalid("LaTeX parameter expansion exceeds size limit"));
    }
    Ok(())
}

/// A default can refer to an argument on either side. Resolve only after
/// collecting the complete invocation. Never interpret a # supplied by the
/// caller as a second parameter reference.
pub(super) fn defaults(
    values: &mut [Value<'_>],
    mut pending: [Option<&str>; MAX_PARAMS],
    volume: &mut usize,
) -> Result<bool> {
    while pending.iter().any(Option::is_some) {
        let mut progress = false;
        for i in 0..values.len() {
            let Some(source) = pending[i] else { continue };
            if references_pending(source, &pending) {
                continue;
            }
            let value = if let [b'#', n @ b'1'..=b'9'] = source.as_bytes() {
                let Some(value) = values.get((n - b'1') as usize) else {
                    return Ok(false);
                };
                if value.text().len() > 4096 {
                    return Ok(false);
                }
                charge(volume, value.text().len())?;
                value.clone()
            } else {
                let Some(text) = branches::render(source, values, 4096)? else {
                    return Ok(false);
                };
                charge(volume, text.len())?;
                Value::Text(Cow::Owned(text))
            };
            values[i] = value;
            pending[i] = None;
            progress = true;
        }
        if !progress {
            return Err(invalid("Circular LaTeX argument defaults"));
        }
    }
    Ok(true)
}

fn references_pending(raw: &str, pending: &[Option<&str>; MAX_PARAMS]) -> bool {
    let mut bytes = raw.bytes();
    while let Some(next) = bytes.next() {
        match next {
            b'\\' => {
                bytes.next();
            }
            b'#' => {
                if let Some(n @ b'1'..=b'9') = bytes.next()
                    && pending[(n - b'1') as usize].is_some()
                {
                    return true;
                }
            }
            _ => (),
        }
    }
    false
}
