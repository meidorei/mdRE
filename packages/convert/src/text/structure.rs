//! Block syntax for captions, definition lists and manual pagination.
use super::{Writer, bounded, indent, url};
use crate::{Format::*, html::structure, model::*};
use std::{fmt::Write, io::Result};

impl Writer<'_> {
    pub(super) fn figure(&mut self, body: &Line, caption: &Line) -> Result<String> {
        if self.fmt == Textile {
            return Ok(structure::figure(
                &structure::inline(body, &self.doc.images),
                &structure::inline(caption, &self.doc.images),
            ));
        }
        let caption = self.inline(caption)?;
        if self.fmt == Latex {
            let picture = self.inline(body)?;
            return Ok(format!(
                "\\begin{{figure}}[htbp]\n\\centering\n{picture}\n\\caption{{{caption}}}\n\\end{{figure}}"
            ));
        }
        if let [Run::Image { index, info }] = body.as_slice() {
            let link = url(&self.doc.images[*index]);
            let alt = info.alt.replace(['\r', '\n'], " ");
            if self.fmt == Rst {
                let mut text = format!(".. figure:: {link}\n   :alt: {alt}");
                if let Some(wrap) = info.wrap {
                    write!(text, "\n   :align: {}", wrap.side()).unwrap();
                }
                for (key, dim) in [("width", info.size.width), ("height", info.size.height)] {
                    if let Some(v) = dim {
                        write!(text, "\n   :{key}: {v}").unwrap();
                    }
                }
                if !caption.is_empty() {
                    write!(text, "\n\n{}", indent(&caption, "   ")).unwrap();
                }
                return Ok(text);
            }
            if self.fmt == MediaWiki {
                let w = info
                    .size
                    .width
                    .map(|w| format!("{}px|", w.pixels()))
                    .unwrap_or_default();
                let alignment = info
                    .wrap
                    .map_or(String::new(), |w| format!("{}|", w.side()));
                return Ok(format!(
                    "[[File:{}|thumb|{alignment}{w}alt={}|{caption}]]",
                    link.replace('|', "%7C"),
                    self.literal(&alt)
                ));
            }
            if self.fmt == Org {
                let mut out = format!("#+CAPTION: {}\n", caption.replace('\n', " "));
                let mut attrs = String::new();
                if !alt.is_empty() {
                    write!(attrs, " :alt {alt}").unwrap();
                }
                if let Some(width) = info.size.width {
                    write!(attrs, " :width {width}").unwrap();
                }
                if let Some(height) = info.size.height {
                    write!(attrs, " :height {height}").unwrap();
                }
                if let Some(wrap) = info.wrap {
                    write!(attrs, " :align {}", wrap.side()).unwrap();
                }
                if !attrs.is_empty() {
                    writeln!(out, "#+ATTR_HTML:{attrs}").unwrap();
                }
                out.push_str(&self.image(*index, info));
                return Ok(out);
            }
        }
        Ok(format!("{}\n\n{caption}", self.inline(body)?))
    }

    pub(super) fn definitions(&mut self, parts: &[Definition]) -> Result<String> {
        if self.fmt == Textile {
            return Ok(structure::definitions(parts, &self.doc.images));
        }
        let mut out = String::new();
        if self.fmt == Latex {
            out.push_str("\\begin{description}\n");
        }
        let mut term = false;
        for part in parts {
            let text = self.inline(&part.body)?.replace('\n', " ");
            match self.fmt {
                Latex => {
                    if part.term {
                        writeln!(out, "\\item[{{{text}}}]").unwrap();
                    } else {
                        if !term {
                            out.push('\n');
                        }
                        writeln!(out, "{text}").unwrap();
                    }
                }
                Rst => {
                    if !out.is_empty() && !term {
                        out.push('\n');
                    }
                    if !part.term {
                        out.push_str("   ");
                    }
                    writeln!(out, "{text}").unwrap();
                }
                Org => {
                    if part.term {
                        if term {
                            out.push('\n');
                        }
                        write!(out, "- {text} :: ").unwrap();
                    } else {
                        if !term {
                            out.push_str("\n  ");
                        }
                        writeln!(out, "{text}").unwrap();
                    }
                }
                MediaWiki => writeln!(out, "{} {text}", if part.term { ';' } else { ':' }).unwrap(),
                _ => unreachable!(),
            }
            term = part.term;
            bounded(&out)?;
        }
        if self.fmt == Latex {
            out.push_str("\\end{description}");
        }
        Ok(out.trim_end().to_string())
    }
}
