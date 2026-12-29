//! Read-only snapshot of the file decoder from src-tauri/src/markdown.rs.
//! Keep this experiment independent of the production host.
use encoding_rs::Encoding;
use serde::{Deserialize, Serialize};

type Result<T> = std::result::Result<T, String>;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileEncoding {
    pub encoding: String,
    pub is_bom: bool,
}

pub fn label(name: &str) -> Result<&'static Encoding> {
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

pub fn decode_file(bytes: Vec<u8>, guess: bool) -> Result<(String, FileEncoding)> {
    let (encoding, offset) = identify(&bytes, guess);
    let markdown = if encoding.encoding == "utf8" && offset == 0 {
        String::from_utf8(bytes)
            .unwrap_or_else(|e| String::from_utf8_lossy(e.as_bytes()).into_owned())
    } else {
        decode(&bytes[offset..], &encoding.encoding)?
    };
    Ok((markdown, encoding))
}

/// Return whether CRLF and standalone LF occur, preserving the editor's
/// line-ending detection for empty files and a single leading newline.
pub fn normalize_newlines(markdown: &mut String) -> (bool, bool) {
    let mut crlf = false;
    let mut lf = markdown.as_str() == "\n";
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
    if crlf {
        *markdown = markdown.replace("\r\n", "\n");
    }
    (crlf, lf)
}
