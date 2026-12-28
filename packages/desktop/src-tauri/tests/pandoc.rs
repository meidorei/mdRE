use mdre::{
    conversion::{Export, FORMATS, import},
    storage::Baseline,
};
use serde_json::json;
use std::{fs, path::Path};

fn write(export: &Export<'_>, output: &Path) -> Result<(), String> {
    export.prepare()?.write_with(
        output,
        &Baseline::default(),
        |p| {
            assert_eq!(p.file_name().unwrap(), "example.png");
            Ok(())
        },
        |_| panic!("unexpected network access"),
    )
}

#[test]
fn word_round_trip_respects_the_fancy_list_preference() {
    let temp = tempfile::tempdir().unwrap();
    let format = FORMATS.iter().find(|format| format.id == "docx").unwrap();
    // Use an unambiguous i./ii. pair for nesting. With fancy lists off, even
    // a Roman marker in an indented continuation stays part of the first item.
    let cases = [
        (false, "- x\n  ii. foo\n", "- x ii. foo\n"),
        (false, "- x\n  i. foo\n  ii. bar\n", "- x i. foo ii. bar\n"),
        (
            true,
            "- x\n  i. foo\n  ii. bar\n",
            "- x\n  i.  foo\n  ii. bar\n",
        ),
    ];
    for (index, (fancy, markdown, expected)) in cases.into_iter().enumerate() {
        let output = temp.path().join(format!("列表-{index}.docx"));
        let payload = json!({
            "markdown": markdown, "footnote": true, "texMathDollars": true, "fancyLists": fancy
        });
        let export = Export {
            format,
            payload: &payload,
            source: None,
            title: "列表",
            locale: "zh-CN",
        };
        write(&export, &output).unwrap();
        let restored = import(&output).unwrap();
        assert_eq!(restored.replace("\r\n", "\n"), expected);
    }
}

#[test]
fn windows_formats_and_linked_media() {
    let temp = tempfile::tempdir().unwrap();
    let source_dir = temp.path().join("笔记 #1");
    let destination = temp.path().join("导出 files");
    fs::create_dir(&source_dir).unwrap();
    fs::create_dir(&destination).unwrap();
    let note = source_dir.join("文档.md");
    let markdown = "# 测试 heading\n\nText with **strong** and $x^2$.\n\n![demo](example.png)\n";
    fs::write(&note, markdown).unwrap();
    image::RgbaImage::new(3, 2)
        .save(source_dir.join("example.png"))
        .unwrap();
    assert_eq!(FORMATS.len(), 9);
    for (index, format) in FORMATS.iter().enumerate() {
        let payload = json!({"markdown":markdown, "footnote":true, "texMathDollars":true, "fancyLists":index%2==0,
            "texMathSingleBackslash":index%2==0, "texMathGfm":true,"superSubScript":true});
        let output = destination.join(format!("测试文档{}", format.extension));
        let export = Export {
            format,
            payload: &payload,
            source: Some(&note),
            title: "标题: Example",
            locale: "zh-CN",
        };
        write(&export, &output).unwrap();
        let data = fs::read(&output).unwrap();
        assert!(!data.is_empty(), "{} produced no output", format.id);
        println!("{} {} bytes", format.id, data.len());
        if matches!(format.id.as_str(), "docx" | "odt" | "epub") {
            assert_eq!(&data[0..2], b"PK");
            let restored = import(&output).unwrap();
            assert!(restored.contains("heading") && restored.contains("strong"));
            assert!(
                restored.contains("data:image/png;base64,") && restored.contains("demo"),
                "{restored}"
            );
        }
        if format.links_media() {
            assert!(String::from_utf8_lossy(&data).contains("example.png"));
            assert_eq!(
                fs::read(destination.join("example.png")).unwrap(),
                fs::read(source_dir.join("example.png")).unwrap()
            );
        }
        assert!(write(&export, &output).is_err());
        assert_eq!(fs::read(&output).unwrap(), data);
    }
    assert_eq!(fs::read(&note).unwrap(), markdown.as_bytes());
}
