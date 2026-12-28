//! Assets have generated package paths. Document links never become ZIP names.
mod svg;
use crate::{Format, invalid};
use base64::{Engine, engine::general_purpose::STANDARD};
use image::{ImageFormat, ImageReader};
use std::io::{Cursor, Result};

pub const MAX_IMAGE: usize = 32 * 1024 * 1024;
pub const MAX_ASSETS: usize = 96 * 1024 * 1024;

pub struct Asset {
    pub name: String,
    pub mime: &'static str,
    pub data: Vec<u8>,
    pub width: u32,
    pub height: u32,
}

fn kind(fmt: ImageFormat) -> Result<(&'static str, &'static str)> {
    match fmt {
        ImageFormat::Png => Ok(("png", "image/png")),
        ImageFormat::Jpeg => Ok(("jpg", "image/jpeg")),
        ImageFormat::Gif => Ok(("gif", "image/gif")),
        ImageFormat::WebP => Ok(("webp", "image/webp")),
        ImageFormat::Bmp => Ok(("bmp", "image/bmp")),
        ImageFormat::Ico => Ok(("ico", "image/x-icon")),
        _ => Err(invalid("Unsupported image format")),
    }
}

fn dimensions(bytes: &[u8], format: ImageFormat) -> Result<(u32, u32)> {
    let size = ImageReader::with_format(Cursor::new(bytes), format)
        .into_dimensions()
        .map_err(|_| invalid("Invalid image header"))?;
    let (width, height) = size;
    if width == 0 || height == 0 || u64::from(width) * u64::from(height) > 40_000_000 {
        return Err(invalid("Invalid or oversized image dimensions"));
    }
    Ok(size)
}

/// Make a portable sidecar for graphics unsupported by a standard TeX
/// engine, retaining the linked original. The host supplies the SVG backend.
pub fn png_preview(
    bytes: &[u8],
    rasterize: impl FnOnce(&[u8], u32, u32) -> Result<Vec<u8>>,
) -> Result<Vec<u8>> {
    if bytes.len() > MAX_IMAGE {
        return Err(invalid("Image exceeds the export limit"));
    }
    let data = if let Ok(format) = image::guess_format(bytes) {
        kind(format)?;
        dimensions(bytes, format)?;
        encode_png(bytes, format)?
    } else {
        let (w, h) = svg::dimensions(bytes)?;
        rasterize(bytes, w, h)?
    };
    if image_extension(&data)? != "png" {
        return Err(invalid("Expected PNG preview"));
    }
    Ok(data)
}

fn encode_png(bytes: &[u8], format: ImageFormat) -> Result<Vec<u8>> {
    let img = image::load_from_memory_with_format(bytes, format)
        .map_err(|_| invalid("Invalid raster image"))?;
    let mut data = Vec::new();
    img.write_to(&mut Cursor::new(&mut data), ImageFormat::Png)
        .map_err(|_| invalid("Cannot encode PNG"))?;
    if data.len() > MAX_IMAGE {
        return Err(invalid("Converted image is too large"));
    }
    Ok(data)
}

pub fn data_url(bytes: &[u8]) -> Result<String> {
    Ok(data_and_dimensions(bytes)?.0)
}
pub(crate) fn data_and_dimensions(bytes: &[u8]) -> Result<(String, (u32, u32))> {
    if bytes.len() > MAX_IMAGE {
        return Err(invalid("Embedded image exceeds the import limit"));
    }
    let (mime, size) = if let Ok(fmt) = image::guess_format(bytes) {
        let (_, mime) = kind(fmt)?;
        (mime, dimensions(bytes, fmt)?)
    } else {
        (svg::MIME, svg::dimensions(bytes)?)
    };
    Ok((
        format!("data:{mime};base64,{}", STANDARD.encode(bytes)),
        size,
    ))
}

pub fn decode_url(src: &str) -> Result<Vec<u8>> {
    let (pre, body) = src
        .split_once(',')
        .ok_or_else(|| invalid("Malformed data URL"))?;
    let pre = pre.to_ascii_lowercase();
    let bytes = if pre.starts_with("data:image/")
        && pre.ends_with(";base64")
        && body.len() <= MAX_IMAGE * 4 / 3 + 4
    {
        STANDARD
            .decode(body)
            .map_err(|_| invalid("Invalid base64 image"))?
    } else if pre.split(';').next() == Some("data:image/svg+xml") && body.len() <= 12 * 1024 * 1024
    {
        percent_encoding::percent_decode_str(body).collect()
    } else {
        return Err(invalid("Expected an image data URL"));
    };
    if bytes.len() > MAX_IMAGE {
        return Err(invalid("Image exceeds the export limit"));
    }
    Ok(bytes)
}

impl Asset {
    pub fn from_bytes(mut data: Vec<u8>, index: usize, target: Format) -> Result<Self> {
        if data.len() > MAX_IMAGE {
            return Err(invalid("Image exceeds the export limit"));
        }
        let Ok(mut format) = image::guess_format(&data) else {
            let (width, height) = svg::dimensions(&data)?;
            return Ok(Self {
                name: format!("image{}.svg", index + 1),
                mime: svg::MIME,
                data,
                width,
                height,
            });
        };
        kind(format)?;
        let (width, height) = dimensions(&data, format)?;
        // Keep compressed JPEG/PNG bytes and animated GIFs intact whenever
        // the target supports them. Convert other local raster formats to PNG.
        if !matches!(format, ImageFormat::Jpeg | ImageFormat::Png)
            && !(format == ImageFormat::Gif && target != Format::Rtf)
        {
            data = encode_png(&data, format)?;
            format = ImageFormat::Png;
        }
        let (ext, mime) = kind(format)?;
        Ok(Self {
            name: format!("image{}.{ext}", index + 1),
            mime,
            data,
            width,
            height,
        })
    }
}
pub fn decode_path(src: &str) -> Result<String> {
    let decoded = percent_encoding::percent_decode_str(src)
        .decode_utf8()
        .map_err(|_| invalid("Invalid UTF-8 in image path"))?;
    if decoded.is_empty() || decoded.chars().any(char::is_control) {
        return Err(invalid("Invalid local image path"));
    }
    Ok(decoded.into_owned())
}
pub fn image_extension(bytes: &[u8]) -> Result<&'static str> {
    if bytes.len() > MAX_IMAGE {
        return Err(invalid("Image exceeds the export limit"));
    }
    let Ok(fmt) = image::guess_format(bytes) else {
        svg::dimensions(bytes)?;
        return Ok("svg");
    };
    let (ext, _) = kind(fmt)?;
    dimensions(bytes, fmt)?;
    Ok(ext)
}
