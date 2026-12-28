//! Format-independent document model. The host resolves image paths only
//! after a destination has been confirmed.
use std::collections::BTreeMap;

pub mod anchor;
pub mod group;
pub use group::Group;
mod notes;
pub mod page;
mod paragraph;
mod picture;
mod textbox;
pub use textbox::TextBox;
pub mod typeface;
pub use paragraph::{Layout, Paragraph, points, twips};
pub use typeface::Typeface;
mod review;
pub use picture::{Length, Picture, Size, Wrap};
pub use review::{Change, CommentIds, Review};
pub type Line = Vec<Run>;

#[derive(Clone, Copy, Debug, Eq, PartialEq, Hash)]
pub enum Mark {
    Strong,
    Emphasis,
    Strike,
    Superscript,
    Subscript,
    Underline,
    Highlight,
    Addition,
    Removal,
}

impl Mark {
    pub fn shading(fill: &str, underline: bool, strike: bool) -> Option<Self> {
        // Word may translate ODF highlights or RTF highlights to run shading.
        // Background alone doesn't imply an insertion or a deletion.
        let fill = fill.strip_prefix('#').unwrap_or(fill);
        if underline && fill.eq_ignore_ascii_case("D9F7DF") {
            Some(Self::Addition)
        } else if strike && fill.eq_ignore_ascii_case("FFE1E4") {
            Some(Self::Removal)
        } else if fill.eq_ignore_ascii_case("FFFF00") {
            Some(Self::Highlight)
        } else {
            None
        }
    }

    // Inline diffs are visual annotations. They are independent of edit
    // history and accepting a tracked change must never remove this text.
    pub fn html(self) -> (&'static str, &'static str) {
        match self {
            Self::Strong => ("<strong>", "</strong>"),
            Self::Emphasis => ("<em>", "</em>"),
            Self::Strike => ("<del>", "</del>"),
            Self::Underline => ("<u>", "</u>"),
            Self::Superscript => ("<sup>", "</sup>"),
            Self::Subscript => ("<sub>", "</sub>"),
            Self::Highlight => ("<mark>", "</mark>"),
            Self::Addition => (r#"<ins class="idiff addition">"#, "</ins>"),
            Self::Removal => (r#"<del class="idiff deletion">"#, "</del>"),
        }
    }
}

#[derive(Debug, PartialEq)]
pub enum Run {
    Text(String),
    Span(Mark, Line),
    Styled(Box<Typeface>, Line),
    TextBox(Box<TextBox>, Line),
    Group(Box<Group>, Line),
    Review(Review, Line),
    Code(String),
    Link {
        label: Line,
        href: String,
        title: String,
    },
    Image {
        info: Picture,
        index: usize,
    },
    Math {
        tex: String,
        display: bool,
    },
    Note {
        id: String,
        primary: bool,
    },
    Break,
}

pub fn plain(runs: &[Run]) -> String {
    fn append(out: &mut String, runs: &[Run]) {
        for run in runs {
            match run {
                Run::Text(s) | Run::Code(s) | Run::Math { tex: s, .. } => out.push_str(s),
                Run::Link { label, .. }
                | Run::Span(_, label)
                | Run::Styled(_, label)
                | Run::Group(_, label)
                | Run::TextBox(_, label) => append(out, label),
                Run::Review(change, body)
                    if matches!(change.kind, Change::Insert | Change::Format(..)) =>
                {
                    append(out, body)
                }
                Run::Review(..) => {}
                Run::Image { info, .. } => out.push_str(&info.alt),
                Run::Break => out.push('\n'),
                Run::Note { id, .. } => {
                    out.push('[');
                    out.push_str(id);
                    out.push(']');
                }
            }
        }
    }
    let mut result = String::new();
    append(&mut result, runs);
    result
}

#[derive(Default, Debug, Clone, Copy, Eq, PartialEq)]
pub enum Alignment {
    #[default]
    Default,
    Left,
    Right,
    Center,
}

impl Alignment {
    pub fn value(self) -> Option<&'static str> {
        match self {
            Self::Default => None,
            Self::Left => Some("left"),
            Self::Right => Some("right"),
            Self::Center => Some("center"),
        }
    }
}

pub const ORG_SPANS: &str = "# mdRE table spans (row,column,height,width) ";
mod table;
pub use table::{Cell, MAX_CELLS, MAX_COLUMNS, RowMap, Table, TablePosition, row_change};

impl Alignment {
    pub fn parse(value: &str) -> Self {
        match value.trim().to_ascii_lowercase().as_str() {
            "left" | "start" => Self::Left,
            "right" | "end" => Self::Right,
            "center" | "centre" => Self::Center,
            _ => Self::Default,
        }
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Number {
    Decimal,
    Roman,
    RomanUpper,
    Alpha,
    AlphaUpper,
}

impl Number {
    pub fn from_word(value: &str) -> Self {
        match value {
            "lowerRoman" => Self::Roman,
            "upperRoman" => Self::RomanUpper,
            "lowerLetter" => Self::Alpha,
            "upperLetter" => Self::AlphaUpper,
            _ => Self::Decimal,
        }
    }

    pub fn from_html(kind: Option<&str>) -> Self {
        match kind {
            Some("a") => Self::Alpha,
            Some("A") => Self::AlphaUpper,
            Some("i") => Self::Roman,
            Some("I") => Self::RomanUpper,
            _ => Self::Decimal,
        }
    }

    pub fn html(self) -> &'static str {
        match self {
            Self::Decimal => "1",
            Self::Roman => "i",
            Self::RomanUpper => "I",
            Self::Alpha => "a",
            Self::AlphaUpper => "A",
        }
    }
    pub fn word(self) -> &'static str {
        match self {
            Self::Decimal => "decimal",
            Self::Roman => "lowerRoman",
            Self::RomanUpper => "upperRoman",
            Self::Alpha => "lowerLetter",
            Self::AlphaUpper => "upperLetter",
        }
    }
    pub fn format(self, n: u32) -> String {
        if n == 0 || self == Self::Decimal {
            return n.to_string();
        }
        let mut r = String::new();
        match self {
            Self::Alpha | Self::AlphaUpper => {
                let mut n = n;
                while n > 0 {
                    n -= 1;
                    r.insert(0, (b'a' + (n % 26) as u8) as char);
                    n /= 26;
                }
            }
            Self::Roman | Self::RomanUpper if n <= 3999 => {
                let mut n = n;
                for (value, letter) in [
                    (1000, "m"),
                    (900, "cm"),
                    (500, "d"),
                    (400, "cd"),
                    (100, "c"),
                    (90, "xc"),
                    (50, "l"),
                    (40, "xl"),
                    (10, "x"),
                    (9, "ix"),
                    (5, "v"),
                    (4, "iv"),
                    (1, "i"),
                ] {
                    while n >= value {
                        r.push_str(letter);
                        n -= value;
                    }
                }
            }
            _ => return n.to_string(),
        }
        if matches!(self, Self::RomanUpper | Self::AlphaUpper) {
            r.make_ascii_uppercase();
        }
        r
    }
}

#[derive(Debug, PartialEq)]
pub struct Item {
    pub checked: Option<bool>,
    pub blocks: Vec<Block>,
}

#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub enum Delimiter {
    #[default]
    Period,
    OneParen,
    TwoParens,
}

impl Delimiter {
    pub fn html_class(self) -> &'static str {
        match self {
            Self::OneParen => r#" class="one-paren""#,
            Self::TwoParens => r#" class="two-parens""#,
            Self::Period => "",
        }
    }

    pub fn parts(self) -> (&'static str, &'static str) {
        match self {
            Self::Period => ("", "."),
            Self::OneParen => ("", ")"),
            Self::TwoParens => ("(", ")"),
        }
    }

    pub fn from_parts(prefix: &str, suffix: &str) -> Self {
        match (prefix, suffix) {
            ("(", ")") => Self::TwoParens,
            (_, ")") => Self::OneParen,
            _ => Self::Period,
        }
    }

    pub fn wrap(self, label: &str) -> String {
        let (prefix, suffix) = self.parts();
        format!("{prefix}{label}{suffix}")
    }

    /// Uppercase initials need two spaces to be a list marker. Continue
    /// emitting the conventional additional space after single Roman digits.
    pub fn markdown(self, style: Number, n: u32) -> String {
        let marker = style.format(n);
        let mut result = self.wrap(&marker);
        if self == Self::Period
            && marker.len() == 1
            && matches!(
                style,
                Number::AlphaUpper | Number::Roman | Number::RomanUpper
            )
        {
            result.push(' ');
        }
        result
    }
}

#[derive(Debug, PartialEq)]
pub struct List {
    pub delimiter: Delimiter,
    pub start: Option<u32>,
    pub number: Number,
    pub loose: bool,
    pub items: Vec<Item>,
}

pub const PAGE_BREAK: &str = r#"<div class="page-break" style="page-break-after: always;"></div>"#;
#[derive(Debug, PartialEq)]
pub struct Definition {
    pub term: bool,
    pub body: Line,
}

#[derive(Debug, PartialEq)]
pub enum Block {
    Figure { body: Line, caption: Line },
    Definitions(Vec<Definition>),
    PageBreak,
    Section(Box<page::Section>),
    Heading(u8, Paragraph),
    Paragraph(Paragraph),
    Quote(Vec<Block>),
    Code { language: String, text: String },
    Table(Table),
    Rule,
    List(List),
}

#[derive(Debug, Default)]
pub struct Document {
    pub blocks: Vec<Block>,
    pub images: Vec<String>,
    note_ids: BTreeMap<String, usize>,
    pub notes: Vec<(String, Vec<Block>)>,
    pub metadata: BTreeMap<String, String>,
}

/// Allocate fragments once in reading order. Already-suffixed titles can
/// collide with generated duplicates, including across EPUB chapters.
#[derive(Default)]
pub struct HeadingIds(std::collections::HashMap<String, usize>);
impl HeadingIds {
    pub fn next(&mut self, text: &str) -> String {
        let base = slug(text);
        let mut n = self.0.get(&base).copied().unwrap_or(0);
        if n == 0 {
            self.0.insert(base.clone(), 1);
            return base;
        }
        loop {
            let key = format!("{base}-{n}");
            n += 1;
            if !self.0.contains_key(&key) {
                self.0.insert(base, n);
                self.0.insert(key.clone(), 1);
                return key;
            }
        }
    }
}

/// Heading fragments shared by the packaged formats. File-local identifiers
/// are generated, so a user-controlled title never becomes an XML name.
pub struct Anchors(std::collections::HashMap<String, usize>);

impl Anchors {
    pub fn new(doc: &Document) -> Self {
        let mut ids = std::collections::HashMap::new();
        let mut headings = HeadingIds::default();
        for (i, block) in doc.blocks.iter().enumerate() {
            if let Block::Heading(_, runs) = block {
                let id = headings.next(&plain(runs));
                ids.entry(id).or_insert(i);
            }
        }
        Self(ids)
    }

    pub fn resolve(&self, href: &str) -> Option<usize> {
        let fragment = href.strip_prefix('#')?;
        let key = percent_encoding::percent_decode_str(fragment)
            .decode_utf8()
            .ok()?;
        self.0.get(key.as_ref()).copied()
    }
}
pub fn slug(label: &str) -> String {
    label
        .to_lowercase()
        .chars()
        .filter_map(|ch| {
            if ch.is_whitespace() {
                Some('-')
            } else if ch.is_alphanumeric() || matches!(ch, '-' | '_') {
                Some(ch)
            } else {
                None
            }
        })
        .collect()
}
