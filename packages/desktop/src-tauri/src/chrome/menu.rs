//! Match the old 26-DIP menu strip while retaining the system menu, popups,
//! hit testing and command dispatch. The native HMENU still has its strings.
use std::{
    cell::{Cell, RefCell},
    collections::HashMap,
    rc::Rc,
};
use windows::{
    Win32::{
        Foundation::{COLORREF, HWND, LPARAM, LRESULT, POINT, RECT, SIZE, WPARAM},
        Graphics::Gdi::*,
        UI::{
            Accessibility::{HCF_HIGHCONTRASTON, HIGHCONTRASTW, MSAA_MENU_SIG, MSAAMENUINFO},
            Controls::{
                DRAWITEMSTRUCT, MEASUREITEMSTRUCT, ODS_DISABLED, ODS_GRAYED, ODS_HOTLIGHT,
                ODS_NOACCEL, ODS_SELECTED, ODT_MENU,
            },
            HiDpi::{GetDpiForWindow, GetSystemMetricsForDpi, SystemParametersInfoForDpi},
            WindowsAndMessaging::*,
        },
    },
    core::PWSTR,
};

// Menus are replaced by set_menu on the window's owning thread. Keep all
// exported accessible names alive until their menu has been detached. Never
// dereference a pointer received as itemData: compare to our own slots.
thread_local! {
    static BARS: RefCell<HashMap<usize, Rc<Bar>>> = RefCell::default();
}

struct Label {
    accessible: MSAAMENUINFO,
    text: Box<[u16]>,
    mnemonic: Option<char>,
    prefix: Option<usize>,
    edges: Cell<(i32, i32)>,
}

impl Label {
    fn new(raw: &str) -> Self {
        // Chromium hides a translated trailing "(&T)" but still honours Alt+T.
        let suffix = raw
            .strip_suffix(')')
            .and_then(|s| s.rsplit_once("(&"))
            .filter(|(_, key)| key.chars().count() == 1);
        let mut mnemonic = suffix.and_then(|(_, key)| key.chars().next());
        let mut prefix = None;
        let mut chars = suffix
            .map_or(raw, |(title, _)| title.trim_end())
            .chars()
            .peekable();
        let mut visible = String::new();
        while let Some(c) = chars.next() {
            if c == '&'
                && let Some(&next) = chars.peek()
            {
                if next != '&' {
                    mnemonic = Some(next);
                    prefix = Some(visible.encode_utf16().count());
                    continue;
                }
                chars.next();
            }
            visible.push(c);
        }
        let mut text: Box<[u16]> = visible.encode_utf16().chain([0]).collect();
        Self {
            accessible: MSAAMENUINFO {
                dwMSAASignature: MSAA_MENU_SIG as u32,
                cchWText: (text.len() - 1) as u32,
                pszWText: PWSTR(text.as_mut_ptr()),
            },
            text,
            mnemonic,
            prefix,
            edges: Cell::default(),
        }
    }

    fn key(&self) -> usize {
        std::ptr::from_ref(&self.accessible) as usize
    }

    fn visible(&self) -> &[u16] {
        &self.text[..self.text.len() - 1]
    }
}

struct Bar {
    menu: HMENU,
    labels: Box<[Label]>,
    dark: Cell<bool>,
    contrast: Cell<bool>,
    dark_brush: HBRUSH,
}

impl Drop for Bar {
    fn drop(&mut self) {
        // SAFETY: this brush belongs only to this detached menu.
        unsafe {
            let _ = DeleteObject(self.dark_brush.into());
        }
    }
}

impl Bar {
    fn background(&self) -> HBRUSH {
        // SAFETY: the system and stock brushes are borrowed.
        unsafe {
            if self.contrast.get() {
                GetSysColorBrush(COLOR_MENU)
            } else if self.dark.get() {
                self.dark_brush
            } else {
                HBRUSH(GetStockObject(WHITE_BRUSH).0)
            }
        }
    }

    fn refresh(&self, hwnd: HWND) {
        let mut contrast = HIGHCONTRASTW {
            cbSize: size_of::<HIGHCONTRASTW>() as u32,
            ..Default::default()
        };
        // SAFETY: all calls use this live window's menu, and the brush is
        // either system-owned or retained for the lifetime of the menu.
        unsafe {
            if GetMenu(hwnd) != self.menu {
                return;
            }
            let _ = SystemParametersInfoW(
                SPI_GETHIGHCONTRAST,
                contrast.cbSize,
                Some(std::ptr::from_mut(&mut contrast).cast()),
                Default::default(),
            );
            self.contrast
                .set(contrast.dwFlags.contains(HCF_HIGHCONTRASTON));
            let info = MENUINFO {
                cbSize: size_of::<MENUINFO>() as u32,
                fMask: MIM_BACKGROUND,
                hbrBack: self.background(),
                ..Default::default()
            };
            let _ = SetMenuInfo(self.menu, &info);
            let _ = DrawMenuBar(hwnd);
        }
    }

    fn label(&self, data: usize) -> Option<&Label> {
        self.labels.iter().find(|item| item.key() == data)
    }
}

pub(super) fn attach(hwnd: HWND, dark: bool, captions: impl Iterator<Item = String>) {
    // SAFETY: the caller runs immediately after set_menu on the window thread.
    let menu = unsafe { GetMenu(hwnd) };
    let labels: Box<[_]> = captions.map(|label| Label::new(&label)).collect();
    if menu.is_invalid() || labels.is_empty() {
        return;
    }
    let _ = measure_labels(&labels);
    let bar = Rc::new(Bar {
        menu,
        labels,
        dark: Cell::new(dark),
        contrast: Cell::new(false),
        dark_brush: unsafe { CreateSolidBrush(COLORREF(0x1f1f1f)) },
    });
    BARS.with_borrow_mut(|bars| bars.insert(hwnd.0 as usize, bar.clone()));
    for (i, label) in bar.labels.iter().enumerate() {
        let mut info = MENUITEMINFOW {
            cbSize: size_of::<MENUITEMINFOW>() as u32,
            fMask: MIIM_FTYPE | MIIM_DATA | MIIM_BITMAP,
            ..Default::default()
        };
        // SAFETY: keep the native captions and IDs. Windows only honours
        // the extra menu height when a callback bitmap is also specified.
        unsafe {
            if GetMenuItemInfoW(menu, i as u32, true, &mut info).is_err()
                || info.dwItemData != 0
                || !info.hbmpItem.is_invalid()
            {
                continue;
            }
            // Match the visible string exposed to UI Automation in locales
            // with translated suffixes. WM_MENUCHAR still handles the key.
            if label.mnemonic.is_some() && label.prefix.is_none() {
                info.fMask |= MIIM_STRING;
                info.dwTypeData = label.accessible.pszWText;
                info.cch = label.accessible.cchWText;
            }
            info.fType |= MFT_OWNERDRAW;
            info.hbmpItem = HBMMENU_CALLBACK;
            info.dwItemData = label.key();
            let _ = SetMenuItemInfoW(menu, i as u32, true, &info);
        }
    }
    bar.refresh(hwnd);
}

pub(super) fn detach(hwnd: HWND) {
    BARS.with_borrow_mut(|bars| bars.remove(&(hwnd.0 as usize)));
}

pub(super) fn set_theme(hwnd: HWND, dark: bool) {
    if let Some(bar) = BARS.with_borrow(|bars| bars.get(&(hwnd.0 as usize)).cloned()) {
        bar.dark.set(dark);
        bar.refresh(hwnd);
    }
}

// Use the same fractional advances as Chromium and round *edges* at
// fractional scaling. Per-glyph integer GDI measurements drift at each item.
// A system font without a usable DirectWrite name falls back to GDI below.
fn measure_labels(labels: &[Label]) -> windows::core::Result<()> {
    use windows::{
        Win32::Graphics::DirectWrite::*,
        core::{Interface, PCWSTR, w},
    };
    let mut metrics = NONCLIENTMETRICSW {
        cbSize: size_of::<NONCLIENTMETRICSW>() as u32,
        ..Default::default()
    };
    // SAFETY: the font name is a NUL-terminated LOGFONT face. Text and
    // DirectWrite interfaces live on the owner thread for this call only.
    unsafe {
        SystemParametersInfoForDpi(
            SPI_GETNONCLIENTMETRICS.0,
            metrics.cbSize,
            Some(std::ptr::from_mut(&mut metrics).cast()),
            0,
            96,
        )?;
        let font = metrics.lfMenuFont;
        let factory: IDWriteFactory = DWriteCreateFactory(DWRITE_FACTORY_TYPE_SHARED)?;
        let format = factory.CreateTextFormat(
            PCWSTR(font.lfFaceName.as_ptr()),
            None,
            DWRITE_FONT_WEIGHT(font.lfWeight),
            DWRITE_FONT_STYLE_NORMAL,
            DWRITE_FONT_STRETCH_NORMAL,
            font.lfHeight.unsigned_abs() as f32,
            w!(""),
        )?;
        let mut x = 0;
        for label in labels {
            let layout = factory.CreateTextLayout(label.visible(), &format, 65535.0, 1024.0)?;
            // Chromium shapes the label as a run, including font pair kerning.
            if let Ok(shaped) = layout.cast::<IDWriteTextLayout1>() {
                let _ = shaped.SetPairKerning(
                    true,
                    DWRITE_TEXT_RANGE {
                        startPosition: 0,
                        length: label.visible().len() as u32,
                    },
                );
            }
            let mut tm = DWRITE_TEXT_METRICS::default();
            layout.GetMetrics(&mut tm)?;
            let right = x + tm.width.ceil() as i32 + 12;
            label.edges.set((x, right));
            x = right;
        }
    }
    Ok(())
}

// The system paints a 1px menu separator outside the owner draw rect.
// The original menu extends its background through the separator.
pub(super) fn paint_divider(hwnd: HWND, target: Option<HDC>) {
    let Some(bar) = BARS.with_borrow(|bars| bars.get(&(hwnd.0 as usize)).cloned()) else {
        return;
    };
    // SAFETY: WM_PRINT lends us its DC. Only release a DC that we obtain.
    unsafe {
        if GetMenu(hwnd) != bar.menu || bar.contrast.get() || IsIconic(hwnd).as_bool() {
            return;
        }
        let mut window = RECT::default();
        let mut client = RECT::default();
        let mut origin = POINT::default();
        if GetWindowRect(hwnd, &mut window).is_err()
            || GetClientRect(hwnd, &mut client).is_err()
            || !ClientToScreen(hwnd, &mut origin).as_bool()
        {
            return;
        }
        let x = origin.x - window.left;
        let y = origin.y - window.top;
        if y < 1 {
            return;
        }
        let dc = target.unwrap_or_else(|| GetWindowDC(Some(hwnd)));
        if !dc.is_invalid() {
            let rect = RECT {
                left: x,
                top: y - 1,
                right: x + client.right,
                bottom: y,
            };
            FillRect(dc, &rect, bar.background());
            if target.is_none() {
                ReleaseDC(Some(hwnd), dc);
            }
        }
    }
}

fn with_menu_font(dc: HDC, dpi: u32, run: impl FnOnce()) {
    let mut metrics = NONCLIENTMETRICSW {
        cbSize: size_of::<NONCLIENTMETRICSW>() as u32,
        ..Default::default()
    };
    // SAFETY: restore the original DC before releasing our temporary font.
    unsafe {
        let saved = SaveDC(dc);
        if saved == 0 {
            return;
        }
        let font = SystemParametersInfoForDpi(
            SPI_GETNONCLIENTMETRICS.0,
            metrics.cbSize,
            Some(std::ptr::from_mut(&mut metrics).cast()),
            0,
            dpi,
        )
        .ok()
        .map(|_| CreateFontIndirectW(&metrics.lfMenuFont));
        if let Some(font) = font.filter(|f| !f.is_invalid()) {
            SelectObject(dc, font.into());
        }
        run();
        let _ = RestoreDC(dc, saved);
        if let Some(font) = font {
            let _ = DeleteObject(font.into());
        }
    }
}

// SAFETY: called synchronously only for the OS window procedure, with the
// matching message and pointers. No storage passed by Windows is retained.
pub(super) unsafe fn message(hwnd: HWND, msg: u32, w: WPARAM, l: LPARAM) -> Option<LRESULT> {
    if !matches!(
        msg,
        WM_MEASUREITEM | WM_DRAWITEM | WM_MENUCHAR | WM_SYSCOLORCHANGE | WM_THEMECHANGED
    ) {
        return None;
    }
    let bar = BARS.with_borrow(|bars| bars.get(&(hwnd.0 as usize)).cloned())?;
    unsafe {
        match msg {
            WM_MEASUREITEM if w.0 == 0 && l.0 != 0 => {
                let item = &mut *(l.0 as *mut MEASUREITEMSTRUCT);
                if item.CtlType != ODT_MENU {
                    return None;
                }
                let label = bar.label(item.itemData)?;
                let dpi = GetDpiForWindow(hwnd);
                let dc = GetDC(Some(hwnd));
                if dc.is_invalid() {
                    return None;
                }
                let mut size = SIZE::default();
                with_menu_font(dc, dpi, || {
                    let _ = GetTextExtentPoint32W(dc, label.visible(), &mut size);
                });
                ReleaseDC(Some(hwnd), dc);
                if size.cx <= 0 {
                    return None;
                }
                // USER32 adds its own horizontal menu gutters around the
                // measured text. Chromium has 6 DIP padding on each side.
                let gutters = GetSystemMetricsForDpi(SM_CXMENUCHECK, dpi) - 1;
                let pad = (12 * dpi as i32 + 48) / 96;
                let (left, right) = label.edges.get();
                let px = |dip: i32| (f64::from(dip) * f64::from(dpi) / 96.0).round() as i32;
                let width = if right > left {
                    px(right) - px(left)
                } else {
                    size.cx + pad
                };
                item.itemWidth = (width - gutters).max(1) as u32;
                item.itemHeight = super::menu_height(dpi).max(size.cy as u32);
                Some(LRESULT(1))
            }
            WM_DRAWITEM if w.0 == 0 && l.0 != 0 => {
                let item = &*(l.0 as *const DRAWITEMSTRUCT);
                if item.CtlType != ODT_MENU || item.hwndItem.0 != bar.menu.0 {
                    return None;
                }
                let label = bar.label(item.itemData)?;
                let state = item.itemState;
                let hot = state.0 & (ODS_HOTLIGHT.0 | ODS_SELECTED.0) != 0;
                let disabled = state.0 & (ODS_GRAYED.0 | ODS_DISABLED.0) != 0;
                let dc = item.hDC;
                let mut rect = item.rcItem;
                let mut text = label.visible().to_vec();
                let mut flags = DT_CENTER | DT_SINGLELINE | DT_VCENTER;
                if state.0 & ODS_NOACCEL.0 == 0
                    && let Some(prefix) = label.prefix
                {
                    text.insert(prefix, b'&' as u16);
                } else {
                    flags |= DT_NOPREFIX;
                }
                with_menu_font(dc, GetDpiForWindow(hwnd), || {
                    let bg = if hot && bar.contrast.get() {
                        GetSysColorBrush(COLOR_HIGHLIGHT)
                    } else if hot {
                        SetDCBrushColor(
                            dc,
                            COLORREF(if bar.dark.get() { 0x414141 } else { 0xe5e5e5 }),
                        );
                        HBRUSH(GetStockObject(DC_BRUSH).0)
                    } else {
                        bar.background()
                    };
                    let fg = if disabled {
                        GetSysColor(COLOR_GRAYTEXT)
                    } else if bar.contrast.get() {
                        GetSysColor(if hot {
                            COLOR_HIGHLIGHTTEXT
                        } else {
                            COLOR_MENUTEXT
                        })
                    } else if bar.dark.get() {
                        0xffffff
                    } else {
                        0
                    };
                    FillRect(dc, &rect, bg);
                    SetTextColor(dc, COLORREF(fg));
                    SetBkMode(dc, TRANSPARENT);
                    // Center the baseline in the complete strip, including the divider.
                    rect.top += 1;
                    rect.bottom += 1;
                    DrawTextW(dc, &mut text, &mut rect, flags);
                });
                Some(LRESULT(1))
            }
            WM_MENUCHAR if l.0 as usize == bar.menu.0 as usize => {
                let ch = char::from_u32((w.0 & 0xffff) as u32)?;
                let pos = bar.labels.iter().position(|label| {
                    label
                        .mnemonic
                        .is_some_and(|key| key.eq_ignore_ascii_case(&ch))
                })?;
                Some(LRESULT(((MNC_EXECUTE as usize) << 16 | pos) as isize))
            }
            WM_THEMECHANGED | WM_SYSCOLORCHANGE => {
                bar.refresh(hwnd);
                None
            }
            _ => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::Label;
    #[test]
    fn translated_mnemonics_retain_an_accessible_name_and_accelerator() {
        for (raw, expected, key) in [
            ("主题(&T)", "主题", Some('T')),
            ("Design (&T)", "Design", Some('T')),
            ("&Theme", "Theme", Some('T')),
            ("&Тема", "Тема", Some('Т')),
            ("A && B", "A & B", None),
        ] {
            let label = Label::new(raw);
            assert_eq!(String::from_utf16(label.visible()).unwrap(), expected);
            assert_eq!(
                label.accessible.cchWText as usize,
                expected.encode_utf16().count()
            );
            assert_eq!(label.mnemonic, key);
            assert_eq!(label.text.last(), Some(&0));
        }
    }
}
