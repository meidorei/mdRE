use crate::storage::{Baseline, Result, read_bytes};
use encoding_rs::Encoding;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{borrow::Cow, path::Path};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileEncoding {
    pub encoding: String,
    pub is_bom: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Format {
    pub encoding: FileEncoding,
    pub line_ending: String,
    pub adjust_line_ending_on_save: bool,
    pub trim_trailing_newline: u8,
}

impl Format {
    pub fn new(prefs: &Value) -> Self {
        let lf = prefs["endOfLine"] == "lf";
        Self {
            encoding: FileEncoding {
                encoding: prefs["defaultEncoding"].as_str().unwrap_or("utf8").into(),
                is_bom: false,
            },
            line_ending: if lf { "lf" } else { "crlf" }.into(),
            adjust_line_ending_on_save: !lf,
            trim_trailing_newline: prefs["trimTrailingNewline"].as_u64().unwrap_or(2) as u8,
        }
    }

    pub fn valid(&self) -> bool {
        matches!(self.line_ending.as_str(), "lf" | "crlf")
            && self.trim_trailing_newline <= 3
            && (matches!(
                self.encoding.encoding.as_str(),
                "utf32le" | "utf32be" | "ascii"
            ) || label(&self.encoding.encoding).is_ok())
    }
}

fn label(name: &str) -> Result<&'static Encoding> {
    let windows;
    let alias = match name {
        name if name.starts_with("windows") && !name.starts_with("windows-") => {
            windows = format!("windows-{}", &name[7..]);
            &windows
        }
        "gb2312" | "gbk" => "gbk",
        "big5hkscs" => "big5",
        "eucjp" => "euc-jp",
        "euckr" => "euc-kr",
        "koi8r" => "koi8-r",
        "koi8u" => "koi8-u",
        "cp866" => "ibm866",
        "arabic" => "iso-8859-6",
        "greek" => "iso-8859-7",
        "hebrew" => "iso-8859-8",
        "latin3" => "iso-8859-3",
        "latin4" => "iso-8859-4",
        "latin5" => "iso-8859-9",
        "latin6" => "iso-8859-10",
        "utf16le" => "utf-16le",
        "utf16be" => "utf-16be",
        "shiftjis" => "shift_jis",
        _ => name,
    };
    Encoding::for_label_no_replacement(alias.as_bytes())
        .ok_or_else(|| format!("\"{name}\" encoding is not supported."))
}

fn identify(bytes: &[u8], guess: bool) -> (FileEncoding, usize) {
    const MARKS: &[(&str, &[u8])] = &[
        ("utf32be", &[0, 0, 0xfe, 0xff]),
        ("utf32le", &[0xff, 0xfe, 0, 0]),
        ("utf8", &[0xef, 0xbb, 0xbf]),
        ("utf16le", &[0xff, 0xfe]),
        ("utf16be", &[0xfe, 0xff]),
    ];
    for &(encoding, mark) in MARKS {
        if bytes.starts_with(mark) {
            return (
                FileEncoding {
                    encoding: encoding.into(),
                    is_bom: true,
                },
                mark.len(),
            );
        }
    }
    let mut encoding = "utf8".to_string();
    if guess && (bytes.contains(&0) || std::str::from_utf8(bytes).is_err()) {
        let sample = &bytes[..bytes.len().min(2048)];
        let even = sample.iter().step_by(2).filter(|&&v| v == 0).count();
        let odd = sample
            .iter()
            .skip(1)
            .step_by(2)
            .filter(|&&v| v == 0)
            .count();
        if bytes.len().is_multiple_of(2) && (even + odd) * 4 >= sample.len() && even != odd {
            encoding = if odd > even { "utf16le" } else { "utf16be" }.into();
        } else {
            let mut detector = chardetng::EncodingDetector::new();
            detector.feed(bytes, true);
            let detected = detector.guess(None, false).name();
            encoding = match detected {
                "windows-1252" => "cp1252".into(),
                "windows-1251" => "cp1251".into(),
                "IBM866" => "cp866".into(),
                name => name.to_ascii_lowercase().replace(['-', '_'], ""),
            };
        }
    }
    (
        FileEncoding {
            encoding,
            is_bom: false,
        },
        0,
    )
}

pub fn decode(bytes: &[u8], name: &str) -> Result<String> {
    match name {
        "ascii" => Ok(bytes.iter().map(|b| char::from(b & 0x7f)).collect()),
        "utf32le" | "utf32be" => {
            if !bytes.len().is_multiple_of(4) {
                return Err("Truncated UTF-32 sequence".into());
            }
            bytes
                .as_chunks::<4>()
                .0
                .iter()
                .map(|&word| {
                    let code = if name == "utf32le" {
                        u32::from_le_bytes(word)
                    } else {
                        u32::from_be_bytes(word)
                    };
                    char::from_u32(code).ok_or_else(|| "Invalid UTF-32 character".to_string())
                })
                .collect()
        }
        _ => {
            let codec = label(name)?;
            let (text, _) = codec.decode_without_bom_handling(bytes);
            Ok(text.into_owned())
        }
    }
}

fn encode_text(text: &str, name: &str) -> Result<Vec<u8>> {
    match name {
        "utf8" => Ok(text.as_bytes().to_vec()),
        "utf16le" => Ok(text.encode_utf16().flat_map(u16::to_le_bytes).collect()),
        "utf16be" => Ok(text.encode_utf16().flat_map(u16::to_be_bytes).collect()),
        "utf32le" => Ok(text
            .chars()
            .flat_map(|c| (c as u32).to_le_bytes())
            .collect()),
        "utf32be" => Ok(text
            .chars()
            .flat_map(|c| (c as u32).to_be_bytes())
            .collect()),
        "ascii" if text.is_ascii() => Ok(text.as_bytes().to_vec()),
        "ascii" => Err(name.into()),
        _ => {
            let codec = label(name)?;
            let (encoded, _, replaced) = codec.encode(text);
            // Even a successful encode can map two Unicode scalars to the same bytes.
            if replaced || codec.decode_without_bom_handling(&encoded).0 != text {
                return Err(name.into());
            }
            Ok(encoded.into_owned())
        }
    }
}

fn loss_message(text: &str, name: &str) -> String {
    let mut sample = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for ch in text.chars() {
        if seen.insert(ch) && encode_text(&ch.to_string(), name).is_err() {
            sample.push(serde_json::to_string(&ch).unwrap());
            if sample.len() == 8 {
                break;
            }
        }
    }
    let examples = if sample.is_empty() {
        String::new()
    } else {
        format!(" ({})", sample.join(", "))
    };
    let display = crate::settings::DEFAULTS["encodings"][name]
        .as_str()
        .unwrap_or(name);
    format!(
        "Cannot save using \"{display}\" because some characters{examples} cannot be represented. Open the Command Palette, run \"Change Encoding\", select UTF-8, and save again."
    )
}

pub fn encode<'a>(markdown: &'a str, format: &Format) -> Result<Cow<'a, [u8]>> {
    if !format.valid() {
        return Err("Invalid save format".into());
    }
    let text = if format.adjust_line_ending_on_save && markdown.contains('\n') {
        let mut converted = String::with_capacity(markdown.len());
        let eol = if format.line_ending == "lf" {
            "\n"
        } else {
            "\r\n"
        };
        for line in markdown.split_inclusive('\n') {
            if let Some(body) = line.strip_suffix('\n') {
                converted.push_str(body.strip_suffix('\r').unwrap_or(body));
                converted.push_str(eol);
            } else {
                converted.push_str(line);
            }
        }
        Cow::Owned(converted)
    } else {
        Cow::Borrowed(markdown)
    };
    let name = format.encoding.encoding.as_str();
    if name == "utf8" && !format.encoding.is_bom {
        return Ok(match text {
            Cow::Borrowed(s) => Cow::Borrowed(s.as_bytes()),
            Cow::Owned(s) => Cow::Owned(s.into_bytes()),
        });
    }
    let mut data = encode_text(&text, name).map_err(|_| loss_message(&text, name))?;
    if format.encoding.is_bom && name.starts_with("utf") {
        data.splice(0..0, encode_text("\u{feff}", name)?);
    }
    Ok(Cow::Owned(data))
}

pub struct Loaded {
    pub markdown: String,
    pub baseline: Baseline,
    pub format: Format,
    pub mixed: bool,
}

pub fn load(path: &Path, prefs: &Value) -> Result<Loaded> {
    let (bytes, baseline) = read_bytes(path).map_err(|e| e.to_string())?;
    let (encoding, offset) = identify(&bytes, prefs["autoGuessEncoding"] != false);
    let mut format = Format::new(prefs);
    let mut markdown = if encoding.encoding == "utf8" && offset == 0 {
        String::from_utf8(bytes)
            .unwrap_or_else(|e| String::from_utf8_lossy(e.as_bytes()).into_owned())
    } else {
        decode(&bytes[offset..], &encoding.encoding)?
    };
    format.encoding = encoding;
    let mut crlf = false;
    let mut lf = markdown == "\n";
    for (i, _) in markdown.match_indices('\n') {
        if i > 0 && markdown.as_bytes()[i - 1] == b'\r' {
            crlf = true;
        } else if i > 0 {
            lf = true;
        }
        if lf && crlf {
            break;
        }
    }
    if lf != crlf {
        format.line_ending = if lf { "lf" } else { "crlf" }.into();
    }
    if crlf {
        markdown = markdown.replace("\r\n", "\n");
    }
    format.adjust_line_ending_on_save =
        prefs["autoNormalizeLineEndings"] != true && format.line_ending != "lf";
    if format.trim_trailing_newline == 2 {
        format.trim_trailing_newline = if markdown.is_empty() {
            3
        } else if markdown.ends_with("\n\n") {
            2
        } else {
            u8::from(markdown.ends_with('\n'))
        };
    }
    Ok(Loaded {
        markdown,
        baseline,
        format,
        mixed: crlf && lf,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::fs;

    #[test]
    fn utf_bom_and_crlf_roundtrip_including_real_leading_mark() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("样本.md");
        let text = "\u{feff}中🙂\nµκα\n";
        for name in ["utf8", "utf16be", "utf16le", "utf32le", "utf32be"] {
            let mut format = Format::new(&json!({}));
            format.encoding = FileEncoding {
                encoding: name.into(),
                is_bom: true,
            };
            let bytes = encode(text, &format).unwrap();
            fs::write(&file, &bytes).unwrap();
            let loaded = load(&file, &json!({})).unwrap();
            assert_eq!(loaded.markdown, text);
            assert_eq!(loaded.format.encoding, format.encoding);
            assert_eq!(loaded.format.trim_trailing_newline, 1);
            assert_eq!(encode(&loaded.markdown, &loaded.format).unwrap(), bytes);
        }
    }

    #[test]
    fn check_entire_legacy_document_before_saving() {
        let format = Format::new(&json!({"defaultEncoding": "gbk", "endOfLine": "lf"}));
        let text = format!("{}🙂", "这是测试".repeat(16000));
        assert!(encode(&text, &format).unwrap_err().contains("🙂"));
        let data = encode("测试", &format).unwrap();
        assert_eq!(decode(&data, "gbk").unwrap(), "测试");
    }

    #[test]
    fn every_encoding_in_command_palette_is_supported() {
        for name in crate::settings::DEFAULTS["encodings"]
            .as_object()
            .unwrap()
            .keys()
        {
            let format = Format::new(&serde_json::json!({"defaultEncoding": name}));
            assert!(format.valid(), "Missing encoding {name}");
        }
    }
}
