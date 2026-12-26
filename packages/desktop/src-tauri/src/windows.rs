use crate::desktop::Host;
use mdre::storage::Result;
use serde_json::{Value, json};
use tauri::{
    AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent,
    webview::NewWindowResponse,
};
use url::form_urlencoded;

// The UI thread cannot wait for file IO or the session lock while a native
// window command is in progress. Keep the latest placement separately until
// the next session access. Idle moves get their own debounced durable write.
#[derive(Default)]
pub struct PendingLayout {
    frames: std::collections::HashMap<String, Geometry>,
    activated: Option<(String, u64)>,
    deadline: Option<std::time::Instant>,
}

#[derive(Default)]
struct Geometry {
    maximized: bool,
    normal: Option<(Value, Option<String>)>,
}

impl PendingLayout {
    pub fn apply(&mut self, session: &mut mdre::session::Session) {
        if let Some((label, time)) = self.activated.take()
            && let Ok(editor) = session.editor_mut(&label)
        {
            editor.data.last_activated_at_ms = time;
            session.active = Some(label);
            session.layout_dirty = true;
        }
        for (label, next) in self.frames.drain() {
            if let Ok(editor) = session.editor_mut(&label) {
                let state = &mut editor.data.geometry;
                let mut changed = state["maximized"] != next.maximized;
                state["maximized"] = json!(next.maximized);
                if let Some((bounds, display)) = next.normal {
                    changed |= state["normalBounds"] != bounds;
                    state["normalBounds"] = bounds;
                    if let Some(display) = display {
                        changed |= state["displayId"] != display;
                        state["displayId"] = Value::String(display);
                    }
                }
                session.layout_dirty |= changed;
            }
        }
    }
}

fn queue_layout(window: &WebviewWindow, change: impl FnOnce(&mut PendingLayout)) {
    use std::time::{Duration, Instant};
    let host = window.state::<Host>();
    let mut pending = crate::desktop::lock(&host.layout);
    change(&mut pending);
    if pending
        .deadline
        .replace(Instant::now() + Duration::from_millis(200))
        .is_some()
    {
        return;
    }
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let host = app.state::<Host>();
        while let Some(delay) = {
            let mut pending = crate::desktop::lock(&host.layout);
            let remaining = pending
                .deadline
                .and_then(|end| end.checked_duration_since(Instant::now()));
            if remaining.is_none() {
                pending.deadline = None;
            }
            remaining
        } {
            std::thread::sleep(delay);
        }
        let mut session = host.session();
        if session.layout_dirty
            && session.writable
            && let Some(label) = session.active.clone()
            && session.persist(&label, false).is_err()
        {
            drop(session);
            host.report_storage_error(&label);
        }
    });
}

pub fn dark_mode() -> bool {
    use ::windows::{
        Win32::System::Registry::{HKEY_CURRENT_USER, RRF_RT_REG_DWORD, RegGetValueW},
        core::w,
    };
    let mut value = 1u32;
    let mut size = 4u32;
    // Read the user's theme preference. The registry handle is predefined and
    // the output buffer and byte count both belong to this call.
    let status = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            w!("Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize"),
            w!("AppsUseLightTheme"),
            RRF_RT_REG_DWORD,
            None,
            Some((&mut value as *mut u32).cast()),
            Some(&mut size),
        )
    };
    status.is_ok() && value == 0
}

fn query(host: &Host, label: &str, kind: &str, prefs: &Value) -> String {
    let window_id = label.strip_prefix("editor-").unwrap_or("0");
    form_urlencoded::Serializer::new(String::new())
        .append_pair("udp", &host.directory.to_string_lossy())
        .append_pair("debug", if host.cli.debug { "1" } else { "0" })
        .append_pair("wid", window_id)
        .append_pair("type", kind)
        .append_pair("cff", prefs["codeFontFamily"].as_str().unwrap_or(""))
        .append_pair("cfs", &prefs["codeFontSize"].to_string())
        .append_pair(
            "hsb",
            if prefs["hideScrollbar"] == true {
                "1"
            } else {
                "0"
            },
        )
        .append_pair("theme", prefs["theme"].as_str().unwrap_or(""))
        .append_pair("tbs", prefs["titleBarStyle"].as_str().unwrap_or(""))
        .finish()
}

fn native_theme(prefs: &Value) -> Option<tauri::Theme> {
    if prefs["followSystemTheme"] == true {
        None
    } else if mdre::settings::dark_theme(&prefs["theme"]) {
        Some(tauri::Theme::Dark)
    } else {
        Some(tauri::Theme::Light)
    }
}

pub fn apply_theme(app: &AppHandle, prefs: &Value) {
    let theme = native_theme(prefs);
    let color = theme_background(prefs["theme"].as_str().unwrap_or("light"));
    for (label, window) in app.webview_windows() {
        if label == "settings" || label.starts_with("editor-") {
            let _ = window.set_theme(theme);
            let _ = window.set_background_color(Some(color));
            if label.starts_with("editor-") {
                let copy = window.clone();
                let _ = window.run_on_main_thread(move || {
                    if let Ok(hwnd) = copy.hwnd() {
                        let dark = matches!(copy.theme(), Ok(tauri::Theme::Dark));
                        crate::chrome::theme_changed(hwnd, dark);
                    }
                });
            }
        }
    }
}

fn theme_background(theme: &str) -> tauri::window::Color {
    let color = mdre::settings::DEFAULTS["backgrounds"][theme]
        .as_str()
        .and_then(|s| s.strip_prefix('#'))
        .filter(|s| s.len() == 6)
        .and_then(|s| u32::from_str_radix(s, 16).ok())
        .unwrap_or(0xffffff);
    tauri::window::Color((color >> 16) as u8, (color >> 8) as u8, color as u8, 255)
}

pub fn create(app: &AppHandle, label: &str, kind: &str) -> Result<()> {
    if let Some(window) = app.get_webview_window(label) {
        let _ = window.unminimize();
        window.set_focus().map_err(|e| e.to_string())?;
        if let Some(tab) = kind.strip_prefix("settings/") {
            app.state::<Host>()
                .event(label, "settings::change-tab", json!([tab]));
        }
        return Ok(());
    }
    let host = app.state::<Host>();
    let prefs = host.settings().prefs().clone();
    let editor = kind == "editor";
    let native = prefs["titleBarStyle"] == "native";
    let url = WebviewUrl::App(format!("index.html?{}", query(&host, label, kind, &prefs)).into());
    let mut builder = WebviewWindowBuilder::new(app, label, url)
        .title("mdRE")
        .theme(native_theme(&prefs))
        .background_color(theme_background(prefs["theme"].as_str().unwrap_or("light")))
        .devtools(host.cli.debug)
        .on_document_title_changed(|window, title| {
            if !title.is_empty() {
                let _ = window.set_title(&title);
            }
        })
        .initialization_script(include_str!("file-drop.js").replace(
            "'__MDRE_INVOKE_KEY__'",
            &json!(app.invoke_key()).to_string(),
        ))
        .data_directory(host.directory.join("WebView2"))
        .decorations(native)
        .minimizable(editor)
        .min_inner_size(if editor { 550.0 } else { 450.0 }, 350.0)
        .inner_size(
            if editor { 1200.0 } else { SETTINGS_WIDTH },
            if editor { 800.0 } else { SETTINGS_HEIGHT },
        )
        .visible(false)
        .disable_drag_drop_handler()
        .browser_accelerator_keys(false)
        .zoom_hotkeys_enabled(false)
        .on_navigation(|url| {
            url.scheme() == "http"
                && url.host_str() == Some("tauri.localhost")
                && matches!(url.path(), "/" | "/index.html")
        })
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .on_download(|_, _| false);
    if host.cli.disable_gpu {
        builder =
            builder.additional_browser_args("--disable-gpu --disable-features=msEdgeSidebarV2");
    }
    let restore = if editor {
        let session = host.session();
        let editor = session.editor(label)?;
        editor
            .geometry_restored
            .then(|| editor.data.geometry.clone())
    } else {
        None
    };
    // Electron persists the editor's outer bounds. Tao's inner_size includes
    // neither the native frame nor the menu. Restore the physical outer rectangle
    // before maximizing so repeated launches never accumulate the title bar.
    // A fresh frameless editor starts with a 1200 x 800 content area.
    // Let Tao account for this display's invisible resize borders, then
    // centre the resulting outer rectangle within the work area. Saved
    // bounds and the native-frame default already include their borders.
    let use_content_size = editor && restore.is_none() && !native;
    let mut fitted = if editor && !use_content_size {
        placement(app, restore.as_ref(), None)
    } else {
        None
    };
    if let Some(frame) = &fitted {
        builder = builder.position(frame.x, frame.y);
    } else if !editor && let Some((x, y, width, height)) = preferences_bounds(app, native) {
        builder = builder.position(x, y).inner_size(width, height);
    } else {
        builder = builder.center();
    }
    let window = builder.build().map_err(|e| e.to_string())?;
    let matched = !native && crate::chrome::match_frameless(&window);
    if use_content_size {
        let initial = FramelessBounds::measure(&window, matched).map_err(|e| e.to_string())?;
        fitted = placement(app, None, Some(initial));
    } else if !editor && !native {
        // The preferences origin describes the visible client rectangle.
        // Move the invisible Windows resize borders outside that rectangle.
        let outer = window.outer_position().map_err(|e| e.to_string())?;
        let client = window.inner_position().map_err(|e| e.to_string())?;
        let size = window.outer_size().map_err(|e| e.to_string())?;
        let scale = window.scale_factor().map_err(|e| e.to_string())?;
        let width = (f64::from(size.width) / scale).floor();
        let top = client.y - outer.y;
        // The custom frame reclaims Tao's top inset. Keep the requested
        // client origin and height, without retaining that inset on the outside.
        set_outer_bounds(
            &window,
            outer.x - (client.x - outer.x),
            if matched { outer.y } else { outer.y - top },
            (width * scale).round() as i32,
            size.height as i32 - if matched { top } else { 0 },
        )?;
    }
    if let Some(frame) = &fitted {
        frame.apply(&window)?;
        let mut session = host.session();
        let state = &mut session.editor_mut(label)?.data.geometry;
        state["normalBounds"] = json!({"x":frame.x.round() as i32,"y":frame.y.round() as i32,
            "width":frame.width.round() as u32,"height":frame.height.round() as u32});
        state["displayId"] = json!(frame.display);
    }
    crate::webview::configure(&window)?;
    if editor && native {
        window.on_menu_event(|win, event| {
            if let Some(id) = event
                .id()
                .as_ref()
                .strip_prefix(&format!("{}:", win.label()))
            {
                win.state::<Host>()
                    .event(win.label(), "mt::menu::bar-click", json!([id]));
            }
        });
    }
    let target = window.clone();
    let was_maximized = std::sync::atomic::AtomicBool::new(false);
    window.on_window_event(move |event| {
        let label = target.label();
        let host = target.state::<Host>();
        match event {
            WindowEvent::CloseRequested { api, .. } if editor => {
                api.prevent_close();
                host.request_close(&target);
            }
            WindowEvent::ThemeChanged(_) => {
                let app = target.app_handle().clone();
                tauri::async_runtime::spawn_blocking(move || {
                    app.state::<Host>().system_theme_changed(&app);
                });
            }
            WindowEvent::Focused(focused) => {
                if *focused && editor {
                    queue_layout(&target, |pending| {
                        pending.activated = Some((label.to_owned(), mdre::storage::now()));
                    });
                }
                host.event(
                    label,
                    "mt::window-active-status",
                    json!([{"status": focused}]),
                );
            }
            WindowEvent::Resized(_) | WindowEvent::Moved(_) if editor => {
                if target.is_minimized().unwrap_or(false)
                    || target.is_fullscreen().unwrap_or(false)
                    || !target.is_visible().unwrap_or(false)
                {
                    return;
                }
                let maximized = target.is_maximized().unwrap_or(false);
                let normal = if !maximized
                    && let (Ok(pos), Ok(size)) = (target.outer_position(), target.outer_size())
                {
                    let scale = target.scale_factor().unwrap_or(1.0);
                    let p = pos.to_logical::<i32>(scale);
                    let s = size.to_logical::<u32>(scale);
                    let display = target
                        .current_monitor()
                        .ok()
                        .flatten()
                        .and_then(|m| m.name().cloned());
                    Some((
                        json!({"x":p.x,"y":p.y,"width":s.width,"height":s.height}),
                        display,
                    ))
                } else {
                    None
                };
                queue_layout(&target, |pending| {
                    let frame = pending.frames.entry(label.to_owned()).or_default();
                    frame.maximized = maximized;
                    if normal.is_some() {
                        frame.normal = normal;
                    }
                });
                if was_maximized.swap(maximized, std::sync::atomic::Ordering::Relaxed) != maximized
                {
                    host.event(
                        label,
                        if maximized {
                            "mt::window-maximize"
                        } else {
                            "mt::window-unmaximize"
                        },
                        json!([]),
                    );
                }
            }
            WindowEvent::Destroyed => host.detached(&target),
            _ => {}
        }
    });
    if let Some(factor) = prefs["zoom"].as_f64().filter(|v| *v > 0.0 && *v != 1.0) {
        let _ = window.set_zoom(factor);
    }
    // WebView2 creates its HWND before the renderer has even loaded its
    // styles. Show the initialized view, with a native fallback if the script
    // fails to load. Detaching the window disconnects the pending wait.
    let (cancel, wait) = std::sync::mpsc::sync_channel(1);
    crate::desktop::lock(&host.opening).insert(label.to_owned(), cancel);
    tauri::async_runtime::spawn_blocking(move || {
        if wait.recv_timeout(std::time::Duration::from_secs(8))
            == Err(std::sync::mpsc::RecvTimeoutError::Timeout)
        {
            let host = window.state::<Host>();
            let pending = crate::desktop::lock(&host.opening).remove(window.label());
            if pending.is_some() {
                let _ = reveal(&window);
            }
        }
    });
    Ok(())
}

pub fn reveal(window: &WebviewWindow) -> Result<()> {
    let maximized = window
        .state::<Host>()
        .session()
        .windows
        .get(window.label())
        .is_some_and(|editor| editor.data.geometry["maximized"] == true);
    if maximized {
        window.maximize().map_err(|e| e.to_string())?;
    }
    window.show().map_err(|e| e.to_string())?;
    window.set_focus().map_err(|e| e.to_string())
}

pub fn control(win: &WebviewWindow, channel: &str, flag: bool) -> Result<()> {
    let result = match channel {
        "mt::win::minimize" => win.minimize(),
        "mt::win::maximize" => win.maximize(),
        "mt::win::unmaximize" => win.unmaximize(),
        "mt::win::toggle-maximize" if win.is_maximized().unwrap_or(false) => win.unmaximize(),
        "mt::win::toggle-maximize" => win.maximize(),
        "mt::cmd-close-window" | "mt::win::close" => win.close(),
        "mt::window-toggle-always-on-top" => {
            let result = win.set_always_on_top(!win.is_always_on_top().unwrap_or(false));
            win.state::<Host>()
                .event(win.label(), "mt::menu::bar-refresh", json!([]));
            result
        }
        "mt::win::set-fullscreen" | "mt::win::toggle-fullscreen" => {
            let enabled = if channel == "mt::win::set-fullscreen" {
                flag
            } else {
                !win.is_fullscreen().unwrap_or(false)
            };
            if enabled {
                // SW_RESTORE (as used by other apps) does not necessarily send
                // SC_RESTORE. Refresh Tao's minimized flag before it computes
                // the borderless style or it can keep a native title bar.
                win.unminimize().map_err(|e| e.to_string())?;
            }
            win.set_fullscreen(enabled).map_err(|e| e.to_string())?;
            // Chromium hides the editor menu in full screen, including in
            // decorated windows. Let the owning thread apply the transition
            // after Tao has changed the frame, then restore the current menu.
            if enabled {
                win.hide_menu()
            } else {
                win.show_menu()
            }
            .map_err(|e| e.to_string())?;
            win.state::<Host>().event(
                win.label(),
                if enabled {
                    "mt::window-enter-full-screen"
                } else {
                    "mt::window-leave-full-screen"
                },
                json!([]),
            );
            return Ok(());
        }
        _ => return Err("Unknown window command".into()),
    };
    result.map_err(|e| e.to_string())
}

struct Frame {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    scale: f64,
    display: String,
}

fn set_outer_bounds(window: &WebviewWindow, x: i32, y: i32, width: i32, height: i32) -> Result<()> {
    use ::windows::Win32::UI::WindowsAndMessaging::{
        SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOZORDER, SetWindowPos,
    };
    let hwnd = window.hwnd().map_err(|e| e.to_string())?;
    // SAFETY: the hidden host owns this HWND. SWP_NOZORDER ignores hWndInsertAfter.
    unsafe {
        SetWindowPos(
            hwnd,
            None,
            x,
            y,
            width,
            height,
            SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
        )
    }
    .map_err(|e| e.to_string())
}

impl Frame {
    fn apply(&self, window: &WebviewWindow) -> Result<()> {
        let px = |n: f64| (n * self.scale).round() as i32;
        set_outer_bounds(
            window,
            px(self.x),
            px(self.y),
            px(self.width),
            px(self.height),
        )
    }
}

const SETTINGS_WIDTH: f64 = 950.0;
const SETTINGS_HEIGHT: f64 = 650.0;

// Like centerWindowOptions, centre the requested content on the display
// under the pointer. Chromium rounds the edges outwards on the way to
// physical pixels and back. Native window chrome adds a second conversion.
fn preferences_bounds(app: &AppHandle, native: bool) -> Option<(f64, f64, f64, f64)> {
    let cursor = app.cursor_position().ok()?;
    let display = app.monitor_from_point(cursor.x, cursor.y).ok()??;
    let scale = display.scale_factor();
    let work = display.work_area();
    let position = work.position.to_logical::<f64>(scale);
    let size = work.size.to_logical::<f64>(scale);
    let axis = |start: f64, available: f64, requested: f64| {
        let origin = start + ((available - requested) / 2.0).ceil().max(0.0);
        let enclose = |span: f64| {
            let left = (origin * scale).floor();
            let right = ((origin + span) * scale).ceil();
            (right / scale).ceil() - (left / scale).floor()
        };
        let extent = enclose(requested);
        let extent = if native { enclose(extent) } else { extent };
        (origin, extent.min(available))
    };
    let (x, width) = axis(position.x, size.width, SETTINGS_WIDTH);
    let (y, height) = axis(position.y, size.height, SETTINGS_HEIGHT);
    Some((x, y, width, height))
}

struct FramelessBounds {
    width: f64,
    height: f64,
    centre_offset_y: f64,
}

impl FramelessBounds {
    fn measure(window: &WebviewWindow, matched: bool) -> tauri::Result<Self> {
        let scale = window.scale_factor()?;
        let outer = window.outer_size()?.to_logical::<f64>(scale);
        let client = window.inner_size()?.to_logical::<f64>(scale);
        let top = f64::from(window.inner_position()?.y - window.outer_position()?.y) / scale;
        let bottom = outer.height - client.height - top;
        // Frame::apply will recompute the visible area before showing the
        // editor. If the native adjustment was unavailable, allow extra
        // room for the reserved top edge on the initial window.
        let reserved = if matched { 0.0 } else { top };
        Ok(Self {
            width: outer.width.floor(),
            height: outer.height + reserved,
            centre_offset_y: (bottom - reserved) / 2.0,
        })
    }
}

fn placement(
    app: &AppHandle,
    previous: Option<&Value>,
    initial: Option<FramelessBounds>,
) -> Option<Frame> {
    let primary = app.primary_monitor().ok()??;
    let requested = previous.map(|p| &p["normalBounds"]).unwrap_or(&Value::Null);
    let x = requested["x"].as_f64().unwrap_or(0.0);
    let y = requested["y"].as_f64().unwrap_or(0.0);
    let new_native = previous.is_none() && initial.is_none();
    let initial = initial.unwrap_or(FramelessBounds {
        width: 1200.0,
        height: 800.0,
        centre_offset_y: 0.0,
    });
    let width = requested["width"]
        .as_f64()
        .unwrap_or(initial.width)
        .max(550.0);
    let height = requested["height"]
        .as_f64()
        .unwrap_or(initial.height)
        .max(350.0);
    let preferred = previous.and_then(|p| p["displayId"].as_str());
    let mut screen = primary;
    let mut best = 0.0;
    if previous.is_some() {
        for monitor in app.available_monitors().unwrap_or_default() {
            if monitor
                .name()
                .is_some_and(|s| Some(s.as_str()) == preferred)
            {
                screen = monitor;
                break;
            }
            let scale = monitor.scale_factor();
            let pos = monitor.work_area().position.to_logical::<f64>(scale);
            let size = monitor.work_area().size.to_logical::<f64>(scale);
            let area = ((x + width).min(pos.x + size.width) - x.max(pos.x)).max(0.0)
                * ((y + height).min(pos.y + size.height) - y.max(pos.y)).max(0.0);
            if area > best {
                best = area;
                screen = monitor;
            }
        }
    }
    let scale = screen.scale_factor();
    let pos = screen.work_area().position.to_logical::<f64>(scale);
    let size = screen.work_area().size.to_logical::<f64>(scale);
    let width = width.min(size.width);
    let height = height.min(size.height);
    let position = |input: f64, start: f64, span: f64, length: f64, offset: f64| {
        if previous.is_some() {
            input.min(start + span - length).max(start).round()
        } else {
            (start + (span - length) / 2.0 + offset)
                .floor()
                .min(start + span - length)
                .max(start)
        }
    };
    let x = position(x, pos.x, size.width, width, 0.0);
    let y = position(y, pos.y, size.height, height, initial.centre_offset_y);
    // The fresh decorated editor uses Chromium's enclosing pixel span.
    // Never reapply rounding to saved bounds or grow the frame on reopen.
    let extent = |origin: f64, span: f64, end: f64| {
        if new_native {
            let pixels = ((origin + span) * scale).ceil() - (origin * scale).floor();
            pixels.min((end * scale).round() - (origin * scale).round()) / scale
        } else {
            span
        }
    };
    Some(Frame {
        x,
        y,
        width: extent(x, width, pos.x + size.width),
        height: extent(y, height, pos.y + size.height),
        scale,
        display: screen.name().cloned().unwrap_or_default(),
    })
}
