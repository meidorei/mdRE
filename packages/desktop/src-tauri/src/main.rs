#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod assets;
mod checkpoint;
mod chrome;
mod clipboard;
mod desktop;
mod export;
mod files;
mod fonts;
mod input;
mod instance;
mod jump_list;
mod launch;
mod lifecycle;
mod media;
mod monitor;
mod open;
mod projects;
mod relocate;
mod ripgrep;
mod scope;
mod shell;
mod spelling;
#[cfg(all(debug_assertions, feature = "parity-tests"))]
mod test_dialogs;
#[cfg(feature = "parity-tests")]
mod test_timing;
mod updates;
mod upload;
mod webview;
mod windows;

use desktop::Host;
use mdre::profile::{OptionsCli, Profile};
use mdre::storage::Result;
use serde_json::Value;
use tauri::{Manager, WebviewWindow, ipc::Channel};

#[tauri::command]
fn desktop_file_drop(window: WebviewWindow, sequence: u64, count: u32) -> Result<()> {
    let host = window.state::<Host>();
    host.session().editor(window.label())?;
    desktop::lock(&host.file_drops).insert(
        window.label().to_owned(),
        webview::FileDrop::Pending(sequence, count),
    );
    Ok(())
}

#[tauri::command]
fn desktop_boot(window: WebviewWindow, messages: Channel) -> Result<Value> {
    let host = window.state::<Host>();
    host.boot(window.label(), messages)
}

#[tauri::command]
async fn desktop_invoke(window: WebviewWindow, channel: String, args: Vec<Value>) -> Result<Value> {
    #[cfg(feature = "parity-tests")]
    let _request = test_timing::invoke(&channel, &args);
    tauri::async_runtime::spawn_blocking(move || {
        window.state::<Host>().invoke(&window, &channel, args)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn desktop_send(window: WebviewWindow, channel: String, args: Vec<Value>) -> Result<()> {
    #[cfg(feature = "parity-tests")]
    if channel == "mt::open-file" {
        test_timing::mark("open", "entry");
    }
    tauri::async_runtime::spawn_blocking(move || {
        window.state::<Host>().send(&window, &channel, args)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn desktop_zoom(window: WebviewWindow, factor: f64) -> Result<()> {
    if !factor.is_finite() || factor <= 0.0 {
        return Err("Invalid zoom factor".into());
    }
    window.set_zoom(factor).map_err(|e| e.to_string())
}

#[tauri::command]
fn desktop_drag(window: WebviewWindow) -> Result<()> {
    window.start_dragging().map_err(|e| e.to_string())
}

fn run() -> Result<()> {
    let cli = OptionsCli::parse(std::env::args().skip(1))?;
    if !cfg!(debug_assertions) && (cli.help || cli.version || cli.verbose) {
        use ::windows::Win32::System::Console::{ATTACH_PARENT_PROCESS, AttachConsole};
        // The release GUI executable has no console of its own.
        let _ = unsafe { AttachConsole(ATTACH_PARENT_PROCESS) };
    }
    if cli.help {
        println!("{}", include_str!("usage.txt"));
        return Ok(());
    }
    if cli.version {
        println!(
            "mdRE: v{}\nWebView2: {}\nOS: Windows {}",
            env!("CARGO_PKG_VERSION"),
            tauri::webview_version().unwrap_or_default(),
            std::env::consts::ARCH
        );
        return Ok(());
    }
    let profile = Profile::resolve(cli.dir.as_deref())?;
    let Some((lock, launches)) = instance::start(&profile, &cli)? else {
        return Ok(());
    };
    let host = Host::new(profile.directory, cli, lock)?;
    for path in &host.cli.paths {
        if path.exists() {
            host.record_recent(path);
        }
    }
    let mut context = tauri::generate_context!();
    context.assets = assets::prepare(context.assets);
    tauri::Builder::default()
        .manage(host)
        .invoke_handler(tauri::generate_handler![
            checkpoint::desktop_checkpoint,
            files::desktop_read_file,
            files::desktop_write_file,
            upload::desktop_image,
            desktop_file_drop,
            desktop_boot,
            desktop_invoke,
            desktop_send,
            desktop_zoom,
            desktop_drag
        ])
        .register_asynchronous_uri_scheme_protocol("mdre", |context, request, responder| {
            let valid = context
                .app_handle()
                .get_webview_window(context.webview_label())
                .is_some();
            tauri::async_runtime::spawn_blocking(move || {
                responder.respond(media::protocol(request, valid))
            });
        })
        .setup(move |app| {
            let host = app.state::<Host>();
            let labels = host.startup_labels()?;
            for label in labels {
                windows::create(app.handle(), &label, "editor")?;
            }
            instance::listen(app.handle().clone(), launches);
            updates::Updates::start(app.handle());
            Ok(())
        })
        .run(context)
        .map_err(|e| e.to_string())
}

fn main() {
    if std::env::args_os().nth(1).as_deref() == Some(std::ffi::OsStr::new("--mdre-apply-update")) {
        let applied = std::env::args_os()
            .nth(2)
            .is_some_and(|stage| updates::apply(std::path::Path::new(&stage)).is_ok());
        std::process::exit(if applied { 0 } else { 1 });
    }
    if let Err(error) = run() {
        eprintln!("{error}");
        if !cfg!(debug_assertions) {
            rfd::MessageDialog::new()
                .set_title("mdRE")
                .set_level(rfd::MessageLevel::Error)
                .set_description(error)
                .show();
        }
        std::process::exit(1);
    }
}
