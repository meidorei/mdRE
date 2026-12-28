//! Translate common Office Math / MathML expressions back to editable TeX.
//! Prefer an explicit source annotation when one accompanies presentation XML.
use super::{attr, child, children, tag, text};
use roxmltree::Node;
mod adornments;

// Word and presentation MathML commonly contain Unicode glyphs rather than
// TeX commands. Keep control words separated from the following variable.
fn concat(parts: impl Iterator<Item = String>) -> String {
    let mut out = String::new();
    let mut control = false;
    for piece in parts.filter(|p| !p.is_empty()) {
        if control && piece.starts_with(|c: char| c.is_ascii_alphanumeric()) {
            out.push(' ');
        }
        control = piece
            .rsplit_once('\\')
            .is_some_and(|(_, s)| !s.is_empty() && s.bytes().all(|b| b.is_ascii_alphabetic()));
        out.push_str(&piece);
    }
    out
}
fn atom(text: &str) -> String {
    match text {
        "\u{2061}" | "\u{2062}" | "\u{2063}" => "",
        "\u{a0}" | "\u{2009}" => r"\,",
        "\u{2003}" => r"\quad",
        "‖" => r"\Vert",
        "⟨" => r"\langle",
        "⟩" => r"\rangle",
        "⌊" => r"\lfloor",
        "⌋" => r"\rfloor",
        "⌈" => r"\lceil",
        "⌉" => r"\rceil",
        "ς" => r"\varsigma",
        "ϑ" => r"\vartheta",
        "ϰ" => r"\varkappa",
        "ϱ" => r"\varrho",
        "ϖ" => r"\varpi",
        "$" => r"\$",
        "\\" => r"\backslash",
        "∞" => r"\infty",
        "→" => r"\to",
        "⇒" => r"\Rightarrow",
        "←" => r"\leftarrow",
        "↔" => r"\leftrightarrow",
        "⇔" => r"\Leftrightarrow",
        "⇋" => r"\leftrightharpoons",
        "…" => r"\ldots",
        "⋯" => r"\cdots",
        "⋮" => r"\vdots",
        "⋱" => r"\ddots",
        "≡" => r"\equiv",
        "lim inf" => r"\liminf",
        "lim sup" => r"\limsup",
        "≤" => r"\leq",
        "≥" => r"\geq",
        "≠" => r"\neq",
        "±" => r"\pm",
        "∓" => r"\mp",
        "≈" => r"\approx",
        "×" => r"\times",
        "·" | "⋅" => r"\cdot",
        "÷" => r"\div",
        "−" => "-",
        "∂" => r"\partial",
        "∇" => r"\nabla",
        "∈" => r"\in",
        "∉" => r"\notin",
        "∪" => r"\cup",
        "∩" => r"\cap",
        "∀" => r"\forall",
        "∃" => r"\exists",
        "α" => r"\alpha",
        "β" => r"\beta",
        "γ" => r"\gamma",
        "δ" => r"\delta",
        "ε" => r"\varepsilon",
        "ϵ" => r"\epsilon",
        "ζ" => r"\zeta",
        "η" => r"\eta",
        "θ" => r"\theta",
        "ι" => r"\iota",
        "κ" => r"\kappa",
        "λ" => r"\lambda",
        "μ" => r"\mu",
        "ν" => r"\nu",
        "ξ" => r"\xi",
        "π" => r"\pi",
        "ρ" => r"\rho",
        "σ" => r"\sigma",
        "τ" => r"\tau",
        "υ" => r"\upsilon",
        "φ" => r"\varphi",
        "ϕ" => r"\phi",
        "χ" => r"\chi",
        "ψ" => r"\psi",
        "ω" => r"\omega",
        "Γ" => r"\Gamma",
        "Δ" => r"\Delta",
        "Θ" => r"\Theta",
        "Λ" => r"\Lambda",
        "Ξ" => r"\Xi",
        "Π" => r"\Pi",
        "Σ" => r"\Sigma",
        "Υ" => r"\Upsilon",
        "Φ" => r"\Phi",
        "Ψ" => r"\Psi",
        "Ω" => r"\Omega",
        "∑" => r"\sum",
        "∏" => r"\prod",
        "∐" => r"\coprod",
        "∫" => r"\int",
        "∬" => r"\iint",
        "∭" => r"\iiint",
        "∮" => r"\oint",
        "⋃" => r"\bigcup",
        "⋂" => r"\bigcap",
        "⋀" => r"\bigwedge",
        "⋁" => r"\bigvee",
        "⨁" => r"\bigoplus",
        "⨂" => r"\bigotimes",
        "⨀" => r"\bigodot",
        "lim" | "sin" | "cos" | "tan" | "sec" | "csc" | "cot" | "ln" | "log" | "exp" | "min"
        | "max" | "det" | "arcsin" | "arccos" | "arctan" | "sinh" | "cosh" | "tanh" | "coth"
        | "arg" | "gcd" | "dim" | "ker" | "sup" | "inf" => return format!("\\{text}"),
        "{" => r"\{",
        "}" => r"\}",
        "%" => r"\%",
        "#" => r"\#",
        "&" => r"\&",
        "_" => r"\_",
        _ => text,
    }
    .to_owned()
}

// Word and some ODF/MathML writers encode font choices directly in a
// Mathematical Alphanumeric Symbol instead of setting mathvariant. Only
// normalize within formulas, leaving text and explicit TeX annotations alone.
fn alphabet(c: char) -> Option<(&'static str, char)> {
    let code = u32::from(c);
    let letters = |first| {
        let offset = code - first;
        char::from_u32(if offset < 26 {
            65 + offset
        } else {
            97 + offset - 26
        })
    };
    let greek = |start| {
        "ΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡϴΣΤΥΦΧΨΩ∇αβγδεζηθικλμνξοπρςστυφχψω∂ϵϑϰϕϱϖ"
            .chars()
            .nth((code - start) as usize)
    };
    Some(match c {
        '𝐀'..='𝐳' => ("mathbf", letters(0x1d400)?),
        '𝐴'..='𝑧' => ("", letters(0x1d434)?),
        '𝑨'..='𝒛' => ("boldsymbol", letters(0x1d468)?),
        '𝒜'..='𝓏' => ("mathcal", letters(0x1d49c)?),
        '𝔄'..='𝔷' => ("mathfrak", letters(0x1d504)?),
        '𝔸'..='𝕫' => ("mathbb", letters(0x1d538)?),
        '𝚨'..='𝛡' => ("boldsymbol", greek(0x1d6a8)?),
        '𝛢'..='𝜛' => ("", greek(0x1d6e2)?),
        '𝜜'..='𝝕' => ("boldsymbol", greek(0x1d71c)?),
        '𝟎'..='𝟗' => ("mathbf", char::from_u32(48 + code - 0x1d7ce)?),
        '𝟘'..='𝟡' => ("mathbb", char::from_u32(48 + code - 0x1d7d8)?),
        'ℎ' => ("", 'h'),
        'ℂ' => ("mathbb", 'C'),
        'ℍ' => ("mathbb", 'H'),
        'ℕ' => ("mathbb", 'N'),
        'ℙ' => ("mathbb", 'P'),
        'ℚ' => ("mathbb", 'Q'),
        'ℝ' => ("mathbb", 'R'),
        'ℤ' => ("mathbb", 'Z'),
        _ => return None,
    })
}
fn symbols(raw: &str) -> String {
    if raw.is_ascii() && !raw.contains(['{', '}', '%', '#', '&', '_', '$', '\\']) {
        return atom(raw);
    }
    concat(raw.chars().map(|c| {
        let (style, plain) = alphabet(c).unwrap_or(("", c));
        let value = atom(plain.encode_utf8(&mut [0; 4]));
        if style.is_empty() {
            value
        } else {
            format!("\\{style}{{{value}}}")
        }
    }))
}
fn symbol(n: Node<'_, '_>) -> String {
    let raw = n.text().unwrap_or_default();
    let value = symbols(raw);
    let style = match attr(n, "mathvariant") {
        Some("bold") => "mathbf",
        Some("bold-italic") => "boldsymbol",
        Some("double-struck") => "mathbb",
        Some("script") => "mathcal",
        Some("fraktur") => "mathfrak",
        Some("normal")
            if tag(n) == "mi" && value == raw && raw.chars().all(|c| c.is_ascii_alphabetic()) =>
        {
            "mathrm"
        }
        _ => return value,
    };
    if value.starts_with(&format!("\\{style}{{")) {
        return value;
    }
    format!("\\{style}{{{value}}}")
}
fn text_run(n: Node<'_, '_>, view: View) -> String {
    let props = child(n, "rPr");
    fn append(n: Node<'_, '_>, view: View, raw: &mut String) {
        for piece in children(n) {
            match tag(piece) {
                "t" | "delText" if !view.hidden(piece) => {
                    raw.push_str(piece.text().unwrap_or_default());
                }
                "ins" | "del" | "moveFrom" | "moveTo" if !view.hidden(piece) => {
                    append(piece, view, raw);
                }
                _ => (),
            }
        }
    }
    let mut raw = String::new();
    append(n, view, &mut raw);
    if raw.is_empty() {
        return raw;
    }
    if props.and_then(|p| child(p, "nor")).is_some() {
        return format!(r"\text{{{}}}", escaped(&raw));
    }
    let value = symbols(&raw);
    let prop = |key| {
        props
            .and_then(|p| child(p, key))
            .and_then(|n| attr(n, "val"))
    };
    let cmd = match (prop("scr"), prop("sty")) {
        (Some("double-struck"), _) => "mathbb",
        (Some("script"), _) => "mathcal",
        (Some("fraktur"), _) => "mathfrak",
        (Some("sans-serif"), _) => "mathsf",
        (_, Some("bi")) => "boldsymbol",
        (_, Some("b")) => "mathbf",
        (_, Some("p"))
            if raw.starts_with(|c: char| c.is_ascii_alphabetic())
                && raw
                    .chars()
                    .all(|c| c.is_ascii_alphabetic() || matches!(c, ' ' | '\u{2009}'))
                && !value.starts_with('\\') =>
        {
            if raw.len() == 1 {
                "mathrm"
            } else {
                "operatorname"
            }
        }
        _ => return value,
    };
    format!("\\{cmd}{{{value}}}")
}
fn escaped(text: &str) -> String {
    let mut out = String::new();
    for c in text.chars() {
        if matches!(c, '{' | '}' | '&' | '%' | '#' | '$' | '_' | '\\') {
            out.push('\\');
        }
        out.push(c);
    }
    out
}
fn accent(value: &str, marker: &str) -> String {
    let cmd = match marker {
        "→" | "⃗" if value.chars().count() > 1 && !value.starts_with('\\') => "overrightarrow",
        "→" | "⃗" => "vec",
        "←" | "⃖" => "overleftarrow",
        "_" => "overline",
        "^" | "ˆ" | "̂" => "hat",
        "-" | "¯" | "‾" | "̅" | "̄" => "bar",
        "." | "˙" | "̇" => "dot",
        "¨" | "̈" => "ddot",
        "~" | "˜" | "̃" => "tilde",
        "ˇ" | "̌" => "check",
        "´" | "́" => "acute",
        "˘" | "̆" => "breve",
        "`" | "̀" => "grave",
        _ => return format!(r"\overset{{{marker}}}{{{value}}}"),
    };
    format!("\\{cmd}{{{value}}}")
}
fn delimit(left: &str, body: String, right: &str) -> String {
    if left == "(" && right == ")" && body.starts_with(r"\binom{") {
        return body;
    }
    if let Some(data) = body
        .strip_prefix(r"\begin{matrix}")
        .and_then(|s| s.strip_suffix(r"\end{matrix}"))
    {
        let env = match (left, right) {
            ("(", ")") => "pmatrix",
            ("[", "]") => "bmatrix",
            ("{", "}") => "Bmatrix",
            ("|", "|") => "vmatrix",
            ("‖", "‖") => "Vmatrix",
            ("{", "") => "cases",
            _ => "",
        };
        if !env.is_empty() {
            return format!(r"\begin{{{env}}}{data}\end{{{env}}}");
        }
    }
    let left = if left.is_empty() {
        ".".to_owned()
    } else {
        atom(left)
    };
    let right = if right.is_empty() {
        ".".to_owned()
    } else {
        atom(right)
    };
    concat([format!(r"\left{left}"), body, format!(r"\right{right}")].into_iter())
}

fn matrix(n: Node<'_, '_>, view: View) -> String {
    let rows = children(n)
        .filter(|n| matches!(tag(*n), "mr" | "mtr"))
        .collect::<Vec<_>>();
    let width = rows
        .first()
        .map_or(0, |r| {
            children(*r)
                .filter(|c| matches!(tag(*c), "e" | "mtd"))
                .count()
        })
        .min(64);
    let col = |align| match align {
        "left" => 'l',
        "right" => 'r',
        _ => 'c',
    };
    let mut spec = String::new();
    if let Some(a) = attr(n, "columnalign") {
        spec.extend(a.split_whitespace().take(width).map(col));
    } else if let Some(columns) = child(n, "mPr").and_then(|p| child(p, "mcs")) {
        for mc in children(columns).filter_map(|c| child(c, "mcPr")) {
            let count = child(mc, "count")
                .and_then(|c| attr(c, "val"))
                .and_then(|v| v.parse().ok())
                .unwrap_or(1);
            let letter = col(child(mc, "mcJc")
                .and_then(|p| attr(p, "val"))
                .unwrap_or("center"));
            spec.extend(std::iter::repeat_n(letter, count.min(width - spec.len())));
        }
    }
    let body = rows
        .into_iter()
        .map(|row| render(row, view))
        .collect::<Vec<_>>()
        .join(r"\\");
    if spec.starts_with("rl") && spec == "rl".repeat(width / 2) {
        return format!(r"\begin{{aligned}}{body}\end{{aligned}}");
    }
    let cases = n.ancestors().nth(2).is_some_and(|parent| {
        child(parent, "dPr")
            .and_then(|p| child(p, "begChr"))
            .and_then(|p| attr(p, "val"))
            == Some("{")
    }) || n.parent().is_some_and(|p| {
        p.first_element_child()
            .is_some_and(|c| c.text() == Some("{"))
    });
    if !cases && spec.len() == width && spec.contains(['r', 'l']) {
        return format!(r"\begin{{array}}{{{spec}}}{body}\end{{array}}");
    }
    format!(r"\begin{{matrix}}{body}\end{{matrix}}")
}

#[derive(Clone, Copy, PartialEq)]
pub(super) enum View {
    All,
    Current,
    Original,
}

impl View {
    fn hidden(self, n: Node<'_, '_>) -> bool {
        match self {
            Self::Current => matches!(tag(n), "del" | "moveFrom" | "delText"),
            Self::Original => matches!(tag(n), "ins" | "moveTo"),
            Self::All => false,
        }
    }

    // A struck fraction, radical or matrix has a separate change on the
    // structure itself. Hiding its text alone would leave an empty template.
    fn removed(self, n: Node<'_, '_>) -> bool {
        self.hidden(n)
            || (self != Self::All
                && children(n)
                    .find(|properties| tag(*properties).strip_suffix("Pr") == Some(tag(n)))
                    .and_then(|p| child(p, "ctrlPr"))
                    .is_some_and(|control| control.descendants().any(|d| self.hidden(d))))
    }
}

/// Render only the selected Office Math view. Never fall back to the raw
/// subtree text or an annotation which could contain the other revision.
pub(super) fn word_formula(n: Node<'_, '_>, view: View) -> String {
    let tex = render(n, view);
    if tex.trim().is_empty() {
        return String::new();
    }
    crate::math::literal(&tex, tag(n) == "oMathPara")
}

fn render(n: Node<'_, '_>, view: View) -> String {
    if view.removed(n) {
        return String::new();
    }
    let render = |node| render(node, view);
    let field = |name| child(n, name).map(render).unwrap_or_default();
    let join = || concat(children(n).map(render));
    match tag(n) {
        "r" => text_run(n, view),
        "t" | "delText" | "mi" | "mn" | "mo" => symbol(n),
        "mtext" => format!(r"\text{{{}}}", escaped(n.text().unwrap_or_default())),
        "mrow" if children(n).count() == 3 && child(n, "mtable").is_some() => {
            let mut args = children(n);
            let left = args.next().unwrap();
            let body = args.next().unwrap();
            let right = args.next().unwrap();
            if tag(left) == "mo" && tag(body) == "mtable" && tag(right) == "mo" {
                delimit(&text(left), render(body), &text(right))
            } else {
                join()
            }
        }
        "f" if child(n, "fPr")
            .and_then(|p| child(p, "type"))
            .and_then(|t| attr(t, "val"))
            == Some("noBar") =>
        {
            format!(r"\binom{{{}}}{{{}}}", field("num"), field("den"))
        }
        "f" => format!(r"\frac{{{}}}{{{}}}", field("num"), field("den")),
        "mfrac" => {
            let mut args = children(n).map(render);
            format!(
                r"\frac{{{}}}{{{}}}",
                args.next().unwrap_or_default(),
                args.next().unwrap_or_default()
            )
        }
        "sSup" | "sSub" | "sSubSup" => adornments::scripts(field("e"), field("sub"), field("sup")),
        "sPre" => format!(
            "{}{}",
            adornments::scripts(String::new(), field("sub"), field("sup")),
            field("e")
        ),
        "msub" | "msup" | "msubsup" => {
            let mut args = children(n).map(render);
            let base = args.next().unwrap_or_default();
            let sub = if tag(n) == "msup" {
                String::new()
            } else {
                args.next().unwrap_or_default()
            };
            adornments::scripts(base, sub, args.next().unwrap_or_default())
        }
        "limUpp" | "limLow" => adornments::stacked(field("e"), field("lim"), tag(n) == "limUpp"),
        "groupChr" => adornments::group_char(n, field("e")),
        "borderBox" => adornments::border(n, field("e")),
        "mphantom" => format!(r"\phantom{{{}}}", join()),
        "phant"
            if child(n, "phantPr")
                .and_then(|p| child(p, "show"))
                .and_then(|s| attr(s, "val"))
                .is_some_and(|v| matches!(v, "0" | "off" | "false")) =>
        {
            format!(r"\phantom{{{}}}", field("e"))
        }
        "menclose" => {
            let has = |key| {
                attr(n, "notation")
                    .unwrap_or("")
                    .split_whitespace()
                    .any(|v| v == key)
            };
            adornments::enclosed(
                join(),
                has("box"),
                has("updiagonalstrike"),
                has("downdiagonalstrike"),
            )
        }
        "rad" => {
            let degree = field("deg");
            if degree.is_empty() {
                format!(r"\sqrt{{{}}}", field("e"))
            } else {
                format!(r"\sqrt[{degree}]{{{}}}", field("e"))
            }
        }
        "msqrt" => format!(r"\sqrt{{{}}}", join()),
        "mroot" => {
            let mut args = children(n).map(render);
            let value = args.next().unwrap_or_default();
            format!(r"\sqrt[{}]{{{value}}}", args.next().unwrap_or_default())
        }
        "nary" => {
            let sym = child(n, "naryPr")
                .and_then(|pr| child(pr, "chr"))
                .and_then(|c| attr(c, "val"))
                .unwrap_or("∫");
            let op = atom(sym);
            format!(
                "{}{}{} {}",
                op,
                script("_", field("sub")),
                script("^", field("sup")),
                field("e")
            )
        }
        "d" => adornments::word_fence(n, view),
        "acc" => accent(
            &field("e"),
            child(n, "accPr")
                .and_then(|p| child(p, "chr"))
                .and_then(|c| attr(c, "val"))
                .unwrap_or("̂"),
        ),
        "bar" => {
            let cmd = if child(n, "barPr")
                .and_then(|p| child(p, "pos"))
                .and_then(|n| attr(n, "val"))
                == Some("bot")
            {
                "underline"
            } else {
                "overline"
            };
            format!("\\{cmd}{{{}}}", field("e"))
        }
        "mover" | "munder" | "munderover" => {
            let mut parts = children(n);
            let base = parts.next().map(render).unwrap_or_default();
            let Some(first) = parts.next() else {
                return base;
            };
            if tag(n) == "mover"
                && attr(n, "accent").or_else(|| attr(first, "accent")) == Some("true")
            {
                accent(&base, &text(first))
            } else if tag(n) == "munder"
                && attr(n, "accentunder").or_else(|| attr(first, "accent")) == Some("true")
                && matches!(text(first).as_str(), "_" | "-" | "¯" | "‾" | "̲")
            {
                format!(r"\underline{{{base}}}")
            } else if matches!(tag(n), "mover" | "munder")
                && tag(first) == "mn"
                && base.chars().count() == 1
                && base.starts_with(char::is_alphabetic)
            {
                // Some Word ODT exports use bounds for a simple numeric
                // exponent or index. Relation labels stay over/under the sign.
                let side = if tag(n) == "mover" { "^" } else { "_" };
                format!("{base}{side}{{{}}}", render(first))
            } else {
                let value = adornments::stacked(base, render(first), tag(n) == "mover");
                if let Some(top) = parts.next() {
                    adornments::stacked(value, render(top), true)
                } else {
                    value
                }
            }
        }
        "m" | "mtable" => matrix(n, view),
        "eqArr" => {
            let rows = children(n)
                .filter(|c| tag(*c) == "e")
                .map(|row| {
                    let mut aligned = false;
                    concat(children(row).map(|piece| {
                        let align = child(piece, "rPr").is_some_and(|p| child(p, "aln").is_some());
                        let text = render(piece);
                        if align && !aligned {
                            aligned = true;
                            format!("&{text}")
                        } else {
                            text
                        }
                    }))
                })
                .collect::<Vec<_>>()
                .join(r"\\");
            let env = if rows.contains('&') {
                "aligned"
            } else {
                "gathered"
            };
            format!(r"\begin{{{env}}}{rows}\end{{{env}}}")
        }
        "mr" | "mtr" => children(n)
            .filter(|c| matches!(tag(*c), "e" | "mtd"))
            .map(render)
            .collect::<Vec<_>>()
            .join(" & "),
        "annotation" | "annotation-xml" => String::new(),
        name if name.ends_with("Pr") => String::new(),
        _ => join(),
    }
}
fn script(op: &str, s: String) -> String {
    if s.is_empty() {
        s
    } else {
        format!("{op}{{{s}}}")
    }
}

pub(super) fn formula(n: Node<'_, '_>) -> String {
    formula_with_layout(n, false)
}

pub(super) fn formula_with_layout(n: Node<'_, '_>, inline: bool) -> String {
    let tex = n
        .descendants()
        .find(|e| {
            tag(*e) == "annotation"
                && matches!(
                    attr(*e, "encoding"),
                    Some("application/x-tex" | "TeX" | "LaTeX")
                )
        })
        .and_then(|node| node.text())
        .map(str::to_owned)
        .unwrap_or_else(|| render(n, View::All));
    if tex.trim().is_empty() {
        return super::markdown::escape(&text(n));
    }
    let block = tag(n) == "oMathPara" || attr(n, "display") == Some("block");
    crate::math::literal(&tex, block && !inline)
}
pub(super) fn is_literal(s: &str) -> bool {
    let delimiter = if s.starts_with("$$") { "$$" } else { "$" };
    s.strip_prefix(delimiter)
        .and_then(|v| v.strip_suffix(delimiter))
        .is_some_and(|body| !body.is_empty() && !body.contains('$') && !body.contains("\n\n"))
}
