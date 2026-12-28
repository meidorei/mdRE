use super::{DECLARATION, Package, R, W, Word, escape};
use crate::model::page::{Band, Break, Page, Part, Section};
use std::{fmt::Write, io};

fn running(kind: &str, band: &Band) -> String {
    let tag = if kind == "header" { "hdr" } else { "ftr" };
    let mut out = format!(r#"{DECLARATION}<w:{tag} xmlns:w="{W}"><w:p>"#);
    if let Some(align) = band.align.value() {
        write!(out, r#"<w:pPr><w:jc w:val="{align}"/></w:pPr>"#).unwrap();
    }
    for part in band.parts() {
        match part {
            Part::Text(text) => {
                for (i, chunk) in text.split('\t').enumerate() {
                    if i > 0 {
                        out.push_str("<w:r><w:tab/></w:r>");
                    }
                    write!(
                        out,
                        r#"<w:r><w:t xml:space="preserve">{}</w:t></w:r>"#,
                        escape(chunk)
                    )
                    .unwrap();
                }
            }
            Part::Number | Part::Count => {
                let code = if matches!(part, Part::Number) {
                    "PAGE"
                } else {
                    "NUMPAGES"
                };
                write!(out,r#"<w:fldSimple w:instr=" {code} " w:dirty="true"><w:r><w:t>1</w:t></w:r></w:fldSimple>"#).unwrap();
            }
        }
    }
    write!(out, "</w:p></w:{tag}>").unwrap();
    out
}

// Gather the root sections before emitting paragraphs. This keeps heading
// indices stable and leaves nested breaks in lists/notes local to the block.
pub(super) fn prepare(
    word: &mut Word<'_>,
    zip: &mut Package,
    types: &mut String,
) -> io::Result<std::vec::IntoIter<String>> {
    let first = Section {
        start: Break::Next,
        page: Page::from_document(word.doc),
    };
    let sections = std::iter::once(&first).chain(word.doc.blocks.iter().filter_map(|b| match b {
        super::Block::Section(s) => Some(s.as_ref()),
        _ => None,
    }));
    let facing = sections.clone().any(|s| s.page.even.is_some());
    if facing {
        write!(
            word.rels,
            r#"<Relationship Id="settings" Type="{R}/settings" Target="settings.xml"/>"#
        )
        .unwrap();
        types.insert_str(types.find("</Types>").unwrap(),r#"<Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>"#);
        zip.xml(
            "word/settings.xml",
            &format!(
                r#"{DECLARATION}<w:settings xmlns:w="{W}"><w:evenAndOddHeaders/></w:settings>"#
            ),
        )?;
    }
    let mut result = Vec::new();
    // Each distinct running band is serialized only once. An explicit
    // empty part after a nonempty one turns off Word's Link to Previous.
    let mut previous: [Option<&Band>; 6] = [None; 6];
    for (i, s) in sections.enumerate() {
        let mut out = String::from("<w:sectPr>");
        let page = &s.page;
        for (number, variant, variant_text) in [
            (1, "default", Some(&page.main)),
            (2, "first", page.first.as_ref()),
            (
                3,
                "even",
                facing.then_some(page.even.as_ref().unwrap_or(&page.main)),
            ),
        ] {
            let Some(variant_text) = variant_text else {
                continue;
            };
            for (kind, band) in [
                ("header", &variant_text.header),
                ("footer", &variant_text.footer),
            ] {
                let slot = (number - 1) * 2 + usize::from(kind == "footer");
                let old = previous[slot].replace(band);
                if old.is_some_and(|v| v == band) || (old.is_none() && band.text.is_empty()) {
                    continue;
                }
                let id = format!("{kind}{}", i * 3 + number);
                write!(
                    out,
                    r#"<w:{kind}Reference w:type="{variant}" r:id="{id}"/>"#
                )
                .unwrap();
                write!(
                    word.rels,
                    r#"<Relationship Id="{id}" Type="{R}/{kind}" Target="{id}.xml"/>"#
                )
                .unwrap();
                types.insert_str(types.find("</Types>").unwrap(),&format!(r#"<Override PartName="/word/{id}.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.{kind}+xml"/>"#));
                zip.xml(&format!("word/{id}.xml"), &running(kind, band))?;
            }
        }
        if i > 0 {
            write!(out, r#"<w:type w:val="{}"/>"#, s.start.word()).unwrap();
        }
        if let Some([w, h]) = page.size {
            let mode = if w > h { "landscape" } else { "portrait" };
            write!(out, r#"<w:pgSz w:w="{w}" w:h="{h}" w:orient="{mode}"/>"#).unwrap();
        }
        if let Some([t, r, b, l]) = page.margins {
            let [head, foot] = page.distances.unwrap_or([t.min(720), b.min(720)]);
            write!(out,r#"<w:pgMar w:top="{t}" w:right="{r}" w:bottom="{b}" w:left="{l}" w:header="{head}" w:footer="{foot}" w:gutter="0"/>"#).unwrap();
        }
        if page.start.is_some() || page.numbering.is_some() {
            out.push_str("<w:pgNumType");
            if let Some(numbering) = page.numbering {
                write!(out, r#" w:fmt="{}""#, numbering.word()).unwrap();
            }
            if let Some(start) = page.start {
                write!(out, r#" w:start="{start}""#).unwrap();
            }
            out.push_str("/>");
        }
        if let Some(c) = &page.columns {
            let count = c.count();
            let sep = u8::from(c.rule);
            if let Some(items) = c.custom_widths() {
                write!(
                    out,
                    r#"<w:cols w:num="{count}" w:equalWidth="0" w:sep="{sep}">"#
                )
                .unwrap();
                for (i, col) in items.iter().enumerate() {
                    write!(out, r#"<w:col w:w="{}""#, col.width).unwrap();
                    if i + 1 < count {
                        write!(out, r#" w:space="{}""#, col.after).unwrap();
                    }
                    out.push_str("/>");
                }
                out.push_str("</w:cols>");
            } else {
                write!(
                    out,
                    r#"<w:cols w:num="{count}" w:space="{}" w:sep="{sep}"/>"#,
                    c.gap()
                )
                .unwrap();
            }
        }
        if page.first.is_some() {
            out.push_str("<w:titlePg/>");
        }
        out.push_str("</w:sectPr>");
        if out == "<w:sectPr></w:sectPr>" {
            out = "<w:sectPr/>".to_owned();
        }
        result.push(out);
    }
    Ok(result.into_iter())
}

// A non-final section ends in the previous paragraph's properties. Only
// create a separator paragraph after a table or an already closed section.
pub(super) fn finish(out: &mut String, section: &str) {
    if out.ends_with("</w:p>")
        && let Some(pos) = out.rfind("<w:p>")
        && let Some(end) = out[pos..].find("</w:pPr>")
        && !out[pos..pos + end].contains("<w:sectPr")
    {
        // sectPr precedes pPrChange, which contains its own nested pPr.
        let at = out[pos..pos + end].find("<w:pPrChange ").unwrap_or(end);
        out.insert_str(pos + at, section);
    } else {
        write!(out, "<w:p><w:pPr>{section}</w:pPr></w:p>").unwrap();
    }
}
