//! One writer per profile. A second launch submits only normalized open
//! requests to the original process, including during WebView2 startup.
use crate::desktop::Host;
use mdre::{
    profile::{OptionsCli, Profile, is_cli_path},
    storage::{Result, canonical, digest, id, read_json, write_json},
};
use serde::{Deserialize, Serialize};
use std::{
    fs::{File, OpenOptions, TryLockError},
    io::{self, Read, Write},
    os::windows::{
        fs::OpenOptionsExt,
        io::{AsRawHandle, FromRawHandle, OwnedHandle},
    },
    path::{Path, PathBuf},
    sync::mpsc::{self, Receiver, SyncSender},
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager};
use windows::{
    Win32::{
        Foundation::{ERROR_PIPE_CONNECTED, HANDLE, WAIT_ABANDONED, WAIT_OBJECT_0},
        Storage::FileSystem::{
            FILE_FLAG_FIRST_PIPE_INSTANCE, PIPE_ACCESS_DUPLEX, SECURITY_IDENTIFICATION,
            SECURITY_SQOS_PRESENT,
        },
        System::{
            Pipes::*,
            Threading::{CreateMutexW, ReleaseMutex, WaitForSingleObject},
        },
        UI::WindowsAndMessaging::AllowSetForegroundWindow,
    },
    core::HSTRING,
};

const MAX_REQUEST: usize = 512 * 1024;
const TIMEOUT: Duration = Duration::from_secs(10);

#[derive(Serialize, Deserialize)]
struct Endpoint {
    pid: u32,
    name: String,
}

impl Endpoint {
    fn pipe(&self) -> Result<String> {
        let uuid = uuid::Uuid::parse_str(&self.name).map_err(|e| e.to_string())?;
        Ok(format!(r"\\.\pipe\mdRE-{uuid}"))
    }
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Open {
    pub paths: Vec<PathBuf>,
    pub read_only: bool,
    pub new_window: bool,
}

fn handle(file: &File) -> HANDLE {
    HANDLE(file.as_raw_handle())
}

fn read_frame(pipe: &mut File, mut buffer: &mut [u8]) -> io::Result<()> {
    let until = Instant::now() + TIMEOUT;
    while !buffer.is_empty() {
        let mut available = 0;
        // SAFETY: pipe lives for the call. Peek without consuming data so that
        // a client dying mid-message cannot stall subsequent launches.
        unsafe { PeekNamedPipe(handle(pipe), None, 0, None, Some(&mut available), None)? };
        if Instant::now() >= until {
            return Err(io::ErrorKind::TimedOut.into());
        }
        if available == 0 {
            thread::sleep(Duration::from_millis(5));
            continue;
        }
        let count = buffer.len().min(available as usize);
        pipe.read_exact(&mut buffer[..count])?;
        buffer = &mut buffer[count..];
    }
    Ok(())
}

fn accept(pipe: &mut File, tx: &SyncSender<Open>) -> io::Result<()> {
    let mut size = [0; 4];
    read_frame(pipe, &mut size)?;
    let n = u32::from_le_bytes(size) as usize;
    if !(1..=MAX_REQUEST).contains(&n) {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let mut data = vec![0; n];
    read_frame(pipe, &mut data)?;
    let request: Open = serde_json::from_slice(&data)?;
    if request
        .paths
        .iter()
        .any(|p| !p.is_absolute() || p.as_os_str().as_encoded_bytes().contains(&0))
    {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    let ok = tx.try_send(request).is_ok();
    pipe.write_all(&[u8::from(ok)])?;
    // Keep the connection live until the client has consumed the reply.
    read_frame(pipe, &mut [0])
}

fn server(path: &Path) -> Result<Receiver<Open>> {
    let endpoint = Endpoint {
        pid: std::process::id(),
        name: id(),
    };
    let name = HSTRING::from(endpoint.pipe()?);
    // SAFETY: one local-only instance, inherited user security descriptor.
    // Ownership of the handle passes immediately to File.
    let mut pipe = unsafe {
        let raw = CreateNamedPipeW(
            &name,
            PIPE_ACCESS_DUPLEX | FILE_FLAG_FIRST_PIPE_INSTANCE,
            PIPE_WAIT | PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_REJECT_REMOTE_CLIENTS,
            1,
            16,
            65536,
            0,
            None,
        );
        if raw.is_invalid() {
            return Err(io::Error::last_os_error().to_string());
        }
        File::from_raw_handle(raw.0)
    };
    write_json(path, &endpoint).map_err(|e| e.to_string())?;
    let (tx, rx) = mpsc::sync_channel(64);
    thread::spawn(move || {
        loop {
            // SAFETY: this thread is the sole owner of the synchronous pipe.
            let ready = unsafe { ConnectNamedPipe(handle(&pipe), None) };
            if ready.is_ok()
                || ready
                    .as_ref()
                    .is_err_and(|e| e.code() == ERROR_PIPE_CONNECTED.to_hresult())
            {
                let _ = accept(&mut pipe, &tx);
            }
            unsafe {
                let _ = DisconnectNamedPipe(handle(&pipe));
            }
            if ready.is_err_and(|e| e.code() != ERROR_PIPE_CONNECTED.to_hresult()) {
                thread::sleep(Duration::from_millis(25));
            }
        }
    });
    Ok(rx)
}

fn forward(endpoint: &Endpoint, cli: &OptionsCli) -> Result<bool> {
    let Ok(mut pipe) = OpenOptions::new()
        .read(true)
        .write(true)
        .security_qos_flags((SECURITY_SQOS_PRESENT | SECURITY_IDENTIFICATION).0)
        .open(endpoint.pipe()?)
    else {
        return Ok(false);
    };
    let mut server_pid = 0;
    // SAFETY: inspect the responding server before sharing any launch arguments.
    unsafe {
        GetNamedPipeServerProcessId(handle(&pipe), &mut server_pid).map_err(|e| e.to_string())?;
        if server_pid != endpoint.pid {
            return Err("Unexpected mdRE instance".into());
        }
        let _ = AllowSetForegroundWindow(server_pid);
    }
    let frame = serde_json::to_vec(&Open {
        paths: cli.paths.clone(),
        new_window: cli.new_window,
        read_only: cli.read_only,
    })
    .map_err(|e| e.to_string())?;
    if frame.len() > MAX_REQUEST {
        return Err("Too many file paths".into());
    }
    pipe.write_all(&(frame.len() as u32).to_le_bytes())
        .and_then(|_| pipe.write_all(&frame))
        .map_err(|e| e.to_string())?;
    let mut ack = [0];
    read_frame(&mut pipe, &mut ack).map_err(|e| e.to_string())?;
    let _ = pipe.write_all(&[1]);
    Ok(ack[0] == 1)
}

// The profile lock lives inside the final directory. Serialize the first
// migration as well, before that directory or its completion marker exists.
pub fn start(profile: &Profile, cli: &OptionsCli) -> Result<Option<(File, Receiver<Open>)>> {
    let target = canonical(&profile.directory).map_err(|e| e.to_string())?;
    let key = digest(
        target
            .to_string_lossy()
            .to_lowercase()
            .trim_end_matches(['/', '\\']),
    );
    let name = HSTRING::from(format!(r"Local\mdRE-start-{key}"));
    // SAFETY: The handle outlives the wait and release, both on this thread.
    let raw = unsafe { CreateMutexW(None, false, &name) }.map_err(|e| e.to_string())?;
    let _handle = unsafe { OwnedHandle::from_raw_handle(raw.0) };
    match unsafe { WaitForSingleObject(raw, 120_000) } {
        WAIT_OBJECT_0 | WAIT_ABANDONED => (),
        _ => return Err("等待 mdRE 初始化资料目录超时。".into()),
    }
    let result = profile
        .prepare()
        .and_then(|()| claim(&profile.directory, cli));
    unsafe { ReleaseMutex(raw) }.map_err(|e| e.to_string())?;
    result
}

fn claim(dir: &Path, cli: &OptionsCli) -> Result<Option<(File, Receiver<Open>)>> {
    let lock = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(dir.join("mdre.lock"))
        .map_err(|e| e.to_string())?;
    let endpoint = dir.join("mdre-instance.json");
    let until = Instant::now() + TIMEOUT;
    loop {
        match lock.try_lock() {
            Ok(()) => return Ok(Some((lock, server(&endpoint)?))),
            Err(TryLockError::Error(e)) => return Err(e.to_string()),
            Err(TryLockError::WouldBlock) => {}
        }
        if let Ok(Some(ep)) = read_json::<Endpoint>(&endpoint)
            && forward(&ep, cli)?
        {
            return Ok(None);
        }
        if Instant::now() >= until {
            return Err("无法连接正在使用此资料目录的 mdRE 窗口。".into());
        }
        thread::sleep(Duration::from_millis(40));
    }
}

pub fn listen(app: AppHandle, launches: Receiver<Open>) {
    thread::spawn(move || {
        for mut request in launches {
            request
                .paths
                .retain(|path| is_cli_path(path, request.read_only));
            if let Err(error) = app.state::<Host>().open_launch(&app, request) {
                rfd::MessageDialog::new()
                    .set_title("mdRE")
                    .set_level(rfd::MessageLevel::Error)
                    .set_description(error)
                    .show();
            }
        }
    });
}
