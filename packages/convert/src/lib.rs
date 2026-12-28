//! Native document conversion. The host supplies a flushed snapshot, resolves
//! local resources and commits the finished file. No command execution or I/O
//! against document-provided paths happens in the conversion library.
#![forbid(unsafe_code)]

mod docx;
mod epub;
mod html;
mod import;
mod markdown;
mod math;
mod media;
mod model;
mod odt;
mod package;
mod rst_grid;
mod rtf;
mod text;
mod xml;

pub use import::{MAX_INPUT, import, import_with_review};
pub use markdown::Options;
pub use media::{MAX_ASSETS, MAX_IMAGE, decode_path, decode_url, image_extension, png_preview};
use model::Document;
use std::io::{self, Result};

fn invalid(message: impl Into<String>) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, message.into())
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Format {
    Docx,
    Odt,
    Rtf,
    Epub,
    Latex,
    Rst,
    Org,
    MediaWiki,
    Textile,
}

impl Format {
    pub fn from_target(target: &str) -> Option<Self> {
        match target {
            "docx" => Some(Self::Docx),
            "odt" => Some(Self::Odt),
            "rtf" => Some(Self::Rtf),
            "epub" | "epub3" => Some(Self::Epub),
            "latex" => Some(Self::Latex),
            "rst" => Some(Self::Rst),
            "org" => Some(Self::Org),
            "mediawiki" => Some(Self::MediaWiki),
            "textile" => Some(Self::Textile),
            _ => None,
        }
    }
    pub fn linked(self) -> bool {
        matches!(
            self,
            Self::Latex | Self::Rst | Self::Org | Self::MediaWiki | Self::Textile
        )
    }
}

pub struct Export {
    format: Format,
    document: Document,
    title: String,
    language: String,
}

impl Export {
    pub fn prepare(format: Format, markdown: &str, title: &str, language: &str) -> Option<Self> {
        Self::new(format, markdown, title, language, Options::default()).ok()
    }

    pub fn new(
        format: Format,
        markdown: &str,
        title: &str,
        language: &str,
        options: Options,
    ) -> Result<Self> {
        let document = markdown::parse(markdown, options)?;
        let language = document
            .metadata
            .get("lang")
            .map_or(language, String::as_str);
        let title = document.metadata.get("title").map_or(title, String::as_str);
        if language.is_empty()
            || language.len() > 64
            || !language
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || c == b'-')
            || title.len() > 8192
            || !xml::valid(title)
            || (format == Format::Epub && title.trim().is_empty())
        {
            return Err(invalid("Invalid document title or language"));
        }
        if format == Format::Docx {
            docx::validate(&document)?;
        }
        Ok(Self {
            format,
            title: title.to_owned(),
            language: language.to_owned(),
            document,
        })
    }

    pub fn image_sources(&self) -> &[String] {
        &self.document.images
    }

    /// The host may choose new relative names for resources copied next to
    /// a text export. Embedded formats never use these names as archive paths.
    pub fn set_image_link(&mut self, index: usize, link: String) -> Result<()> {
        if !self.format.linked() || link.chars().any(char::is_control) {
            return Err(invalid("Invalid image link"));
        }
        *self
            .document
            .images
            .get_mut(index)
            .ok_or_else(|| invalid("Invalid image number"))? = link;
        Ok(())
    }

    pub fn render(&self) -> Result<Vec<u8>> {
        self.render_with(|_| Err(invalid("Image data not supplied by the host")))
    }

    pub fn render_with(&self, load: impl FnMut(&str) -> Result<Vec<u8>>) -> Result<Vec<u8>> {
        self.render_with_rasterizer(load, |_, _, _| {
            Err(invalid("An SVG renderer is required for RTF"))
        })
    }

    /// RTF supports compressed PNG and JPEG pictures. Only pass a bounded,
    /// validated static SVG to the host-provided bitmap renderer.
    pub fn render_with_rasterizer(
        &self,
        mut load: impl FnMut(&str) -> Result<Vec<u8>>,
        mut rasterize: impl FnMut(&[u8], u32, u32) -> Result<Vec<u8>>,
    ) -> Result<Vec<u8>> {
        if self.format.linked() {
            return Ok(text::write(self.format, &self.document)?.into_bytes());
        }
        let mut assets = Vec::new();
        let mut total = 0;
        for (i, src) in self.document.images.iter().enumerate() {
            let data = if src.starts_with("data:") {
                decode_url(src)?
            } else {
                load(src)?
            };
            let mut asset = media::Asset::from_bytes(data, i, self.format)?;
            if self.format == Format::Rtf && asset.mime == "image/svg+xml" {
                let png = rasterize(&asset.data, asset.width, asset.height)?;
                asset = media::Asset::from_bytes(png, i, self.format)?;
                if asset.mime != "image/png" {
                    return Err(invalid("Expected a rasterized SVG picture"));
                }
            }
            total += asset.data.len();
            if total > MAX_ASSETS {
                return Err(invalid("Embedded images exceed the conversion limit"));
            }
            assets.push(asset);
        }
        let doc = &self.document;
        match self.format {
            Format::Docx => docx::write(doc, &self.language, &assets),
            Format::Epub => epub::write(doc, &self.title, &self.language, &assets),
            Format::Odt => odt::write(doc, &self.title, &self.language, &assets),
            Format::Rtf => rtf::write(doc, &assets),
            _ => unreachable!(),
        }
    }
}

#[cfg(test)]
mod tests;
