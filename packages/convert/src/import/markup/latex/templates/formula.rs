//! A leading declaration in an equation has local scope. Unsupported or
//! incomplete declarations keep the original formula, including the definition.
use super::{Templates, is_declaration, name};
use std::io::Result;

fn declaration(s: &str) -> Option<(&str, bool, &str)> {
    let rest = s.trim_start().strip_prefix('\\')?;
    let command = name(rest);
    if !is_declaration(command) {
        return None;
    }
    let args = &rest[command.len()..];
    Some((
        command,
        args.starts_with('*'),
        args.strip_prefix('*').unwrap_or(args),
    ))
}

impl Templates {
    pub(in super::super) fn equation(&mut self, source: &str) -> Result<String> {
        if declaration(source).is_none() {
            return self.expand(source, 0);
        }
        self.enter();
        let expanded = self.local_formula(source);
        self.leave();
        expanded
    }

    fn local_formula(&mut self, source: &str) -> Result<String> {
        let text = super::super::lex::uncomment(source);
        let mut value = text.as_ref();
        while let Some((command, star, mut rest)) = declaration(value) {
            if !self.declare(command, star, &mut rest)? {
                return Ok(source.to_owned());
            }
            value = rest;
        }
        let value = value.trim();
        if value.is_empty() || !self.literal(value, 0) {
            return Ok(source.to_owned());
        }
        let result = self.expand(value, 0)?;
        if result.is_empty()
            || result
                .split('\\')
                .skip(1)
                .any(|s| self.entries.contains_key(name(s)))
        {
            Ok(source.to_owned())
        } else {
            Ok(result)
        }
    }
}
