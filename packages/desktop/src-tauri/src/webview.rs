use crate::desktop::{Host, lock};
use mdre::storage::Result;
use serde_json::{Value, json};
use std::{
    sync::mpsc,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager, WebviewWindow};
use webview2_com::{
    CallDevToolsProtocolMethodCompletedHandler, Microsoft::Web::WebView2::Win32::*,
    WebMessageReceivedEventHandler, take_pwstr,
};
use windows::core::{HSTRING, Interface, PWSTR};

pub enum FileDrop {
    Pending(u64, u32),
    Received(Instant, Vec<String>),
}

// The DOM replay is a separate IPC call. Match the entire native selection
// once, in the same window, within the renderer's ten-second drop timeout.
pub fn consume_drop(host: &Host, label: &str, entries: &[Value]) -> bool {
    let mut drops = lock(&host.file_drops);
    let Some(FileDrop::Received(time, paths)) = drops.get(label) else {
        return false;
    };
    let matches = time.elapsed() <= Duration::from_secs(10)
        && paths.len() == entries.len()
        && paths
            .iter()
            .zip(entries)
            .all(|(path, value)| value.as_str() == Some(path.as_str()));
    drops.remove(label);
    matches
}

// Only messages posted by the packaged top-level page with real File objects
// can provide paths. No DOM-supplied file name is interpreted as a local path.
fn receive_files(
    app: &AppHandle,
    label: &str,
    view: &ICoreWebView2,
    args: &ICoreWebView2WebMessageReceivedEventArgs,
) -> windows::core::Result<()> {
    // SAFETY: called by WebView2 on its STA. All returned PWSTRs are consumed
    // exactly once by take_pwstr, and the callback retains no COM references.
    unsafe {
        let Ok(extra) = args.cast::<ICoreWebView2WebMessageReceivedEventArgs2>() else {
            return Ok(());
        };
        let Ok(objects) = extra.AdditionalObjects() else {
            return Ok(());
        };
        let mut count = 0;
        objects.Count(&mut count)?;
        if count == 0 {
            return Ok(());
        }

        let mut source = PWSTR::null();
        args.Source(&mut source)?;
        let source = take_pwstr(source);
        if !source.starts_with("http://tauri.localhost/") {
            return Ok(());
        }
        let mut content = PWSTR::null();
        args.TryGetWebMessageAsString(&mut content)?;
        let Ok(message) = serde_json::from_str::<Value>(&take_pwstr(content)) else {
            return Ok(());
        };
        let Some(id) = message["payload"]["sequence"].as_u64() else {
            return Ok(());
        };
        let host = app.state::<Host>();
        if message["cmd"] != "desktop_file_drop" {
            return Ok(());
        }
        let pending = |drop: &FileDrop| matches!(drop, FileDrop::Pending(seq, n) if *seq == id && *n == count);
        if !lock(&host.file_drops).get(label).is_some_and(pending) {
            return Ok(());
        }
        let mut paths = Vec::new();
        for index in 0..count {
            let found = objects
                .GetValueAtIndex(index)
                .and_then(|item| item.cast::<ICoreWebView2File>())
                .and_then(|file| {
                    let mut path = PWSTR::null();
                    file.Path(&mut path)?;
                    Ok(take_pwstr(path))
                })
                .unwrap_or_default();
            paths.push(found);
        }
        let reply = json!({"mdreFileDrop":id,"paths":paths});
        {
            let mut drops = lock(&host.file_drops);
            let Some(drop) = drops.get_mut(label).filter(|d| pending(d)) else {
                return Ok(());
            };
            *drop = FileDrop::Received(Instant::now(), paths);
        }
        view.PostWebMessageAsJson(&HSTRING::from(reply.to_string()))?;
    }
    Ok(())
}

pub fn configure(window: &WebviewWindow) -> Result<()> {
    let app = window.app_handle().clone();
    let label = window.label().to_owned();
    window
        .with_webview(move |webview| {
            // SAFETY: platform WebView2 interfaces are only used in this UI-thread closure.
            unsafe {
                let Ok(view) = webview.controller().CoreWebView2() else {
                    return;
                };
                if let Ok(settings) = view.Settings() {
                    let _ = settings.SetIsStatusBarEnabled(false);
                    if let Ok(regions) = settings.cast::<ICoreWebView2Settings9>() {
                        let _ = regions.SetIsNonClientRegionSupportEnabled(true);
                    }
                }
                let handler =
                    WebMessageReceivedEventHandler::create(Box::new(move |view, args| {
                        if let (Some(view), Some(args)) = (view, args) {
                            receive_files(&app, &label, &view, &args)?;
                        }
                        Ok(())
                    }));
                let mut token = 0;
                if let Err(error) = view.add_WebMessageReceived(&handler, &mut token) {
                    eprintln!("Cannot receive file drops: {error}");
                }
            }
        })
        .map_err(|e| e.to_string())
}

/// Run only fixed, host-defined browser operations. The IPC surface never
/// accepts a protocol method or arbitrary parameters from document content.
pub fn devtools(window: &WebviewWindow, method: &'static str, parameters: Value) -> Result<Value> {
    let (tx, rx) = mpsc::sync_channel(1);
    window
        .with_webview(move |webview| {
            let completion = tx.clone();
            let handler = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(
                move |status, text| {
                    let reply = status.map_err(|e| e.to_string()).and_then(|()| {
                        serde_json::from_str::<Value>(&text).map_err(|e| e.to_string())
                    });
                    let _ = completion.try_send(reply);
                    Ok(())
                },
            ));
            // SAFETY: only the WebView2 STA touches the controller. The callback
            // returns owned JSON to a blocking worker, never blocking this thread.
            let result = unsafe {
                webview.controller().CoreWebView2().and_then(|view| {
                    view.CallDevToolsProtocolMethod(
                        &HSTRING::from(method),
                        &HSTRING::from(parameters.to_string()),
                        &handler,
                    )
                })
            };
            if let Err(error) = result {
                let _ = tx.try_send(Err(error.to_string()));
            }
        })
        .map_err(|e| e.to_string())?;
    rx.recv_timeout(Duration::from_secs(90))
        .map_err(|_| format!("{method} timed out"))?
}

pub fn show_print_dialog(window: &WebviewWindow) -> Result<()> {
    let (tx, rx) = mpsc::sync_channel(1);
    window
        .with_webview(move |webview| {
            // SAFETY: the print dialog and controller are both owned by the WebView2 STA.
            let result = unsafe {
                webview.controller().CoreWebView2().and_then(|view| {
                    view.cast::<ICoreWebView2_16>()?
                        .ShowPrintUI(COREWEBVIEW2_PRINT_DIALOG_KIND_SYSTEM)
                })
            };
            let _ = tx.try_send(result.map_err(|e| e.to_string()));
        })
        .map_err(|e| e.to_string())?;
    rx.recv().map_err(|e| e.to_string())?
}

pub fn edit(window: &WebviewWindow, role: &str) -> Result<()> {
    let command = match role {
        "selectAll" => "SelectAll",
        "cut" => "Cut",
        "copy" => "Copy",
        "paste" => "Paste",
        _ => return Err("Unknown edit role".into()),
    };
    for kind in ["rawKeyDown", "keyUp"] {
        // The editing command, not a simulated Ctrl+C/X/V, must reach Chromium:
        // those keystrokes can be assigned to unrelated user commands.
        let mut input = json!({"type":kind});
        if kind == "rawKeyDown" {
            input["commands"] = json!([command]);
        }
        devtools(window, "Input.dispatchKeyEvent", input)?;
    }
    Ok(())
}
