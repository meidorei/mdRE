//! Extend the fixed font and colour tables only with values actually used.
use super::{Typeface, literal};
use crate::model::typeface::Rgb;
use std::{collections::HashMap, fmt::Write};

#[derive(Default)]
pub(super) struct Tables {
    fonts: HashMap<String, usize>,
    colors: HashMap<Rgb, usize>,
    font_entries: String,
    color_entries: String,
}

impl Tables {
    fn face(&mut self, name: &str) -> usize {
        match name {
            "Calibri" => return 0,
            "Consolas" => return 1,
            _ => (),
        }
        if let Some(id) = self.fonts.get(name) {
            return *id;
        }
        let id = self.fonts.len() + 2;
        if id > 32767 {
            return 0;
        }
        self.fonts.insert(name.into(), id);
        write!(self.font_entries, r"{{\f{id}\fnil ").unwrap();
        literal(&mut self.font_entries, name);
        self.font_entries.push_str(";}");
        id
    }
    fn color(&mut self, color: Rgb) -> usize {
        let id = self.colors.len() + 5;
        if let Some(c) = self.colors.get(&color) {
            return *c;
        }
        if id > 32767 {
            return 0;
        }
        let n = color.0;
        write!(
            self.color_entries,
            r"\red{}\green{}\blue{};",
            n >> 16,
            (n >> 8) & 255,
            n & 255
        )
        .unwrap();
        self.colors.insert(color, id);
        id
    }
    pub(super) fn controls(&mut self, out: &mut String, font: &Typeface) {
        if let Some(face) = font.family() {
            write!(out, r"\f{}", self.face(face)).unwrap();
            if let Some(cjk) = font.fonts[2].as_deref().filter(|v| *v != face) {
                write!(out, r"\dbch\af{}\loch", self.face(cjk)).unwrap();
            }
        }
        if let Some(n) = font.size {
            write!(out, r"\fs{n}").unwrap();
        }
        if let Some(n) = font.complex_size {
            write!(out, r"\afs{n}").unwrap();
        }
        if let Some(color) = font.color {
            write!(out, r"\cf{}", self.color(color)).unwrap();
        } else if font.auto {
            out.push_str(r"\cf0");
        }
        if let Some(bg) = font.background() {
            let key = if font.highlight.is_some() {
                r"\highlight"
            } else {
                r"\chshdng0\chcbpat"
            };
            write!(out, "{key}{}", self.color(bg)).unwrap();
        }
        out.push(' ');
    }
    pub(super) fn header(&self) -> String {
        format!(
            r"{{\rtf1\ansi\ansicpg1252\deff0\uc1
{{\fonttbl{{\f0\fswiss Calibri;}}{{\f1\fmodern Consolas;}}{}}}
{{\colortbl;\red0\green75\blue150;\red255\green255\blue0;\red217\green247\blue223;\red255\green225\blue228;{}}}
",
            self.font_entries, self.color_entries
        )
    }
}
