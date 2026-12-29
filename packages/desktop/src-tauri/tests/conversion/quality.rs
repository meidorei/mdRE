//! Optional, independent readers and writers. The deployed program and the
//! ordinary test suite never need access to a Pandoc executable.
use super::{Baseline, Command, Path, PathBuf, Value, fs, import, json, request, write};

const GRID: &str = r#"<table><caption>分区汇总 &amp; 单价</caption>
<thead><tr><th>地区</th><th>城市</th><th>金额</th></tr></thead>
<tbody><tr><td rowspan="2"><strong>华东</strong></td><td>杭州</td><td style="text-align:right">20</td></tr>
<tr><td colspan="2"><a href="https://example.org/a?x=1&amp;y=2">上海</a></td></tr>
<tr><td colspan="2" rowspan="2">综合</td><td>30</td></tr>
<tr><td>40</td></tr></tbody></table>"#;

fn pandoc() -> PathBuf {
    std::env::var_os("MARKTEXT_PANDOC")
        .expect("Set the path to the reference reader")
        .into()
}

fn read(path: &Path, from: &str, to: &str) -> String {
    read_options(path, from, to, &[])
}

fn read_options(path: &Path, from: &str, to: &str, extra: &[&str]) -> String {
    let out = Command::new(pandoc())
        .args(["-f", from, "-t", to, "--wrap=none"])
        .args(extra)
        .arg(path)
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{from} -> {to}: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8(out.stdout).unwrap()
}
fn convert(path: &Path, from: &str, to: &str, dest: &Path) {
    let out = Command::new(pandoc())
        .args([
            "-s",
            "--wrap=none",
            "--metadata=lang:zh-Hans",
            "--metadata=title:对照样本",
            "-f",
            from,
            "-t",
            to,
        ])
        .args((from == "markdown" && to.starts_with("epub")).then_some("--mathml"))
        .arg(path)
        .arg("-o")
        .arg(dest)
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{from} -> {to}: {}",
        String::from_utf8_lossy(&out.stderr)
    );
}
fn nodes<'a>(data: &'a Value, kind: &str, out: &mut Vec<&'a Value>) {
    if data["t"] == kind {
        out.push(&data["c"]);
    }
    match data {
        Value::Object(v) => {
            for child in v.values() {
                nodes(child, kind, out);
            }
        }
        Value::Array(v) => {
            for child in v {
                nodes(child, kind, out);
            }
        }
        _ => {}
    }
}
fn find<'a>(data: &'a Value, kind: &str) -> Vec<&'a Value> {
    let mut out = Vec::new();
    nodes(data, kind, &mut out);
    out
}

// Compare the row groups, origins, spans and the text of each cell. Ignore
// writer-specific style IDs, class names and arbitrary column widths.
#[derive(Debug, PartialEq)]
struct Grid {
    headers: usize,
    columns: usize,
    cells: Vec<Vec<(u64, u64, String)>>,
    links: Vec<String>,
}
fn grid(path: &Path, format: &str) -> Grid {
    let ast: Value = serde_json::from_str(&read(path, format, "json")).unwrap();
    let tables = find(&ast["blocks"], "Table");
    assert_eq!(tables.len(), 1, "{format} {ast}");
    let table = tables[0];
    let header = table[3][1].as_array().unwrap();
    let rows = header.iter().chain(
        table[4]
            .as_array()
            .unwrap()
            .iter()
            .flat_map(|body| body[3].as_array().unwrap()),
    );
    let cells = rows
        .map(|row| {
            row[1]
                .as_array()
                .unwrap()
                .iter()
                .map(|cell| {
                    let text = find(&cell[4], "Str")
                        .into_iter()
                        .map(|t| t.as_str().unwrap())
                        .collect();
                    (cell[2].as_u64().unwrap(), cell[3].as_u64().unwrap(), text)
                })
                .collect()
        })
        .collect();
    let links = find(table, "Link")
        .into_iter()
        .map(|link| link[2][0].as_str().unwrap().to_owned())
        .collect();
    Grid {
        headers: header.len(),
        columns: table[2].as_array().unwrap().len(),
        cells,
        links,
    }
}
fn check_text(format: &str, data: &str) {
    for token in [
        "分区汇总",
        "单价",
        "地区",
        "城市",
        "金额",
        "华东",
        "杭州",
        "20",
        "上海",
        "综合",
        "30",
        "40",
    ] {
        assert_eq!(
            data.matches(token).count(),
            1,
            "{format} missing or duplicated {token}: {data}"
        );
    }
}
#[test]
#[ignore = "Requires MARKTEXT_PANDOC pointing to the reference Pandoc"]
fn covered_grid_rows_and_unexposed_columns_survive_independent_readers() {
    let tmp = tempfile::tempdir().unwrap();
    let md = r#"<table><tr><td colspan="2" rowspan="3">完整汇总</td></tr><tr></tr><tr></tr><tr><td colspan="2">收尾</td></tr></table>"#;
    let expected = Grid {
        headers: 0,
        columns: 2,
        cells: vec![
            vec![(3, 2, "完整汇总".to_owned())],
            vec![],
            vec![],
            vec![(1, 2, "收尾".to_owned())],
        ],
        links: vec![],
    };
    let data = json!({"markdown":md});
    for name in ["org", "rst"] {
        let path = tmp.path().join(format!("整行合并.{name}"));
        write(
            request(name, &data, None).prepare().unwrap(),
            &path,
            &Baseline::default(),
        )
        .unwrap();
        assert_eq!(grid(&path, name), expected, "{name}");
    }
}

#[test]
#[ignore = "Requires MARKTEXT_PANDOC pointing to the reference Pandoc"]
fn original_readers_recover_cells_from_native_exports() {
    let tmp = tempfile::tempdir().unwrap();
    let html = tmp.path().join("表格.html");
    fs::write(&html, GRID).unwrap();
    let expected = grid(&html, "html");
    assert_eq!(expected.columns, 3);
    assert_eq!(expected.cells.len(), 5);
    assert_eq!(expected.links, ["https://example.org/a?x=1&y=2"]);
    let payload = json!({"markdown":import(&html).unwrap()});
    for f in super::FORMATS.iter() {
        let file = tmp.path().join(format!("原生{}", f.extension));
        write(
            request(&f.id, &payload, None).prepare().unwrap(),
            &file,
            &Baseline::default(),
        )
        .unwrap();
        check_text(&f.id, &read(&file, &f.id, "plain"));
        // Some readers flatten spans even on their own output. Only compare
        // structural coordinates where the independent reader exposes them.
        if matches!(
            f.id.as_str(),
            "docx" | "epub" | "mediawiki" | "rst" | "latex" | "org"
        ) {
            assert_eq!(grid(&file, &f.id), expected, "{}", f.id);
        }
    }
}

#[test]
#[ignore = "Requires MARKTEXT_PANDOC pointing to the reference Pandoc"]
fn independent_text_readers_recognize_cjk_markup_and_url_boundaries() {
    let dir = tempfile::tempdir().unwrap();
    let source = "中文**粗体**、*斜体*、~~待删~~，看`name.with_under`。[原始资料](https://example.org/a?u=11&v=22)见链接。";
    let payload = json!({"markdown":source,"cjkEmphasis":true});
    for (format, ext) in [("rst", "rst"), ("org", "org"), ("textile", "textile")] {
        let path = dir.path().join(format!("文本.{ext}"));
        write(
            request(format, &payload, None).prepare().unwrap(),
            &path,
            &Baseline::default(),
        )
        .unwrap();
        let ast: Value = serde_json::from_str(&read(&path, format, "json")).unwrap();
        let blocks = &ast["blocks"];
        for (kind, text) in [("Strong", "粗体"), ("Emph", "斜体")] {
            let spans = find(blocks, kind);
            assert_eq!(spans.len(), 1, "{format}: {blocks}");
            assert_eq!(spans[0][0]["c"], text, "{format}: {blocks}");
        }
        if format != "rst" {
            assert_eq!(find(blocks, "Strikeout").len(), 1, "{format}: {blocks}");
        }
        assert_eq!(
            find(blocks, "Code")[0][1],
            "name.with_under",
            "{format}: {blocks}"
        );
        assert_eq!(
            find(blocks, "Link")[0][2][0],
            "https://example.org/a?u=11&v=22",
            "{format}: {blocks}"
        );
        assert!(
            read(&path, format, "plain").contains("原始资料见链接。"),
            "{format}: {blocks}"
        );
        assert_eq!(import(&path).unwrap().trim(), source, "{format}");
    }
}
#[test]
#[ignore = "Requires MARKTEXT_PANDOC pointing to the reference Pandoc"]
fn original_writers_feed_native_readers_without_losing_spans() {
    let tmp = tempfile::tempdir().unwrap();
    let html = tmp.path().join("表格.html");
    fs::write(&html, GRID).unwrap();
    let expected = grid(&html, "html");
    let draft = tmp.path().join("草稿表格.html");
    for f in super::FORMATS.iter().filter(|f| f.id != "rtf") {
        let file = tmp.path().join(format!("对照{}", f.extension));
        convert(&html, "html", &f.target, &file);
        let data = import(&file).unwrap_or_else(|e| panic!("{} {e}", f.id));
        let start = data
            .find("<table")
            .unwrap_or_else(|| panic!("{}: {data}", f.id));
        let end = data.find("</table>").unwrap() + "</table>".len();
        fs::write(&draft, &data[start..end]).unwrap();
        check_text(&f.id, &read(&draft, "html", "plain"));
        // The original Org and Textile writers do not provide coordinates
        // for merged cells. Retain the text in their physical order.
        if !matches!(f.id.as_str(), "org" | "textile") {
            assert_eq!(grid(&draft, "html"), expected, "{}", f.id);
        }
    }
}

#[test]
#[ignore = "Requires MARKTEXT_PANDOC pointing to the reference Pandoc"]
fn word_accept_reject_and_review_are_distinct_for_independent_readers() {
    let tmp = tempfile::tempdir().unwrap();
    let review = r#"前言<span class="deletion" author="Reader" date="2025-02-20T03:00:00Z">初稿</span><span class="insertion" author="Editor">定稿</span>结束。<span class="comment-start" id="sample" author="QA">确认版次</span>版本<span class="comment-end" id="sample"></span>说明。

新段<span class="paragraph-insertion" author="QA"></span>

后段

| 列一 | 列二 |
|---|---|
| <span class="row-insertion" author="QA"></span>新增 | 样例 |
| <span class="row-deletion" author="QA"></span>撤回 | 备注 |
| 保留行 | 保留内容 |"#;
    let md = json!({"markdown": review});
    for ext in ["docx", "odt"] {
        let out = tmp.path().join(format!("版本对照.{ext}"));
        write(
            request(ext, &md, None).prepare().unwrap(),
            &out,
            &Baseline::default(),
        )
        .unwrap();
        let final_text = import(&out).unwrap();
        let explicit = mdre::conversion::import_with_review(&out).unwrap();
        assert_eq!(
            final_text.lines().filter(|l| l.starts_with('|')).count(),
            4,
            "{final_text}"
        );
        for text in [
            "row-insertion",
            "row-deletion",
            "paragraph-insertion",
            "确认版次",
            "初稿",
            "定稿",
            "撤回",
            "新增",
        ] {
            assert_eq!(
                explicit.matches(text).count(),
                1,
                "{ext} {text}: {explicit}"
            );
        }
        let accepted = read(&out, ext, "gfm");
        for body in [final_text, accepted] {
            for expected in ["前言定稿结束。版本说明。", "新增", "保留行", "保留内容"]
            {
                assert!(body.contains(expected), "{ext}: {body}");
            }
            for deleted in [
                "初稿",
                "撤回",
                "备注",
                "确认版次",
                "comment-start",
                "Reader",
            ] {
                assert!(!body.contains(deleted), "{ext}: {body}");
            }
        }
        if ext == "docx" {
            let old = read_options(&out, ext, "gfm", &["--track-changes=reject"]);
            for expected in ["前言初稿结束。版本说明。", "撤回", "备注", "保留行"]
            {
                assert!(old.contains(expected), "{old}");
            }
            assert!(
                !old.contains("定稿") && !old.contains("新增") && !old.contains("样例"),
                "{old}"
            );
            let all = read_options(&out, ext, "gfm", &["--track-changes=all"]);
            for text in [
                "2025-02-20T03:00:00Z",
                "初稿",
                "定稿",
                "comment-start",
                "comment-end",
                "确认版次",
                "paragraph-insertion",
                "撤回",
            ] {
                assert_eq!(all.matches(text).count(), 1, "{text}: {all}");
            }
        }
    }
}

#[test]
#[ignore = "Requires MARKTEXT_PANDOC pointing to the reference Pandoc"]
fn complex_math_column_ratios_and_rich_text_cross_format_boundaries() {
    let tmp = tempfile::tempdir().unwrap();
    let article = r#"$$f(x)=\begin{cases}x^2 & \text{当 } x<0\\\dfrac{1}{x} & \text{当 } x\ge 0\end{cases}$$

$$\operatorname*{arg\,min}_{x\in S}^{n} x_i^2$$

$$\begin{array}{lc} a & \begin{pmatrix}1 & 2\\3 & 4\end{pmatrix}\\\mathbb{R} & \mathcal{A} \end{array}$$

$$\binom{n}{k}+\overline{AB}+\underline{PQ}+\sqrt[3]{c}^2$$

$$\left\langle x,y\right\rangle + \left\Vert u\right\Vert_2^2$$

$$\text{样本 2 \& 3 } + \text{ A < B }$$

$$\begin{Vmatrix} a&b \\ c &d\end{Vmatrix}$$

$$\begin{aligned}A &= B + C\\ D &= E\\ &= F\end{aligned}$$

<table><colgroup><col style="width:20%"><col style="width:50%"><col style="width:30%"></colgroup><thead><tr><th>号</th><th>说明</th><th>时间</th></tr></thead><tbody><tr><td>01</td><td>初稿</td><td>周一</td></tr><tr><td>02</td><td>定稿</td><td>周五</td></tr></tbody></table>

<p style="text-align:center">居中 <strong>重点</strong> <a href="https://example.org">示例</a></p>"#;
    let payload = json!({"markdown": article, "texMathDollars": true});
    for f in super::FORMATS.iter() {
        let out = tmp.path().join(format!("复杂公式表格{}", f.extension));
        write(
            request(&f.id, &payload, None).prepare().unwrap(),
            &out,
            &Baseline::default(),
        )
        .unwrap();
        let data: Value = serde_json::from_str(&read(&out, &f.id, "json")).unwrap();
        let blocks = &data["blocks"];
        let tables = find(blocks, "Table");
        assert_eq!(tables.len(), 1, "{}: {blocks}", f.id);
        let table = &tables[0];
        let head = table[3][1].as_array().unwrap();
        let body = table[4][0][3].as_array().unwrap();
        assert_eq!(head.len() + body.len(), 3, "{}: {table}", f.id);
        assert_eq!(table[2].as_array().unwrap().len(), 3);
        // The RTF reader may split bold CJK text into one Str per glyph.
        // Reassemble the runs of each cell, never across cell boundaries.
        let rows: Vec<Vec<String>> = head
            .iter()
            .chain(body)
            .map(|row| {
                row[1]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|cell| {
                        find(&cell[4], "Str")
                            .iter()
                            .map(|v| v.as_str().unwrap())
                            .collect()
                    })
                    .collect()
            })
            .collect();
        assert_eq!(
            rows,
            [
                ["号", "说明", "时间"],
                ["01", "初稿", "周一"],
                ["02", "定稿", "周五"],
            ],
            "{}",
            f.id
        );
        assert!(
            !find(blocks, "Link").is_empty() && !find(blocks, "Strong").is_empty(),
            "{}",
            f.id
        );
        // Readers disagree on total width (page, text area or remaining
        // space excluding gutters). Check the *proportions* of the columns.
        if matches!(f.id.as_str(), "docx" | "epub" | "latex" | "org" | "rst") {
            let widths: Vec<_> = table[2]
                .as_array()
                .unwrap()
                .iter()
                .map(|c| c[1]["c"].as_f64().unwrap_or_default())
                .collect();
            let total: f64 = widths.iter().sum();
            for (width, ratio) in widths.iter().zip([0.2, 0.5, 0.3]) {
                assert!(
                    (width / total - ratio).abs() < 0.001,
                    "{}: {widths:?}",
                    f.id
                );
            }
        }
        // These readers report native or annotated formulas as Math nodes.
        if matches!(
            f.id.as_str(),
            "docx" | "epub" | "latex" | "org" | "rst" | "mediawiki"
        ) {
            let equations: Vec<_> = find(blocks, "Math")
                .iter()
                .map(|v| {
                    v[1].as_str()
                        .unwrap()
                        .split_whitespace()
                        .collect::<String>()
                })
                .collect();
            assert_eq!(equations.len(), 8, "{}: {blocks}", f.id);
            for (i, term) in [
                (0, "x<0"),
                (0, "frac{1}{x}"),
                (1, "min"),
                (2, r"\mathbb{R}"),
                (2, r"\begin{pmatrix}1&2\\3&4"),
                (3, r"\binom{n}{k}"),
                (3, r"\sqrt[3]{c}"),
                (4, r"\langle"),
                (5, "样本2"),
                (5, "A<B"),
                (6, r"a&b\\c&d"),
                (7, r"A&=B+C\\D&=E\\&=F"),
            ] {
                assert!(
                    equations[i].contains(term),
                    "{}: {term} missing from {}",
                    f.id,
                    equations[i]
                );
            }
        }
    }
}

const EQUATIONS: &[&str] = &[
    r"\frac{1}{\sqrt{x^2+1}}",
    r"\sum_{i=1}^{n} i^2",
    r"\prod_{j=1}^{m}x_j",
    r"\int_0^\infty e^{-x}\,dx",
    r"\begin{pmatrix}a&b\\c&d\end{pmatrix}",
    r"\begin{bmatrix}1&2\\3&4\end{bmatrix}",
    r"\vec v+\hat{x}+\bar{y}+\dot z",
    r"\lim_{x\to 0}\frac{\sin x}{x}",
    r"\text{中文}+\mathbf{v}",
    r"\alpha \leq \beta+\gamma",
    r"\left(\frac{a}{b}\right)^2",
];

#[test]
#[ignore = "Requires MARKTEXT_PANDOC pointing to the reference Pandoc"]
fn word_equation_annotations_from_both_writers_remain_editable() {
    let tmp = tempfile::tempdir().unwrap();
    let input = tmp.path().join("标注.md");
    let reference = tmp.path().join("原版.docx");
    let article = r#"$$\overbrace{x+y+z}^{n}+\underbrace{a+b}_{m}$$

$$\overset{a}{=}+\underset{n}{\to}+\stackrel{!}{=}$$

$$\boxed{a+b}+\cancel{xy}$$

$$P\left(A\middle|B\right)=\frac{P(A\cap B)}{P(B)}$$

$${}^{14}_{\phantom{1}6}\mathrm{C}$$

$$x\xrightarrow{a}y\xleftarrow[n]{b}z$$"#;
    fs::write(&input, article).unwrap();
    convert(&input, "markdown", "docx", &reference);
    let imported = import(&reference).unwrap();
    let native = tmp.path().join("内置.docx");
    let second = tmp.path().join("往返.docx");
    for (file, source) in [(&native, article), (&second, imported.as_str())] {
        let data = json!({"markdown":source,"texMathDollars":true});
        write(
            request("docx", &data, None).prepare().unwrap(),
            file,
            &Baseline::default(),
        )
        .unwrap();
        let ast: Value = serde_json::from_str(&read(file, "docx", "json")).unwrap();
        let equations: Vec<_> = find(&ast["blocks"], "Math")
            .iter()
            .map(|x| {
                assert_eq!(x[0]["t"], "DisplayMath");
                x[1].as_str()
                    .unwrap()
                    .split_whitespace()
                    .collect::<String>()
            })
            .collect();
        assert_eq!(equations.len(), 6, "{ast}");
        for (i, text) in [
            (0, r"\overbrace{x+y+z}"),
            (0, r"\underbrace"),
            (0, "a+b"),
            (1, r"\overset{a}{=}"),
            (2, r"\boxed{a+b}"),
            (3, r"A\middle|B"),
            (4, r"\phantom{1}6"),
            (5, r"\rightarrow"),
            (5, r"\leftarrow"),
        ] {
            assert!(
                equations[i].contains(text),
                "{text} missing from {}",
                equations[i]
            );
        }
    }
    for file in [reference, native, second] {
        let draft = import(&file).unwrap();
        for item in [
            r"\overbrace{x+y+z}^{n}",
            r"\underbrace{a+b}_{m}",
            r"\underset{n}{\to}",
            r"\boxed{a+b}+\cancel{xy}",
            r"A\middle|B",
            r"{}_{\phantom{1}6}^{14}",
            r"\xrightarrow{a}",
        ] {
            assert!(draft.contains(item), "{file:?} missing {item} in {draft}");
        }
    }
}

#[test]
#[ignore = "Requires MARKTEXT_PANDOC pointing to the reference Pandoc"]
fn rtf_reader_preserves_chinese_link_labels_nested_items_and_notes() {
    let tmp = tempfile::tempdir().unwrap();
    let file = tmp.path().join("分级.rtf");
    let article = r#"# 中文报告

4. [质量核对](https://example.org/check?first=1&next=2)
   1. 第一步
   2. 第二步
5. 复查
6. 完成

备注[^1]。

[^1]: 校订内容。"#;
    let data = json!({"markdown":article,"fancyLists":true,"footnote":true});
    write(
        request("rtf", &data, None).prepare().unwrap(),
        &file,
        &Baseline::default(),
    )
    .unwrap();
    let ast: Value = serde_json::from_str(&read(&file, "rtf", "json")).unwrap();
    let blocks = &ast["blocks"];
    let words = |data: &Value| {
        find(data, "Str")
            .into_iter()
            .map(|n| n.as_str().unwrap())
            .collect::<String>()
    };
    // The RTF reader can split a link at each Unicode control word.
    // Check both the entire label and the destination of every fragment.
    let links = find(blocks, "Link");
    let label: String = links
        .iter()
        .map(|n| {
            assert_eq!(n[2][0], "https://example.org/check?first=1&next=2");
            words(&n[1])
        })
        .collect();
    assert_eq!(label, "质量核对");
    let lists = find(blocks, "OrderedList");
    assert_eq!(lists[0][0][0], 4);
    let nested = find(&lists[0][1][0], "OrderedList");
    assert_eq!(nested.len(), 1);
    assert_eq!(nested[0][0][0], 1);
    assert_eq!(nested[0][1].as_array().unwrap().len(), 2);
    assert_eq!(words(&nested[0][1]), "第一步第二步");
    assert!(words(blocks).contains("质量核对第一步第二步复查完成备注"));
    let notes = find(blocks, "Note");
    assert_eq!(notes.len(), 1);
    assert_eq!(words(notes[0]).trim(), "校订内容。");
}

fn formulas(path: &Path, format: &str) {
    let doc: Value = serde_json::from_str(&read(path, format, "json")).unwrap();
    let math = find(&doc["blocks"], "Math");
    assert_eq!(math.len(), EQUATIONS.len(), "{format}: {doc}");
    let terms: Vec<_> = math
        .iter()
        .map(|v| {
            // The reference MediaWiki reader reports even display="block"
            // as inline. The native syntax is checked separately.
            if format != "mediawiki" {
                assert_eq!(v[0]["t"], "DisplayMath", "{format}: {v}");
            }
            v[1].as_str()
                .unwrap()
                .split_whitespace()
                .collect::<String>()
        })
        .collect();
    for (i, expected) in [
        (0, r"\frac{1}{\sqrt"),
        (1, r"\sum_"),
        (2, r"\prod_"),
        (3, r"\int_"),
        (3, r"\infty"),
        (4, r"\begin{pmatrix}a&b\\c&d\end{pmatrix}"),
        (5, r"\begin{bmatrix}1&2\\3&4\end{bmatrix}"),
        (6, r"\dot"),
        (7, r"\lim_"),
        (7, r"\sin"),
        (8, r"\text{中文}"),
        (8, r"\mathbf{v}"),
        (9, r"\alpha\leq\beta+\gamma"),
        (10, r"\frac{a}{b}"),
    ] {
        assert!(
            terms[i].contains(expected),
            "{format}: {expected} missing in {}",
            terms[i]
        );
    }
    for pair in [
        [r"\vec", r"\overrightarrow"],
        [r"\hat", r"\widehat"],
        [r"\bar", r"\overline"],
    ] {
        assert!(
            pair.iter().any(|cmd| terms[6].contains(cmd)),
            "{format}: {}",
            terms[6]
        );
    }
}

#[test]
#[ignore = "Requires MARKTEXT_PANDOC pointing to the reference Pandoc"]
fn independent_math_readers_and_writers_preserve_editable_equations() {
    let tmp = tempfile::tempdir().unwrap();
    let input = tmp.path().join("公式.md");
    let draft = tmp.path().join("公式读回.md");
    let md = EQUATIONS
        .iter()
        .map(|expr| format!("$${expr}$$"))
        .collect::<Vec<_>>()
        .join("\n\n");
    fs::write(&input, &md).unwrap();
    let payload = json!({"markdown":md,"texMathDollars":true});
    for f in super::FORMATS.iter().filter(|f| {
        matches!(
            f.id.as_str(),
            "docx" | "epub" | "odt" | "org" | "rst" | "latex" | "mediawiki"
        )
    }) {
        let native = tmp.path().join(format!("原生{}", f.extension));
        write(
            request(&f.id, &payload, None).prepare().unwrap(),
            &native,
            &Baseline::default(),
        )
        .unwrap();
        if f.id == "odt" {
            // The reference ODT reader skips embedded MathML objects,
            // including those generated by its own writer.
            fs::write(&draft, import(&native).unwrap()).unwrap();
            formulas(&draft, "markdown");
        } else {
            formulas(&native, &f.id);
        }
        let reference = tmp.path().join(format!("对照{}", f.extension));
        convert(&input, "markdown", &f.target, &reference);
        fs::write(&draft, import(&reference).unwrap()).unwrap();
        formulas(&draft, "markdown");
    }
}

#[test]
#[ignore = "Requires MARKTEXT_PANDOC pointing to the reference Pandoc"]
fn wrapped_images_have_one_visible_occurrence_each_in_independent_readers() {
    use base64::{Engine, engine::general_purpose::STANDARD};
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("围绕.png");
    image::RgbaImage::from_pixel(32, 20, image::Rgba([20, 90, 180, 255]))
        .save(&path)
        .unwrap();
    let image = format!(
        "data:image/png;base64,{}",
        STANDARD.encode(fs::read(path).unwrap())
    );
    let md = format!(
        r#"<img src="{image}" alt="左图" width="136" style="float: left; margin-right: 12pt;"> 左侧图注

<img src="{image}" alt="右图" width="184" style="float: right; margin-left: 9pt;"> 右侧图注

行内说明 <img src="{image}" alt="图标" width="24"> 正文结束。

<img src="{image}" alt="轮廓" width="70" data-anchor-x="page -12pt" data-anchor-y="line 3pt" data-wrap="through" data-wrap-side="left" data-wrap-polygon="0,0 21600,7000 21600,21600 0,0"> 轮廓图注

<img src="{image}" alt="水印" width="128" data-anchor-x="margin center" data-anchor-y="page top" data-wrap="none" data-behind="true" data-rotation="24.5"> 背景图注"#
    );
    let payload = json!({"markdown":md});
    for id in ["docx", "odt", "epub", "rtf"] {
        let dest = tmp.path().join(format!("图文.{id}"));
        write(
            request(id, &payload, None).prepare().unwrap(),
            &dest,
            &Baseline::default(),
        )
        .unwrap();
        let doc: Value = serde_json::from_str(&read(&dest, id, "json")).unwrap();
        assert_eq!(find(&doc["blocks"], "Image").len(), 5, "{id}");
        let text = read(&dest, id, "plain");
        for token in [
            "左侧图注",
            "右侧图注",
            "行内说明",
            "正文结束",
            "轮廓图注",
            "背景图注",
        ] {
            assert_eq!(text.matches(token).count(), 1, "{id} {text}");
        }
        if id != "rtf" {
            let draft = import(&dest).unwrap();
            assert_eq!(draft.matches(&image).count(), 5, "{id} {draft}");
            for kept in [
                "data-anchor-x=\"page -12pt\"",
                "data-wrap=\"through\"",
                "data-wrap-polygon=\"0,0 21600,7000 21600,21600 0,0\"",
                "data-behind=\"true\"",
                "data-rotation=\"24.5\"",
            ] {
                assert!(draft.contains(kept), "{id}: missing {kept} in {draft}");
            }
            assert_eq!(draft.matches("float:").count(), 2, "{id} {draft}");
        }
    }
}

#[test]
#[ignore = "Requires MARKTEXT_PANDOC pointing to the reference Pandoc"]
fn independent_figure_and_definition_readers_preserve_content_and_image_size() {
    use base64::{Engine, engine::general_purpose::STANDARD};
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("地图.png");
    image::RgbaImage::from_pixel(32, 20, image::Rgba([0x40, 0x80, 0xc0, 0xff]))
        .save(&path)
        .unwrap();
    let png = fs::read(&path).unwrap();
    let image = format!("data:image/png;base64,{}", STANDARD.encode(&png));
    let html = tmp.path().join("图文.html");
    fs::write(&html,format!(r#"<p>开始</p><figure><img alt="地图" title="地图说明" src="{image}" width="96"><figcaption>图一 <strong>范围</strong></figcaption></figure><dl><dt>术语</dt><dd>第一</dd><dd>第二</dd></dl><p>结束</p>"#)).unwrap();
    let payload = json!({"markdown":import(&html).unwrap()});
    for f in super::FORMATS
        .iter()
        .filter(|f| matches!(f.id.as_str(), "docx" | "epub" | "odt" | "rst"))
    {
        let native = tmp.path().join(format!("图文{}", f.extension));
        write(
            request(&f.id, &payload, None).prepare().unwrap(),
            &native,
            &Baseline::default(),
        )
        .unwrap();
        let doc: Value = serde_json::from_str(&read(&native, &f.id, "json")).unwrap();
        let blocks = &doc["blocks"];
        let images = find(blocks, "Image");
        assert_eq!(images.len(), 1, "{}: {blocks}", f.id);
        let picture = images[0];
        assert!(
            picture[0][2]
                .as_array()
                .unwrap()
                .iter()
                .any(|p| p[0] == "width"
                    && matches!(p[1].as_str(), Some("1.0in" | "96px" | "72.00pt" | "96"))),
            "{}: {picture}",
            f.id
        );
        // The reference ODT reader reports these styles as paragraphs.
        if f.id != "odt" {
            let captions = find(blocks, "Figure");
            assert_eq!(captions.len(), 1, "{}: {blocks}", f.id);
            assert_eq!(find(&captions[0][1], "Strong").len(), 1);
            assert_eq!(find(&picture[1], "Str"), [&json!("地图")]);
            assert_eq!(find(blocks, "DefinitionList").len(), 1);
        }
        if f.id == "rst" {
            let href = picture[2][0].as_str().unwrap();
            assert_eq!(fs::read(tmp.path().join(href)).unwrap(), png);
        }
        let reference = tmp.path().join(format!("对照{}", f.extension));
        convert(&html, "html", &f.target, &reference);
        for file in [&reference, &native] {
            let draft = import(file).unwrap();
            assert!(draft.contains(r#"width="96""#), "{file:?}: {draft}");
            for text in [
                "开始",
                "<figure>",
                "<figcaption>图一 <strong>范围</strong></figcaption>",
                "<dt>术语</dt>",
                "第一",
                "第二",
                "结束",
            ] {
                assert_eq!(draft.matches(text).count(), 1, "{file:?}: {draft}");
            }
            if f.id != "rst" || file == &reference {
                assert!(draft.contains(&image), "{file:?}: {draft}");
            }
            if f.id != "odt" || file == &native {
                assert!(draft.contains(r#"alt="地图""#), "{file:?}: {draft}");
            }
        }
    }
}

#[test]
#[ignore = "Requires MARKTEXT_PANDOC pointing to the reference Pandoc"]
fn chapter_local_epub_footnotes_keep_their_text_in_other_formats() {
    let tmp = tempfile::tempdir().unwrap();
    let input = tmp.path().join("脚注.md");
    fs::write(
        &input,
        "# 首章\n\n开头[^a]。\n\n# 次章\n\n结尾[^b]。\n\n[^a]: 甲注\n\n[^b]: 乙注\n",
    )
    .unwrap();
    let book = tmp.path().join("对照.epub");
    convert(&input, "markdown", "epub3", &book);
    let payload = json!({"markdown":import(&book).unwrap(),"footnote":true});
    for f in super::FORMATS
        .iter()
        .filter(|f| matches!(f.id.as_str(), "docx" | "odt" | "epub"))
    {
        let native = tmp.path().join(format!("原生{}", f.extension));
        write(
            request(&f.id, &payload, None).prepare().unwrap(),
            &native,
            &Baseline::default(),
        )
        .unwrap();
        let doc: Value = serde_json::from_str(&read(&native, &f.id, "json")).unwrap();
        let notes = find(&doc["blocks"], "Note");
        assert_eq!(notes.len(), 2, "{}: {doc}", f.id);
        for (i, term) in ["甲注", "乙注"].iter().enumerate() {
            assert_eq!(find(notes[i], "Str"), [&json!(term)], "{}: {notes:?}", f.id);
        }
    }
}

const ARTICLE: &str = r#"# 项目分析

第一节 **重点** *注意* ~~删除~~ `特殊` [链接](https://example.org/zh?x=1&y=2 "标题")，文献[^ref]。

## 对照

> 引文 **加粗**
>
> 引用第二段

1. 首项
   - 子项
   - 子项乙
2. 次项

- [x] 已办
- [ ] 未办

|城市|数据|备注|
|:--|--:|:--:|
|合肥|60|水 \| 山|
|嘉兴|30|$x^2$|

```js
const result = x + 2;
```

一行\
新行

---

### 末节

核对[^other]。最后一段

[^ref]: 参考说明 [说明](https://example.org/ref)

[^other]: 尾注 *斜体*
"#;

#[test]
#[ignore = "Requires MARKTEXT_PANDOC pointing to the reference Pandoc"]
fn readers_preserve_cjk_prose_and_structure_in_mixed_articles() {
    let tmp = tempfile::tempdir().unwrap();
    let payload = json!({"markdown":ARTICLE,"footnote":true,"texMathDollars":true});
    let from = tmp.path().join("文章.md");
    fs::write(&from, ARTICLE).unwrap();
    for f in super::FORMATS.iter() {
        let file = tmp.path().join(format!("图文混排{}", f.extension));
        write(
            request(&f.id, &payload, None).prepare().unwrap(),
            &file,
            &Baseline::default(),
        )
        .unwrap();
        let plain = read(&file, &f.id, "plain");
        // Check neighboring words too: a parser can retain the characters
        // while losing spaces, or swallow following CJK prose as URL text.
        for phrase in [
            "项目分析",
            "第一节 重点 注意",
            "删除",
            "特殊 链接",
            "，文献",
            "对照",
            "引文 加粗",
            "引用第二段",
            "首项",
            "子项乙",
            "次项",
            "已办",
            "未办",
            "合肥",
            "嘉兴",
            "水 | 山",
            "const result = x + 2;",
            "一行",
            "新行",
            "末节",
            "最后一段",
        ] {
            assert_eq!(
                plain.matches(phrase).count(),
                1,
                "{}: {phrase} in {plain}",
                f.id
            );
        }
        let doc: Value = serde_json::from_str(&read(&file, &f.id, "json")).unwrap();
        let blocks = &doc["blocks"];
        assert_eq!(find(blocks, "Header").len(), 3, "{}", f.id);
        assert_eq!(find(blocks, "Table").len(), 1, "{}", f.id);
        if f.id == "rtf" {
            // The reference reader can split a restarted parent list at
            // the child list. Word checks actual continuation. Normal
            // footnote destinations must remain visible to both readers.
            let notes = find(blocks, "Note");
            assert_eq!(notes.len(), 2, "{blocks}");
            for (note, expected) in notes.into_iter().zip(["参考说明", "尾注"]) {
                let text = find(note, "Str")
                    .into_iter()
                    .filter_map(Value::as_str)
                    .collect::<String>();
                assert!(text.contains(expected), "{text}");
            }
            for underline in find(blocks, "Underline") {
                let text = find(underline, "Str")
                    .into_iter()
                    .filter_map(Value::as_str)
                    .collect::<String>();
                assert!(
                    !text.contains("正文")
                        && !text.contains("项目")
                        && !text.contains("首项")
                        && !text.contains("段"),
                    "{text}"
                );
            }
            let ordered = find(blocks, "OrderedList");
            assert!(!ordered.is_empty() && find(ordered[0], "BulletList").len() == 1);
            assert_eq!(find(blocks, "BulletList").len(), 2);
            assert!(plain.contains("☒ 已办") && plain.contains("☐ 未办"));
            let cells = find(find(blocks, "Table")[0], "Str")
                .into_iter()
                .map(|v| v.as_str().unwrap())
                .collect::<String>();
            assert!(
                cells.starts_with("城市数据备注") && !cells.contains("已办"),
                "{cells}"
            );
            assert!(plain.contains("$x^2$"));
            continue;
        }
        for (kind, count) in [
            ("OrderedList", 1),
            ("BulletList", 2),
            ("Link", 2),
            ("Note", 2),
        ] {
            assert_eq!(
                find(blocks, kind).len(),
                count,
                "{}: {kind} in {blocks}",
                f.id
            );
        }
        assert!(
            find(blocks, "Link")
                .iter()
                .any(|link| link[2][0] == "https://example.org/zh?x=1&y=2"),
            "{}: {blocks}",
            f.id
        );
        if f.id != "odt" {
            let code = find(blocks, "CodeBlock");
            assert_eq!(code.len(), 1, "{}: {blocks}", f.id);
            // Org's closing directive must occupy its own line. Its
            // reader includes that newline even on Pandoc's own output.
            let expected = if f.id == "org" {
                "const result = x + 2;\n"
            } else {
                "const result = x + 2;"
            };
            assert_eq!(code[0][1], expected, "{}", f.id);
            if matches!(f.id.as_str(), "textile" | "mediawiki" | "rst" | "org") {
                assert_eq!(
                    code[0][0][1][0],
                    if f.id == "org" { "javascript" } else { "js" }
                );
            }
        }
        let original = tmp.path().join(format!("旧版{}", f.extension));
        convert(
            &from,
            "gfm+footnotes+tex_math_dollars",
            &f.target,
            &original,
        );
        for input in [&file, &original] {
            let draft = import(input).unwrap();
            for fragment in [
                "项目分析",
                "文献[^",
                "参考说明",
                "尾注",
                "- [x] 已办",
                "- [ ] 未办",
                "嘉兴",
                "const result = x + 2;",
                "> 引用第二段",
                "最后一段",
            ] {
                assert_eq!(
                    draft.matches(fragment).count(),
                    1,
                    "{input:?}: {fragment} in {draft}"
                );
            }
            // Parsing the draft again catches e.g. a two-space child indent
            // after '1.' turning one list into two unrelated ordered lists.
            let back = tmp.path().join("回读.md");
            fs::write(&back, &draft).unwrap();
            let reread: Value =
                serde_json::from_str(&read(&back, "gfm+footnotes+tex_math_dollars", "json"))
                    .unwrap();
            let nodes = &reread["blocks"];
            for (kind, count) in [
                ("OrderedList", 1),
                ("BulletList", 2),
                ("Link", 2),
                ("Note", 2),
                ("CodeBlock", 1),
            ] {
                assert_eq!(
                    find(nodes, kind).len(),
                    count,
                    "{input:?}: {kind} in {draft}"
                );
            }
        }
    }
}

#[test]
#[ignore = "Requires MARKTEXT_PANDOC pointing to the reference Pandoc"]
fn import_only_formats_keep_independent_notes_and_editable_tables() {
    let tmp = tempfile::tempdir().unwrap();
    let from = tmp.path().join("源文.md");
    // A literal bare pipe is itself a DokuWiki cell boundary.
    let article = ARTICLE.replace(r"水 \| 山", "水与山");
    fs::write(&from, article).unwrap();
    let gfm = "gfm+footnotes+tex_math_dollars";
    for format in ["opml", "dokuwiki", "html"] {
        let file = tmp.path().join(format!("原版.{format}"));
        convert(&from, gfm, format, &file);
        let draft = import(&file).unwrap();
        let back = tmp.path().join("导入.md");
        fs::write(&back, &draft).unwrap();
        let data: Value = serde_json::from_str(&read(&back, gfm, "json")).unwrap();
        let blocks = &data["blocks"];
        for (kind, count) in [
            ("Table", 1),
            ("Math", 1),
            ("Link", 2),
            ("Code", 1),
            ("CodeBlock", 1),
            ("Note", 2),
            ("OrderedList", 1),
            ("BulletList", 2),
        ] {
            assert_eq!(
                find(blocks, kind).len(),
                count,
                "{format}: {kind} in {draft}"
            );
        }
        assert_eq!(find(blocks, "Code")[0][1], "特殊", "{format}: {draft}");
        let notes = find(blocks, "Note");
        for (n, expected) in notes.iter().zip(["参考说明", "尾注"]) {
            assert!(n.to_string().contains(expected), "{format}: {n} in {draft}");
        }
        for part in [
            "水与山",
            "合肥",
            "嘉兴",
            "- [x] 已办",
            "- [ ] 未办",
            "末节",
            "最后一段",
        ] {
            assert_eq!(
                draft.matches(part).count(),
                1,
                "{format}: {part} in {draft}"
            );
        }
    }
}

#[test]
#[ignore = "Requires MARKTEXT_PANDOC pointing to the reference Pandoc"]
fn nested_list_levels_restarts_and_delimiters_survive_independent_readers() {
    let tmp = tempfile::tempdir().unwrap();
    let outline = r#"# 提纲

I.  Introduction
    A.  Background
        1. Early work
    B.  More
II. Method

(a) one
(b) two
c) three

(4) four
(5) five

III. Third
IV. Fourth

- first
  i. child
  ii. next
- last

Text[^1]

[^1]: 引用。"#;
    let payload = json!({"markdown":outline,"fancyLists":true,"footnote":true});
    for f in super::FORMATS.iter().filter(|f| f.id != "rtf") {
        let file = tmp.path().join(format!("多级编号{}", f.extension));
        write(
            request(&f.id, &payload, None).prepare().unwrap(),
            &file,
            &Baseline::default(),
        )
        .unwrap();
        let draft = import(&file).unwrap();
        for token in [
            "I.  Introduction",
            "    A.  Background",
            "        1. Early work",
            "    B.  More",
            "II. Method",
            "(a) one",
            "(b) two",
            "c) three",
            "(4) four",
            "(5) five",
            "III. Third",
            "IV. Fourth",
            "i.  child",
            "ii. next",
            "引用。",
        ] {
            assert!(draft.contains(token), "{}: {token} in {draft}", f.id);
        }
        // The Textile reader represents list tags as raw HTML. Inspect its
        // HTML rendering so the same hierarchy can be measured there too.
        let data = if f.id == "textile" {
            let html = tmp.path().join("列表.html");
            fs::write(&html, read(&file, "textile", "html")).unwrap();
            read(&html, "html", "json")
        } else {
            read(&file, &f.id, "json")
        };
        let data: Value = serde_json::from_str(&data).unwrap();
        let blocks = &data["blocks"];
        let numbered = find(blocks, "OrderedList");
        assert_eq!(numbered.len(), 8, "{}: {blocks}", f.id);
        assert_eq!(find(blocks, "BulletList").len(), 1, "{}", f.id);
        assert_eq!(find(blocks, "Note").len(), 1, "{}", f.id);
        assert_eq!(find(&numbered[0][1], "OrderedList").len(), 2, "{}", f.id);
        assert_eq!(
            find(&find(blocks, "BulletList")[0][0], "OrderedList").len(),
            1,
            "{}",
            f.id
        );
        let counts: Vec<_> = numbered
            .iter()
            .map(|list| list[1].as_array().unwrap().len())
            .collect();
        assert_eq!(counts, [2, 2, 1, 2, 1, 2, 2, 2], "{}", f.id);
        if f.id == "latex" {
            // Pandoc's LaTeX reader drops the counters on its own output.
            let tex = fs::read_to_string(file).unwrap();
            assert!(tex.contains(r"\setcounter{enumi}{3}"), "{tex}");
        } else {
            let starts: Vec<_> = numbered
                .iter()
                .map(|list| list[0][0].as_u64().unwrap())
                .collect();
            assert_eq!(starts, [1, 1, 1, 1, 3, 4, 3, 1], "{}", f.id);
        }
    }
}

#[test]
#[ignore = "Requires MARKTEXT_PANDOC pointing to the reference Pandoc"]
fn nested_revisions_keep_the_same_visible_text_for_both_word_readers() {
    let tmp = tempfile::tempdir().unwrap();
    let review = r#"A0<span class="insertion" author="A">A1<span class="deletion" author="B">A2</span>A3</span>

B0<span class="deletion" author="A">B1<span class="insertion" author="B">B2</span>B3</span>

C0<span class="insertion" author="A">C1<span class="insertion" author="B">C2</span></span>

D0<span class="deletion" author="A">D1<span class="deletion" author="B">D2</span></span>

E0<span class="insertion" author="A"><span class="format-change" author="B" data-before="" data-before-style="font-family: Arial;color: #654321;"><span style="font-size: 15.5pt;color: #5A88CC;">E1</span></span></span>"#;
    let mut markdown = review.to_owned();
    for (index, ext) in ["docx", "odt", "docx"].into_iter().enumerate() {
        let dest = tmp.path().join(format!("{index}.{ext}"));
        let payload = json!({"markdown":markdown});
        write(
            request(ext, &payload, None).prepare().unwrap(),
            &dest,
            &Baseline::default(),
        )
        .unwrap();
        let current = import(&dest).unwrap();
        for part in ["A0A1A3", "B0", "C0C1C2", "D0", "E1", "15.5pt", "#5A88CC"] {
            assert!(current.contains(part), "{ext}: {current}");
        }
        for removed in [
            "A2", "B1", "B2", "B3", "D1", "D2", "#654321", "Arial", "author=",
        ] {
            assert!(!current.contains(removed), "{ext}: {current}");
        }
        markdown = mdre::conversion::import_with_review(&dest).unwrap();
        for old in ["data-before-style=", "#654321", "Arial"] {
            assert!(markdown.contains(old), "{ext}: {markdown}");
        }
        if ext == "docx" {
            for (mode, expected) in [
                ("accept", "A0A1A3 B0 C0C1C2 D0 E0E1"),
                ("reject", "A0 B0B1B3 C0 D0D1D2 E0"),
                ("all", "A0A1A2A3 B0B1B2B3 C0C1C2 D0D1D2 E0E1"),
            ] {
                let text = read_options(&dest, ext, "plain", &[&format!("--track-changes={mode}")]);
                assert_eq!(
                    text.split_whitespace().collect::<Vec<_>>().join(" "),
                    expected,
                    "{mode}"
                );
            }
        }
    }
}

#[test]
#[ignore = "Requires MARKTEXT_PANDOC pointing to the reference Pandoc"]
fn all_two_and_three_deep_revision_paths_retain_their_trailing_text() {
    let mut ranges = Vec::new();
    let mut accepted = Vec::new();
    let mut rejected = Vec::new();
    let mut original = Vec::new();
    for (pattern, keep, restore) in [
        ("II", "ab2BA", ""),
        ("DD", "", "ab2BA"),
        ("ID", "aA", ""),
        ("DI", "", "aA"),
        ("III", "abc3CBA", ""),
        ("IID", "abBA", ""),
        ("IDI", "aA", ""),
        ("IDD", "aA", ""),
        ("DII", "", "aA"),
        ("DID", "", "aA"),
        ("DDI", "", "abBA"),
        ("DDD", "", "abc3CBA"),
    ] {
        let mut body = pattern.len().to_string();
        for (i, kind) in pattern.bytes().enumerate().rev() {
            let span = if kind == b'I' {
                "insertion"
            } else {
                "deletion"
            };
            let author = char::from(b'A' + i as u8);
            let letter = author.to_ascii_lowercase();
            body =
                format!(r#"<span class="{span}" author="{author}">{letter}{body}{author}</span>"#);
        }
        ranges.push(format!("0{body}9"));
        accepted.push(format!("0{keep}9"));
        rejected.push(format!("0{restore}9"));
        original.push(if pattern.len() == 2 {
            "0ab2BA9"
        } else {
            "0abc3CBA9"
        });
    }

    let tmp = tempfile::tempdir().unwrap();
    let mut markdown = ranges.join("\n\n");
    for (index, ext) in ["docx", "odt", "docx"].into_iter().enumerate() {
        let path = tmp.path().join(format!("{index}.{ext}"));
        let payload = json!({"markdown":markdown});
        write(
            request(ext, &payload, None).prepare().unwrap(),
            &path,
            &Baseline::default(),
        )
        .unwrap();
        let current = import(&path).unwrap();
        // The ODT leg introduces the test title. It must survive the final DOCX too.
        let body = if index > 0 {
            current
                .strip_prefix("---\ntitle: \"示例文档\"\n---\n")
                .unwrap()
        } else {
            &current
        };
        assert_eq!(
            body.split_whitespace().collect::<Vec<_>>().join(" "),
            accepted.join(" "),
            "{ext}"
        );
        markdown = mdre::conversion::import_with_review(&path).unwrap();
        if ext == "docx" {
            for (mode, expected) in [
                ("accept", accepted.join(" ")),
                ("reject", rejected.join(" ")),
                ("all", original.join(" ")),
            ] {
                let text = read_options(&path, ext, "plain", &[&format!("--track-changes={mode}")]);
                assert_eq!(
                    text.split_whitespace().collect::<Vec<_>>().join(" "),
                    expected,
                    "{mode}"
                );
            }
        }
    }
}

#[test]
#[ignore = "Requires MARKTEXT_PANDOC pointing to the reference Pandoc"]
fn formula_replacements_are_complete_in_each_word_view() {
    let tmp = tempfile::tempdir().unwrap();
    let dest = tmp.path().join("equations.docx");
    let md = r#"A<span class="deletion" author="A">$\frac{ab}{2}+z$</span><span class="insertion" author="B">$\frac{cdb}{2}+z$</span>Z

B<span class="insertion" author="C">正文<span class="deletion" author="D">$\sqrt{x}+\sum_{i=1}^n i$</span>末尾</span>Y"#;
    let payload = json!({"markdown":md, "texMathDollars":true});
    write(
        request("docx", &payload, None).prepare().unwrap(),
        &dest,
        &Baseline::default(),
    )
    .unwrap();
    let current = import(&dest).unwrap();
    assert!(
        current.contains(r"A$\frac{cdb}{2}+z$Z") && current.contains("B正文末尾Y"),
        "{current}"
    );
    assert!(!current.contains("ab") && !current.contains("sqrt"));
    for (mode, numerators, last) in [
        ("accept", vec!["cdb"], "B正文末尾Y"),
        ("reject", vec!["ab"], "BY"),
        ("all", vec!["ab", "cdb"], "末尾"),
    ] {
        let text = read_options(&dest, "docx", "gfm", &[&format!("--track-changes={mode}")]);
        let compact = text.split_whitespace().collect::<String>();
        assert_eq!(
            compact.matches(r"\frac{").count(),
            numerators.len(),
            "{mode} {text}"
        );
        for num in numerators {
            assert!(
                compact.contains(&format!(r"\frac{{{num}}}{{2}}+z")),
                "{mode} {text}"
            );
        }
        assert!(compact.contains(last), "{mode} {text}");
        assert_eq!(
            compact.contains(r"\sqrt{x}"),
            mode == "all",
            "{mode} {text}"
        );
    }
}

#[test]
#[ignore = "Requires MARKTEXT_PANDOC pointing to the reference Pandoc"]
fn argument_macros_export_to_readable_text_and_native_equations() {
    let tmp = tempfile::tempdir().unwrap();
    let source = tmp.path().join("标注与公式.tex");
    fs::write(
        &source,
        r#"\documentclass{article}
\NewDocumentCommand{\badge}{s o m}{\IfBooleanTF{#1}{\textbf{#3}}{\emph{#3}}\IfValueT{#2}{（#2）}}
\DeclarePairedDelimiterX{\inner}[2]{\langle}{\rangle}{#1,#2}
\newenvironment{note}[1][备注]{\begin{quote}\textbf{#1}：}{\end{quote}}
\begin{document}
\badge*{重点}，\badge[标注]{段落甲}。
$\inner*{x}{y}$
\begin{note}[约定]请复核下文。\end{note}
\end{document}"#,
    )
    .unwrap();
    let payload = json!({"markdown":import(&source).unwrap(),"texMathDollars":true});
    for (id, reader) in [
        ("docx", "docx"),
        ("odt", "odt"),
        ("epub", "epub"),
        ("latex", "latex"),
    ] {
        let dest = tmp
            .path()
            .join(format!("结果.{}", if id == "latex" { "tex" } else { id }));
        write(
            request(id, &payload, None).prepare().unwrap(),
            &dest,
            &Baseline::default(),
        )
        .unwrap();
        let text = read(&dest, reader, "plain");
        for term in ["重点", "段落甲", "标注", "约定", "请复核下文"] {
            assert_eq!(text.matches(term).count(), 1, "{id} {text}");
        }
        let data: Value = if id == "odt" {
            // Pandoc skips draw:object even for ODTs produced by its own writer.
            // Read the actual formula object back, then parse its TeX independently.
            let draft = tmp.path().join("公式读回.md");
            fs::write(&draft, import(&dest).unwrap()).unwrap();
            serde_json::from_str(&read(&draft, "markdown", "json")).unwrap()
        } else {
            serde_json::from_str(&read(&dest, reader, "json")).unwrap()
        };
        let math = find(&data["blocks"], "Math");
        assert_eq!(math.len(), 1, "{id}: {data}");
        let tex = math[0][1].as_str().unwrap();
        assert!(
            tex.contains('x')
                && tex.contains('y')
                && !tex.contains(r"\inner")
                && (tex.contains(r"\langle") || tex.contains('⟨'))
                && (tex.contains(r"\rangle") || tex.contains('⟩')),
            "{id}: {tex}"
        );
    }
}
