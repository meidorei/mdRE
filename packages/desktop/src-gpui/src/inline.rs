//! Text runs used only for painting. All highlighting offsets are byte
//! boundaries in the displayed string, never offsets into the source.
use gpui::{
    FontStyle, FontWeight, HighlightStyle, SharedString, StrikethroughStyle, StyledText, px, rgb,
};
use muya_text::{InlineScan, inline_runs};
use pulldown_cmark::{Event, Options, Parser, Tag, TagEnd};
use std::ops::Range;

#[derive(Default)]
pub struct Rich {
    pub text: SharedString,
    styles: Vec<(Range<usize>, HighlightStyle)>,
    code: Vec<(Range<usize>, SharedString)>,
    pub anchors: Vec<(Range<usize>, String)>,
}

impl Rich {
    fn literal(input: &str) -> Self {
        Self {
            text: input.to_owned().into(),
            ..Self::default()
        }
    }

    pub fn new(input: &str) -> Self {
        // Muya only needs to answer whether this run is literal. Never use
        // these UTF-16 offsets as byte indices into a Rust string.
        let units: Vec<_> = input.encode_utf16().collect();
        if inline_runs(&units, &mut Vec::new()) == InlineScan::Literal {
            return Self::literal(input);
        }

        // Use the same CommonMark reader as mdre-convert, just for the
        // inline forms of this block. Do not reinterpret a list item, title
        // or cell as a new block when its text happens to start with markup.
        let mut result = Self::default();
        let mut output = String::with_capacity(input.len());
        let mut style = HighlightStyle::default();
        let mut stack = Vec::new();
        let mut anchor = None;
        let mut paragraphs = 0;
        for event in Parser::new_ext(input, Options::ENABLE_STRIKETHROUGH) {
            let start = output.len();
            let mut run = style;
            match event {
                Event::Start(Tag::Paragraph) if paragraphs == 0 => {
                    paragraphs += 1;
                    continue;
                }
                Event::End(TagEnd::Paragraph) => continue,
                Event::Start(tag) => {
                    stack.push(style);
                    match tag {
                        Tag::Strong => style.font_weight = Some(FontWeight::BOLD),
                        Tag::Emphasis => style.font_style = Some(FontStyle::Italic),
                        Tag::Strikethrough => {
                            style.strikethrough = Some(StrikethroughStyle {
                                thickness: px(1.),
                                color: None,
                            })
                        }
                        Tag::Link { dest_url, .. } => {
                            style.color = Some(rgb(0x21b56f).into());
                            if let Some(fragment) = dest_url.strip_prefix('#') {
                                anchor = Some((start, fragment.to_owned()));
                            }
                        }
                        _ => return Self::literal(input),
                    }
                    continue;
                }
                Event::End(tag) => {
                    if tag == TagEnd::Link
                        && let Some((from, target)) = anchor.take()
                        && from < start
                    {
                        result.anchors.push((from..start, target));
                    }
                    style = stack.pop().unwrap_or_default();
                    continue;
                }
                Event::Text(text) | Event::InlineHtml(text) => output.push_str(&text),
                Event::SoftBreak | Event::HardBreak => output.push('\n'),
                Event::Code(code) => {
                    output.push_str(&code);
                    run.background_color = Some(rgb(0xf7f7f7).into());
                    result
                        .code
                        .push((start..output.len(), "DejaVu Sans Mono".into()));
                }
                _ => return Self::literal(input),
            }
            if output.len() != start && run != HighlightStyle::default() {
                result.styles.push((start..output.len(), run));
            }
        }
        if output.is_empty() {
            return Self::literal(input);
        }
        result.text = output.into();
        result
    }

    pub fn styled(&self) -> StyledText {
        StyledText::new(self.text.clone())
            .with_highlights(self.styles.clone())
            .with_font_family_overrides(self.code.clone())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn utf8_styles_do_not_split_emoji_or_hanzi() {
        let rich = Rich::new("🚢 **白色的光**，`A12` 和 *A18*。");
        assert_eq!(&*rich.text, "🚢 白色的光，A12 和 A18。");
        let ranges: Vec<_> = rich
            .styles
            .iter()
            .map(|(i, _)| &rich.text[i.clone()])
            .collect();
        assert_eq!(ranges, ["白色的光", "A12", "A18"]);
        assert_eq!(&rich.text[rich.code[0].0.clone()], "A12");
    }

    #[test]
    fn literal_markers_and_incomplete_links_stay_visible() {
        for value in [
            "* incomplete",
            "2 * 3 * 4",
            "`missing",
            "[题目](abc",
            "两个 **",
        ] {
            assert_eq!(&*Rich::new(value).text, value);
        }
    }
}
