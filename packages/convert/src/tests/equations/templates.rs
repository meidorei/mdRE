use super::{Format, import, render, unpack};

#[test]
fn defaults_processors_and_command_copies_keep_distinct_signatures() {
    let source = r#"\documentclass{article}
\NewDocumentCommand{\indexpair}{>{\TrimSpaces}E{^_}{{上缺}{下缺}}m}{#3〈#1，#2〉}
\NewDocumentCommand{\bkg}{>{\ReverseBoolean}s >{\TrimSpaces}m}{\IfBooleanTF{#1}{\textbf{#2}}{\emph{#2}}}
\NewCommandCopy{\showcase}{\bkg}
\RenewDocumentCommand{\bkg}{m}{\underline{#1}}
\NewExpandableDocumentCommand{\squareqty}{O{2}m}{{#2}^{#1}}
\NewDocumentEnvironment{legend}{O{图例}+b}{\begin{quote}\textbf{#1}：#2\end{quote}}{}
\NewEnvironmentCopy{keynote}{legend}
\NewEnvironmentCopy{remark}{quote}
\begin{document}
\indexpair_{ 1 }^{ 2 }{X}，\indexpair_3{Y}，\indexpair{Z}。
\showcase{  条目  }，\showcase*{补充}，\bkg{新}。
$\squareqty{a} + \squareqty[3]{b}$
\begin{keynote}甲乙丙\end{keynote}
\begin{remark}说明\end{remark}
\end{document}"#;
    let draft = import("tex", source.as_bytes()).unwrap();
    for phrase in [
        "X〈2，1〉，Y〈上缺，3〉，Z〈上缺，下缺〉。",
        "**条目**，*补充*，<u>新</u>。",
        "${a}^{2} + {b}^{3}$",
        "> **图例**：甲乙丙",
        "> 说明",
    ] {
        assert!(draft.contains(phrase), "{phrase} in {draft}");
    }
    let doc = render(Format::Docx, &draft);
    let xml = &unpack(&doc)["word/document.xml"];
    assert_eq!(xml.matches("<m:sSup>").count(), 2, "{xml}");
    let partial = import(
        "tex",
        r"\NewDocumentCommand{\entry}{E{^_}{{上}} m}{#3#1\IfValueTF{#2}{#2}{缺}}
\entry{A}，\entry_{ 下 }{B}"
            .as_bytes(),
    )
    .unwrap();
    assert!(
        partial.contains("A上缺") && partial.contains("B上 下"),
        "{partial}"
    );
}

#[test]
fn command_switches_and_environment_arguments_survive_tex_to_word() {
    let src = r#"\documentclass{article}
\NewDocumentCommand{\badge}{s o m}{\IfBooleanTF{#1}{\textbf{#3}}{\emph{#3}}\IfValueT{#2}{（#2）}}
\NewDocumentCommand{\qtytext}{D<>{米} t! m}{#3#1\IfBooleanT{#2}{！}}
\def\pair(#1,#2){#2 和 #1}
\let\namepair=\pair
\DeclarePairedDelimiterX{\inner}[2]{\langle}{\rangle}{#1,#2}
\newenvironment{note}[1][备注]{\begin{quote}\textbf{#1}：}{\end{quote}}
\NewDocumentEnvironment{tip}{ s O{提示} +b }{\begin{quote}\IfBooleanTF{#1}{\textbf{#2}}{#2}：#3\end{quote}}{}
\begin{document}
\badge*{重点}，\badge[标注]{示例}。
\qtytext{2}，\qtytext<秒>!{5}。
\namepair(苹果,{梨,桃})。
$\inner*{x}{y}$
\begin{note}[约定]请复核下文。\end{note}
\begin{tip}*[结语]核对结果。\end{tip}
\end{document}"#;
    let md = import("tex", src.as_bytes()).unwrap();
    for expected in [
        "**重点**，*示例*（标注）",
        "2米，5秒！",
        "梨,桃 和 苹果",
        r"$\left\langle x,y\right\rangle$",
        "> **约定**：请复核下文。",
        "> **结语**：核对结果。",
    ] {
        assert!(md.contains(expected), "{expected} in {md}");
    }
    let doc = render(Format::Docx, &md);
    let parts = unpack(&doc);
    let xml = roxmltree::Document::parse(&parts["word/document.xml"]).unwrap();
    let ns = "http://schemas.openxmlformats.org/officeDocument/2006/math";
    let equation = xml
        .descendants()
        .find(|n| n.has_tag_name((ns, "oMath")))
        .unwrap();
    for (name, glyph) in [("begChr", "⟨"), ("endChr", "⟩")] {
        let fence = equation
            .descendants()
            .find(|n| n.has_tag_name((ns, name)))
            .unwrap();
        assert_eq!(fence.attribute((ns, "val")), Some(glyph));
    }
    let terms = equation
        .descendants()
        .filter(|n| n.has_tag_name((ns, "t")))
        .filter_map(|n| n.text())
        .collect::<String>();
    assert_eq!(terms, "x,y");
    let roundtrip = import("docx", &doc).unwrap();
    assert!(roundtrip.contains("重点") && roundtrip.contains("核对结果"));
    let data = render(Format::Odt, &md);
    let odt = unpack(&data);
    assert!(odt["content.xml"].contains(r#"<draw:object xlink:href="Formula-0/""#));
    let formula = roxmltree::Document::parse(&odt["Formula-0/content.xml"]).unwrap();
    let tokens: String = formula
        .descendants()
        .filter(|n| n.has_tag_name("mo") || n.has_tag_name("mi"))
        .filter_map(|n| n.text())
        .collect();
    assert_eq!(tokens, "⟨x,y⟩");
}

#[test]
fn optional_values_distinguish_unset_from_empty_and_let_copies_a_definition() {
    let src = r#"\documentclass{article}
\NewDocumentCommand{\titleline}{s o m}{\IfBooleanTF{#1}{\textbf{#3}}{\emph{#3}}\IfNoValueTF{#2}{默认}{\IfBlankTF{#2}{空}{#2}}}
\NewDocumentCommand{\extra}{e{^_}m}{#3\IfValueT{#1}{上#1}\IfValueT{#2}{下#2}}
\NewDocumentCommand{\rev}{r() D<>{元} t!}{#1#2\IfBooleanTF#3{确认}{待定}}
\newcommand{\then}[1]{\later{#1}}
\newcommand{\later}[1]{\underline{#1}}
\def\stopper#1;#2\done{#2/#1}
\let\remember=\later
\renewcommand{\later}[1]{\textbf{#1}}
\begin{document}
\titleline*{要点}，\titleline[]{B}，\titleline[有]{C}。
\extra_2^{3}{Y}，\extra{Z}。
\rev(3)<角>!，\rev(4)。
\then{新}，\remember{旧}。
\stopper{1;2};{3}\done。
$\newcommand{\fun}[1]{\frac{1}{#1}}\fun{x}$
\end{document}"#;
    let md = import("latex", src.as_bytes()).unwrap();
    for expected in [
        "**要点**默认，*B*空，*C*有。",
        "Y上3下2，Z。",
        "3角确认，4元待定。",
        "**新**，<u>旧</u>。",
        "3/1;2。",
        r"$\frac{1}{x}$",
    ] {
        assert!(md.contains(expected), "{expected} in {md}");
    }
}

#[test]
fn forwarded_preamble_and_scoped_environments_do_not_expand_verbatim() {
    let source = r#"\documentclass{article}
\newcommand{\wrapname}[1]{\nextname{#1}}
\newcommand{\nextname}[1]{\emph{#1}}
\newenvironment{panel}[1]{\begin{quote}\textbf{#1}}{\end{quote}}
\begin{document}
\begin{panel}{甲}\wrapname{正文}\end{panel}
{\renewenvironment{panel}[1]{\begin{center}\emph{#1}}{\end{center}}\begin{panel}{本地}乙\end{panel}}
\begin{panel}{丙}丁\end{panel}
\begin{verbatim}
\wrapname{代码}
\end{verbatim}
\end{document}"#;
    let md = import("ltx", source.as_bytes()).unwrap();
    for expected in ["> **甲***正文*", "本地", "> **丙**丁", r"\wrapname{代码}"] {
        assert!(md.contains(expected), "{expected} missing: {md}");
    }
}

#[test]
fn no_unsafe_primitives_or_undeclared_commands_are_activated_by_templates() {
    let src = r#"\NewDocumentCommand{\evil}{s m}{\IfBooleanTF{#1}{\includegraphics{#2}}{ok}}
\evil*{secret.png}
\let\fetch=\input
\fetch{private}
\NewDocumentCommand{\choose}{s m}{\IfBooleanTF{#1}{\in}{\textit{#2}}cludegraphics{secret.png}}
\choose*{plain}
\NewDocumentCommand{\unsafe}{>{\input{secret}}m}{#1}
\unsafe{content}
\newenvironment{bad}{\input{secret}}{}
\begin{bad}正文\end{bad}"#;
    let md = import("tex", src.as_bytes()).unwrap();
    for needle in [
        r"\evil*{secret.png}",
        r"\fetch{private}",
        r"\unsafe{content}",
        "正文",
    ] {
        assert!(md.contains(needle), "{md}");
    }
    assert!(!md.contains("![") && !md.contains("<img"), "{md}");
    let chain = r"\newcommand{\spin}{A}\renewcommand{\spin}{\spin}\spin";
    assert!(import("tex", chain.as_bytes()).is_err());
    let nested = format!(
        r"\NewDocumentCommand{{\deep}}{{s}}{{{}a{}}}\deep*",
        r"\IfBooleanT{#1}{".repeat(15),
        "}".repeat(15)
    );
    assert!(import("tex", nested.as_bytes()).is_err());
}

#[test]
fn markdown_formula_commands_are_local_and_unsupported_source_stays_readable() {
    let input = r#"行内 $\newcommand{\halfval}[1]{\frac{#1}{2}}\halfval{x}$。

$$\NewDocumentCommand{\power}{O{2}m}{#2^{#1}}\power[3]{y}$$

保留 $\halfval{x}$ 与 $\newcommand{\bad}{\input{secret}}\bad$。"#;
    let doc = render(Format::Docx, input);
    let parts = unpack(&doc);
    let xml = &parts["word/document.xml"];
    assert!(xml.contains("<m:f>") && xml.contains("<m:sSup>"), "{xml}");
    assert!(
        xml.contains(r"\halfval{x}") && xml.contains(r"\input{secret}"),
        "{xml}"
    );
    let latex = String::from_utf8(render(Format::Latex, input)).unwrap();
    assert!(
        latex.contains(r"\frac{x}{2}") && !latex.contains(r"\input{secret}"),
        "{latex}"
    );
}

#[test]
fn named_and_mixed_colors_keep_their_scope_and_survive_format_changes() {
    let source = r#"\documentclass{article}
\definecolor{Main}{HTML}{2E64A1}
\colorlet{Dim}{Main!50!white}
\NewDocumentCommand{\alertline}{s m}{\IfBooleanTF{#1}{\textcolor{Main}{\textbf{#2}}}{\textcolor{Dim}{#2}}}
\begin{document}
\alertline*{请确认}，\alertline{次要}。

{\fontsize{15.5pt}{19pt}\selectfont \colorbox[RGB]{171,205,239}{\textcolor[rgb]{1,0,0}{字号}}}
\end{document}"#;
    let draft = import("tex", source.as_bytes()).unwrap();
    let check = |s: &str| {
        for label in [
            "#2E64A1",
            "**请确认**",
            "#97B2D0",
            "次要",
            "font-size: 15.5pt;",
            "background-color: #ABCDEF;",
            "color: #FF0000;",
            "字号",
        ] {
            assert!(s.contains(label), "{label} in {s}");
        }
        assert!(!s.contains("selectfont"), "{s}");
    };
    check(&draft);
    for (fmt, ext) in [
        (Format::Docx, "docx"),
        (Format::Odt, "odt"),
        (Format::Epub, "epub"),
        (Format::Latex, "latex"),
        (Format::MediaWiki, "wiki"),
        (Format::Textile, "textile"),
    ] {
        let bytes = render(fmt, &draft);
        check(&import(ext, &bytes).unwrap());
    }
    let text=import("tex",br"\definecolor{one}{HTML}{123456}{\definecolor{one}{HTML}{DDEE00}\textcolor{one}{X}}\textcolor{one}{Y}").unwrap();
    assert!(
        text.contains("#DDEE00;\">X") && text.contains("#123456;\">Y"),
        "{text}"
    );
}

#[test]
fn document_defaults_resolve_forward_references_once_before_processors() {
    let src = r#"\NewDocumentCommand{\headline}{O{#2}m}{\textbf{#1}（#2）}
\NewDocumentCommand{\combo}{O{#3} O{前#1} m}{#1、#2、#3}
\NewDocumentCommand{\swapped}{O{#2} O{#1}}{#1=#2}
\NewDocumentCommand{\optional}{O{#2} o m}{#3\IfNoValueTF{#1}{省略}{：#1}}
\NewDocumentEnvironment{panelname}{O{#2} m +b}{\begin{quote}\emph{#1}：#2，#3\end{quote}}{}
\headline{简体}；\headline[报告]{详情}。 \combo{甲}；\combo[乙]{丙}。
\swapped[行]。 \optional{名称}；\optional[][正]{空白}。
\begin{panelname}{约定}保留完整内容\end{panelname}"#;
    let md = import("tex", src.as_bytes()).unwrap();
    for expected in [
        "**简体**（简体）；**报告**（详情）",
        "甲、前甲、甲；乙、前乙、丙",
        "行=行",
        "名称省略；空白：。",
        "> *约定*：约定，保留完整内容",
    ] {
        assert!(md.contains(expected), "{expected}: {md}");
    }
    let cycle = r"\NewDocumentCommand{\oops}{O{#2}O{#1}}{#1#2}\oops";
    let error = import("tex", cycle.as_bytes()).unwrap_err();
    assert!(
        error
            .to_string()
            .contains("Circular LaTeX argument defaults"),
        "{error}"
    );
}

#[test]
fn standard_list_processors_split_only_top_level_items_and_pad_missing_slots() {
    let source = r#"\NewDocumentCommand{\pair}{m m}{\textbf{#1}：\IfNoValueTF{#2}{空}{\emph{#2}}}
\NewDocumentCommand{\entry}{>{\SplitArgument{1}{;}}m}{\pair#1}
\NewDocumentCommand{\itemtag}{m}{【\textit{#1}】}
\NewDocumentCommand{\tags}{>{\SplitList{,}}>{\TrimSpaces}m}{\ProcessList{#1}{\itemtag}}
\NewDocumentCommand{\legend}{>{\SplitList{、}}m}{\ProcessList{#1}{\emph}}
\NewDocumentCommand{\myfraction}{>{\SplitArgument{1}{/}}m}{\frac#1}
\entry{ 方案 ; 第一 }，\entry{名称}，\entry{型号;{1;2}}。
\tags{ 一 , {二,三}, 四 } \legend{甲、乙、丙}。
$\myfraction{a/b}$"#;
    let md = import("tex", source.as_bytes()).unwrap();
    for expected in [
        "**方案**：*第一*，**名称**：空，**型号**：*1;2*",
        "【*一*】【*二,三*】【*四*】",
        "*甲乙丙*",
        r"$\frac{a}{b}$",
    ] {
        assert!(md.contains(expected), "{expected}: {md}");
    }
    let data = render(Format::Docx, &md);
    let parts = unpack(&data);
    let word = &parts["word/document.xml"];
    assert!(
        word.contains("<m:f>") && word.contains(">甲乙丙</w:t>"),
        "{word}"
    );
    let back = import("docx", &data).unwrap();
    assert!(
        back.contains("*甲乙丙*") && back.contains(r"$\frac{a}{b}$"),
        "{back}"
    );
    let switches = r"\NewDocumentCommand{\toggle}{>{\ReverseBoolean}>{\ReverseBoolean}s m}{\IfBooleanTF{#1}{有}{无}#2}\toggle*{A}，\toggle{B}";
    assert_eq!(
        import("tex", switches.as_bytes()).unwrap().trim(),
        "有A，无B"
    );
}

#[test]
fn rejected_list_actions_and_too_many_items_preserve_literal_input() {
    let doc = r"\NewDocumentCommand{\files}{>{\SplitList{,}}m}{\ProcessList{#1}{\includegraphics}}
\NewDocumentCommand{\baddefault}{O{\input{#2}}m}{#1}
\NewDocumentCommand{\badproc}{>{\SplitList{\write}}m}{#1}
\NewDocumentCommand{\twoparts}{>{\SplitArgument{1}{;}}m}{\textbf#1}
\files{private.png}\baddefault{secret}\badproc{unsafe}\twoparts{a;b;c}";
    let md = import("tex", doc.as_bytes()).unwrap();
    for needle in [
        r"\files{private.png}",
        r"\baddefault{secret}",
        r"\badproc{unsafe}",
        r"\twoparts{a;b;c}",
    ] {
        assert!(md.contains(needle), "{md}");
    }
    assert!(!md.contains("![") && !md.contains("<img"));
    let many = format!(
        r"\NewDocumentCommand{{\tags}}{{>{{\SplitList{{,}}}}m}}{{\ProcessList{{#1}}{{\emph}}}}\tags{{{}Z}}",
        "X,".repeat(256)
    );
    let literal = import("tex", many.as_bytes()).unwrap();
    assert!(
        literal.contains(r"\tags{") && literal.contains("X,Z}"),
        "{literal}"
    );
}

#[test]
fn delimiters_are_whole_tokens_and_never_split_command_names() {
    let source = r#"\NewDocumentCommand{\enclose}{m}{【#1】}
\NewDocumentCommand{\tags}{>{\SplitList{bf}}m}{\ProcessList{#1}{\enclose}}
\NewDocumentCommand{\authors}{>{\SplitList{\and}}m}{\ProcessList{#1}{\enclose}}
\NewDocumentCommand{\showpart}{u{it}}{引#1}
\def\extract#1ph{【#1】}
\def\andmore{及}
\tags{\textbf{甲}bf乙bf{丙bf丁}}。
\extract\emph{例}ph余。
\showpart\textit{文}it尾。
\authors{甲\and 乙\and {丙,丁}\and 戊\andmore 己}。"#;
    let md = import("tex", source.as_bytes()).unwrap();
    for expected in [
        "【**甲**】【乙】【丙bf丁】",
        "【*例*】余",
        "引*文*尾",
        "【甲】【乙】【丙,丁】【戊及己】",
    ] {
        assert!(md.contains(expected), "{md}");
    }
}
