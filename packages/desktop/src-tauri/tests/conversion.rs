#[path = "conversion/quality.rs"]
mod quality;

use mdre::{
    conversion::{Export, FORMATS, IMPORT, PreparedExport, import},
    storage::Baseline,
};
use serde_json::{Value, json};
use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
};

const EXAMPLE: &str = "# 标题 Test\n\n首段 **粗体** *emphasis* ~~短~~ `代码` [示例](https://example.org/?v=a&b=c)\n换行  和文本  \n跳\n\n第二段。\n\n> 引用\n> 正文\n\n- 第一\n- 第二\n\n1. aaa\n2. bbb\n\n```\nfoo bar\nasf\n```\n\n## 章节\n";

fn request<'a>(target: &str, payload: &'a Value, source: Option<&'a Path>) -> Export<'a> {
    Export {
        format: FORMATS.iter().find(|f| f.id == target).unwrap(),
        payload,
        source,
        title: "示例文档",
        locale: "zh-CN",
    }
}

#[test]
fn native_export_uses_current_text_and_protects_existing_files() {
    let dir = tempfile::tempdir().unwrap();
    let src = dir.path().join("旧稿.md");
    fs::write(&src, "previous text").unwrap();
    let payload = json!({"markdown": EXAMPLE, "texMathDollars":true, "footnote":true});
    for format in ["docx", "epub"] {
        let output = dir.path().join(format!("测试 #1.{format}"));
        let prepare = || request(format, &payload, Some(&src)).prepare().unwrap();
        let cancelled = prepare();
        drop(cancelled);
        assert!(!output.exists());
        write(prepare(), &output, &Baseline::default()).unwrap();
        assert!(fs::read(&output).unwrap().starts_with(b"PK\x03\x04"));
        let baseline = Baseline::inspect(&output).unwrap();
        fs::write(&output, "changed externally").unwrap();
        assert!(write(prepare(), &output, &baseline).is_err());
        assert!(write(prepare(), &output, &Baseline::default()).is_err());
        assert_eq!(fs::read_to_string(&output).unwrap(), "changed externally");
    }
    assert_eq!(fs::read_to_string(src).unwrap(), "previous text");
    assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 3);
}

fn write(plan: PreparedExport<'_>, output: &Path, baseline: &Baseline) -> Result<(), String> {
    plan.write_with(
        output,
        baseline,
        |_| Ok(()),
        |_| panic!("unexpected network access"),
    )
}

#[test]
fn every_format_is_native_even_with_an_invalid_external_override() {
    // This test runs in its own child, so no other parallel test sees the
    // sentinel environment variable. No external program should be started.
    if std::env::var_os("MDRE_CONVERSION_CHILD").is_none() {
        let status = Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "every_format_is_native_even_with_an_invalid_external_override",
            ])
            .env("MDRE_CONVERSION_CHILD", "1")
            .env("MARKTEXT_PANDOC", "missing-pandoc.exe")
            .status()
            .unwrap();
        assert!(status.success());
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    assert_eq!(FORMATS.len(), 9);
    for format in FORMATS.iter() {
        let doc = dir.path().join(format!("native{}", format.extension));
        let payload = json!({"markdown":"# Simple\n\n**Hello**"});
        write(
            request(&format.id, &payload, None).prepare().unwrap(),
            &doc,
            &Baseline::default(),
        )
        .unwrap();
        assert!(doc.metadata().unwrap().len() > 0);
        if format.id != "rtf" {
            assert!(import(&doc).unwrap().contains("Hello"))
        }
    }
}

#[test]
fn complete_document_or_error_without_external_fallback() {
    let mut inputs = vec![
        json!({"markdown": "before\n\n![photo](图.png)\n\nafter"}),
        json!({"markdown": "# Equation\n\n$x^2$", "texMathDollars":true}),
        json!({"markdown": "plain\n\n> [!NOTE]\n> text", "githubAlerts":true}),
        json!({"markdown": "plain\n\n[^1]: foo", "footnote":true}),
        json!({"markdown": "H~2~O", "superSubScript":true}),
        json!({"markdown": "- x\n  ii. foo\n"}),
    ];
    for opt in [
        "fancyLists",
        "texMathSingleBackslash",
        "texMathDoubleBackslash",
    ] {
        inputs.push(json!({"markdown":"ordinary text", (opt):true}));
    }

    let dir = tempfile::tempdir().unwrap();
    for format in FORMATS.iter() {
        for (i, payload) in inputs.iter().enumerate() {
            let plan = request(&format.id, payload, None).prepare().unwrap();
            let file = dir.path().join(format!("test-{i}{}", format.extension));
            let result = write(plan, &file, &Baseline::default());
            if i == 0 {
                assert!(result.is_err());
                assert!(!file.exists());
            } else {
                result.unwrap();
                assert!(file.is_file());
            }
        }
    }
}

#[test]
fn cancelled_unauthorized_and_conflicting_media_never_publish_output() {
    let temp = tempfile::tempdir().unwrap();
    let source = temp.path().join("src");
    let dest = temp.path().join("other");
    fs::create_dir(&source).unwrap();
    fs::create_dir(&dest).unwrap();
    let path = source.join("文稿.md");
    fs::write(&path, "old").unwrap();
    for name in ["one.png", "two.png"] {
        image::RgbaImage::new(3, 2).save(source.join(name)).unwrap();
    }
    let payload = json!({"markdown":"![one](one.png) ![two](two.png)"});
    let plan = || request("rst", &payload, Some(&path)).prepare().unwrap();
    drop(plan());
    let output = dest.join("file.rst");
    assert_eq!(fs::read_dir(&dest).unwrap().count(), 0);
    assert!(
        plan()
            .write_with(
                &output,
                &Baseline::default(),
                |_| Err("Outside this window".into()),
                |_| panic!()
            )
            .is_err()
    );
    assert!(!output.exists());
    fs::write(dest.join("two.png"), "protected").unwrap();
    assert!(write(plan(), &output, &Baseline::default()).is_err());
    assert_eq!(fs::read(dest.join("two.png")).unwrap(), b"protected");
    assert!(!dest.join("one.png").exists());
    assert!(!output.exists());
    let baseline = Baseline::inspect(&path).unwrap();
    assert!(write(plan(), &path, &baseline).is_err());
    assert_eq!(fs::read(&path).unwrap(), b"old");
}

#[test]
fn import_list_includes_all_supported_extensions() {
    assert_eq!(IMPORT.len(), 14);
    let temp = tempfile::tempdir().unwrap();
    for ext in IMPORT.iter() {
        let path = temp
            .path()
            .join(format!("file.{}", ext.to_ascii_uppercase()));
        let target = match ext.as_str() {
            "tex" | "ltx" => "latex",
            "rest" => "rst",
            "wiki" => "mediawiki",
            other => other,
        };
        let fixture = match target {
            "html" => Some("<h1>Chapter</h1><p>正文</p>"),
            "opml" => Some(
                r#"<opml version="2.0"><body><outline text="Chapter" _note="正文"/></body></opml>"#,
            ),
            "dokuwiki" => Some("====== Chapter ======\n正文"),
            _ => None,
        };
        if let Some(body) = fixture {
            fs::write(&path, body).unwrap()
        } else {
            let payload = json!({"markdown":"# Chapter\n\n正文"});
            write(
                request(target, &payload, None).prepare().unwrap(),
                &path,
                &Baseline::default(),
            )
            .unwrap();
        }
        let before = fs::read(&path).unwrap();
        let md = import(&path).unwrap();
        assert!(
            md.contains("# Chapter") && md.contains("正文"),
            "{ext}: {md}"
        );
        assert_eq!(fs::read(path).unwrap(), before);
    }
    assert_eq!(fs::read_dir(temp.path()).unwrap().count(), 14);
}

fn reference_read(binary: &Path, file: &Path) -> String {
    let output = Command::new(binary)
        .arg("-s")
        .arg(file)
        .args(["-t", "markdown"])
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    String::from_utf8(output.stdout).unwrap()
}

fn reference_write(binary: &Path, output: &Path, markdown: &str, target: &str) {
    let input = output.with_extension("md");
    fs::write(&input, markdown).unwrap();
    let mut cmd = Command::new(binary);
    cmd.args([
        "-f",
        "gfm+tex_math_dollars-footnotes-alerts-tex_math_gfm",
        "-s",
        "--metadata=lang:zh-Hans",
    ]);
    if target == "epub" {
        cmd.args(["-t", "epub3", "--metadata=title:示例文档"]);
    } else {
        cmd.args(["-t", target]);
    }
    let converted = cmd.arg(&input).arg("-o").arg(output).output().unwrap();
    assert!(
        converted.status.success(),
        "{}",
        String::from_utf8_lossy(&converted.stderr)
    );
}

// The GFM fixtures exercise parser boundaries beyond the examples below.
// Put a heading between samples, so a list, quotation or paragraph from one
// example cannot continue into the next. Never resolve fixture media.
fn native_gfm_examples() -> String {
    let fixtures: Vec<Value> = serde_json::from_str(include_str!(
        "../../../myre/test/spec/fixtures/gfm-spec-0.29-gfm.json"
    ))
    .unwrap();
    let mut document = String::new();
    for example in fixtures {
        let markdown = example["markdown"].as_str().unwrap().replace('→', "\t");
        // Freeze the complete set accepted by the first native writer.
        // The full 672-case corpus is exercised separately below.
        const ORIGINAL: &[u64] = &[
            13, 14, 18, 20, 23, 24, 27, 28, 29, 30, 32, 35, 36, 37, 39, 42, 43, 44, 45, 46, 47, 48,
            50, 53, 55, 59, 62, 64, 65, 69, 70, 71, 73, 74, 75, 76, 77, 80, 81, 82, 84, 85, 86, 87,
            88, 89, 90, 92, 93, 94, 95, 99, 104, 105, 110, 111, 117, 189, 190, 191, 195, 196, 197,
            198, 199, 205, 209, 212, 220, 221, 223, 224, 226, 231, 239, 243, 245, 246, 247, 250,
            267, 279, 281, 283, 286, 294, 302, 312, 313, 314, 315, 325, 331, 332, 338, 339, 340,
            341, 342, 343, 344, 349, 350, 360, 364, 365, 366, 370, 379, 387, 390, 391, 396, 405,
            425, 469, 471, 476, 491, 602, 603, 608, 653, 654, 655, 665, 667, 668, 671, 672,
        ];
        let number = example["number"].as_u64().unwrap();
        if !ORIGINAL.contains(&number) {
            continue;
        }
        assert!(!markdown.contains("![") && !markdown.to_ascii_lowercase().contains("<img"));
        document.push_str(&format!("# GFM {number}\n\n{markdown}\n\n\n"));
    }
    assert_eq!(document.matches("# GFM ").count(), 130);
    document
}

#[test]
#[ignore = "Requires MARKTEXT_PANDOC pointing to the reference Pandoc"]
fn native_output_round_trips_through_the_original_readers() {
    let binary = PathBuf::from(std::env::var_os("MARKTEXT_PANDOC").unwrap());
    let temp = tempfile::tempdir().unwrap();
    let source = temp.path().join("文稿.md");
    fs::write(&source, "previous text").unwrap();
    let gfm = native_gfm_examples();
    let cases = [
        EXAMPLE,
        "正文 😀 A & B\n\n3. third\n4. fourth\n\nEnd.\n\n1. restart\n2. next\n",
        "## 只有二级标题\n\n一行文字。\n",
        "先写正文。\n\n# 第一章\n\n第一段。\n\n# 第二章\n\n最后一段。\n",
        "下划线标题\n===\n\n副标题\n---\n\n* * *\n\n- [ ] 待办\n- [x] 完成\n- 说明\n",
        "- a\n\n- b\n\n1. 一\n\n2. 二\n\n- [ ] 待办\n- [x] 完成\n\n",
        "a\\*b &amp; &lt;tag&gt; ***重点***\\\nuser_id\n\n`` `literal` `` <https://example.org/?a=1&b=2>\n\n~~~~\n~~~\n~~~~\n\n    code\n      next",
        "# 表格\n\n| 文字 | 左对齐 | 右对齐 | 居中 |\n| --- | :--- | ---: | :---: |\n| A | **强调** | 15 |  |\n| B | 普通 | 20 | 测试 |\n\n尾段\n",
        "# 章节一\r\n\r\n中文 **粗体**\r\n\r\n## 下一章\r\n\r\n`<xml> & data`\r\n",
        &gfm,
    ];
    for (i, markdown) in cases.into_iter().enumerate() {
        let payload = json!({"markdown": markdown, "texMathDollars": true});
        for target in ["docx", "epub"] {
            let native = temp.path().join(format!("原生-{i}.{target}"));
            let reference = temp.path().join(format!("对照-{i}.{target}"));
            write(
                request(target, &payload, Some(&source)).prepare().unwrap(),
                &native,
                &Baseline::default(),
            )
            .unwrap();
            reference_write(&binary, &reference, markdown, target);
            let restored = reference_read(&binary, &native);
            assert!(!restored.contains("previous text"));
            if target == "docx" {
                assert_eq!(
                    restored,
                    reference_read(&binary, &reference),
                    "{target} {i}"
                );
            } else {
                // The EPUB reader adds identifiers, dates and section divs for
                // each generated XHTML file, so compare its actual reading order.
                let read = |file: &Path| {
                    let output = Command::new(&binary)
                        .args(["-f", "epub", "-t", "plain", "--wrap=none"])
                        .arg(file)
                        .output()
                        .unwrap();
                    assert!(
                        output.status.success(),
                        "{}",
                        String::from_utf8_lossy(&output.stderr)
                    );
                    String::from_utf8(output.stdout).unwrap()
                };
                assert!(
                    restored.contains("title: 示例文档") && restored.contains("language: zh-Hans"),
                    "{restored}"
                );
                assert_eq!(read(&native), read(&reference), "{target} {i}");
            }
        }
    }
}

#[test]
#[ignore = "Requires MARKTEXT_PANDOC pointing to the reference Pandoc"]
fn native_keeps_the_fresh_snapshot_and_relative_media_together() {
    let binary = PathBuf::from(std::env::var_os("MARKTEXT_PANDOC").unwrap());
    let temp = tempfile::tempdir().unwrap();
    let input = temp.path().join("源文件 #1");
    let output = temp.path().join("转换结果");
    fs::create_dir(&input).unwrap();
    fs::create_dir(&output).unwrap();
    let source = input.join("示例.md");
    fs::write(&source, "old version").unwrap();
    let image = input.join("插图.png");
    image::RgbaImage::new(2, 3).save(&image).unwrap();
    let original = fs::read(&image).unwrap();
    let payload = json!({"markdown": "# 最新标题\n\n前段\n\n![配图](插图.png)\n\n末段"});
    for target in ["docx", "epub"] {
        let file = output.join(format!("含图.{target}"));
        let plan = request(target, &payload, Some(&source)).prepare().unwrap();
        write(plan, &file, &Baseline::default()).unwrap();
        let content = reference_read(&binary, &file);
        let mut tail = content.as_str();
        for text in ["最新标题", "前段", "![配图]", ".png", "末段"] {
            tail = tail
                .split_once(text)
                .unwrap_or_else(|| panic!("missing {text}: {content}"))
                .1;
        }
        assert!(!content.contains("old version"));
    }
    assert_eq!(fs::read_to_string(&source).unwrap(), "old version");
    assert_eq!(fs::read(image).unwrap(), original);
    assert_eq!(fs::read_dir(output).unwrap().count(), 2);
}

#[test]
fn full_gfm_corpus_never_panics_or_attempts_to_load_a_fixture_path() {
    let fixtures: Vec<Value> = serde_json::from_str(include_str!(
        "../../../myre/test/spec/fixtures/gfm-spec-0.29-gfm.json"
    ))
    .unwrap();
    assert_eq!(fixtures.len(), 672);
    for item in fixtures {
        let number = item["number"].as_u64().unwrap();
        let md = item["markdown"].as_str().unwrap().replace('→', "\t");
        let result = mdre_convert::Export::new(
            mdre_convert::Format::Docx,
            &md,
            "Fixture",
            "en",
            Default::default(),
        );
        match result {
            Ok(doc) => {
                if doc.image_sources().is_empty() {
                    let data = doc.render().unwrap();
                    assert!(data.starts_with(b"PK\x03\x04"));
                }
            }
            Err(err) => match number {
                123 | 124 | 126 | 127 | 128 | 142 | 150 | 152 | 153 | 176 | 188 | 317 | 327 => {
                    assert_eq!(
                        err.to_string(),
                        "The document has no exportable content",
                        "case {number}"
                    )
                }
                508 | 604 | 606 | 607 | 609 => assert_eq!(
                    err.to_string(),
                    "Unsupported hyperlink scheme",
                    "case {number}"
                ),
                _ => panic!("case {number}: {err}"),
            },
        }
    }
}

#[test]
fn vector_images_are_embedded_copied_or_rasterized_without_a_converter() {
    let dir = tempfile::tempdir().unwrap();
    let source = dir.path().join("source.md");
    let out = dir.path().join("new");
    fs::create_dir(&out).unwrap();
    let svg=br##"<svg xmlns="http://www.w3.org/2000/svg" width="64" height="40" viewBox="0 0 64 40"><circle cx="20" cy="15" r="9" fill="#2e7d32"/></svg>"##;
    fs::write(&source, "saved body").unwrap();
    fs::write(dir.path().join("vector.svg"), svg).unwrap();
    let payload = json!({"markdown":"Text\n\n![vector](vector.svg)"});
    for format in FORMATS.iter() {
        let file = out.join(format!("example{}", format.extension));
        let plan = request(&format.id, &payload, Some(&source))
            .prepare()
            .unwrap();
        write(plan, &file, &Baseline::default()).unwrap_or_else(|e| panic!("{}: {e}", format.id));
        if format.id == "rtf" {
            let rtf = fs::read_to_string(file).unwrap();
            assert!(rtf.contains(r"\pngblip\picw64\pich40"));
            assert!(rtf.contains("89504e470d0a1a0a"));
        } else if format.links_media() {
            let written = fs::read_to_string(&file).unwrap();
            assert!(written.contains("vector.svg"));
            assert_eq!(fs::read(out.join("vector.svg")).unwrap(), svg);
            if format.id == "latex" {
                assert!(written.contains(r"\detokenize{vector.svg.png}"));
                let preview = image::open(out.join("vector.svg.png")).unwrap().to_rgba8();
                assert_eq!(preview.dimensions(), (64, 40));
                assert_eq!(preview.get_pixel(20, 15).0, [46, 125, 50, 255]);
                assert_eq!(preview.get_pixel(0, 0).0, [0, 0, 0, 0]);
                assert!(import(&file).unwrap().contains("vector.svg.png"));
            }
        } else {
            assert!(
                import(&file)
                    .unwrap()
                    .contains("data:image/svg+xml;base64,")
            );
        }
    }
    assert_eq!(fs::read_to_string(source).unwrap(), "saved body");
}

#[test]
fn latex_previews_preserve_the_original_and_never_replace_a_colliding_file() {
    let root = tempfile::tempdir().unwrap();
    let source = root.path().join("draft.md");
    let photo = root.path().join("sample.bmp");
    let out = root.path().join("destination");
    fs::create_dir(&out).unwrap();
    fs::write(&source, "Saved").unwrap();
    image::RgbImage::from_pixel(5, 4, image::Rgb([37, 92, 123]))
        .save(&photo)
        .unwrap();
    let original = fs::read(&photo).unwrap();
    let payload = json!({"markdown": "![example](sample.bmp)"});
    let plan = || request("latex", &payload, Some(&source)).prepare().unwrap();
    let file = out.join("book.tex");
    let preview = out.join("sample.bmp.png");
    fs::write(&preview, "user file").unwrap();
    assert!(write(plan(), &file, &Baseline::default()).is_err());
    assert_eq!(fs::read_to_string(&preview).unwrap(), "user file");
    assert!(!file.exists() && !out.join("sample.bmp").exists());
    let generated = root.path().join("sample.bmp.png");
    write(plan(), &root.path().join("book.tex"), &Baseline::default()).unwrap();
    assert_eq!(fs::read(&photo).unwrap(), original);
    assert_eq!(
        image::open(&generated).unwrap().to_rgb8().get_pixel(3, 2).0,
        [37, 92, 123]
    );
    assert_eq!(fs::read_to_string(&source).unwrap(), "Saved");
}
