use crate::desktop::Host;
use mdre::storage::Result;
use serde_json::{Value, json};
use tauri::{Manager, WebviewWindow};
use windows::{
    Win32::{
        Foundation::POINT,
        Graphics::Gdi::ClientToScreen,
        UI::{Input::KeyboardAndMouse::*, WindowsAndMessaging::*},
    },
    core::PCWSTR,
};

// DOM physical codes are stable across layouts. Query the layout of the actual
// window thread instead of the background IPC worker. Flag 4 keeps the real
// dead-key composition buffer untouched while inspecting shifted characters.
pub fn keyboard(window: &WebviewWindow) -> Result<Value> {
    let hwnd = window.hwnd().map_err(|e| e.to_string())?;
    let thread = unsafe { GetWindowThreadProcessId(hwnd, None) };
    let layout = unsafe { GetKeyboardLayout(thread) };
    let mut keys = json!({});
    for (first, codes) in [
        (
            0x02,
            "Digit1 Digit2 Digit3 Digit4 Digit5 Digit6 Digit7 Digit8 Digit9 Digit0 Minus Equal",
        ),
        (
            0x10,
            "KeyQ KeyW KeyE KeyR KeyT KeyY KeyU KeyI KeyO KeyP BracketLeft BracketRight",
        ),
        (
            0x1e,
            "KeyA KeyS KeyD KeyF KeyG KeyH KeyJ KeyK KeyL Semicolon Quote Backquote",
        ),
        (
            0x2b,
            "Backslash KeyZ KeyX KeyC KeyV KeyB KeyN KeyM Comma Period Slash",
        ),
        (0x39, "Space"),
        (0x56, "IntlBackslash"),
        (0x73, "IntlRo"),
        (0x7d, "IntlYen"),
    ] {
        for (index, code) in codes.split_whitespace().enumerate() {
            let scan = first + index as u32;
            let key = unsafe { MapVirtualKeyExW(scan, MAPVK_VSC_TO_VK_EX, Some(layout)) };
            if key == 0 {
                continue;
            }
            let character = |shift: bool, alt: bool| {
                let mut state = [0u8; 256];
                state[VK_SHIFT.0 as usize] = if shift { 128 } else { 0 };
                if alt {
                    state[VK_MENU.0 as usize] = 128;
                    state[VK_CONTROL.0 as usize] = 128;
                }
                let mut value = [0u16; 16];
                let count = unsafe { ToUnicodeEx(key, scan, &state, &mut value, 4, Some(layout)) };
                String::from_utf16_lossy(&value[..count.unsigned_abs().min(16) as usize])
            };
            keys[code] = json!({
                "value": character(false, false), "withShift": character(true, false),
                "withAltGr": character(false, true), "withShiftAltGr": character(true, true),
                "vkey": key,
            });
        }
    }
    let name = format!("{:08X}", layout.0 as usize & 0xffff_ffff);
    Ok(json!({"layout": {"name": name, "id": name, "text": name}, "keymap": keys}))
}

fn caption(item: &Value) -> String {
    let mut label = item["label"].as_str().unwrap_or_default().to_owned();
    if let Some(key) = item["accelerator"].as_str().filter(|k| !k.is_empty()) {
        label.push('\t');
        label.push_str(
            &key.replace("CmdOrCtrl", "Ctrl")
                .replace("CommandOrControl", "Ctrl")
                .replace("Plus", "+"),
        );
    }
    label
}

struct Popup(HMENU);
impl Drop for Popup {
    fn drop(&mut self) {
        // DestroyMenu recursively owns successfully attached submenus.
        let _ = unsafe { DestroyMenu(self.0) };
    }
}

fn build(items: &[Value], commands: &mut Vec<String>, depth: usize) -> Result<Popup> {
    if depth > 16 || commands.len() + items.len() > 10000 {
        return Err("Menu is too large".into());
    }
    let menu = Popup(unsafe { CreatePopupMenu() }.map_err(|e| e.to_string())?);
    for item in items {
        if item["visible"] == false {
            continue;
        }
        if item["type"] == "separator" {
            unsafe { AppendMenuW(menu.0, MF_SEPARATOR, 0, PCWSTR::null()) }
                .map_err(|e| e.to_string())?;
            continue;
        }
        let mut flags = MF_STRING;
        if item["enabled"] == false {
            flags |= MF_GRAYED;
        }
        if item["checked"] == true {
            flags |= MF_CHECKED;
        }
        let label = caption(item);
        let text: Vec<u16> = label.encode_utf16().chain([0]).collect();
        let submenu = item["submenu"]
            .as_array()
            .map(|list| build(list, commands, depth + 1))
            .transpose()?;
        let identifier = if let Some(ref child) = submenu {
            flags |= MF_POPUP;
            child.0.0 as usize
        } else {
            commands.push(item["id"].as_str().unwrap_or_default().into());
            commands.len()
        };
        // AppendMenuW copies the UTF-16 string. Transfer child ownership only
        // after the parent has accepted its handle.
        unsafe { AppendMenuW(menu.0, flags, identifier, PCWSTR(text.as_ptr())) }
            .map_err(|e| e.to_string())?;
        if let Some(child) = submenu {
            std::mem::forget(child);
        }
    }
    Ok(menu)
}

pub fn popup(window: &WebviewWindow, items: Value, position: Value) -> Result<()> {
    let window = window.clone();
    let app = window.app_handle().clone();
    app.run_on_main_thread(move || {
        let host = window.state::<Host>();
        let id = window
            .label()
            .strip_prefix("editor-")
            .and_then(|v| v.parse::<u32>().ok())
            .unwrap_or(0);
        let mut commands = vec![];
        if let (Some(entries), Ok(hwnd)) = (items.as_array(), window.hwnd())
            && let Ok(menu) = build(entries, &mut commands, 0)
        {
            let mut pt = POINT::default();
            if let (Some(x), Some(y)) = (position["x"].as_f64(), position["y"].as_f64()) {
                let scale = window.scale_factor().unwrap_or(1.0);
                pt.x = (x * scale).round() as i32;
                pt.y = (y * scale).round() as i32;
                let _ = unsafe { ClientToScreen(hwnd, &mut pt) };
            } else {
                let _ = unsafe { GetCursorPos(&mut pt) };
            }
            let selected = unsafe {
                TrackPopupMenu(
                    menu.0,
                    TPM_RETURNCMD | TPM_NONOTIFY | TPM_RIGHTBUTTON,
                    pt.x,
                    pt.y,
                    None,
                    hwnd,
                    None,
                )
            }
            .0;
            if selected > 0
                && let Some(command) = commands.get(selected as usize - 1)
            {
                host.event(
                    window.label(),
                    "mt::menu::click",
                    json!([{"windowId": id,"id": command}]),
                );
            }
        }
        host.event(
            window.label(),
            "mt::menu::closed",
            json!([{"windowId": id}]),
        );
    })
    .map_err(|e| e.to_string())
}

use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};

fn submenu(
    window: &WebviewWindow,
    item: &Value,
    remaining: &mut usize,
    depth: usize,
) -> Result<Submenu<tauri::Wry>> {
    if depth > 16 {
        return Err("Menu is too deep".into());
    }
    let parent =
        Submenu::new(window, caption(item), item["enabled"] != false).map_err(|e| e.to_string())?;
    for entry in item["submenu"].as_array().ok_or("Missing menu entries")? {
        *remaining = remaining.checked_sub(1).ok_or("Menu is too large")?;
        let id = format!(
            "{}:{}",
            window.label(),
            entry["id"].as_str().unwrap_or_default()
        );
        let enabled = entry["enabled"] != false;
        let result = if entry["type"] == "separator" {
            parent.append(&PredefinedMenuItem::separator(window).map_err(|e| e.to_string())?)
        } else if entry["submenu"].is_array() {
            parent.append(&submenu(window, entry, remaining, depth + 1)?)
        } else if entry["type"] == "checkbox" || entry["type"] == "radio" {
            let checked = CheckMenuItem::with_id(
                window,
                id,
                caption(entry),
                enabled,
                entry["checked"] == true,
                None::<&str>,
            )
            .map_err(|e| e.to_string())?;
            parent.append(&checked)
        } else {
            let child = MenuItem::with_id(window, id, caption(entry), enabled, None::<&str>)
                .map_err(|e| e.to_string())?;
            parent.append(&child)
        };
        result.map_err(|e| e.to_string())?;
    }
    Ok(parent)
}

pub fn set_bar(window: &WebviewWindow, entries: Value) -> Result<()> {
    // Build all native entries in a single UI-thread task. Only decorated
    // windows use this persistent bar. The frameless toolbar uses popup().
    let copy = window.clone();
    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    window
        .run_on_main_thread(move || {
            let build = || -> Result<()> {
                let menu = Menu::new(&copy).map_err(|e| e.to_string())?;
                let mut remaining = 10000;
                let entries = entries
                    .as_array()
                    .filter(|e| e.len() < 64)
                    .ok_or("Invalid menu")?;
                for entry in entries {
                    menu.append(&submenu(&copy, entry, &mut remaining, 0)?)
                        .map_err(|e| e.to_string())?;
                }
                copy.set_menu(menu).map_err(|e| e.to_string())?;
                if let Ok(hwnd) = copy.hwnd() {
                    let dark = matches!(copy.theme(), Ok(tauri::Theme::Dark));
                    crate::chrome::size_menu(hwnd, dark, entries.iter().map(caption));
                }
                // A language or state change can install a fresh menu during
                // full screen. Keep it available for restoration without a bar.
                if copy.is_fullscreen().unwrap_or(false) {
                    copy.hide_menu().map_err(|e| e.to_string())?;
                }
                Ok(())
            };
            let _ = tx.send(build());
        })
        .map_err(|e| e.to_string())?;
    rx.recv().map_err(|e| e.to_string())?
}
