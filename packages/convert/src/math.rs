//! Render TeX as math objects when the expression is understood. Keep the
//! original expression visible if an extension cannot be represented.
use crate::xml::escape;
mod notation;
use roxmltree::{Document, Node};
use std::fmt::Write;

fn convert<T>(tex: &str, display: bool, f: impl FnOnce(Node<'_, '_>) -> Option<T>) -> Option<T> {
    let xml = notation::parse(tex, display)?;
    let doc = Document::parse(&xml).ok()?;
    for node in doc.descendants().filter(|n| n.is_element()) {
        if !matches!(
            node.tag_name().name(),
            "math"
                | "mrow"
                | "mn"
                | "mi"
                | "mo"
                | "msub"
                | "msup"
                | "msubsup"
                | "mfrac"
                | "msqrt"
                | "mroot"
                | "mover"
                | "munder"
                | "munderover"
                | "mspace"
                | "mtable"
                | "mtr"
                | "mtd"
                | "mtext"
                | "mstyle"
                | "menclose"
                | "mphantom"
        ) || node.ancestors().take(65).count() > 64
        {
            return None;
        }
    }
    f(doc.root_element())
}

pub fn mathml(tex: &str, display: bool) -> Option<String> {
    fn element(out: &mut String, n: Node<'_, '_>) {
        if n.is_text() {
            out.push_str(&escape(n.text().unwrap_or_default()));
        } else if n.is_element() {
            let tag = n.tag_name().name();
            write!(out, "<{tag}").unwrap();
            for a in n.attributes() {
                if matches!(
                    a.name(),
                    "mathvariant"
                        | "stretchy"
                        | "separator"
                        | "form"
                        | "linethickness"
                        | "width"
                        | "displaystyle"
                        | "accent"
                        | "columnalign"
                        | "notation"
                ) {
                    write!(out, r#" {}="{}""#, a.name(), escape(a.value())).unwrap();
                }
            }
            out.push('>');
            for child in n.children() {
                element(out, child)
            }
            write!(out, "</{tag}>").unwrap();
        }
    }
    convert(tex, display, |root| {
        let mode = if display { "block" } else { "inline" };
        let mut out = format!(
            r#"<math xmlns="http://www.w3.org/1998/Math/MathML" display="{mode}"><semantics><mrow>"#
        );
        for child in root.children() {
            element(&mut out, child);
        }
        write!(
            out,
            r#"</mrow><annotation encoding="application/x-tex">{}</annotation></semantics></math>"#,
            escape(tex)
        )
        .unwrap();
        Some(out)
    })
}

mod word;
pub(crate) use word::{word, word_with_control};

pub fn literal(tex: &str, display: bool) -> String {
    let delim = if display { "$$" } else { "$" };
    format!("{delim}{tex}{delim}")
}

/// Only paired, declarative math grids can be carried into LaTeX.
pub(crate) fn grid_environment(name: &str) -> bool {
    matches!(
        name,
        "matrix"
            | "array"
            | "split"
            | "pmatrix"
            | "bmatrix"
            | "Bmatrix"
            | "vmatrix"
            | "Vmatrix"
            | "cases"
            | "aligned"
            | "gathered"
            | "smallmatrix"
    )
}

/// Inline mathematical commands accepted in import templates and generated
/// LaTeX. Environment start/end markers need separate, paired validation.
pub(crate) fn command(name: &str) -> bool {
    matches!(
        name,
        "frac"
            | "limits"
            | "nolimits"
            | "lbrace"
            | "rbrace"
            | "dbinom"
            | "tbinom"
            | "dfrac"
            | "tfrac"
            | "sqrt"
            | "sum"
            | "prod"
            | "lim"
            | "int"
            | "iint"
            | "oint"
            | "partial"
            | "nabla"
            | "infty"
            | "pi"
            | "alpha"
            | "beta"
            | "gamma"
            | "delta"
            | "epsilon"
            | "varepsilon"
            | "zeta"
            | "eta"
            | "theta"
            | "iota"
            | "kappa"
            | "lambda"
            | "mu"
            | "nu"
            | "xi"
            | "rho"
            | "sigma"
            | "tau"
            | "upsilon"
            | "phi"
            | "varphi"
            | "chi"
            | "psi"
            | "omega"
            | "Gamma"
            | "Delta"
            | "Theta"
            | "Lambda"
            | "Xi"
            | "Pi"
            | "Sigma"
            | "Upsilon"
            | "Phi"
            | "Psi"
            | "Omega"
            | "cdot"
            | "cdots"
            | "ldots"
            | "dots"
            | "times"
            | "div"
            | "pm"
            | "mp"
            | "le"
            | "leq"
            | "ge"
            | "geq"
            | "ne"
            | "neq"
            | "approx"
            | "sim"
            | "to"
            | "rightarrow"
            | "leftarrow"
            | "Rightarrow"
            | "in"
            | "notin"
            | "forall"
            | "exists"
            | "subset"
            | "cup"
            | "cap"
            | "left"
            | "right"
            | "langle"
            | "rangle"
            | "lvert"
            | "rvert"
            | "vert"
            | "Vert"
            | "lVert"
            | "rVert"
            | "lfloor"
            | "rfloor"
            | "lceil"
            | "rceil"
            | "arg"
            | "limsup"
            | "liminf"
            | "sup"
            | "inf"
            | "max"
            | "dim"
            | "ker"
            | "gcd"
            | "coth"
            | "sinh"
            | "cosh"
            | "tanh"
            | "mathop"
            | "mathsf"
            | "mathscr"
            | "overbrace"
            | "underbrace"
            | "underbracket"
            | "overbracket"
            | "overleftarrow"
            | "overrightarrow"
            | "leftrightarrow"
            | "leftrightharpoons"
            | "xrightarrow"
            | "xleftarrow"
            | "middle"
            | "stackrel"
            | "boxed"
            | "phantom"
            | "cancel"
            | "bcancel"
            | "xcancel"
            | "displaystyle"
            | "textstyle"
            | "pmod"
            | "pod"
            | "mod"
            | "bmod"
            | "widehat"
            | "widetilde"
            | "subseteq"
            | "supset"
            | "supseteq"
            | "equiv"
            | "propto"
            | "Longrightarrow"
            | "Leftrightarrow"
            | "mapsto"
            | "circ"
            | "otimes"
            | "oplus"
            | "ldotp"
            | "vdots"
            | "ddots"
            | "cdotp"
            | "emptyset"
            | "perp"
            | "textnormal"
            | "hbar"
            | "Re"
            | "Im"
            | "sin"
            | "cos"
            | "tan"
            | "log"
            | "ln"
            | "exp"
            | "min"
            | "text"
            | "mathrm"
            | "mathbf"
            | "boldsymbol"
            | "varsigma"
            | "vartheta"
            | "varkappa"
            | "varrho"
            | "varpi"
            | "backslash"
            | "mathit"
            | "mathbb"
            | "mathcal"
            | "operatorname"
            | "vec"
            | "hat"
            | "bar"
            | "overline"
            | "binom"
            | "quad"
            | "qquad"
            | "tilde"
            | "dot"
            | "ddot"
            | "acute"
            | "grave"
            | "check"
            | "breve"
            | "underline"
            | "overset"
            | "underset"
            | "mathfrak"
            | "bigcup"
            | "bigcap"
            | "bigwedge"
            | "bigvee"
            | "bigoplus"
            | "bigotimes"
            | "bigodot"
            | "coprod"
            | "iiint"
            | "arcsin"
            | "arccos"
            | "arctan"
            | "csc"
            | "cot"
            | "sec"
            | "det"
    )
}
