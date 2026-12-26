use windows::{
    Win32::Graphics::DirectWrite::{
        DWRITE_FACTORY_TYPE_SHARED, DWriteCreateFactory, IDWriteFactory, IDWriteLocalizedStrings,
    },
    core::{BOOL, w},
};

fn family(names: &IDWriteLocalizedStrings) -> windows::core::Result<Option<String>> {
    // Use the same localized names as the previous Windows font picker.
    for locale in [w!("zh-cn"), w!("en-us")] {
        let mut index = 0;
        let mut found = BOOL::default();
        // SAFETY: names is a live DirectWrite collection. GetString's length
        // includes the terminating NUL, whereas GetStringLength's does not.
        unsafe {
            names.FindLocaleName(locale, &mut index, &mut found)?;
            if !found.as_bool() {
                continue;
            }
            let length = names.GetStringLength(index)? as usize;
            let mut value = vec![0u16; length + 1];
            names.GetString(index, &mut value)?;
            return Ok(Some(
                String::from_utf16_lossy(&value[..length]).trim().to_owned(),
            ));
        }
    }
    Ok(None)
}

pub fn list() -> windows::core::Result<Vec<String>> {
    let mut fonts = Vec::new();
    // SAFETY: all COM interfaces remain on this thread; no manual ownership transfers.
    unsafe {
        let factory: IDWriteFactory = DWriteCreateFactory(DWRITE_FACTORY_TYPE_SHARED)?;
        let mut collection = None;
        factory.GetSystemFontCollection(&mut collection, true)?;
        if let Some(collection) = collection {
            for i in 0..collection.GetFontFamilyCount() {
                if let Ok(names) = collection.GetFontFamily(i).and_then(|f| f.GetFamilyNames())
                    && let Ok(Some(name)) = family(&names)
                    && !name.is_empty()
                {
                    fonts.push(name);
                }
            }
        }
    }
    fonts.sort_by_cached_key(|a| a.to_lowercase());
    for font in &mut fonts {
        if !font.starts_with('"')
            && font
                .chars()
                .any(|c| c.is_whitespace() || matches!(c, '(' | ')' | '+'))
        {
            *font = format!("\"{font}\"");
        }
    }
    Ok(fonts)
}
