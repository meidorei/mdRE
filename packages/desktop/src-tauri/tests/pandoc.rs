use mdre::{
    pandoc::{Export, FORMATS, import},
    storage::Baseline,
};
use serde_json::json;
use std::{fs, path::PathBuf};

#[test]
#[ignore = "Requires MARKTEXT_PANDOC pointing to an existing Windows Pandoc"]
fn windows_formats_and_linked_media() {
    let binary =
        PathBuf::from(std::env::var_os("MARKTEXT_PANDOC").expect("Specify MARKTEXT_PANDOC"));
    assert!(binary.is_file());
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
        let warnings = export
            .write(&binary, &output, &Baseline::default())
            .unwrap();
        let data = fs::read(&output).unwrap();
        assert!(!data.is_empty(), "{} produced no output", format.id);
        println!("{} {} bytes {}", format.id, data.len(), warnings);
        assert!(!warnings.contains("Could not fetch"), "{warnings}");
        if matches!(format.id.as_str(), "docx" | "odt" | "epub") {
            assert_eq!(&data[0..2], b"PK");
            let restored = import(&binary, &output).unwrap();
            assert!(restored.contains("heading") && restored.contains("strong"));
        }
        if format.links_media() {
            assert!(String::from_utf8_lossy(&data).contains("example.png"));
            assert_eq!(
                fs::read(destination.join("example.png")).unwrap(),
                fs::read(source_dir.join("example.png")).unwrap()
            );
        }
        assert!(
            export
                .write(&binary, &output, &Baseline::default())
                .is_err()
        );
        assert_eq!(fs::read(&output).unwrap(), data);
    }
    assert_eq!(fs::read(&note).unwrap(), markdown.as_bytes());
}
