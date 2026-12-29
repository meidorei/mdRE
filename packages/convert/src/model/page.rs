//! A printable section layout, shared by the office writers. Numbers in
//! memory are twips. Metadata is ordinary text, never an XML/RTF fragment.
use super::{Alignment, Document, Length, Number, points};
use std::{collections::BTreeMap, fmt::Write};

mod columns;
pub use columns::{Column, Columns, MAX_COLUMNS};

pub const PAGE: &str = "{{page}}";
pub const PAGES: &str = "{{pages}}";

#[derive(Default, Debug, Clone, PartialEq)]
pub struct Band {
    pub text: String,
    pub align: Alignment,
}

pub enum Part {
    Text(String),
    Number,
    Count,
}

impl Band {
    pub fn literal(s: &str) -> String {
        s.replace('\\', r"\\").replace("{{page", r"\{{page")
    }

    pub fn parts(&self) -> Vec<Part> {
        let mut output = Vec::new();
        let mut literal = String::new();
        let mut s = self.text.as_str();
        while !s.is_empty() {
            if let Some(rest) = s.strip_prefix(PAGE).or_else(|| s.strip_prefix(PAGES)) {
                if !literal.is_empty() {
                    output.push(Part::Text(std::mem::take(&mut literal)));
                }
                output.push(if s.starts_with(PAGE) {
                    Part::Number
                } else {
                    Part::Count
                });
                s = rest;
            } else {
                if s.starts_with(r"\\") || s.starts_with(r"\{{page") {
                    s = &s[1..];
                }
                let c = s.chars().next().unwrap();
                literal.push(c);
                s = &s[c.len_utf8()..];
            }
        }
        if !literal.is_empty() {
            output.push(Part::Text(literal));
        }
        output
    }
}

#[derive(Default, Debug, Clone, PartialEq)]
pub struct Running {
    pub header: Band,
    pub footer: Band,
}

impl Running {
    pub fn empty(&self) -> bool {
        self.header.text.trim().is_empty() && self.footer.text.trim().is_empty()
    }
}

#[derive(Default, Debug, Clone, PartialEq)]
pub struct Page {
    pub size: Option<[i32; 2]>,
    // CSS order: top, right, bottom, left.
    pub margins: Option<[i32; 4]>,
    pub distances: Option<[i32; 2]>,
    pub start: Option<u16>,
    pub numbering: Option<Number>,
    pub columns: Option<Columns>,
    pub main: Running,
    /// Some(empty) deliberately suppresses text on the cover or verso.
    pub first: Option<Running>,
    pub even: Option<Running>,
}

/// Available space in twips, narrowed while an inline object is in a table.
#[derive(Clone, Copy, Debug)]
pub struct Area {
    pub page_width: usize,
    pub page_height: usize,
    pub width: usize,
    pub height: usize,
    pub table: usize,
    pub in_cell: bool,
}

impl Area {
    pub fn cell(self, edges: &[usize], x: usize, span: usize, padding: usize) -> Self {
        let width = (edges[x + span] - edges[x]).saturating_sub(padding).max(1);
        Self {
            width,
            in_cell: true,
            ..self
        }
    }
}

pub fn distance(s: &str) -> Option<i32> {
    if matches!(s, "0" | "0pt" | "0cm" | "0in" | "0mm") {
        return Some(0);
    }
    if s.ends_with('%') {
        return None;
    }
    let n = Length::parse(s)?.points(432.);
    (n <= 1584.).then(|| (n * 20.).round() as i32)
}

impl Page {
    pub fn normalize(mut self) -> Self {
        self.start = self.start.filter(|&n| n <= 32767);
        self.numbering = self.numbering.filter(|&v| v != Number::Decimal);
        self.size = self
            .size
            .filter(|sz| sz.iter().all(|n| (1440..=31680).contains(n)));
        let [width, height] = self.size.unwrap_or([12240, 15840]);
        self.margins = self.margins.filter(|m| {
            m.iter().all(|v| (0..=31680).contains(v))
                && m[0] + m[2] + 720 <= height
                && m[1] + m[3] + 720 <= width
        });
        // Make the margins explicit for custom paper and columns. A
        // reader's defaults could otherwise leave no room on small paper.
        if self.margins.is_none() && (self.size.is_some() || self.columns.is_some()) {
            let x = 1800.min((width - 720) / 2);
            let y = 1440.min((height - 720) / 2);
            self.margins = Some([y, x, y, x]);
        }
        let m = self.margins.unwrap_or([1440, 1800, 1440, 1800]);
        self.columns = self.columns.and_then(|c| c.fit(width - m[1] - m[3]));
        self.distances = self
            .distances
            .filter(|v| (0..=m[0]).contains(&v[0]) && (0..=m[2]).contains(&v[1]));
        self
    }
    pub fn area(&self, default_table: usize) -> Area {
        let [w, h] = self.size.unwrap_or([12240, 15840]);
        let [t, r, b, l] = self.margins.unwrap_or([1440, 1800, 1440, 1800]);
        let mut width = w - l - r;
        if let Some(columns) = &self.columns {
            width = columns.narrowest(width);
        }
        let width = width.max(360) as usize;
        let height = (h - t - b).max(720) as usize;
        let table = if self.size.is_none() && self.margins.is_none() && self.columns.is_none() {
            default_table
        } else {
            width
        };
        Area {
            page_width: w as usize,
            page_height: h as usize,
            width,
            height,
            table,
            in_cell: false,
        }
    }
    pub fn from_document(doc: &Document) -> Self {
        Self::from_metadata(&doc.metadata)
    }
    pub fn from_metadata(entries: &BTreeMap<String, String>) -> Self {
        fn list<const N: usize>(entries: &BTreeMap<String, String>, key: &str) -> Option<[i32; N]> {
            let mut values = entries.get(key)?.split_whitespace();
            let mut result = [0; N];
            for v in &mut result {
                *v = distance(values.next()?)?;
            }
            values.next().is_none().then_some(result)
        }
        let band = |key: &str| Band {
            text: entries.get(key).cloned().unwrap_or_default(),
            align: entries
                .get(&format!("{key}-align"))
                .map_or(Alignment::Default, |s| Alignment::parse(s)),
        };
        let variant = |name: &str| {
            let header = format!("page-header-{name}");
            let footer = format!("page-footer-{name}");
            (entries.contains_key(&header)
                || entries.contains_key(&footer)
                || entries
                    .get(&format!("page-different-{name}"))
                    .is_some_and(|s| s == "true"))
            .then(|| Running {
                header: band(&header),
                footer: band(&footer),
            })
        };
        Self {
            size: list(entries, "page-size"),
            margins: list(entries, "page-margins"),
            distances: list(entries, "page-distances"),
            start: entries
                .get("page-number-start")
                .and_then(|v| v.parse().ok()),
            numbering: entries
                .get("page-number-format")
                .map(|v| Number::from_html(Some(v))),
            columns: Columns::read(entries),
            main: Running {
                header: band("page-header"),
                footer: band("page-footer"),
            },
            first: variant("first"),
            even: variant("even"),
        }
        .normalize()
    }
    pub fn is_empty(&self) -> bool {
        self.size.is_none()
            && self.margins.is_none()
            && self.start.is_none()
            && self.numbering.is_none()
            && self.columns.is_none()
            && self.main.empty()
            && self.first.is_none()
            && self.even.is_none()
    }

    pub fn metadata(self) -> Vec<(&'static str, String)> {
        let mut out = Vec::new();
        let values = |ns: &[i32]| ns.iter().copied().map(points).collect::<Vec<_>>().join(" ");
        if let Some(size) = self.size {
            out.push(("page-size", values(&size)));
        }
        if let Some(c) = self.columns {
            c.metadata(&mut out);
        }
        if let Some(start) = self.start {
            out.push(("page-number-start", start.to_string()));
        }
        if let Some(numbering) = self.numbering {
            out.push(("page-number-format", numbering.html().to_owned()));
        }
        if let Some(m) = self.margins {
            out.push(("page-margins", values(&m)));
        }
        if let Some(d) = self.distances
            && (!self.main.empty() || self.first.is_some() || self.even.is_some())
        {
            out.push(("page-distances", values(&d)));
        }
        if self.first.as_ref().is_some_and(Running::empty) {
            out.push(("page-different-first", "true".into()));
        }
        if self.even.as_ref().is_some_and(Running::empty) {
            out.push(("page-different-even", "true".into()));
        }
        let mut push = |key: &'static str, a: &'static str, band: Band| {
            if !band.text.trim().is_empty() {
                out.push((key, band.text));
                if let Some(align) = band.align.value() {
                    out.push((a, align.to_owned()));
                }
            }
        };
        push("page-header", "page-header-align", self.main.header);
        push("page-footer", "page-footer-align", self.main.footer);
        if let Some(v) = self.first {
            push("page-header-first", "page-header-first-align", v.header);
            push("page-footer-first", "page-footer-first-align", v.footer);
        }
        if let Some(v) = self.even {
            push("page-header-even", "page-header-even-align", v.header);
            push("page-footer-even", "page-footer-even-align", v.footer);
        }
        out
    }
}

/// Each boundary carries the settings of the section that follows. Only
/// typed layout properties are retained. Nothing is copied as raw markup.
pub const MAX_SECTIONS: usize = 256;
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub enum Break {
    #[default]
    Next,
    Continuous,
    Even,
    Odd,
    Column,
}

impl Break {
    pub fn parse(value: &str) -> Option<Self> {
        Some(match value {
            "nextPage" => Self::Next,
            "continuous" => Self::Continuous,
            "evenPage" => Self::Even,
            "oddPage" => Self::Odd,
            "nextColumn" => Self::Column,
            _ => return None,
        })
    }
    pub fn word(self) -> &'static str {
        match self {
            Self::Next => "nextPage",
            Self::Continuous => "continuous",
            Self::Even => "evenPage",
            Self::Odd => "oddPage",
            Self::Column => "nextColumn",
        }
    }
}

#[derive(Debug, PartialEq)]
pub struct Section {
    pub start: Break,
    pub page: Page,
}

impl Section {
    pub fn html(&self) -> String {
        let mut out = if matches!(self.start, Break::Continuous | Break::Column) {
            String::from(r#"<div class="section-break""#)
        } else {
            String::from(r#"<div class="page-break" style="page-break-after: always;""#)
        };
        write!(out, r#" data-page-section="{}""#, self.start.word()).unwrap();
        for (key, value) in self.page.clone().metadata() {
            write!(out, r#" data-{key}="{}""#, crate::xml::escape(value)).unwrap();
        }
        out.push_str("></div>");
        out
    }
}
