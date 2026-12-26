//! Keep Explorer's task and history under the new application's own ID.
//! Shell extensions may be slow. Serializing them on one COM thread also
//! preserves the order between "Clear recent" and opening another file.
use std::{
    mem::ManuallyDrop,
    path::{Path, PathBuf},
    sync::mpsc::{self, Sender},
    thread,
};
use windows::{
    Win32::{
        Storage::EnhancedStorage::PKEY_Title,
        System::{
            Com::{
                CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, CoCreateInstance, CoInitializeEx,
                CoUninitialize,
                StructuredStorage::{PROPVARIANT, PVCHF_DEFAULT, PropVariantChangeType},
            },
            Variant::VT_LPWSTR,
        },
        UI::Shell::{
            ApplicationDestinations,
            Common::{IObjectArray, IObjectCollection},
            DestinationList, EnumerableObjectCollection, IApplicationDestinations,
            ICustomDestinationList, IShellItem, IShellLinkW, KDC_RECENT,
            PropertiesSystem::IPropertyStore,
            SHARD_APPIDINFO, SHARDAPPIDINFO, SHAddToRecentDocs, SHCreateItemFromParsingName,
            SetCurrentProcessExplicitAppUserModelID, ShellLink,
        },
    },
    core::{HSTRING, Interface, PCWSTR, Result, w},
};

const APP_ID: PCWSTR = w!("app.mdre.editor.windows");

enum Action {
    Add(PathBuf),
    Clear,
}

pub struct JumpList(Option<Sender<Action>>);

impl JumpList {
    pub fn new() -> Self {
        // A test launch must not change the desktop's task list or history.
        if cfg!(test) || std::env::var_os("MDRE_TEST_DISABLE_SHELL_HISTORY").is_some() {
            return Self(None);
        }
        let Ok(exe) = std::env::current_exe() else {
            return Self(None);
        };
        // SAFETY: the ID is static, and this runs before any window is shown.
        if unsafe { SetCurrentProcessExplicitAppUserModelID(APP_ID) }.is_err() {
            return Self(None);
        }
        let (tx, rx) = mpsc::channel();
        thread::spawn(move || {
            // SAFETY: all COM objects are created and dropped on this thread,
            // inside the matching apartment lifetime.
            if unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) }.is_err() {
                return;
            }
            if let Err(error) = install(&exe) {
                eprintln!("Unable to set up the mdRE task list: {error}");
            }
            for action in rx {
                let result = match action {
                    Action::Add(path) => recent(&path),
                    Action::Clear => clear(),
                };
                if let Err(error) = result {
                    eprintln!("Unable to update Windows recent documents: {error}");
                }
            }
            unsafe { CoUninitialize() };
        });
        Self(Some(tx))
    }

    pub fn add(&self, path: &Path) {
        if let Some(tx) = &self.0 {
            let _ = tx.send(Action::Add(path.to_owned()));
        }
    }

    pub fn clear(&self) {
        if let Some(tx) = &self.0 {
            let _ = tx.send(Action::Clear);
        }
    }
}

fn task(exe: &Path) -> Result<IObjectArray> {
    let path = HSTRING::from(exe.as_os_str());
    // SAFETY: COM is initialized by the caller. All paths and properties
    // remain live for the synchronous operations consuming them.
    unsafe {
        let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
        link.SetPath(&path)?;
        link.SetArguments(w!("--new-window"))?;
        link.SetIconLocation(&path, 0)?;
        link.SetDescription(w!("Opens a new window"))?;
        let props: IPropertyStore = link.cast()?;
        let mut title = PROPVARIANT::default();
        PropVariantChangeType(
            &mut title,
            &PROPVARIANT::from("New Window"),
            PVCHF_DEFAULT,
            VT_LPWSTR,
        )?;
        props.SetValue(&PKEY_Title, &title)?;
        props.Commit()?;
        let tasks: IObjectCollection =
            CoCreateInstance(&EnumerableObjectCollection, None, CLSCTX_INPROC_SERVER)?;
        tasks.AddObject(&link)?;
        tasks.cast()
    }
}

fn install(exe: &Path) -> Result<()> {
    let tasks = task(exe)?;
    // SAFETY: use one destination list per transaction, and close it even
    // if shell policies prevent history or tasks from being displayed.
    unsafe {
        let list: ICustomDestinationList =
            CoCreateInstance(&DestinationList, None, CLSCTX_INPROC_SERVER)?;
        list.SetAppID(APP_ID)?;
        let mut slots = 0;
        let _removed: IObjectArray = list.BeginList(&mut slots)?;
        let _ = list.AppendKnownCategory(KDC_RECENT);
        let result = list.AddUserTasks(&tasks).and_then(|()| list.CommitList());
        if result.is_err() {
            let _ = list.AbortList();
        }
        result
    }
}

fn recent(path: &Path) -> Result<()> {
    if !path.is_absolute() || !path.exists() {
        return Ok(());
    }
    // SAFETY: SHAddToRecentDocs borrows the IShellItem and static ID for the
    // duration of this call. The SDK represents the borrowed item as ManuallyDrop.
    unsafe {
        let item: IShellItem = SHCreateItemFromParsingName(&HSTRING::from(path.as_os_str()), None)?;
        let info = SHARDAPPIDINFO {
            psi: ManuallyDrop::new(Some(item)),
            pszAppID: APP_ID,
        };
        SHAddToRecentDocs(
            SHARD_APPIDINFO.0 as u32,
            Some(std::ptr::from_ref(&info).cast()),
        );
        drop(ManuallyDrop::into_inner(info.psi));
    }
    Ok(())
}

fn clear() -> Result<()> {
    // SAFETY: only this application's list is affected. Never clear the
    // system-wide Recent folder or the original Electron application's list.
    unsafe {
        let items: IApplicationDestinations =
            CoCreateInstance(&ApplicationDestinations, None, CLSCTX_INPROC_SERVER)?;
        items.SetAppID(APP_ID)?;
        items.RemoveAllDestinations()
    }
}
