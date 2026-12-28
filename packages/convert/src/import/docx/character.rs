//! Read direct formatting first, then follow the character style and its
//! bases. Include the inherited formatting of a body paragraph so clearing
//! a direct setting restores that style in both views. Heading typography
//! is represented by the corresponding Markdown block.
use super::{Node, Styles, child, children, enabled, md, tag, theme::Theme, val};
use crate::model::{Change, Mark, Review, Typeface, typeface};

#[derive(Clone, Default, PartialEq, Eq)]
pub(super) struct Format {
    font: Typeface,
    bold: Option<bool>,
    italic: Option<bool>,
    bold_cs: Option<bool>,
    italic_cs: Option<bool>,
    strike: Option<bool>,
    underline: Option<bool>,
    highlight: Option<bool>,
    shaded: bool,
    diff: Option<Mark>,
    hidden: Option<bool>,
    vertical: Option<i8>,
    pub(super) code: bool,
    pub(super) math: bool,
    link: bool,
}

impl Format {
    pub(super) fn read(props: Node<'_, '_>, theme: &Theme) -> Self {
        let on = |k| child(props, k).map(|_| enabled(props, k));
        let strike = on("strike");
        let double = on("dstrike");
        let shading = child(props, "shd");
        let shade = shading
            .filter(|p| super::attr(*p, "val") != Some("nil"))
            .and_then(|p| theme.color(p, true));
        let color = child(props, "color").and_then(|p| theme.color(p, false));
        let light = val(props, "highlight");
        let mut result = Self {
            font: Typeface {
                fonts: theme.fonts(props),
                size: val(props, "sz").and_then(typeface::half_points),
                complex_size: val(props, "szCs").and_then(typeface::half_points),
                color,
                auto: color.is_none() && val(props, "color") == Some("auto"),
                highlight: light
                    .filter(|s| *s != "yellow")
                    .and_then(typeface::highlight),
                fill: None,
            },
            shaded: shading.is_some(),
            bold: on("b"),
            italic: on("i"),
            bold_cs: on("bCs"),
            italic_cs: on("iCs"),
            strike: strike
                .or(double)
                .map(|_| strike == Some(true) || double == Some(true)),
            underline: child(props, "u")
                .map(|_| !matches!(val(props, "u"), Some("none" | "0" | "false" | "off"))),
            hidden: on("vanish"),
            highlight: light.map(|v| v == "yellow"),
            vertical: val(props, "vertAlign").map(|v| match v {
                "superscript" => 1,
                "subscript" => -1,
                _ => 0,
            }),
            ..Self::default()
        };
        if let Some(fill) = shade {
            match Mark::shading(
                &fill.to_string(),
                result.underline == Some(true),
                result.strike == Some(true),
            ) {
                Some(Mark::Highlight) => {
                    result.highlight.get_or_insert(true);
                }
                None => result.font.fill = Some(fill),
                tag => result.diff = tag,
            }
        }
        result
    }

    fn inherit(&mut self, parent: &Self) {
        if !self.link && !self.math && !self.code && self.diff.is_none() {
            let light = self.font.highlight;
            let background = self.font.fill;
            self.font.inherit(&parent.font);
            if self.shaded {
                self.font.fill = background;
            }
            self.shaded |= parent.shaded;
            if self.highlight.is_some() {
                self.font.highlight = light;
            }
        }
        self.bold = self.bold.or(parent.bold);
        self.italic = self.italic.or(parent.italic);
        self.bold_cs = self.bold_cs.or(parent.bold_cs);
        self.italic_cs = self.italic_cs.or(parent.italic_cs);
        self.strike = self.strike.or(parent.strike);
        self.underline = self.underline.or(parent.underline);
        self.highlight = self.highlight.or(parent.highlight);
        self.diff = self.diff.or(parent.diff);
        self.hidden = self.hidden.or(parent.hidden);
        self.vertical = self.vertical.or(parent.vertical);
    }

    fn named(&mut self, name: &str) {
        match name {
            "Strong" | "strong" => {
                self.bold.get_or_insert(true);
            }
            "Emphasis" | "emphasis" => {
                self.italic.get_or_insert(true);
            }
            "VerbatimChar" | "Code" | "SourceCode" | "verbatimchar" | "code" | "sourcecode"
            | "sourcetext" => self.code = true,
            "MathSource" | "mathsource" => self.math = true,
            "MdreAddition" | "mdre addition" | "mdreaddition" => self.diff = Some(Mark::Addition),
            "MdreRemoval" | "mdre removal" | "mdreremoval" => self.diff = Some(Mark::Removal),
            "Hyperlink" | "hyperlink" | "超链接" | "followedhyperlink" | "已访问的超链接" => {
                self.link = true
            }
            _ => (),
        }
    }

    pub(super) fn resolve(styles: &Styles, r: Node<'_, '_>) -> Self {
        Self::properties(styles, r, child(r, "rPr"))
    }

    fn properties(styles: &Styles, r: Node<'_, '_>, props: Option<Node<'_, '_>>) -> Self {
        let mut result = props
            .map(|p| Self::read(p, &styles.theme))
            .unwrap_or_default();
        let mut base = props.and_then(|p| val(p, "rStyle"));
        for _ in 0..16 {
            let Some(id) = base else { break };
            let Some(s) = styles.get(id) else {
                result.named(id);
                break;
            };
            result.named(&s.name);
            result.named(id);
            result.inherit(&s.character);
            base = (!s.parent.is_empty()).then_some(s.parent.as_str());
        }
        if let Some(p) = r.ancestors().find(|n| tag(*n) == "p") {
            // pPr is the first child when present. Avoid scanning all runs
            // of a long unstyled paragraph once for every character.
            let id = children(p)
                .next()
                .filter(|n| tag(*n) == "pPr")
                .and_then(|n| val(n, "pStyle"))
                .unwrap_or_default();
            let mut base = styles.get(id);
            let inherit_body = base.is_some_and(|s| s.rich_body);
            for _ in 0..16 {
                let Some(s) = base else { break };
                if inherit_body {
                    result.inherit(&s.character);
                } else {
                    result.hidden = result.hidden.or(s.character.hidden);
                }
                if is_code(&s.name) {
                    result.code = true;
                }
                base = (!s.parent.is_empty())
                    .then(|| styles.get(&s.parent))
                    .flatten();
            }
            result.code |= is_code(id);
        }
        // Include document defaults only where a revision actually resets a
        // property. Otherwise every unstyled word would acquire a font span.
        if let Some(p) = props
            && let Some(other) = if p.parent_element().is_some_and(|n| tag(n) == "rPrChange") {
                child(r, "rPr")
            } else {
                child(p, "rPrChange").and_then(|n| child(n, "rPr"))
            }
        {
            result.reset_properties(other, styles);
        }
        // Word can leave iCs/bCs set when the user removes italics/bold
        // from Latin or CJK text. Those switches belong to complex scripts.
        if (result.bold_cs.is_some() || result.italic_cs.is_some())
            && (props.is_some_and(|p| enabled(p, "cs") || enabled(p, "rtl"))
                || children(r)
                    .filter(|n| matches!(tag(*n), "t" | "delText"))
                    .filter_map(|n| n.text())
                    .any(|t| t.chars().any(complex_script)))
        {
            result.bold = result.bold_cs.or(result.bold);
            result.italic = result.italic_cs.or(result.italic);
        }
        result
    }

    fn reset_properties(&mut self, other: Node<'_, '_>, styles: &Styles) {
        let defaults = &styles.defaults.font;
        let used = styles.theme.fonts(other);
        for ((slot, declared), default) in self.font.fonts.iter_mut().zip(used).zip(&defaults.fonts)
        {
            if slot.is_none() && declared.is_some() {
                slot.clone_from(default);
            }
        }
        if child(other, "sz").is_some() {
            self.font.size = self.font.size.or(defaults.size);
        }
        if child(other, "szCs").is_some() {
            self.font.complex_size = self.font.complex_size.or(defaults.complex_size);
        }
        if child(other, "color").is_some() && self.font.color.is_none() && !self.font.auto {
            self.font.color = defaults.color;
            self.font.auto = defaults.auto;
        }
        if child(other, "shd").is_some() && !self.shaded {
            self.font.fill = defaults.fill;
        }
    }

    fn marks(&self) -> Box<[Mark]> {
        [
            (self.bold == Some(true), Mark::Strong),
            (self.italic == Some(true), Mark::Emphasis),
            (self.strike == Some(true), Mark::Strike),
            (self.underline == Some(true) && !self.link, Mark::Underline),
            (self.highlight == Some(true), Mark::Highlight),
            (self.vertical == Some(1), Mark::Superscript),
            (self.vertical == Some(-1), Mark::Subscript),
        ]
        .into_iter()
        .filter_map(|(enabled, mark)| enabled.then_some(mark))
        .collect()
    }

    pub(super) fn tracked(&self, styles: &Styles, r: Node<'_, '_>) -> Option<Review> {
        let delta = child(child(r, "rPr")?, "rPrChange")?;
        let old = Self::properties(styles, r, Some(child(delta, "rPr")?));
        let before = old.marks();
        if old.hidden() || (before == self.marks() && self.font == old.font) {
            return None;
        }
        Some(super::change(
            delta,
            Change::Format(before, Box::new(old.font)),
        ))
    }

    pub(super) fn hidden(&self) -> bool {
        self.hidden == Some(true)
    }

    pub(super) fn format(&self, mut out: String) -> String {
        if self.bold == Some(true) {
            out = md::wrap(&out, "**", "**");
        }
        if self.italic == Some(true) {
            out = md::wrap(&out, "*", "*");
        }
        if self.strike == Some(true) && self.diff != Some(Mark::Removal) {
            out = md::wrap(&out, "~~", "~~");
        }
        if self.underline == Some(true) && !self.link && self.diff != Some(Mark::Addition) {
            out = md::wrap(&out, "<u>", "</u>");
        }
        if !out.starts_with("[^") {
            match self.vertical {
                Some(1) => out = md::wrap(&out, "<sup>", "</sup>"),
                Some(-1) => out = md::wrap(&out, "<sub>", "</sub>"),
                _ => (),
            }
        }
        if let Some(diff) = self.diff {
            let (open, close) = diff.html();
            out = format!("{open}{out}{close}");
        }
        if self.highlight == Some(true) {
            out = md::wrap(&out, "<mark>", "</mark>");
        }
        self.font.wrap(out)
    }
}

pub(super) fn is_code(name: &str) -> bool {
    matches!(
        name,
        "SourceCode" | "PreformattedText" | "Code" | "sourcecode" | "code" | "preformattedtext"
    )
}

pub(super) fn plain(r: Node<'_, '_>, review: bool) -> bool {
    if review && child(r, "rPr").is_some_and(|p| child(p, "rPrChange").is_some()) {
        return false;
    }
    children(r).all(|n| matches!(tag(n), "rPr" | "t") || (review && tag(n) == "delText"))
}

fn complex_script(c: char) -> bool {
    matches!(c, '\u{0590}'..='\u{0fff}' | '\u{1000}'..='\u{109f}' |
        '\u{1780}'..='\u{17ff}' | '\u{fb1d}'..='\u{fdff}' | '\u{fe70}'..='\u{fefc}')
}

pub(super) fn append(out: &mut String, r: Node<'_, '_>) {
    for t in children(r).filter(|n| matches!(tag(*n), "t" | "delText")) {
        out.push_str(t.text().unwrap_or_default());
    }
}

/// Word flattens overlapping emphasis to independent runs. Hold a
/// bold-italic fragment until we know which surrounding span owns it.
/// This also keeps a change in code, underline or language from producing
/// e.g. five consecutive stars between the fragment and the next word.
#[derive(Default)]
pub(super) struct Emphasis {
    outer: Option<&'static str>,
    body: String,
    both: String,
}

impl Emphasis {
    pub(super) fn push(&mut self, out: &mut String, mut style: Format, text: String) {
        // Explicit HTML annotations have their own inline scope. Keep
        // their markers outside the Markdown emphasis they contain.
        if !style.font.is_empty()
            || style.highlight == Some(true)
            || style.diff.is_some()
            || style.underline == Some(true) && !style.link
            || matches!(style.vertical, Some(-1 | 1))
        {
            self.flush(out);
            out.push_str(&style.format(text));
            return;
        }
        let bold = style.bold.take() == Some(true);
        let italic = style.italic.take() == Some(true);
        let body = style.format(text);
        let next = match (bold, italic) {
            (true, true) => {
                self.both.push_str(&body);
                return;
            }
            (true, false) => Some("**"),
            (false, true) => Some("*"),
            _ => None,
        };
        if next != self.outer && self.outer.is_some() {
            self.flush(out);
        }
        self.outer = next;
        self.nested();
        if next.is_some() {
            self.body.push_str(&body);
        } else {
            out.push_str(&self.body);
            self.body.clear();
            out.push_str(&body);
        }
    }

    fn nested(&mut self) {
        if self.both.is_empty() {
            return;
        }
        let marker = match self.outer {
            Some("**") => "*",
            Some(_) => "**",
            None => "***",
        };
        self.body.push_str(&md::wrap(&self.both, marker, marker));
        self.both.clear();
    }

    pub(super) fn flush(&mut self, out: &mut String) {
        self.nested();
        if let Some(marker) = self.outer.take() {
            out.push_str(&md::wrap(&self.body, marker, marker));
        } else {
            out.push_str(&self.body);
        }
        self.body.clear();
    }
}
