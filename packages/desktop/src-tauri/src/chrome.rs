//! Size the native window chrome without adding offsets to the Vue pages.
mod menu;

use tauri::WebviewWindow;
use windows::Win32::{
    Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM},
    UI::{
        HiDpi::GetDpiForWindow,
        Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass},
        WindowsAndMessaging::{
            IsIconic, IsZoomed, PRF_NONCLIENT, WM_NCACTIVATE, WM_NCCALCSIZE, WM_NCDESTROY,
            WM_NCPAINT, WM_PRINT,
        },
    },
};

const MENU_HEIGHT_DIP: u32 = 26;

// Install on the owner thread after Tauri has attached a new application menu.
pub fn size_menu(hwnd: HWND, dark: bool, captions: impl Iterator<Item = String>) {
    // SAFETY: this callback is removed during WM_NCDESTROY.
    if unsafe { SetWindowSubclass(hwnd, Some(editor_frame), 1, 1) }.as_bool() {
        menu::attach(hwnd, dark, captions);
    }
}

pub fn theme_changed(hwnd: HWND, dark: bool) {
    menu::set_theme(hwnd, dark);
}

// Windows only permits subclassing a window on its owning thread. Editors
// opened by second-instance requests and menu commands can be created on a worker.
pub fn match_frameless(window: &WebviewWindow) -> bool {
    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    let copy = window.clone();
    window
        .run_on_main_thread(move || {
            // SAFETY: this is the app's own HWND. No borrowed state is
            // captured by the callback, which unregisters itself on destruction.
            let installed = copy.hwnd().is_ok_and(|hwnd| unsafe {
                SetWindowSubclass(hwnd, Some(editor_frame), 1, 0).as_bool()
            });
            let _ = tx.send(installed);
        })
        .is_ok()
        && rx.recv().unwrap_or(false)
}

fn menu_height(dpi: u32) -> u32 {
    // Windows adds its own one-pixel menu separator.
    (MENU_HEIGHT_DIP.saturating_mul(dpi).saturating_add(48) / 96).saturating_sub(1)
}

unsafe extern "system" fn editor_frame(
    hwnd: HWND,
    msg: u32,
    w: WPARAM,
    l: LPARAM,
    id: usize,
    native: usize,
) -> LRESULT {
    // SAFETY: the window procedure owns the OS-supplied message parameters
    // for this call only. Pointers never outlive the matching message.
    unsafe {
        match msg {
            WM_NCDESTROY => {
                let _ = RemoveWindowSubclass(hwnd, Some(editor_frame), id);
                let result = DefSubclassProc(hwnd, msg, w, l);
                if native == 1 {
                    menu::detach(hwnd);
                }
                return result;
            }
            WM_NCCALCSIZE
                if native == 0
                    && l.0 != 0
                    && !IsZoomed(hwnd).as_bool()
                    && !IsIconic(hwnd).as_bool() =>
            {
                // Both RECT and NCCALCSIZE_PARAMS start with the proposed RECT.
                // Keep the system's side and bottom resize borders. In a normal
                // frameless window Chromium includes the top inset in its view.
                let rect = l.0 as *mut RECT;
                let top = (*rect).top;
                let result = DefSubclassProc(hwnd, msg, w, l);
                let inset = (*rect).top.saturating_sub(top);
                if inset > 0 && inset == ((GetDpiForWindow(hwnd) + 48) / 96) as i32 {
                    (*rect).top = top;
                }
                return result;
            }
            WM_NCPAINT | WM_NCACTIVATE if native == 1 => {
                let result = DefSubclassProc(hwnd, msg, w, l);
                menu::paint_divider(hwnd, None);
                return result;
            }
            WM_PRINT if native == 1 && l.0 as i32 & PRF_NONCLIENT != 0 && w.0 != 0 => {
                let result = DefSubclassProc(hwnd, msg, w, l);
                menu::paint_divider(hwnd, Some(windows::Win32::Graphics::Gdi::HDC(w.0 as _)));
                return result;
            }
            _ if native == 1 => {
                if let Some(result) = menu::message(hwnd, msg, w, l) {
                    return result;
                }
            }
            _ => {}
        }
        DefSubclassProc(hwnd, msg, w, l)
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn system_menu_includes_its_one_physical_pixel_divider() {
        for (dpi, pixels) in [(96, 26), (120, 33), (144, 39), (192, 52)] {
            assert_eq!(super::menu_height(dpi) + 1, pixels);
        }
    }
}
