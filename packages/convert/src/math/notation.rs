//! Read TeX notation, never execute it. Reuse the symbol vocabulary, but
//! parse each TeX argument as one token or a group. This keeps a following
//! superscript on the base, not on its subscript or on a fraction denominator.
use crate::xml::escape;
use latex2mathml::{attribute::Variant, token::Token};

mod grid;

#[derive(Clone, Copy, PartialEq)]
enum Stop {
    End,
    Group,
    Degree,
    Fence,
    Cell,
}

struct Reader<'a> {
    input: &'a str,
    variant: Option<Variant>,
    display: bool,
    cells: usize,
}

struct Atom {
    xml: String,
    limits: bool,
}

impl Atom {
    fn new(xml: String) -> Self {
        Self { xml, limits: false }
    }
}

fn fenced(left: &str, content: &str, right: &str) -> String {
    format!(
        r#"<mrow><mo stretchy="true" form="prefix">{}</mo>{content}<mo stretchy="true" form="postfix">{}</mo></mrow>"#,
        escape(left),
        escape(right)
    )
}

fn operator(value: char) -> String {
    format!("<mo>{}</mo>", escape(value.to_string()))
}

fn token(name: &str) -> Token {
    match name {
        "dfrac" | "tfrac" => Token::Frac,
        "mathcal" => Token::Style(Variant::Script),
        "textnormal" | "textrm" | "mbox" => Token::Text,
        "bigotimes" => Token::BigOp('⨂'),
        "dots" => Token::Operator('…'),
        "le" => Token::Operator('≤'),
        "ge" => Token::Operator('≥'),
        "ldotp" => Token::Operator('.'),
        "cdotp" => Token::Operator('⋅'),
        "stackrel" => Token::Overset,
        "lvert" | "rvert" | "vert" => Token::Paren("|"),
        "lVert" | "rVert" | "Vert" | "|" => Token::Paren("‖"),
        "langle" => Token::Paren("⟨"),
        "rangle" => Token::Paren("⟩"),
        "lbrace" => Token::Paren("{"),
        "rbrace" => Token::Paren("}"),
        "#" | "%" | "$" | "_" | "&" => Token::Operator(name.as_bytes()[0] as char),
        _ => Token::from_command(name),
    }
}

impl<'a> Reader<'a> {
    fn take(&mut self) -> Option<char> {
        let c = self.input.chars().next()?;
        self.input = &self.input[c.len_utf8()..];
        Some(c)
    }

    fn eat(&mut self, s: &str) -> bool {
        if let Some(tail) = self.input.strip_prefix(s) {
            self.input = tail;
            true
        } else {
            false
        }
    }

    fn keyword(&self, key: &str) -> bool {
        self.input
            .strip_prefix(key)
            .is_some_and(|s| !s.starts_with(|c: char| c.is_ascii_alphabetic()))
    }

    fn control(&mut self) -> Option<&'a str> {
        let s = self.input;
        let n = s.bytes().take_while(u8::is_ascii_alphabetic).count();
        if n == 0 {
            return Some(&s[..self.take()?.len_utf8()]);
        }
        self.input = &s[n..];
        Some(&s[..n])
    }

    fn delimiter(&mut self) -> Option<&'static str> {
        self.input = self.input.trim_start();
        Some(match self.take()? {
            '(' => "(",
            ')' => ")",
            '[' => "[",
            ']' => "]",
            '<' => "⟨",
            '>' => "⟩",
            '|' => "|",
            '.' => "",
            '\\' => match token(self.control()?) {
                Token::Paren(symbol) => symbol,
                _ => return None,
            },
            _ => return None,
        })
    }

    // Text arguments are data, including digits, whitespace, literal braces
    // and comparison signs. Never let user strings become MathML markup.
    fn text(&mut self) -> Option<String> {
        self.input = self.input.trim_start().strip_prefix('{')?;
        let mut out = String::new();
        let mut depth = 0;
        loop {
            match self.take()? {
                '}' if depth == 0 => return Some(escape(out).into_owned()),
                '{' => depth += 1,
                '}' => depth -= 1,
                '\\' => match self.control()? {
                    s @ ("{" | "}" | "%" | "&" | "$" | "#" | "_") => out.push_str(s),
                    "," | "thinspace" => out.push('\u{2009}'),
                    " " | ";" | ":" => out.push(' '),
                    "quad" => out.push('\u{2003}'),
                    "textbackslash" => out.push('\\'),
                    _ => return None,
                },
                '~' => out.push('\u{a0}'),
                '%' | '$' | '#' => return None,
                c => out.push(c),
            }
        }
    }

    fn row(&mut self, depth: usize, stop: Stop) -> Option<String> {
        let mut out = String::new();
        let mut count = 0;
        let display = self.display;
        loop {
            self.input = self.input.trim_start();
            let finished = match stop {
                Stop::End => self.input.is_empty(),
                Stop::Group => self.eat("}"),
                Stop::Degree => self.eat("]"),
                Stop::Fence => self.keyword(r"\right") && self.eat(r"\right"),
                Stop::Cell => {
                    self.input.starts_with('&')
                        || self.input.starts_with(r"\\")
                        || self.keyword(r"\end")
                }
            };
            if finished {
                self.display = display;
                return Some(if count == 1 || matches!(stop, Stop::Cell | Stop::End) {
                    out
                } else {
                    format!("<mrow>{out}</mrow>")
                });
            }
            if self.keyword(r"\displaystyle") && self.eat(r"\displaystyle") {
                self.display = true;
                continue;
            }
            if self.keyword(r"\textstyle") && self.eat(r"\textstyle") {
                self.display = false;
                continue;
            }
            let base = self.atom(depth, false)?;
            out.push_str(&self.scripts(base, depth)?);
            count += 1;
        }
    }

    fn scripts(&mut self, base: Atom, depth: usize) -> Option<String> {
        let mut lower = None;
        let mut upper = None;
        let mut limits = base.limits;
        self.input = self.input.trim_start();
        if self.keyword(r"\limits") && self.eat(r"\limits") {
            limits = true;
        } else if self.keyword(r"\nolimits") && self.eat(r"\nolimits") {
            limits = false;
        }
        loop {
            self.input = self.input.trim_start();
            if lower.is_none() && self.eat("_") {
                lower = Some(self.arg(depth)?);
            } else if upper.is_none() && self.eat("^") {
                upper = Some(self.arg(depth)?);
            } else if upper.is_none() && self.eat("'") {
                let mut marks = String::from("′");
                while self.eat("'") {
                    marks.push('′');
                }
                upper = Some(format!("<mo>{marks}</mo>"));
            } else {
                break;
            }
        }
        let tag = match (lower.is_some(), upper.is_some(), limits) {
            (false, false, _) => return Some(base.xml),
            (true, false, false) => "msub",
            (true, false, true) => "munder",
            (false, true, false) => "msup",
            (false, true, true) => "mover",
            (true, true, false) => "msubsup",
            (true, true, true) => "munderover",
        };
        Some(format!(
            "<{tag}>{}{}{}</{tag}>",
            base.xml,
            lower.unwrap_or_default(),
            upper.unwrap_or_default()
        ))
    }

    fn arg(&mut self, depth: usize) -> Option<String> {
        self.input = self.input.trim_start();
        Some(self.atom(depth + 1, true)?.xml)
    }

    fn letter(&self, c: char, default: Variant) -> String {
        let variant = self.variant.unwrap_or(default);
        if variant == Variant::Italic {
            format!("<mi>{c}</mi>")
        } else {
            format!(r#"<mi mathvariant="{variant}">{c}</mi>"#)
        }
    }

    fn atom(&mut self, depth: usize, single: bool) -> Option<Atom> {
        if depth > 24 {
            return None;
        }
        let xml = match self.take()? {
            '\\' => {
                let name = self.control()?;
                return self.command(name, depth);
            }
            '{' => self.row(depth + 1, Stop::Group)?,
            '}' | '%' | '$' | '#' | '^' | '_' | '&' => return None,
            c if c.is_ascii_digit() => {
                let mut digits = c.to_string();
                if !single {
                    let mut dot = false;
                    while let Some(ch) = self.input.chars().next() {
                        if ch == '.'
                            && !dot
                            && self.input[1..].starts_with(|v: char| v.is_ascii_digit())
                        {
                            dot = true;
                        } else if !ch.is_ascii_digit() {
                            break;
                        }
                        digits.push(self.take()?);
                    }
                }
                format!("<mn>{digits}</mn>")
            }
            c if c.is_alphabetic() => self.letter(c, Variant::Italic),
            '~' => r#"<mspace width="0.33em"/>"#.into(),
            c => operator(c),
        };
        Some(Atom::new(xml))
    }

    fn command(&mut self, name: &'a str, depth: usize) -> Option<Atom> {
        let mut limits = false;
        let style = match name {
            "boxed" => Some("box"),
            "cancel" => Some("updiagonalstrike"),
            "bcancel" => Some("downdiagonalstrike"),
            "xcancel" => Some("updiagonalstrike downdiagonalstrike"),
            _ => None,
        };
        if let Some(style) = style {
            return Some(Atom::new(format!(
                r#"<menclose notation="{style}">{}</menclose>"#,
                self.arg(depth)?
            )));
        }
        let xml = match token(name) {
            Token::Begin => self.grid(depth + 1)?,
            Token::Left => {
                let left = self.delimiter()?;
                let content = self.row(depth + 1, Stop::Fence)?;
                fenced(left, &content, self.delimiter()?)
            }
            Token::Paren(symbol) => format!("<mo>{}</mo>", escape(symbol)),
            Token::Letter(c, v) => self.letter(c, v),
            Token::Operator(c) | Token::Integral(c) => operator(c),
            Token::BigOp(c) => {
                limits = self.display;
                operator(c)
            }
            Token::Function(s) | Token::Lim(s) => {
                limits = self.display && matches!(token(name), Token::Lim(_));
                format!("<mi>{s}</mi>")
            }
            Token::OperatorName => {
                limits = self.eat("*") && self.display;
                format!(r#"<mi mathvariant="normal">{}</mi>"#, self.text()?)
            }
            Token::Text => format!("<mtext>{}</mtext>", self.text()?),
            Token::Space(n) => format!(r#"<mspace width="{n:.3}em"/>"#),
            Token::Style(v) => {
                let prev = self.variant.replace(v);
                let result = self.arg(depth)?;
                self.variant = prev;
                result
            }
            Token::Sqrt => {
                self.input = self.input.trim_start();
                if self.eat("[") {
                    let degree = self.row(depth + 1, Stop::Degree)?;
                    format!("<mroot>{}{degree}</mroot>", self.arg(depth)?)
                } else {
                    format!("<msqrt>{}</msqrt>", self.arg(depth)?)
                }
            }
            Token::Frac => format!("<mfrac>{}{}</mfrac>", self.arg(depth)?, self.arg(depth)?),
            Token::Binom(_) => fenced(
                "(",
                &format!(
                    r#"<mfrac linethickness="0">{}{}</mfrac>"#,
                    self.arg(depth)?,
                    self.arg(depth)?
                ),
                ")",
            ),
            Token::Overset | Token::Underset => {
                let tag = if name == "underset" {
                    "munder"
                } else {
                    "mover"
                };
                let mark = self.arg(depth)?;
                format!("<{tag}>{}{mark}</{tag}>", self.arg(depth)?)
            }
            Token::Over(c, accent) | Token::Under(c, accent) => {
                let tag = if name == "underline" {
                    "munder"
                } else {
                    "mover"
                };
                format!(
                    r#"<{tag}>{}<mo accent="{accent}">{c}</mo></{tag}>"#,
                    self.arg(depth)?
                )
            }
            Token::Underbrace(c) | Token::Overbrace(c) => {
                let tag = if name.starts_with("under") {
                    "munder"
                } else {
                    "mover"
                };
                limits = true;
                format!(
                    r#"<{tag}>{}<mo stretchy="true">{c}</mo></{tag}>"#,
                    self.arg(depth)?
                )
            }
            Token::Middle => {
                format!(
                    r#"<mo stretchy="true" separator="true">{}</mo>"#,
                    escape(self.delimiter()?)
                )
            }
            Token::Big(_) => {
                format!(r#"<mo stretchy="true">{}</mo>"#, escape(self.delimiter()?))
            }
            _ if name == "ensuremath" => self.arg(depth)?,
            _ if name == "mathop" => {
                limits = self.display;
                self.arg(depth)?
            }
            _ if name == "phantom" => format!("<mphantom>{}</mphantom>", self.arg(depth)?),
            _ if name == "xrightarrow" || name == "xleftarrow" => {
                let arrow = if name == "xrightarrow" { '→' } else { '←' };
                self.input = self.input.trim_start();
                let op = format!(r#"<mo stretchy="true">{arrow}</mo>"#);
                if self.eat("[") {
                    let below = self.row(depth + 1, Stop::Degree)?;
                    format!("<munderover>{op}{below}{}</munderover>", self.arg(depth)?)
                } else {
                    format!("<mover>{op}{}</mover>", self.arg(depth)?)
                }
            }
            _ if matches!(name, "pmod" | "bmod" | "mod" | "pod") => {
                let gap = r#"<mspace width="0.333em"/>"#;
                let op = if name == "pod" { "" } else { "<mi>mod</mi>" };
                if name == "bmod" {
                    format!("<mrow>{gap}{op}{gap}</mrow>")
                } else {
                    let body = self.arg(depth)?;
                    let value = if op.is_empty() {
                        body
                    } else {
                        format!("{op}{gap}{body}")
                    };
                    let value = if name == "mod" {
                        value
                    } else {
                        fenced("(", &value, ")")
                    };
                    format!("<mrow>{gap}{value}</mrow>")
                }
            }
            _ => return None,
        };
        Some(Atom { xml, limits })
    }
}

pub(super) fn parse(tex: &str, display: bool) -> Option<String> {
    if tex.len() > 4096 || tex.contains('\0') {
        return None;
    }
    let mut reader = Reader {
        input: tex,
        display,
        variant: None,
        cells: 0,
    };
    let body = reader.row(0, Stop::End)?;
    (!body.is_empty()).then(|| format!("<math>{body}</math>"))
}
