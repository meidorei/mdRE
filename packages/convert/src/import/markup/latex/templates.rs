//! A deliberately small text substitution grammar. No TeX interpreter,
//! filesystem access, command construction or category codes.
//! Only previously admitted templates and known inline commands can appear.
mod branches;
mod formula;
mod parameters;
use super::{group, invalid};
use parameters::{Parameters, Signature, Value};
use std::{collections::HashMap, io::Result};

const MAX_PARAMS: usize = 9;
const MAX_DEFINITIONS: usize = 256;
const MAX_OUTPUT: usize = 4 * 1024 * 1024;
const MAX_CALLS: usize = 32768;
const MAX_DEPTH: usize = 12;

fn name(s: &str) -> &str {
    &s[..s.bytes().take_while(u8::is_ascii_alphabetic).count()]
}
// TeX substitutes tokens. Joining plain strings can create a new command,
// for example \in followed by the argument "cludegraphics".
pub(super) fn separate(out: &mut String, next: Option<char>) {
    if next.is_some_and(|c| c.is_ascii_alphabetic()) {
        let n = out
            .bytes()
            .rev()
            .take(65)
            .take_while(u8::is_ascii_alphabetic)
            .count();
        if n > 0 && n < out.len() && out.as_bytes()[out.len() - n - 1] == b'\\' {
            out.push(' ');
        }
    }
}
fn formatting(s: &str) -> bool {
    matches!(
        s,
        "textbf"
            | "textit"
            | "emph"
            | "texttt"
            | "textsl"
            | "textsc"
            | "textsuperscript"
            | "textsubscript"
            | "underline"
            | "textrm"
            | "textsf"
            | "textnormal"
            | "ensuremath"
            | "textcolor"
            | "colorbox"
            | "hl"
            | "sout"
            | "LaTeX"
            | "TeX"
    )
}

#[derive(Default)]
pub(super) struct Templates {
    pub(super) colors: super::colors::Names,
    entries: HashMap<String, Template>,
    scopes: Vec<HashMap<String, Option<Template>>>,
    volume: usize,
    calls: usize,
}
#[derive(Clone)]
struct Template {
    body: String,
    parameters: Parameters,
    paired: bool,
    end: Option<String>,
}

fn environment_declaration(kind: &str) -> bool {
    matches!(
        kind,
        "newenvironment"
            | "renewenvironment"
            | "NewDocumentEnvironment"
            | "RenewDocumentEnvironment"
            | "ProvideDocumentEnvironment"
            | "DeclareDocumentEnvironment"
    )
}
fn wrapper(env: &str) -> bool {
    matches!(
        env,
        "quote"
            | "quotation"
            | "verse"
            | "center"
            | "flushleft"
            | "flushright"
            | "itemize"
            | "enumerate"
            | "description"
            | "equation"
            | "equation*"
            | "displaymath"
            | "align"
            | "align*"
            | "gather"
            | "gather*"
            | "multline"
            | "multline*"
    )
}

fn reserved_env(name: &str) -> bool {
    wrapper(name)
        || super::lex::verbatim(name)
        || crate::math::grid_environment(name)
        || matches!(
            name,
            "document"
                | "figure"
                | "figure*"
                | "table"
                | "table*"
                | "tabular"
                | "tabular*"
                | "longtable"
                | "Shaded"
        )
}

pub(super) fn is_declaration(name: &str) -> bool {
    matches!(
        name,
        "newcommand"
            | "renewcommand"
            | "providecommand"
            | "DeclareRobustCommand"
            | "definecolor"
            | "providecolor"
            | "colorlet"
            | "DeclareMathOperator"
            | "DeclarePairedDelimiter"
            | "DeclarePairedDelimiterX"
            | "DeclarePairedDelimiterXPP"
            | "let"
            | "def"
            | "NewCommandCopy"
            | "RenewCommandCopy"
            | "DeclareCommandCopy"
            | "NewEnvironmentCopy"
            | "RenewEnvironmentCopy"
            | "DeclareEnvironmentCopy"
    ) || is_document_command(name)
        || environment_declaration(name)
}
fn is_document_command(name: &str) -> bool {
    matches!(
        name,
        "NewDocumentCommand"
            | "RenewDocumentCommand"
            | "ProvideDocumentCommand"
            | "DeclareDocumentCommand"
            | "NewExpandableDocumentCommand"
            | "RenewExpandableDocumentCommand"
            | "ProvideExpandableDocumentCommand"
            | "DeclareExpandableDocumentCommand"
    )
}

fn available(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id == name(id)
        && !formatting(id)
        && !branches::known(id)
        && !is_declaration(id)
        && !crate::math::command(id)
        && !matches!(
            id,
            "input"
                | "include"
                | "begin"
                | "end"
                | "begingroup"
                | "endgroup"
                | "href"
                | "url"
                | "item"
                | "label"
                | "caption"
                | "footnote"
                | "verb"
                | "section"
                | "includegraphics"
                | "write"
                | "catcode"
                | "csname"
                | "openin"
                | "openout"
                | "read"
                | "immediate"
                | "directlua"
                | "usepackage"
                | "documentclass"
                | "expandafter"
                | "edef"
                | "xdef"
                | "gdef"
                | "futurelet"
                | "global"
                | "endcsname"
                | "special"
                | "scantokens"
        )
}
pub(super) struct Definition<'a> {
    pub command: &'a str,
    pub value: &'a str,
    signature: Signature<'a>,
}
pub(super) fn definition<'a>(kind: &str, input: &mut &'a str) -> Option<Definition<'a>> {
    let mut s = input.trim_start();
    let command = if let Some(id) = group(&mut s, '{', '}') {
        id.trim()
    } else {
        let id = name(s.strip_prefix('\\')?);
        let (key, rest) = s.split_at(id.len() + 1);
        s = rest;
        key
    };
    let signature = if is_document_command(kind) || kind.ends_with("DocumentEnvironment") {
        Signature::Document(group(&mut s, '{', '}')?)
    } else {
        let count = group(&mut s, '[', ']').map_or(0, |s| s.trim().parse().unwrap_or(usize::MAX));
        Signature::Classic(count, group(&mut s, '[', ']'))
    };
    let value = group(&mut s, '{', '}')?;
    *input = s;
    Some(Definition {
        command,
        value,
        signature,
    })
}

fn plain_definition<'a>(input: &mut &'a str) -> Option<Definition<'a>> {
    let mut s = input.trim_start();
    let key = name(s.strip_prefix('\\')?);
    if key.is_empty() {
        return None;
    }
    let command = &s[..key.len() + 1];
    s = s[command.len()..].trim_start();
    let pos = s.bytes().take(1025).position(|c| c == b'{')?;
    let spec = &s[..pos];
    s = &s[pos..];
    let value = group(&mut s, '{', '}')?;
    *input = s;
    Some(Definition {
        command,
        value,
        signature: Signature::Plain(spec),
    })
}

pub(super) struct Header<'a> {
    pub body: &'a str,
    pub fields: [(&'static str, &'a str); 3],
}

impl Templates {
    pub fn enter(&mut self) {
        self.colors.push();
        self.scopes.push(HashMap::new());
    }

    pub fn leave(&mut self) {
        self.colors.pop();
        if let Some(entries) = self.scopes.pop() {
            for (key, old) in entries {
                if let Some(value) = old {
                    self.entries.insert(key, value);
                } else {
                    self.entries.remove(&key);
                }
            }
        }
    }

    fn save(&mut self, id: &str) {
        if let Some(scope) = self.scopes.last_mut()
            && !scope.contains_key(id)
        {
            scope.insert(id.to_owned(), self.entries.remove(id));
        }
    }
    fn literal(&self, body: &str, params: usize) -> bool {
        self.admitted(body, params, false)
    }
    fn admitted(&self, mut body: &str, params: usize, environment: bool) -> bool {
        if body.len() > 4096 || body.contains("^^") || !environment && body.contains("\n\n") {
            return false;
        }
        let mut grids = Vec::new();
        let mut depth = 0usize;
        while let Some(i) = body.find(['#', '\\', '%', '{', '}']) {
            let rest = &body[i + 1..];
            match body.as_bytes()[i] {
                b'{' => {
                    depth += 1;
                    body = rest;
                }
                b'}' => {
                    if depth == 0 || grids.last().is_some_and(|&(_, d)| d == depth) {
                        return false;
                    }
                    depth -= 1;
                    body = rest;
                }
                b'#' => {
                    let Some(d) = rest.as_bytes().first() else {
                        return false;
                    };
                    if *d <= b'0' || *d > b'0' + params as u8 {
                        return false;
                    }
                    body = &rest[1..];
                }
                b'\\' => {
                    let cmd = name(rest);
                    if cmd.is_empty() {
                        if !(rest.starts_with([
                            '#', '%', '$', '{', '}', ' ', '!', '_', ',', ';', ':', '|', '&',
                        ]) || rest.starts_with('\\') && !grids.is_empty())
                        {
                            return false;
                        }
                        body = &rest[1..];
                    } else if matches!(cmd, "begin" | "end") {
                        body = &rest[cmd.len()..];
                        let Some(env) = group(&mut body, '{', '}').filter(|e| {
                            crate::math::grid_environment(e) || environment && wrapper(e)
                        }) else {
                            return false;
                        };
                        if cmd == "begin" {
                            if grids.len() >= MAX_DEPTH {
                                return false;
                            }
                            grids.push((env, depth));
                        } else if grids.pop() != Some((env, depth)) {
                            return false;
                        }
                    } else {
                        if !(formatting(cmd)
                            || branches::known(cmd)
                            || environment
                                && matches!(cmd, "par" | "item" | "newline" | "noindent")
                            || crate::math::command(cmd)
                            || self.entries.contains_key(cmd))
                        {
                            return false;
                        }
                        body = &rest[cmd.len()..];
                    }
                }
                _ => return false,
            }
        }
        grids.is_empty() && depth == 0
    }
    fn install(&mut self, id: &str, value: Option<Template>) -> Result<bool> {
        if value.is_some()
            && self.entries.len() >= MAX_DEFINITIONS
            && !self.entries.contains_key(id)
        {
            return Err(invalid("Too many LaTeX command definitions"));
        }
        if value.is_some() || self.entries.contains_key(id) {
            self.save(id);
        }
        if let Some(template) = value {
            self.entries.insert(id.to_owned(), template);
            Ok(true)
        } else {
            self.entries.remove(id);
            Ok(false)
        }
    }

    fn defaults(&self, d: &Definition<'_>, p: &Parameters) -> bool {
        let count = if matches!(d.signature, Signature::Document(_)) {
            p.count()
        } else {
            0
        };
        p.defaults().all(|v| self.literal(v, count))
    }
    fn register(&mut self, kind: &str, d: &Definition<'_>) -> Result<bool> {
        let Some(id) = d.command.strip_prefix('\\').filter(|id| available(id)) else {
            return Ok(false);
        };
        if matches!(
            kind,
            "providecommand" | "ProvideDocumentCommand" | "ProvideExpandableDocumentCommand"
        ) && self.entries.contains_key(id)
        {
            return Ok(true);
        }
        let Some(parameters) = d.signature.parameters(false).filter(|p| {
            (!kind.contains("Expandable") || p.expandable())
                && self.defaults(d, p)
                && self.literal(d.value, p.count())
        }) else {
            return self.install(id, None);
        };
        self.install(
            id,
            Some(Template {
                body: d.value.into(),
                parameters,
                paired: matches!(
                    kind,
                    "DeclarePairedDelimiter"
                        | "DeclarePairedDelimiterX"
                        | "DeclarePairedDelimiterXPP"
                ),
                end: None,
            }),
        )
    }

    fn alias(&mut self, kind: &str, input: &mut &str) -> Result<bool> {
        let read = |s: &mut &str| -> Option<String> {
            if kind != "let"
                && let Some(end) = group(s, '{', '}')
            {
                let key = end.trim().strip_prefix('\\')?;
                return (!key.is_empty() && key == name(key)).then(|| key.to_owned());
            }
            let raw = s.trim_start().strip_prefix('\\')?;
            let key = name(raw);
            if key.is_empty() {
                return None;
            }
            *s = &raw[key.len()..];
            Some(key.into())
        };
        let mut rest = *input;
        let Some(id) = read(&mut rest) else {
            return Ok(false);
        };
        rest = rest.trim_start();
        if kind == "let" {
            rest = rest.strip_prefix('=').unwrap_or(rest);
        }
        let Some(source) = read(&mut rest) else {
            return Ok(false);
        };
        *input = rest;
        if !available(&id) || kind == "NewCommandCopy" && self.entries.contains_key(&id) {
            return Ok(false);
        }
        // TeX's let copies the definition at this point, not a dynamic name.
        if let Some(t) = self.entries.get(&source).cloned() {
            self.install(&id, Some(t))
        } else if formatting(&source) || crate::math::command(&source) {
            let params = match source.as_str() {
                "LaTeX" | "TeX" => "",
                "textcolor" | "colorbox" => "{#1}{#2}",
                _ if formatting(&source) => "{#1}",
                _ => "",
            };
            let argument = params.matches('#').count();
            let body = format!("\\{source}{params}");
            self.register(
                "let",
                &Definition {
                    command: &format!("\\{id}"),
                    value: &body,
                    signature: Signature::Classic(argument, None),
                },
            )
        } else {
            self.install(&id, None)
        }
    }

    fn copy_environment(&mut self, kind: &str, input: &mut &str) -> Result<bool> {
        let mut rest = *input;
        let (Some(dest), Some(src)) = (group(&mut rest, '{', '}'), group(&mut rest, '{', '}'))
        else {
            return Ok(false);
        };
        *input = rest;
        if [dest, src].iter().any(|v| {
            v.is_empty() || v.len() > 64 || !v.bytes().all(|c| c.is_ascii_alphabetic() || c == b'*')
        }) || reserved_env(dest)
        {
            return Ok(false);
        }
        let id = format!("@{dest}");
        if kind == "NewEnvironmentCopy" && self.entries.contains_key(&id) {
            return Ok(false);
        }
        let copied = if wrapper(src) {
            Some(Template {
                body: format!(r"\begin{{{src}}}"),
                end: Some(format!(r"\end{{{src}}}")),
                parameters: Parameters::default(),
                paired: false,
            })
        } else {
            self.entries.get(&format!("@{src}")).cloned()
        };
        self.install(&id, copied)
    }

    fn paired(&mut self, kind: &str, input: &mut &str) -> Result<bool> {
        let mut s = *input;
        let Some(command) = group(&mut s, '{', '}') else {
            return Ok(false);
        };
        let count = if kind == "DeclarePairedDelimiter" {
            1
        } else {
            group(&mut s, '[', ']').map_or(1, |v| v.trim().parse().unwrap_or(usize::MAX))
        };
        let extended = kind == "DeclarePairedDelimiterXPP";
        let mut take = |needed, default| {
            if needed {
                group(&mut s, '{', '}')
            } else {
                Some(default)
            }
        };
        let (Some(before), Some(left), Some(right), Some(after), Some(body)) = (
            take(extended, ""),
            take(true, ""),
            take(true, ""),
            take(extended, ""),
            take(kind != "DeclarePairedDelimiter", "#1"),
        ) else {
            return Ok(false);
        };
        *input = s;
        if body.len() > 4096 || [before, left, right, after].iter().any(|v| v.len() > 4096) {
            return Ok(false);
        }
        // A control word is a token. A longer name such as \delimsizeA
        // must not be turned into a different macro, nor may 'after'
        // merge with a closing delimiter such as \rangle.
        let mut inner = String::new();
        let mut tail = body;
        while let Some((literal, next)) = tail.split_once('\\') {
            inner.push_str(literal);
            let key = name(next);
            inner.push('\\');
            inner.push_str(if key == "delimsize" { "middle" } else { key });
            tail = &next[key.len()..];
        }
        inner.push_str(tail);
        let mut value = format!(r"{before}\left{left} {inner}\right{right}");
        separate(&mut value, after.chars().next());
        value.push_str(after);
        self.register(
            kind,
            &Definition {
                command,
                signature: Signature::Classic(count, None),
                value: &value,
            },
        )
    }

    fn environment_definition(&mut self, kind: &str, input: &mut &str) -> Result<bool> {
        let mut s = *input;
        let Some(d) = definition(kind, &mut s) else {
            return Ok(false);
        };
        let Some(end) = group(&mut s, '{', '}') else {
            return Ok(false);
        };
        *input = s;
        let key = d.command;
        if key.is_empty()
            || key.len() > 64
            || !key.bytes().all(|c| c.is_ascii_alphabetic() || c == b'*')
            || reserved_env(key)
        {
            return Ok(false);
        }
        let id = format!("@{key}");
        if kind == "ProvideDocumentEnvironment" && self.entries.contains_key(&id) {
            return Ok(true);
        }
        let joined = format!("{} {end}", d.value);
        let Some(parameters) = d
            .signature
            .parameters(true)
            .filter(|p| self.defaults(&d, p) && self.admitted(&joined, p.count(), true))
        else {
            return self.install(&id, None);
        };
        self.install(
            &id,
            Some(Template {
                body: d.value.into(),
                parameters,
                paired: false,
                end: Some(end.into()),
            }),
        )
    }

    pub fn declare(&mut self, kind: &str, star: bool, input: &mut &str) -> Result<bool> {
        match kind {
            "def" => {
                return match plain_definition(input) {
                    Some(d) => self.register(kind, &d),
                    None => Ok(false),
                };
            }
            "definecolor" | "providecolor" | "colorlet" => {
                return Ok(self.colors.define(kind, input));
            }
            "let" | "NewCommandCopy" | "RenewCommandCopy" | "DeclareCommandCopy" => {
                return self.alias(kind, input);
            }
            "NewEnvironmentCopy" | "RenewEnvironmentCopy" | "DeclareEnvironmentCopy" => {
                return self.copy_environment(kind, input);
            }
            "DeclarePairedDelimiter" | "DeclarePairedDelimiterX" | "DeclarePairedDelimiterXPP" => {
                return self.paired(kind, input);
            }
            _ if environment_declaration(kind) => return self.environment_definition(kind, input),
            _ => (),
        }
        let Some(d) = definition(kind, input) else {
            return Ok(false);
        };
        if kind == "DeclareMathOperator" {
            if !matches!(d.signature, Signature::Classic(0, None))
                || d.value.len() > 256
                || !self.literal(d.value, 0)
            {
                return Ok(false);
            }
            let value = format!(
                r"\operatorname{}{{{}}}",
                if star { "*" } else { "" },
                d.value
            );
            return self.register(kind, &Definition { value: &value, ..d });
        }
        self.register(kind, &d)
    }

    pub fn preamble<'a>(&mut self, mut s: &'a str) -> Result<Option<Header<'a>>> {
        if !s.contains(r"\begin") || !s.contains("{document}") {
            return Ok(None);
        }
        // Look only at direct declarations. Do not scan comments or nested
        // command bodies as if they were top-level definitions.
        let mut deferred = Vec::new();
        let mut level = 0usize;
        let mut fields = [("title", ""), ("author", ""), ("date", "")];
        while let Some(i) = s.find(['\\', '%', '{', '}']) {
            let token = s.as_bytes()[i];
            s = &s[i + 1..];
            match token {
                b'{' => level += 1,
                b'}' => level = level.saturating_sub(1),
                b'%' => s = s.split_once('\n').map_or("", |(_, tail)| tail),
                _ => {
                    let cmd = name(s);
                    if cmd.is_empty() {
                        if let Some(ch) = s.chars().next() {
                            s = &s[ch.len_utf8()..];
                        }
                        continue;
                    }
                    s = &s[cmd.len()..];
                    if level != 0 {
                        continue;
                    }
                    let star = s.starts_with('*');
                    s = s.strip_prefix('*').unwrap_or(s);
                    match cmd {
                        cmd if is_declaration(cmd) => {
                            let before = s;
                            if !self.declare(cmd, star, &mut s)?
                                && deferred.len() < MAX_DEFINITIONS
                                && before.len() - s.len() <= 8192
                                && matches!(
                                    cmd,
                                    "newcommand"
                                        | "NewDocumentCommand"
                                        | "NewExpandableDocumentCommand"
                                        | "DeclareRobustCommand"
                                        | "def"
                                )
                            {
                                let mut consumed = &before[..before.len() - s.len()];
                                let d = if cmd == "def" {
                                    plain_definition(&mut consumed)
                                } else {
                                    definition(cmd, &mut consumed)
                                };
                                if let Some(d) = d
                                    && d.command.strip_prefix('\\').is_some_and(available)
                                {
                                    deferred.push((cmd, d));
                                }
                            }
                        }
                        "title" | "author" | "date" => {
                            group(&mut s, '[', ']');
                            if let Some(value) = group(&mut s, '{', '}') {
                                fields[match cmd {
                                    "title" => 0,
                                    "author" => 1,
                                    _ => 2,
                                }]
                                .1 = value;
                            }
                        }
                        "begin" => {
                            if let Some(env) = group(&mut s, '{', '}') {
                                if env == "document" {
                                    // Preamble definitions may refer to a later safe command.
                                    // Resolve only acyclic declarations, and never overwrite
                                    // a later definition, expand an alias or scan nested groups.
                                    for _ in 0..MAX_DEPTH {
                                        let n = self.entries.len();
                                        for (kind, d) in &deferred {
                                            if !self.entries.contains_key(&d.command[1..]) {
                                                self.register(kind, d)?;
                                            }
                                        }
                                        if n == self.entries.len() {
                                            break;
                                        }
                                    }
                                    let body = super::environment(&mut s, env)?;
                                    return Ok(Some(Header { body, fields }));
                                }
                                if super::lex::verbatim(env) {
                                    super::environment(&mut s, env)?;
                                }
                            }
                        }
                        _ => {
                            super::lex::skip_literal(cmd, &mut s);
                        }
                    }
                }
            }
        }
        Ok(None)
    }

    fn begin_call(&mut self, depth: usize) -> Result<()> {
        self.calls += 1;
        if depth >= MAX_DEPTH || self.calls > MAX_CALLS {
            return Err(invalid("LaTeX substitution limit exceeded"));
        }
        Ok(())
    }

    pub fn environment(&mut self, name: &str, body: &str) -> Result<Option<String>> {
        let key = format!("@{name}");
        if !self.entries.contains_key(&key) {
            return Ok(None);
        }
        self.begin_call(0)?;
        let t = &self.entries[&key];
        let mut rest = body;
        let Some(values) = t.parameters.read(&mut rest, &mut self.volume)? else {
            return Ok(None);
        };
        for (index, value) in values.iter().enumerate() {
            if let Value::Text(v) = value {
                let is_body = t.parameters.takes_body() && index + 1 == values.len();
                if !self.admitted(v, 0, is_body) {
                    return Ok(None);
                }
            }
        }
        let limit = MAX_OUTPUT - self.volume;
        let Some(mut out) = branches::render(&t.body, &values, limit)? else {
            return Ok(None);
        };
        let Some(end) = branches::render(
            t.end.as_deref().unwrap_or_default(),
            &values,
            limit - out.len(),
        )?
        else {
            return Ok(None);
        };
        if rest.len() + out.len() + end.len() > limit {
            return Err(invalid("LaTeX environment exceeds size limit"));
        }
        separate(&mut out, rest.chars().next());
        out.push_str(rest);
        separate(&mut out, end.chars().next());
        out.push_str(&end);
        if out.len() > limit {
            return Err(invalid("LaTeX environment exceeds size limit"));
        }
        self.volume += out.len();
        // The caller parses this within a new scope. Do not substitute in
        // verbatim samples or other literal content of the environment.
        Ok(Some(out))
    }

    pub fn call(&mut self, key: &str, input: &mut &str, depth: usize) -> Result<Option<String>> {
        if !self.entries.contains_key(key) {
            return Ok(None);
        }
        self.begin_call(depth)?;
        let t = &self.entries[key];
        // A space ending the control word is not literal text. Keep line
        // breaks (paragraphs) and spaces after explicit arguments or {}.
        let mut rest = input.trim_start_matches([' ', '\t']);
        if t.paired {
            if let Some(tail) = rest.trim_start().strip_prefix('*') {
                rest = tail
            } else if rest.trim_start().starts_with('[')
                && !matches!(
                    group(&mut rest, '[', ']'),
                    Some(r"\big" | r"\Big" | r"\bigg" | r"\Bigg")
                )
            {
                return Ok(None);
            }
        }
        let Some(values) = t.parameters.read(&mut rest, &mut self.volume)? else {
            return Ok(None);
        };
        if values
            .iter()
            .any(|v| matches!(v,Value::Text(text) if !self.literal(text,0)))
        {
            return Ok(None);
        }
        let Some(out) = branches::render(&t.body, &values, MAX_OUTPUT - self.volume)? else {
            return Ok(None);
        };
        self.volume += out.len();
        *input = &input[input.len() - rest.len()..];
        self.expand(&out, depth + 1).map(Some)
    }
    pub fn expand(&mut self, s: &str, depth: usize) -> Result<String> {
        self.substitute(s, depth, false)
    }
    pub fn metadata(&mut self, s: &str) -> Result<String> {
        self.substitute(s, 0, true)
    }
    fn substitute(&mut self, mut s: &str, depth: usize, header: bool) -> Result<String> {
        if self.entries.is_empty() {
            return Ok(s.to_owned());
        }
        let mut out = String::new();
        while let Some((plain, more)) = s.split_once('\\') {
            out.push_str(plain);
            let key = name(more);
            s = &more[key.len()..];
            if let Some(value) = self.call(key, &mut s, depth)? {
                if header {
                    s = s.strip_prefix("{}").unwrap_or(s);
                }
                separate(&mut out, value.chars().next());
                out.push_str(&value);
                separate(&mut out, s.chars().next());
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
        out.push_str(s);
        Ok(out)
    }
}

fn argument<'a>(s: &mut &'a str) -> Option<&'a str> {
    let input = s.trim_start();
    let first = input.chars().next()?;
    let len = match first {
        '{' => return group(s, '{', '}'),
        '}' | '#' | '$' | '%' | '&' | '^' | '_' => return None,
        '\\' => {
            let command = name(&input[1..]);
            if command.is_empty() {
                return None;
            }
            1 + command.len()
        }
        _ => first.len_utf8(),
    };
    *s = &input[len..];
    Some(&input[..len])
}
