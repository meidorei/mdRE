//! Only tests on already parsed xparse arguments are interpreted. No
//! command is evaluated to decide a condition, and only the selected branch
//! is substituted, including when the other branch calls a large template.
use super::{MAX_DEPTH, group, invalid, name, parameters::Value, separate};
use std::io::Result;

#[derive(Clone, Copy)]
enum Test {
    Boolean,
    Missing,
    Present,
    Empty,
    Blank,
}
fn predicate(command: &str) -> Option<(Test, bool, bool)> {
    let (base, yes, no) = if let Some(cmd) = command.strip_suffix("TF") {
        (cmd, true, true)
    } else if let Some(cmd) = command.strip_suffix('T') {
        (cmd, true, false)
    } else {
        (command.strip_suffix('F')?, false, true)
    };
    let test = match base {
        "IfBoolean" => Test::Boolean,
        "IfNoValue" => Test::Missing,
        "IfValue" => Test::Present,
        "IfBlank" => Test::Blank,
        "IfEmpty" => Test::Empty,
        _ => return None,
    };
    Some((test, yes, no))
}

pub(super) fn known(command: &str) -> bool {
    predicate(command).is_some()
        || matches!(
            command,
            "BooleanTrue" | "BooleanFalse" | "NoValue" | "ProcessList"
        )
}

fn param<'a>(s: &str, args: &'a [Value<'_>]) -> Option<&'a Value<'a>> {
    let [b'#', n @ b'1'..=b'9'] = s.as_bytes() else {
        return None;
    };
    args.get((n - b'1') as usize)
}

fn condition(s: &mut &str, test: Test, args: &[Value<'_>]) -> Option<bool> {
    let token = if let Some(t) = group(s, '{', '}') {
        t.trim()
    } else {
        let rest = s.trim_start();
        let id = rest.get(..2)?;
        *s = &rest[2..];
        id
    };
    let v = match token {
        r"\BooleanTrue" => &Value::Flag(true),
        r"\BooleanFalse" => &Value::Flag(false),
        _ => param(token, args)?,
    };
    Some(match test {
        Test::Boolean => match v {
            Value::Flag(yes) => *yes,
            _ => return None,
        },
        Test::Missing => matches!(v, Value::Missing),
        Test::Present => !matches!(v, Value::Missing),
        Test::Empty => v.text().is_empty(),
        Test::Blank => v.text().trim().is_empty(),
    })
}

pub(super) fn render(s: &str, args: &[Value<'_>], limit: usize) -> Result<Option<String>> {
    let mut out = String::new();
    if !part(s, args, &mut out, limit, 0)? || out.contains("^^") {
        return Ok(None);
    }
    Ok(Some(out))
}

fn part(
    mut s: &str,
    args: &[Value<'_>],
    out: &mut String,
    limit: usize,
    depth: usize,
) -> Result<bool> {
    if depth >= MAX_DEPTH {
        return Err(invalid("LaTeX conditional nesting limit exceeded"));
    }
    while let Some(i) = s.find(['#', '\\']) {
        out.push_str(&s[..i]);
        s = &s[i..];
        if s.starts_with('#') {
            let Some(arg) = s.get(..2).and_then(|token| param(token, args)) else {
                return Ok(false);
            };
            s = &s[2..];
            separate(out, arg.text().chars().next());
            out.push_str(arg.text());
            separate(out, s.chars().next());
        } else {
            s = &s[1..];
            let key = name(s);
            s = &s[key.len()..];
            if key == "ProcessList" {
                let Some(list) = group(&mut s, '{', '}').and_then(|raw| param(raw.trim(), args))
                else {
                    return Ok(false);
                };
                let Some(action) = group(&mut s, '{', '}') else {
                    return Ok(false);
                };
                // One prevalidated command and one literal braced argument
                // per item. A list entry can never construct the command.
                let Some(cmd) = action.trim().strip_prefix('\\') else {
                    return Ok(false);
                };
                if cmd.is_empty() || name(cmd) != cmd || known(cmd) {
                    return Ok(false);
                }
                let mut items = list.text().trim();
                let mut count = 0;
                while !items.is_empty() {
                    count += 1;
                    let Some(item) = group(&mut items, '{', '}') else {
                        return Ok(false);
                    };
                    if count > 256 || out.len() + cmd.len() + item.len() + 3 > limit {
                        return Err(invalid("LaTeX list expansion exceeds size limit"));
                    }
                    out.push('\\');
                    out.push_str(cmd);
                    out.push('{');
                    out.push_str(item);
                    out.push('}');
                    items = items.trim_start();
                }
            } else if let Some((test, yes, no)) = predicate(key) {
                let Some(value) = condition(&mut s, test, args) else {
                    return Ok(false);
                };
                let then = if yes {
                    group(&mut s, '{', '}')
                } else {
                    Some("")
                };
                let otherwise = if no {
                    group(&mut s, '{', '}')
                } else {
                    Some("")
                };
                let (Some(then), Some(otherwise)) = (then, otherwise) else {
                    return Ok(false);
                };
                let chosen = if value { then } else { otherwise };
                separate(out, chosen.chars().next());
                if !part(chosen, args, out, limit, depth + 1)? {
                    return Ok(false);
                }
                separate(out, s.chars().next());
            } else {
                out.push('\\');
                out.push_str(key);
                if key.is_empty()
                    && let Some(ch) = s.chars().next()
                {
                    out.push(ch);
                    s = &s[ch.len_utf8()..];
                }
            }
        }
        if out.len() > limit {
            return Err(invalid("LaTeX substitution exceeds size limit"));
        }
    }
    out.push_str(s);
    if out.len() > limit {
        return Err(invalid("LaTeX substitution exceeds size limit"));
    }
    Ok(true)
}
