//! Word list definitions and overrides. A level owns a numbering sequence
//! across all of its items, including intervening child lists.
use super::literal;
use crate::model::{List, Number};
use std::fmt::Write;

#[derive(Default)]
pub(super) struct Lists {
    count: usize,
    definitions: String,
    overrides: String,
}

impl Lists {
    pub(super) fn define(
        &mut self,
        list: &List,
        task: bool,
        depth: usize,
        margin: usize,
    ) -> Option<usize> {
        // Keep a readable literal marker when an RTF reader cannot represent
        // the level or counter. Bound the size of the numbering tables too.
        if depth > 8 || self.count >= 2048 || list.start.is_some_and(|n| n > 32767) {
            return None;
        }
        self.count += 1;
        let id = self.count;
        let out = &mut self.definitions;
        write!(out, r"{{\list\listtemplateid{id}").unwrap();
        let kind = if list.start.is_none() {
            23
        } else {
            match list.number {
                Number::Decimal => 0,
                Number::RomanUpper => 1,
                Number::Roman => 2,
                Number::AlphaUpper => 3,
                Number::Alpha => 4,
            }
        };
        for level in 0..9 {
            if level != depth {
                out.push_str(r"{\listlevel\levelnfc0\leveljc0\levelfollow0\levelstartat1{\leveltext\'00;}{\levelnumbers;}}");
                continue;
            }
            let start = list.start.unwrap_or(1);
            write!(
                out,
                r"{{\listlevel\levelnfc{kind}\leveljc0\levelfollow0\levelstartat{start}"
            )
            .unwrap();
            if list.start.is_some() {
                // leveltext is length-prefixed. The index of the replaceable
                // level byte is one-based in levelnumbers.
                let (before, after) = list.delimiter.parts();
                let size = before.len() + 1 + after.len();
                let index = before.len() + 1;
                write!(
                    out,
                    r"{{\leveltext\'0{size}{before}\'0{depth}{after};}}{{\levelnumbers\'0{index};}}"
                )
                .unwrap();
            } else if task {
                // Keep the actual check state in the paragraph. Readers
                // that map every bullet to a dot would otherwise lose it.
                out.push_str(r"{\leveltext\'00;}{\levelnumbers;}");
            } else {
                out.push_str(r"{\leveltext\'01{\uc1\u8226 ?};}{\levelnumbers;}");
            }
            write!(out, r"\fi-360\li{margin}\jclisttab\tx{margin}}}").unwrap();
        }
        write!(out, r"\listid{id}}}").unwrap();
        write!(
            self.overrides,
            r"{{\listoverride\listid{id}\listoverridecount0\ls{id}}}"
        )
        .unwrap();
        Some(id)
    }

    pub(super) fn header(self, out: &mut String) {
        if self.count != 0 {
            out.push_str(r"{\*\listtable");
            out.push_str(&self.definitions);
            out.push_str(r"}{\*\listoverridetable");
            out.push_str(&self.overrides);
            out.push_str("}\n");
        }
    }
}

pub(super) fn marker(out: &mut String, id: Option<usize>, depth: usize, mark: &str) {
    if let Some(id) = id {
        write!(out, r"\ls{id}\ilvl{depth} {{\listtext ").unwrap();
        literal(out, mark);
        out.push_str(r"\tab}");
    } else if !mark.is_empty() {
        out.push(' ');
        literal(out, mark);
        out.push_str(r"\tab ");
    } else {
        out.push(' ');
    }
}
