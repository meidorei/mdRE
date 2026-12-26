use crate::desktop::{Host, resources};
use mdre::{filesystem::extension, settings::DEFAULTS, storage::Result};
use std::{
    fs,
    path::{Path, PathBuf},
};
use tauri::WebviewWindow;
use windows::{
    Win32::{
        System::Com::*,
        UI::{Controls::*, Shell::*, WindowsAndMessaging::SW_SHOWNORMAL},
    },
    core::{HSTRING, PCWSTR, w},
};

pub fn resource(relative: &str) -> PathBuf {
    let packaged = resources().join("resources").join(relative);
    if packaged.exists() || !cfg!(debug_assertions) {
        return packaged;
    }
    let desktop = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
    match relative {
        "LICENSE.txt" => desktop.join("../../LICENSE"),
        "THIRD-PARTY-LICENSES.txt" => desktop.join("build").join(relative),
        _ => desktop.join("../..").join(relative),
    }
}

// Each shell operation runs on a fresh STA, independent of the webview STA
// and the async runtime's pool. Never send a COM pointer between threads.
fn shell_task<T: Send + 'static>(
    task: impl FnOnce() -> windows::core::Result<T> + Send + 'static,
) -> Result<T> {
    std::thread::spawn(move || {
        // SAFETY: this is a fresh thread. All COM objects are dropped before uninitializing.
        unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok() }
            .map_err(|e| e.to_string())?;
        let result = task().map_err(|e| e.to_string());
        unsafe {
            CoUninitialize();
        }
        result
    })
    .join()
    .map_err(|_| "Shell task failed".to_owned())?
}

fn launch(window: &WebviewWindow, target: &str) -> Result<()> {
    if target.is_empty() || target.contains('\0') {
        return Err("Invalid target".into());
    }
    let file = HSTRING::from(target);
    let owner = window.hwnd().map_err(|e| e.to_string())?.0 as usize;
    let code = shell_task(move || {
        // SAFETY: null optional pointers, no command line, and a live terminated string.
        Ok(unsafe {
            ShellExecuteW(
                Some(windows::Win32::Foundation::HWND(owner as _)),
                w!("open"),
                &file,
                PCWSTR::null(),
                PCWSTR::null(),
                SW_SHOWNORMAL,
            )
            .0 as isize
        })
    })?;
    if code <= 32 {
        return Err(format!("ShellExecuteW failed ({code})"));
    }
    Ok(())
}

pub fn external(window: &WebviewWindow, target: &str) -> Result<()> {
    let url = url::Url::parse(target).map_err(|e| e.to_string())?;
    if !matches!(url.scheme(), "https" | "http" | "mailto") {
        return Err("Unsupported URL".into());
    }
    launch(window, url.as_str())
}

pub fn reveal(path: &Path) -> Result<()> {
    let name = HSTRING::from(path.as_os_str());
    if name.contains(&0) {
        return Err("Invalid path".into());
    }
    shell_task(move || {
        // SAFETY: ILCreateFromPathW returns an owned PIDL. Release it even when Explorer fails.
        unsafe {
            let pidl = ILCreateFromPathW(&name);
            if pidl.is_null() {
                return Err(windows::core::Error::from_thread());
            }
            let result = SHOpenFolderAndSelectItems(pidl, None, 0);
            ILFree(Some(pidl));
            result
        }
    })
}

impl Host {
    pub fn confirm_action(
        &self,
        window: &WebviewWindow,
        title: &str,
        message: &str,
        detail: &str,
        action: &str,
    ) -> bool {
        let Ok(parent) = window.hwnd() else {
            return false;
        };
        let cancel = HSTRING::from(self.settings().t("dialog.cancel"));
        let title = HSTRING::from(title);
        let message = HSTRING::from(message);
        let detail = HSTRING::from(detail);
        let action = HSTRING::from(action);
        let buttons = [
            TASKDIALOG_BUTTON {
                nButtonID: 2,
                pszButtonText: PCWSTR(cancel.as_ptr()),
            },
            TASKDIALOG_BUTTON {
                nButtonID: 100,
                pszButtonText: PCWSTR(action.as_ptr()),
            },
        ];
        let config = TASKDIALOGCONFIG {
            cbSize: size_of::<TASKDIALOGCONFIG>() as u32,
            hwndParent: parent,
            pszWindowTitle: PCWSTR(title.as_ptr()),
            dwFlags: TDF_ALLOW_DIALOG_CANCELLATION | TDF_POSITION_RELATIVE_TO_WINDOW,
            pszMainInstruction: PCWSTR(message.as_ptr()),
            pszContent: PCWSTR(detail.as_ptr()),
            Anonymous1: TASKDIALOGCONFIG_0 {
                pszMainIcon: TD_WARNING_ICON,
            },
            cButtons: buttons.len() as u32,
            pButtons: buttons.as_ptr(),
            nDefaultButton: 2,
            ..Default::default()
        };
        let mut pressed = 2;
        // SAFETY: both buttons and their strings are valid until this modal call returns.
        unsafe { TaskDialogIndirect(&config, Some(&mut pressed), None, None) }.is_ok()
            && pressed == 100
    }

    pub fn open_path(&self, window: &WebviewWindow, path: &Path) -> Result<()> {
        let path = std::path::absolute(path).map_err(|e| e.to_string())?;
        let text = path.to_string_lossy();
        let ext = extension(Path::new(text.trim_end_matches(['.', ' '])));
        if DEFAULTS["executables"]
            .as_array()
            .is_some_and(|list| list.iter().any(|v| v == &ext))
        {
            let (title, message, detail, button) = {
                let s = self.settings();
                (
                    s.t("dialog.unsafeFileTitle"),
                    s.t("dialog.unsafeFileMessage"),
                    s.t("dialog.unsafeFileDetail").replace(
                        "{name}",
                        &path.file_name().unwrap_or_default().to_string_lossy(),
                    ),
                    s.t("dialog.openAnyway"),
                )
            };
            if !self.confirm_action(window, &title, &message, &detail, &button) {
                return Ok(());
            }
        }
        if !path.exists() {
            return Err("File not found".into());
        }
        launch(window, &text)
    }

    pub fn trash(&self, window: &WebviewWindow, path: &Path) -> Result<bool> {
        if !path.is_absolute() || path.file_name().is_none() || !path.exists() {
            return Ok(false);
        }
        let (message, button) = {
            let s = self.settings();
            (
                s.t("dialog.moveToTrash")
                    .replace("{name}", &path.file_name().unwrap().to_string_lossy()),
                s.t("contextMenu.sideBar.moveToTrash"),
            )
        };
        if !self.confirm_action(window, "mdRE", &message, "", &button) {
            return Ok(false);
        }
        let name = HSTRING::from(path.as_os_str());
        let owner = window.hwnd().map_err(|e| e.to_string())?.0 as usize;
        shell_task(move || {
            // SAFETY: COM is initialized on this thread and all handles live until completion.
            unsafe {
                let item: IShellItem = SHCreateItemFromParsingName(&name, None)?;
                let operation: IFileOperation =
                    CoCreateInstance(&FileOperation, None, CLSCTX_INPROC_SERVER)?;
                operation.SetOwnerWindow(windows::Win32::Foundation::HWND(owner as _))?;
                operation.SetOperationFlags(
                    FOFX_RECYCLEONDELETE | FOF_ALLOWUNDO | FOF_WANTNUKEWARNING | FOF_SILENT,
                )?;
                operation.DeleteItem(&item, None)?;
                operation.PerformOperations()?;
                Ok(!operation.GetAnyOperationsAborted()?.as_bool())
            }
        })
    }

    pub fn license(&self, window: &WebviewWindow, third_party: bool) -> Result<()> {
        if third_party {
            return self.open_path(window, &resource("THIRD-PARTY-LICENSES.txt"));
        }
        let title = self.settings().t("menu.help.license");
        let text = fs::read_to_string(resource("LICENSE.txt")).map_err(|e| e.to_string())?;
        rfd::MessageDialog::new()
            .set_parent(window)
            .set_title(title)
            .set_description(text)
            .show();
        Ok(())
    }
}
