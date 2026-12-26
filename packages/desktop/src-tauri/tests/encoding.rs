use mdre::markdown::{encode, load};
use serde_json::json;
use std::fs;

fn from_hex(text: &str) -> Vec<u8> {
    (0..text.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&text[i..i + 2], 16).unwrap())
        .collect()
}

#[test]
fn legacy_files_generated_by_the_original_codec_round_trip_byte_for_byte() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("旧文档 #1.md");
    // Generate fixtures independently with the original editor's iconv-lite.
    let cases = [
        (
            "gbk",
            "中文文档，这是简体字编码测试。今天的天气很好。\r\n",
            "d6d0cec4cec4b5b5a3acd5e2cac7bcf2cce5d7d6b1e0c2ebb2e2cad4a1a3bdf1ccecb5c4ccecc6f8badcbac3a1a30d0a",
        ),
        (
            "big5",
            "繁體中文，這是一份測試文件。今天的天氣很好。\r\n",
            "c163c5e9a4a4a4e5a141b36fac4fa440a5f7b4fab8d5a4e5a5f3a143a4b5a4d1aabaa4d1aef0abdca66ea1430d0a",
        ),
        (
            "shiftjis",
            "日本語のテキストです。これはシフトJISのテストです。\n",
            "93fa967b8cea82cc8365834c8358836782c582b7814282b182ea82cd8356837483674a495382cc83658358836782c582b781420a",
        ),
        (
            "cp1252",
            "Grüße aus München. Äpfel, Öl und Übermaß sind schön.\n",
            "4772fcdf6520617573204dfc6e6368656e2e20c47066656c2c20d66c20756e6420dc6265726d61df2073696e6420736368f66e2e0a",
        ),
    ];
    for (name, line, hex) in cases {
        let bytes = from_hex(hex).repeat(20);
        fs::write(&file, &bytes).unwrap();
        let loaded = load(&file, &json!({"autoGuessEncoding":true})).unwrap();
        assert_eq!(loaded.format.encoding.encoding, name);
        assert!(!loaded.format.encoding.is_bom);
        assert_eq!(loaded.markdown, line.replace("\r\n", "\n").repeat(20));
        assert_eq!(encode(&loaded.markdown, &loaded.format).unwrap(), bytes);
        assert!(encode(&(loaded.markdown + "📝"), &loaded.format).is_err());
        assert_eq!(fs::read(&file).unwrap(), bytes);
    }
    let sparse = [
        "plain english text line here\n".repeat(30).as_bytes(),
        b"caf\xe9\n",
    ]
    .concat();
    fs::write(&file, &sparse).unwrap();
    let loaded = load(&file, &json!({"autoGuessEncoding":true})).unwrap();
    assert!(loaded.markdown.ends_with("café\n"));
    assert_eq!(encode(&loaded.markdown, &loaded.format).unwrap(), sparse);
}

#[test]
fn mixed_line_endings_follow_the_original_preferences() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("mixed.md");
    for (end, normalize, expected) in [
        ("lf", true, "a\nb\n\n"),
        ("crlf", false, "a\r\nb\r\n\r\n"),
        ("crlf", true, "a\nb\n\n"),
    ] {
        fs::write(&file, b"a\nb\r\n\r\n").unwrap();
        let loaded = load(
            &file,
            &json!({"endOfLine":end,"autoNormalizeLineEndings":normalize}),
        )
        .unwrap();
        assert!(loaded.mixed);
        assert_eq!(loaded.format.line_ending, end);
        assert_eq!(loaded.format.trim_trailing_newline, 2);
        assert_eq!(loaded.markdown, "a\nb\n\n");
        assert_eq!(
            encode(&loaded.markdown, &loaded.format).unwrap(),
            expected.as_bytes()
        );
    }
}
