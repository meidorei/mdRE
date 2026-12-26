//! Offline spelling uses the original Chromium dictionary families. Only the
//! active language is kept in memory. No document data is sent to a service.
use crate::storage::Result;
use encoding_rs::{Encoding, ISO_8859_2, UTF_8};
use flate2::read::GzDecoder;
use spellbook::Dictionary;
use std::{collections::BTreeMap, fs::File, io::Read, path::Path, sync::LazyLock};
use unicode_segmentation::UnicodeSegmentation;

pub static LANGUAGES: LazyLock<BTreeMap<&'static str, &'static str>> =
    LazyLock::new(|| serde_json::from_str(include_str!("../dictionaries.json")).unwrap());

fn unpack(path: &Path) -> Result<Vec<u8>> {
    let file = File::open(path).map_err(|e| e.to_string())?;
    let mut data = Vec::new();
    GzDecoder::new(file)
        .take(64 * 1024 * 1024)
        .read_to_end(&mut data)
        .map_err(|e| e.to_string())?;
    if data.len() == 64 * 1024 * 1024 {
        return Err("Dictionary too large".into());
    }
    Ok(data)
}

fn decode(encoding: &'static Encoding, data: &[u8]) -> Result<String> {
    let (text, _, invalid) = encoding.decode(data);
    if invalid {
        return Err(format!("Invalid {} dictionary data", encoding.name()));
    }
    Ok(text.into_owned())
}

// This Chromium revision uses single-byte ISO-8859-2 flags together with
// UTF-8 Hungarian text. Convert only the flag column. The .dic file refers to
// flag sets by number, while its two supplemental entries spell them out.
fn hungarian(raw: &[u8], extra: &mut String) -> Result<String> {
    let mut aff = String::from("FLAG UTF-8\n");
    for line in raw.split(|b| *b == b'\n') {
        if line.starts_with(b"AF ") || line.starts_with(b"SFX ") {
            let offset = if line.starts_with(b"AF ") { 3 } else { 4 };
            let end = offset
                + line[offset..]
                    .iter()
                    .position(u8::is_ascii_whitespace)
                    .unwrap_or(line.len() - offset);
            aff.push_str(&decode(ISO_8859_2, &line[..end])?);
            aff.push_str(&decode(UTF_8, &line[end..])?);
        } else if !line.starts_with(b"#") && !line.starts_with(b"NAME ") {
            aff.push_str(&decode(UTF_8, line)?);
        }
        aff.push('\n');
    }
    let mut rows = aff.lines().skip(1);
    let count = rows
        .next()
        .and_then(|header| header.strip_prefix("AF "))
        .and_then(|n| n.trim().parse::<usize>().ok())
        .ok_or("Invalid Hungarian flag table")?;
    let mut additions = String::new();
    let mut entries = String::new();
    let mut n = count;
    for line in extra.lines() {
        if let Some((word, flags)) = line.split_once('/') {
            n += 1;
            additions.push_str(&format!("AF {flags}\n"));
            entries.push_str(&format!("{word}/{n}\n"));
        } else {
            entries.push_str(line);
            entries.push('\n');
        }
    }
    let index = aff
        .split_inclusive('\n')
        .take(count + 2)
        .map(str::len)
        .sum();
    aff.insert_str(index, &additions);
    *extra = entries;
    Ok(aff.replacen(&format!("AF {count}"), &format!("AF {n}"), 1))
}

pub struct Offline {
    pub stem: &'static str,
    dict: Dictionary,
}

impl Offline {
    pub fn load(dir: &Path, language: &str) -> Result<Self> {
        let &stem = LANGUAGES.get(language).ok_or("Unknown spelling language")?;
        let path = |ext: &str| dir.join(format!("{stem}.{ext}.gz"));
        let aff_bytes = unpack(&path("aff"))?;
        let delta = path("dic_delta");
        let mut extra = if delta.exists() {
            decode(UTF_8, &unpack(&delta)?)?
        } else {
            String::new()
        };
        let label = aff_bytes
            .split(|b| *b == b'\n')
            .filter_map(|line| std::str::from_utf8(line).ok())
            .find_map(|line| {
                let mut fields = line.trim_start_matches('\u{feff}').split_ascii_whitespace();
                (fields.next()? == "SET").then(|| fields.next()).flatten()
            })
            .ok_or("Missing dictionary encoding")?;
        let encoding =
            Encoding::for_label(label.as_bytes()).ok_or("Unsupported dictionary encoding")?;
        let mut aff = if stem == "hu-HU" {
            hungarian(&aff_bytes, &mut extra)?
        } else {
            decode(encoding, &aff_bytes)?
        };
        if encoding != UTF_8 && !aff.lines().any(|l| l.starts_with("FLAG ")) {
            aff.insert_str(0, "FLAG UTF-8\n");
        }
        // The pinned Tamil source has two table sizes one smaller than the
        // actual sets of suffixes. Retain all 14 and 5 rows, respectively.
        if stem == "ta_IN" {
            aff = aff
                .replacen("SFX D Y 13", "SFX D Y 14", 1)
                .replacen("SFX v Y 4", "SFX v Y 5", 1);
        }
        let words = decode(encoding, &unpack(&path("dic"))?)?;
        let mut dict = Dictionary::new(&aff, &words).map_err(|e| format!("{stem}: {e}"))?;
        for entry in extra
            .lines()
            .map(str::trim)
            .filter(|s| !s.is_empty() && !s.starts_with('#'))
        {
            dict.add(entry)
                .map_err(|e| format!("{stem} supplement: {e}"))?;
        }
        Ok(Self { stem, dict })
    }

    fn misspelled(&self, word: &str) -> bool {
        if word.len() > 255 || !word.chars().any(char::is_alphabetic)
            || word.chars().any(|c| c.is_numeric() || matches!(c, '\u{3040}'..='\u{30ff}' | '\u{3400}'..='\u{9fff}' | '\u{f900}'..='\u{faff}' | '\u{20000}'..='\u{323af}')) {
            return false;
        }
        !self.dict.check(word)
    }

    pub fn suggestions(&self, word: &str) -> Option<Vec<String>> {
        if !self.misspelled(word) {
            return None;
        }
        let mut out = Vec::new();
        self.dict.suggest(word, &mut out);
        out.truncate(8);
        Some(out)
    }

    pub fn errors(&self, text: &str) -> Vec<(usize, usize)> {
        let mut found = Vec::new();
        let (mut byte, mut start) = (0, 0);
        for (i, word) in text.unicode_word_indices() {
            if self.misspelled(word) {
                start += text[byte..i].encode_utf16().count();
                byte = i;
                found.push((start, word.encode_utf16().count()));
            }
        }
        found
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn menu_inventory() {
        assert_eq!(LANGUAGES.len(), 57);
        assert_eq!(LANGUAGES["en"], LANGUAGES["en-US"]);
        assert_ne!(LANGUAGES["en-GB-oxendict"], LANGUAGES["en-GB"]);
    }
    #[test]
    #[ignore = "needs prepared Chromium dictionaries"]
    fn every_dictionary() {
        let dir = std::env::var_os("MDRE_DICTIONARIES").expect("Set MDRE_DICTIONARIES");
        let mut tested = std::collections::BTreeSet::new();
        let mut errors = vec![];
        for (&lang, &stem) in LANGUAGES.iter() {
            if !tested.insert(stem) {
                continue;
            }
            let start = std::time::Instant::now();
            match Offline::load(Path::new(&dir), lang) {
                Ok(d) => {
                    println!("{stem}: {:?}", start.elapsed());
                    let sample = match lang {
                        "af" | "en" | "en-AU" | "en-CA" | "en-GB" | "en-GB-oxendict" | "nl" => {
                            "water"
                        }
                        "bg" | "ru" | "sr" | "uk" => "вода",
                        "cs" | "hr" | "sh" | "sk" | "sl" => "voda",
                        "ca" => "aigua",
                        "cy" => "dŵr",
                        "da" => "vand",
                        "de" => "Wasser",
                        "el" => "νερό",
                        "es" => "agua",
                        "et" => "vesi",
                        "fa" => "آب",
                        "fo" => "vatn",
                        "fr" => "eau",
                        "gl" => "auga",
                        "he" => "מים",
                        "hi" => "पानी",
                        "hu" => "víz",
                        "hy" => "ջուր",
                        "id" => "air",
                        "it" => "acqua",
                        "ko" => "물",
                        "lt" => "vanduo",
                        "lv" => "ūdens",
                        "nb" => "vann",
                        "pl" => "woda",
                        "pt" | "pt-PT" => "água",
                        "ro" => "apă",
                        "sq" => "ujë",
                        "sv" => "vatten",
                        "ta" => "நீர்",
                        "tg" => "об",
                        "tr" => "su",
                        "vi" => "nước",
                        _ => panic!("Missing sample for {lang}"),
                    };
                    // uk_UA explicitly strips Latin letters in ICONV.
                    let typo = if lang == "uk" {
                        "ввддтщщ"
                    } else {
                        "mzqkqxzt"
                    };
                    if !d.dict.check(sample) || d.errors(typo).is_empty() {
                        println!("{stem} failed to recognize {sample} or reject an unknown word");
                        errors.push(stem);
                    }
                    if stem == "en_US" {
                        assert_eq!(
                            d.errors("中文📝 Hello mispeling 100 kg tteestt"),
                            vec![(11, 9), (28, 7)]
                        );
                        assert!(
                            d.suggestions("mispeling")
                                .unwrap()
                                .iter()
                                .any(|s| s == "misspelling")
                        );
                    }
                }
                Err(e) => {
                    println!("{stem} failed: {e}");
                    errors.push(stem);
                }
            }
        }
        assert_eq!(tested.len(), 47);
        assert!(errors.is_empty(), "{errors:?}");
    }
}
