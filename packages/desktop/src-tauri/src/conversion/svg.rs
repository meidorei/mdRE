//! RTF takes raster pictures. Direct2D's in-memory SVG reader and the Windows
//! software device avoid launching a converter or opening a browser window.
use std::io::{self, Cursor};
use windows::{
    Win32::{
        Foundation::HMODULE,
        Graphics::{
            Direct2D::{
                Common::{
                    D2D_SIZE_F, D2D_SIZE_U, D2D1_ALPHA_MODE_PREMULTIPLIED, D2D1_PIXEL_FORMAT,
                },
                D2D1_BITMAP_OPTIONS_CANNOT_DRAW, D2D1_BITMAP_OPTIONS_CPU_READ,
                D2D1_BITMAP_OPTIONS_TARGET, D2D1_BITMAP_PROPERTIES1,
                D2D1_DEVICE_CONTEXT_OPTIONS_NONE, D2D1_MAP_OPTIONS_READ, D2D1CreateDevice,
                ID2D1Bitmap1, ID2D1DeviceContext5,
            },
            Direct3D::D3D_DRIVER_TYPE_WARP,
            Direct3D11::{D3D11_CREATE_DEVICE_BGRA_SUPPORT, D3D11_SDK_VERSION, D3D11CreateDevice},
            Dxgi::{Common::DXGI_FORMAT_B8G8R8A8_UNORM, IDXGIDevice},
        },
        UI::Shell::SHCreateMemStream,
    },
    core::Interface,
};

fn context() -> windows::core::Result<ID2D1DeviceContext5> {
    let mut d3d = None;
    // SAFETY: no external adapter or driver module. All out-pointers refer
    // to initialized options and the returned COM objects are reference counted.
    unsafe {
        D3D11CreateDevice(
            None,
            D3D_DRIVER_TYPE_WARP,
            HMODULE::default(),
            D3D11_CREATE_DEVICE_BGRA_SUPPORT,
            None,
            D3D11_SDK_VERSION,
            Some(&mut d3d),
            None,
            None,
        )?;
        let device: IDXGIDevice = d3d.ok_or_else(windows::core::Error::empty)?.cast()?;
        D2D1CreateDevice(&device, None)?
            .CreateDeviceContext(D2D1_DEVICE_CONTEXT_OPTIONS_NONE)?
            .cast()
    }
}

fn draw(
    ctx: &ID2D1DeviceContext5,
    data: &[u8],
    width: u32,
    height: u32,
) -> windows::core::Result<ID2D1Bitmap1> {
    let size = D2D_SIZE_U { width, height };
    let props = |options| D2D1_BITMAP_PROPERTIES1 {
        pixelFormat: D2D1_PIXEL_FORMAT {
            format: DXGI_FORMAT_B8G8R8A8_UNORM,
            alphaMode: D2D1_ALPHA_MODE_PREMULTIPLIED,
        },
        dpiX: 96.,
        dpiY: 96.,
        bitmapOptions: options,
        ..Default::default()
    };
    // SAFETY: the converter has validated the static SVG, dimensions and
    // byte limit. The memory stream, bitmaps and context live through EndDraw.
    unsafe {
        let stream = SHCreateMemStream(Some(data)).ok_or_else(windows::core::Error::empty)?;
        let svg = ctx.CreateSvgDocument(
            &stream,
            D2D_SIZE_F {
                width: width as f32,
                height: height as f32,
            },
        )?;
        let target = ctx.CreateBitmap(size, None, 0, &props(D2D1_BITMAP_OPTIONS_TARGET))?;
        let copy = ctx.CreateBitmap(
            size,
            None,
            0,
            &props(D2D1_BITMAP_OPTIONS_CANNOT_DRAW | D2D1_BITMAP_OPTIONS_CPU_READ),
        )?;
        ctx.SetTarget(&target);
        ctx.BeginDraw();
        ctx.Clear(None);
        ctx.DrawSvgDocument(&svg);
        let result = ctx.EndDraw(None, None);
        ctx.SetTarget(None);
        result?;
        copy.CopyFromBitmap(None, &target, None)?;
        Ok(copy)
    }
}

#[derive(Default)]
pub(super) struct Rasterizer(Option<ID2D1DeviceContext5>);

impl Rasterizer {
    pub(super) fn png(&mut self, data: &[u8], width: u32, height: u32) -> io::Result<Vec<u8>> {
        if width == 0
            || height == 0
            || width > 16384
            || height > 16384
            || u64::from(width) * u64::from(height) > 16_000_000
        {
            return Err(io::Error::other("SVG is too large to rasterize"));
        }
        if self.0.is_none() {
            self.0 = Some(context().map_err(io::Error::other)?);
        }
        let bitmap =
            draw(self.0.as_ref().unwrap(), data, width, height).map_err(io::Error::other)?;
        let mut rgba = image::RgbaImage::new(width, height);
        // SAFETY: Map exposes a read-only BGRA8 bitmap of exactly the size
        // requested above. Respect its stride, copy only pixel bytes and end
        // every mapping before dropping the bitmap or encoding the PNG.
        unsafe {
            let mapped = bitmap
                .Map(D2D1_MAP_OPTIONS_READ)
                .map_err(io::Error::other)?;
            if mapped.bits.is_null() || mapped.pitch < width * 4 {
                bitmap.Unmap().map_err(io::Error::other)?;
                return Err(io::Error::other("Invalid Direct2D pixel buffer"));
            }
            for (y, line) in rgba.rows_mut().enumerate() {
                let row = std::slice::from_raw_parts(
                    mapped.bits.add(y * mapped.pitch as usize),
                    width as usize * 4,
                );
                for (pixel, p) in line.zip(row.as_chunks::<4>().0) {
                    // Direct2D premultiplies each channel by alpha. PNG does not.
                    let a = u32::from(p[3]);
                    let straight = |v: u8| ((u32::from(v) * 255 + a / 2) / a.max(1)).min(255) as u8;
                    *pixel = image::Rgba([straight(p[2]), straight(p[1]), straight(p[0]), p[3]]);
                }
            }
            bitmap.Unmap().map_err(io::Error::other)?;
        }
        let mut bytes = Cursor::new(Vec::new());
        rgba.write_to(&mut bytes, image::ImageFormat::Png)
            .map_err(io::Error::other)?;
        Ok(bytes.into_inner())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn software_rasterizer_preserves_size_color_and_transparency() {
        let svg=br##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 20"><rect width="16" height="20" fill="#2e7d32"/></svg>"##;
        let mut r = Rasterizer::default();
        for (w, h) in [(32, 20), (64, 40)] {
            let bytes = r.png(svg, w, h).unwrap();
            let pixels = image::load_from_memory(&bytes).unwrap().to_rgba8();
            assert_eq!(pixels.dimensions(), (w, h));
            assert_eq!(pixels.get_pixel(4, 4).0, [46, 125, 50, 255]);
            assert_eq!(pixels.get_pixel(w - 4, 4).0, [0, 0, 0, 0]);
        }
    }
}
