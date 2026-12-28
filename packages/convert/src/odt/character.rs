//! Word's ODT reader uses the innermost text style on a span. Merge
//! overlapping character properties before writing each leaf, even when
//! an insertion, a link or a format-change starts inside emphasis.
use super::{HashMap, Mark, Typeface, escape, literal};
use std::fmt::Write;

#[derive(Default, Clone, PartialEq, Eq, Hash)]
pub(super) struct Format {
    pub(super) font: Typeface,
    pub(super) marks: Vec<Mark>,
    pub(super) code: bool,
}

#[derive(Default)]
pub(super) struct Styles {
    faces: HashMap<String, usize>,
    declarations: String,
    styles: HashMap<Format, usize>,
}

impl Styles {
    pub(super) fn declarations(&self) -> &str {
        &self.declarations
    }

    fn face(&mut self, name: &str) -> usize {
        if let Some(id) = self.faces.get(name) {
            return *id;
        }
        let id = self.faces.len() + 1;
        self.faces.insert(name.to_owned(), id);
        write!(
            self.declarations,
            r#"<style:font-face style:name="F{id}" svg:font-family="{}"/>"#,
            escape(name)
        )
        .unwrap();
        id
    }

    pub(super) fn text(
        &mut self,
        out: &mut String,
        styles: &mut String,
        format: &Format,
        content: &str,
    ) {
        if content.is_empty() {
            return;
        }
        if format.font.is_empty() && format.marks.is_empty() && !format.code {
            literal(out, content);
            return;
        }
        if format.font.is_empty() && format.marks.is_empty() {
            out.push_str(r#"<text:span text:style-name="Source_Text">"#);
        } else if format.font.is_empty() && format.marks.len() == 1 && !format.code {
            write!(
                out,
                r#"<text:span text:style-name="{:?}">"#,
                format.marks[0]
            )
            .unwrap();
        } else {
            let n = self.define(styles, format);
            write!(out, r#"<text:span text:style-name="Face{n}">"#).unwrap();
        }
        literal(out, content);
        out.push_str("</text:span>");
    }

    pub(super) fn define(&mut self, out: &mut String, format: &Format) -> usize {
        if let Some(id) = self.styles.get(format) {
            return *id;
        }
        let id = self.styles.len() + 1;
        self.styles.insert(format.clone(), id);
        let font = &format.font;
        let parent = if format.code {
            r#" style:parent-style-name="Source_Text""#
        } else {
            ""
        };
        write!(out,r#"<style:style style:name="Face{id}" style:family="text"{parent}><style:text-properties"#).unwrap();
        // ODF has one Western font slot and one background. Keep the
        // additional Word slots only alongside their visible equivalents.
        if font.fonts[0] != font.fonts[1] || font.highlight.is_some() {
            out.push_str(r#" xmlns:mdre="urn:mdre:document:1.0""#);
            if font.fonts[0] != font.fonts[1] {
                write!(
                    out,
                    r#" mdre:western-fonts="{}|{}""#,
                    escape(font.fonts[0].as_deref().unwrap_or_default()),
                    escape(font.fonts[1].as_deref().unwrap_or_default())
                )
                .unwrap();
            }
            if let Some(light) = font.highlight {
                write!(out, r#" mdre:highlight="{light}""#).unwrap();
                if let Some(rgb) = font.fill {
                    write!(out, r#" mdre:shading="{rgb}""#).unwrap();
                }
            }
        }
        for (key, suffix, face) in [
            (
                "fo:font-family",
                "",
                font.fonts[0].as_ref().or(font.fonts[1].as_ref()),
            ),
            ("style:font-family-asian", "-asian", font.fonts[2].as_ref()),
            (
                "style:font-family-complex",
                "-complex",
                font.fonts[3].as_ref(),
            ),
        ] {
            if let Some(name) = face {
                let n = self.face(name);
                write!(
                    out,
                    r#" {key}="{}" style:font-name{suffix}="F{n}""#,
                    escape(name)
                )
                .unwrap();
            }
        }
        if let Some(sz) = font.size {
            let pt = f64::from(sz) / 2.;
            write!(
                out,
                r#" fo:font-size="{pt}pt" style:font-size-asian="{pt}pt""#
            )
            .unwrap();
        }
        if let Some(sz) = font.complex_size {
            write!(
                out,
                r#" style:font-size-complex="{}pt""#,
                f64::from(sz) / 2.
            )
            .unwrap();
        }
        if let Some(rgb) = font.color {
            write!(out, r##" fo:color="#{rgb}""##).unwrap();
        } else if font.auto {
            out.push_str(r#" style:use-window-font-color="true""#);
        }
        let has = |m| format.marks.contains(&m);
        if has(Mark::Strong) {
            out.push_str(r#" fo:font-weight="bold" style:font-weight-asian="bold" style:font-weight-complex="bold""#);
        }
        if has(Mark::Emphasis) {
            out.push_str(r#" fo:font-style="italic" style:font-style-asian="italic" style:font-style-complex="italic""#);
        }
        if has(Mark::Strike) || has(Mark::Removal) {
            out.push_str(r#" style:text-line-through-style="solid""#);
        }
        if has(Mark::Underline) || has(Mark::Addition) {
            out.push_str(r#" style:text-underline-style="solid""#);
        }
        if has(Mark::Superscript) {
            out.push_str(r#" style:text-position="super 58%""#);
        } else if has(Mark::Subscript) {
            out.push_str(r#" style:text-position="sub 58%""#);
        }
        if has(Mark::Addition) {
            out.push_str(r##" fo:background-color="#d9f7df""##);
        } else if has(Mark::Removal) {
            out.push_str(r##" fo:background-color="#ffe1e4""##);
        } else if has(Mark::Highlight) {
            out.push_str(r##" fo:background-color="#ffff00""##);
        } else if let Some(rgb) = font.background() {
            write!(out, r##" fo:background-color="#{rgb}""##).unwrap();
        }
        out.push_str("/></style:style>");
        id
    }
}
