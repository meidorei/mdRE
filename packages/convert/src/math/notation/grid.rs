//! Math tables have a different grammar from document tables. Only accept
//! simple array column specifications. Never run inter-column TeX material.
use super::{Reader, Stop, fenced};
use std::fmt::Write;

impl<'a> Reader<'a> {
    fn word_group(&mut self) -> Option<&'a str> {
        let (name, tail) = self.input.trim_start().strip_prefix('{')?.split_once('}')?;
        self.input = tail;
        Some(name)
    }

    pub(super) fn grid(&mut self, depth: usize) -> Option<String> {
        let env = self.word_group()?;
        let mut align = Vec::new();
        let (left, right) = match env {
            "pmatrix" => ("(", ")"),
            "bmatrix" => ("[", "]"),
            "vmatrix" => ("|", "|"),
            "Bmatrix" => ("{", "}"),
            "Vmatrix" => ("‖", "‖"),
            "cases" => {
                align.push("left");
                ("{", "")
            }
            "matrix" | "smallmatrix" | "aligned" | "align" | "align*" | "gathered" | "split" => {
                ("", "")
            }
            "array" => {
                for c in self.word_group()?.chars().filter(|c| !c.is_whitespace()) {
                    align.push(match c {
                        'r' => "right",
                        'c' => "center",
                        'l' => "left",
                        _ => return None,
                    });
                }
                if align.is_empty() {
                    return None;
                }
                ("", "")
            }
            _ => return None,
        };
        let mut rows = Vec::new();
        let mut width = 0;
        while !self.keyword(r"\end") {
            let mut row = Vec::new();
            loop {
                self.cells += 1;
                if self.cells > 512 || row.len() >= 64 {
                    return None;
                }
                row.push(self.row(depth, Stop::Cell)?);
                if !self.eat("&") {
                    break;
                }
            }
            width = width.max(row.len());
            rows.push(row);
            if !self.eat(r"\\") {
                break;
            }
            self.input = self.input.trim_start();
        }
        if rows.is_empty()
            || !self.eat(r"\end")
            || self.word_group()? != env
            || rows.len() * width > 512
        {
            return None;
        }
        if matches!(env, "aligned" | "align" | "align*" | "split") {
            for i in 0..width {
                align.push(if i % 2 == 0 { "right" } else { "left" });
            }
        }
        if env == "array" && align.len() != width {
            return None;
        }
        let mut xml = String::from("<mtable");
        if !align.is_empty() {
            write!(xml, r#" columnalign="{}""#, align.join(" ")).unwrap();
        }
        xml.push('>');
        for row in rows {
            xml.push_str("<mtr>");
            for col in 0..width {
                xml.push_str("<mtd>");
                if let Some(value) = row.get(col) {
                    xml.push_str(value);
                }
                xml.push_str("</mtd>");
            }
            xml.push_str("</mtr>");
        }
        xml.push_str("</mtable>");
        Some(if left.is_empty() {
            xml
        } else {
            fenced(left, &xml, right)
        })
    }
}
