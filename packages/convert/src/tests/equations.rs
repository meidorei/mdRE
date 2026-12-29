//! Render as editable objects whenever supported. A fallback is still
//! recoverable source, never the internal diagnostic of a TeX parser.
use super::{Export, Format, options, unpack};
use crate::import;
mod templates;

const EXAMPLES: &str = r#"行内 $\frac{1}{\sqrt{x^2+1}}$。

$$\sum_{i=1}^{n} i^2$$

$$\prod_{k=1}^{m}x_k$$

$$\int_0^\infty e^{-x}\,dx$$

$$\begin{pmatrix}a&b\\c&d\end{pmatrix}$$

$$\begin{bmatrix}1&2\\3&4\end{bmatrix}$$

$$\vec v+\hat{x}+\bar{y}+\dot z$$

$$\lim_{x\to 0}\frac{\sin x}{x}$$

$$\text{中文}+\mathbf{v}$$"#;

fn render(target: Format, md: &str) -> Vec<u8> {
    Export::new(target, md, "equations", "zh-Hans", options())
        .unwrap()
        .render()
        .unwrap()
}

#[test]
fn word_equations_preserve_layout_large_operators_matrices_and_accents() {
    let data = render(Format::Docx, EXAMPLES);
    let parts = unpack(&data);
    let xml = roxmltree::Document::parse(&parts["word/document.xml"]).unwrap();
    for (tag, n) in [
        ("oMath", 9),
        ("oMathPara", 8),
        ("nary", 3),
        ("m", 2),
        ("mr", 4),
        ("acc", 4),
        ("rad", 1),
        ("f", 2),
    ] {
        assert_eq!(
            xml.descendants()
                .filter(|node| node.has_tag_name(tag))
                .count(),
            n,
            "{tag}"
        );
    }
    assert!(
        xml.descendants()
            .filter(|n| n.has_tag_name("nor"))
            .all(|n| !n
                .parent()
                .unwrap()
                .children()
                .any(|p| p.has_tag_name("sty")))
    );
    let draft = import("docx", &data).unwrap();
    for text in [
        r"$\frac{1}{\sqrt{x^{2}+1}}$",
        r"$$\sum_{i=1}^{n}",
        r"\prod_{k=1}^{m}",
        r"\int_{0}^{\infty}",
        r"\begin{pmatrix}a & b\\c & d\end{pmatrix}",
        r"\begin{bmatrix}1 & 2\\3 & 4\end{bmatrix}",
        r"\vec{v}",
        r"\hat{x}",
        r"\bar{y}",
        r"\dot{z}",
        r"\lim_{x\to 0}",
        r"\sin x",
        r"\text{中文}",
        r"\mathbf{v}",
    ] {
        assert!(draft.contains(text), "Missing {text} in {draft}");
    }
}

#[test]
fn unsupported_equations_keep_the_source_instead_of_parser_diagnostics() {
    let md = r#"公式 $\customcmd{x}$ 保留

$$\notARealCommand{y}$$"#;
    for (target, ext) in [
        (Format::Docx, "docx"),
        (Format::Odt, "odt"),
        (Format::Epub, "epub"),
    ] {
        let bytes = render(target, md);
        let parts = unpack(&bytes);
        for source in parts.values() {
            assert!(!source.contains("PARSE ERROR"), "{ext}");
        }
        let draft = import(ext, &bytes).unwrap();
        assert!(
            draft.contains(r"$\customcmd{x}$") && draft.contains(r"$$\notARealCommand{y}$$"),
            "{ext} {draft}"
        );
    }
}

#[test]
fn document_shorthand_in_text_and_math_is_bounded_and_respects_verbatim() {
    let input = r#"\documentclass{article}
\newcommand{\appname}{mdRE}
\newcommand{\unit}[2][cm]{\textbf{#2} #1}
\newcommand{\norm}[1]{\left|#1\right|}
\newcommand{\reals}{\mathbb{R}}
\begin{document}
\section{\appname{} 导入}
长度 \unit{42}，另一个 \unit[mm]{6}。
$\norm{x}\in\reals$ 和 \(\norm{y}\)。
\begin{verbatim}
\appname{} \unit{99}
\end{verbatim}
\newcommand{\strongname}[1]{\textbf{\appname{} #1}}
\strongname{测试}
\end{document}"#;
    let draft = import("tex", input.as_bytes()).unwrap();
    for part in [
        "# mdRE 导入",
        "**42** cm",
        "**6** mm",
        r"$\left|x\right|\in\mathbb{R}$",
        r"$\left|y\right|$",
        r"\appname{} \unit{99}",
        "**mdRE 测试**",
    ] {
        assert!(draft.contains(part), "{part} missing from {draft}");
    }
}
#[test]
fn untrusted_command_definitions_remain_literal() {
    let s = r#"\newcommand{\readfile}[1]{\input{#1}}
\newcommand{\recursive}{\recursive}
\newcommand{\hidden}{\includegraphics{secret.png}}
\readfile{etc} \recursive{} \hidden{}"#;
    let draft = import("tex", s.as_bytes()).unwrap();
    assert!(
        draft.contains(r"\readfile{etc}")
            && draft.contains(r"\recursive")
            && draft.contains(r"\hidden"),
        "{draft}"
    );
    assert!(!draft.contains("![") && !draft.contains("<img"), "{draft}");
    let zoom = r#"\newcommand{\duplicate}[1]{#1#1#1#1#1#1#1#1}
\duplicate{\duplicate{\duplicate{\duplicate{\duplicate{\duplicate{\duplicate{\duplicate{z}}}}}}}}"#;
    assert!(import("tex", zoom.as_bytes()).is_err());
}

#[test]
fn safe_arguments_have_local_scope_and_cannot_form_new_control_words() {
    let src = r#"\documentclass{article}
% \title{not visible}
\newcommand{\brand}{mdRE}
\title{\brand{} \{\} 手册}
\def\pair#1#2{\emph{#1}和#2}
\DeclareRobustCommand{\quadruple}[4]{#1/#2/#3/#4}
\DeclareMathOperator{\Var}{Var}
\DeclarePairedDelimiter{\norm}{\lVert}{\rVert}
\newcommand{\join}[1]{\in#1{private.png}}
\begin{document}
% \end{document}
\quadruple{甲}{乙}{丙}{丁}，\pair AB。
\brand{}，{\renewcommand{\brand}{本地}\brand{}}，\brand{}。
\begingroup\def\brand{组内}\brand{}\endgroup\brand{}
$\Var(X)+\norm*{x}$
\join{cludegraphics}
\begin{verbatim}
\brand{} \end{document}
\end{verbatim}
\end{document}"#;
    let md = import("tex", src.as_bytes()).unwrap();
    for token in [
        r#"title: "mdRE {} 手册""#,
        "甲/乙/丙/丁",
        "*A*和B",
        "mdRE，本地，mdRE。",
        "组内mdRE",
        r"\operatorname{Var}(X)+\left\lVert x\right\rVert",
        r"\brand{} \end{document}",
    ] {
        assert!(md.contains(token), "missing {token} in {md}");
    }
    for token in ["not visible", "![", r"\includegraphics", "<img"] {
        assert!(!md.contains(token), "{md}");
    }
    let scoped = r"\newcommand{\say}[1]{\textbf{#1}}
\say{one}{\renewcommand{\say}[1]{\emph{#1}}\say{two}}\say{three}";
    let text = import("tex", scoped.as_bytes()).unwrap();
    assert_eq!(text.trim(), "**one***two***three**");
}

#[test]
fn document_commands_keep_optional_arguments_and_unsafe_signatures_literal() {
    let src = r#"\documentclass{article}
\NewDocumentCommand\product{}{mdRE}
\title{\product{} 使用说明}
\DeclareDocumentCommand{\qtytext}{m O{米} O{长}}{\textbf{#1}#2#3}
\ProvideDocumentCommand{\qtytext}{m}{替换错误}
\NewDocumentCommand{\vectpair}{O{x}m}{\left(#1,#2\right)}
\DeclarePairedDelimiter{\abs}{\lvert}{\rvert}
\begin{document}
\qtytext{2}，\qtytext{3}[厘米][宽]，\qtytext{4}[][件]。
{\RenewDocumentCommand{\qtytext}{O{小} m}{#2#1}\qtytext{较}}，\qtytext{1}。
$\vectpair{z}+\vectpair[y]{w}+\abs[\Big]{a}$
\NewDocumentCommand{\danger}{O{\input{secret}} m}{#1 #2}
\danger{book}
\RenewDocumentCommand{\product}{s m}{\IfBooleanTF{#1}{新标记}{普通}#2}
\product*{可见}
\RenewDocumentCommand{\product}{v m}{旧内容}
\product*{a}
\NewDocumentCommand{\largearity}{mmmmmmmmmm}{#1}
\largearity{0123}
\end{document}"#;
    let md = import("tex", src.as_bytes()).unwrap();
    for part in [
        r#"title: "mdRE 使用说明""#,
        "**2**米长，**3**厘米宽，**4**件。",
        "较小，**1**米长。",
        r"$\left(x,z\right)+\left(y,w\right)+\left\lvert a\right\rvert$",
        r"\danger{book}",
        "新标记可见",
        r"\product*{a}",
        r"\largearity{0123}",
    ] {
        assert!(md.contains(part), "{part} missing from {md}");
    }
    assert!(!md.contains("替换错误") && !md.contains("mdRE*"), "{md}");
}

#[test]
fn comments_cannot_end_a_macro_formula_or_document_and_urls_keep_percent_escapes() {
    let source = r#"\documentclass{article}
\newcommand{\term}[2][默认]{% unmatched {
    \textbf{#1}：% } \end{document}
    \emph{#2}%
}
\newcommand{\price}[1]{\text{\$}#1}
\newcommand{\columnvec}[2]{\begin{pmatrix}#1\\#2\end{pmatrix}}
\begin{document}
\term{方案}，\term[性能]{验证}。
价格 $\price{100}+5\%$ 或 $x_{1}=\$5$。
$$
\columnvec{x}{y}% $$ \end{document}
 + \columnvec{a}{b}
$$
\verb*|50% {样例}|。
\begin{verbatim}
% \term{忽略} \end{document}
\end{verbatim}
\href{https://example.org/a%20b}{链接} 后文。\end{document}"#;
    let md = import("tex", source.as_bytes()).unwrap();
    for token in [
        "**默认**：*方案*，**性能**：*验证*。",
        r"价格 $\text{\$}100+5\%$ 或 $x_{1}=\$5$。",
        r"\begin{pmatrix}x\\y\end{pmatrix}+ \begin{pmatrix}a\\b\end{pmatrix}",
        "50% {样例}",
        r"% \term{忽略} \end{document}",
        "[链接](https://example.org/a%20b) 后文。",
    ] {
        assert!(md.contains(token), "missing {token} from {md}");
    }
    let data = render(Format::Docx, &md);
    let parts = unpack(&data);
    let doc = roxmltree::Document::parse(&parts["word/document.xml"]).unwrap();
    for (tag, count) in [("oMath", 3), ("m", 2), ("mr", 4)] {
        assert_eq!(
            doc.descendants().filter(|n| n.has_tag_name(tag)).count(),
            count,
            "{tag} in {md}"
        );
    }
}

#[test]
fn removing_comments_and_expanding_math_grids_cannot_construct_commands() {
    let src = r#"\in% ignore
cludegraphics{not-an-image.png}
\newcommand{\mismatch}[1]{\begin{pmatrix}#1\end{bmatrix}}
\newcommand{\inject}[1]{\begin{pmatrix}#1\\\input{private}\end{pmatrix}}
\newcommand{\leave}[1]{\end{document}#1}
\mismatch{x}\inject{y}\leave{z}"#;
    let md = import("tex", src.as_bytes()).unwrap();
    for token in [r"\mismatch{x}", r"\inject{y}", r"\leave{z}"] {
        assert!(md.contains(token), "{md}");
    }
    assert!(
        !md.contains("![") && !md.contains(r"\includegraphics"),
        "{md}"
    );
}

#[test]
fn aligned_environments_and_math_operators_are_editable_objects() {
    let example = r#"\DeclareMathOperator*{\argmin}{arg\,min}
\begin{document}
\begin{align*}
X &= \argmin_{i=0}^n x_i \\
Y &= \frac{a}{b}^2
\end{align*}
\begin{gather}
a+b \\
c+d
\end{gather}
\end{document}"#;
    let md = import("latex", example.as_bytes()).unwrap();
    assert!(
        md.contains(r"\begin{aligned}")
            && md.contains(r"\begin{gathered}")
            && md.contains(r"\operatorname*{arg\,min}"),
        "{md}"
    );
    let bytes = render(Format::Docx, &md);
    let parts = unpack(&bytes);
    let xml = &parts["word/document.xml"];
    assert_eq!(xml.matches("<m:oMath>").count(), 2, "{xml}");
    assert!(
        xml.contains(r#"<m:mcJc m:val="right"/>"#) && xml.contains(r#"<m:mcJc m:val="left"/>"#)
    );
    assert!(
        xml.contains("<m:limLow>")
            && xml.contains("<m:limUpp>")
            && xml.contains("<m:sSup><m:e><m:f>")
    );
    let draft = import("docx", &bytes).unwrap();
    assert!(
        draft.contains(r"\begin{aligned}") && draft.contains(r"\operatorname{arg\,min}"),
        "{draft}"
    );
}

#[test]
fn math_rows_scripts_cases_and_text_round_trip_semantically() {
    let md = r#"$$f(x)=\begin{cases}x^2 & \text{当 } x<0\\\dfrac{1}{x} & \text{当 } x\ge 0\end{cases}$$

$$\operatorname*{arg\,min}_{x\in S}^{n} x_i^2$$

$$\begin{array}{lc} a & \begin{pmatrix}1 & 2\\3 & 4\end{pmatrix}\\\mathbb{R} & \mathcal{A} \end{array}$$

$$\binom{n}{k}+\overline{AB}+\underline{PQ}+\sqrt[3]{c}^2$$

$$\left\langle x,y\right\rangle + \left\Vert u\right\Vert_2^2$$

$$\text{样本 2 \& 3 } + \text{ A < B }$$

$$\begin{Vmatrix} a&b \\ c &d\end{Vmatrix}$$

$$\begin{aligned}A &= B + C\\ D &= E\\ &= F\end{aligned}$$"#;
    let docx = render(Format::Docx, md);
    let draft = import("docx", &docx).unwrap();
    for required in [
        r"\begin{cases}",
        r"\text{当 }x<0",
        r"\begin{array}{lc}",
        r"\begin{pmatrix}",
        r"\binom{n}{k}",
        r"\overline{AB}",
        r"\underline{PQ}",
        r"\sqrt[3]{c}^{2}",
        r"\left\langle x,y\right\rangle",
        r"\left\Vert u\right\Vert_{2}^{2}",
        r"\text{样本 2 \& 3 }",
        r"\begin{Vmatrix}",
        r"\begin{aligned}",
    ] {
        assert!(draft.contains(required), "missing {required} in {draft}");
    }
    for text in [md, &draft] {
        let again = render(Format::Docx, text);
        let archive = unpack(&again);
        let xml = &archive["word/document.xml"];
        assert_eq!(xml.matches("<m:oMath>").count(), 8, "{xml}");
        let rtf = String::from_utf8(render(Format::Rtf, text)).unwrap();
        assert_eq!(rtf.matches(r"{\mmath{").count(), 8);
    }
    for (format, ext) in [(Format::Epub, "epub"), (Format::Odt, "odt")] {
        let bytes = render(format, md);
        let all = unpack(&bytes);
        assert_eq!(
            all.values()
                .map(|x| x.matches(r#"encoding="application/x-tex""#).count())
                .sum::<usize>(),
            8,
            "{ext}"
        );
        let output = import(ext, &bytes).unwrap();
        for line in md.lines().filter(|x| !x.is_empty()) {
            assert!(output.contains(line), "missing {line} in {ext} {output}");
        }
    }
}

#[test]
fn typography_and_equation_annotations_survive_a_second_export() {
    let md = r#"$$\overbrace{x+y+z}^{n}+\underbrace{a+b}_{m}$$

$$\overset{a}{=}+\underset{n}{\to}+\stackrel{!}{=}$$

$$\boxed{a+b}+\cancel{xy}+\bcancel{y}+\xcancel{x}$$

$$\displaystyle\lim_{x\to0}\dfrac{\sin x}{x}$$

$$x\xrightarrow{a}y\xleftarrow[n]{b}z$$

$$\boldsymbol{\alpha}+\mathbf{\beta}+\mathscr{A}$$

$$P\left(A\middle|B\right)=\frac{P(A\cap B)}{P(B)}$$

$${}^{14}_{\phantom{1}6}\mathrm{C}$$

$$\overleftarrow{AB}+\overrightarrow{CD}+\underbrace{1+\cdots+1}_{\text{n 项}}$$

$${x+y}^2+x\equiv a\pmod{m}$$"#;
    let draft = import("docx", &render(Format::Docx, md)).unwrap();
    for part in [
        r"\overbrace{x+y+z}^{n}+\underbrace{a+b}_{m}",
        r"\overset{a}{=}+\underset{n}{\to}+\overset{!}{=}",
        r"\boxed{a+b}+\cancel{xy}+\bcancel{y}+\xcancel{x}",
        r"\xrightarrow{a}",
        r"\boldsymbol{\alpha}+\mathbf{\beta}+\mathcal{A}",
        r"\left(A\middle|B\right)",
        r"{}_{\phantom{1}6}^{14}",
        r"\underbrace{1+\cdots+1}_{\text{n 项}}",
        r"{x+y}^{2}",
    ] {
        assert!(draft.contains(part), "missing {part} in {draft}");
    }
    for input in [md, &draft] {
        let bytes = render(Format::Docx, input);
        let data = unpack(&bytes);
        let xml = &data["word/document.xml"];
        let document = roxmltree::Document::parse(xml).unwrap();
        for (tag, count) in [
            ("oMath", 10),
            ("groupChr", 3),
            ("borderBox", 4),
            ("strikeBLTR", 2),
            ("strikeTLBR", 2),
            ("phant", 1),
        ] {
            assert_eq!(
                document
                    .descendants()
                    .filter(|n| n.has_tag_name(tag))
                    .count(),
                count,
                "{tag} in {input}"
            );
        }
        assert!(xml.contains(r#"<m:sepChr m:val="|"/>"#));
        let rtf = String::from_utf8(render(Format::Rtf, input)).unwrap();
        assert_eq!(rtf.matches(r"{\mmath{").count(), 10);
        for token in [
            r"\mscr1\msty0 A",
            r"\mscr0\msty2 P",
            r"\mscr0\msty3\b\i \u945",
            r"\mscr0\msty1\b \u946",
            r"\msepChr |",
        ] {
            assert!(rtf.contains(token), "missing {token} in {rtf}");
        }
    }
    let latex = String::from_utf8(render(Format::Latex, md)).unwrap();
    assert!(latex.contains(r"\usepackage{cancel}") && latex.contains(r"\usepackage{mathrsfs}"));
    for (fmt, ext) in [(Format::Epub, "epub"), (Format::Odt, "odt")] {
        let data = render(fmt, md);
        let parts = unpack(&data);
        let joined = parts.values().cloned().collect::<String>();
        assert_eq!(joined.matches("application/x-tex").count(), 10, "{ext}");
        assert!(joined.contains("updiagonalstrike") && joined.contains("downdiagonalstrike"));
        assert!(import(ext, &data).unwrap().contains(md.trim()));
    }
}

#[test]
fn unsafe_or_ambiguous_notation_falls_back_without_losing_the_source() {
    for source in [
        r"x_i_j",
        r"\unknown{abc}",
        r"\begin{array}{l@{\input{x}}}a\end{array}",
        r"\begin{pmatrix}1&2\end{cases}",
        r"\left\{\text{bad}",
        &format!("{}x{}", r"\sqrt{".repeat(90), "}".repeat(90)),
    ] {
        assert!(crate::math::word(source, true).is_none(), "{source}");
    }
    let source = r"\text{<mtext>12 \& 3</mtext>}";
    let xml = crate::math::mathml(source, false).unwrap();
    let document = roxmltree::Document::parse(&xml).unwrap();
    let elements = document
        .descendants()
        .filter(|n| n.has_tag_name("mtext"))
        .collect::<Vec<_>>();
    assert_eq!(elements.len(), 1);
    assert_eq!(elements[0].text(), Some("<mtext>12 & 3</mtext>"));
}
#[test]
fn matrix_latex_is_structured_but_untrusted_environments_stay_escaped() {
    let md = r"$$\begin{bmatrix}a&b\\c&d\end{bmatrix}$$

$$\begin{document}\input{bad}\end{document}$$";
    let tex = String::from_utf8(render(Format::Latex, md)).unwrap();
    assert!(
        tex.contains(r"\begin{bmatrix}a&b\\c&d\end{bmatrix}"),
        "{tex}"
    );
    assert_eq!(tex.matches(r"\end{document}").count(), 1);
    assert!(!tex.contains(r"\input{"));
}

#[test]
fn multiline_display_equations_do_not_turn_into_plain_text_or_hard_breaks() {
    let input = r"$$
\begin{aligned}
a &= b+c\\
x &= y < 0
\end{aligned}
$$

尾部";
    for (fmt, ext) in [
        (Format::MediaWiki, "wiki"),
        (Format::Textile, "textile"),
        (Format::Org, "org"),
    ] {
        let out = render(fmt, input);
        if ext == "wiki" {
            assert!(String::from_utf8_lossy(&out).contains("x &= y < 0"));
        }
        let draft = import(ext, &out).unwrap();
        assert_eq!(draft.trim(), input, "{ext}");
    }
}

#[test]
fn wiki_matrix_delimiters_and_textile_display_are_not_plain_text() {
    let input = r"$$\begin{bmatrix}a&b\\c&d\end{bmatrix}$$";
    for (fmt, ext) in [(Format::MediaWiki, "wiki"), (Format::Textile, "textile")] {
        let out = render(fmt, input);
        if ext == "wiki" {
            assert!(String::from_utf8_lossy(&out).contains(r"a&b\\c&d"));
        }
        let draft = import(ext, &out).unwrap();
        assert_eq!(draft.trim(), input);
    }
    let body = String::from_utf8(render(Format::MediaWiki, "$x</math><b>bad</b>$")).unwrap();
    assert!(!body.contains("</math><b>"), "{body}");
}

#[test]
fn rtf_math_has_one_editable_object_and_one_text_fallback_per_known_formula() {
    let rtf = String::from_utf8(render(Format::Rtf, EXAMPLES)).unwrap();
    assert_eq!(rtf.matches(r"{\mmath{").count(), 9, "{rtf}");
    assert_eq!(rtf.matches(r"{\*\moMath ").count(), 9, "{rtf}");
    assert_eq!(rtf.matches(r"{\mmathPict ").count(), 9, "{rtf}");
    assert!(rtf.contains(r"{\mnary{") && rtf.contains(r"{\mrad{") && rtf.contains(r"{\mmr{"));
    let raw = String::from_utf8(render(Format::Rtf, r"未知 $\badcommand{x}$")).unwrap();
    assert!(
        raw.contains(r"$\\badcommand\{x\}$") && !raw.contains(r"{\mmath{"),
        "{raw}"
    );
}
