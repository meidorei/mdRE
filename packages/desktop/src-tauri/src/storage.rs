use serde::{Deserialize, Serialize, de::DeserializeOwned};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File, OpenOptions},
    io::{self, ErrorKind, Read, Write},
    path::{Path, PathBuf},
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use uuid::Uuid;

pub type Result<T> = std::result::Result<T, String>;

pub fn id() -> String {
    Uuid::new_v4().to_string()
}

pub fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

pub fn timestamp(time: io::Result<SystemTime>) -> f64 {
    time.ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map_or(0.0, |d| d.as_secs_f64() * 1000.0)
}

pub fn digest(bytes: impl AsRef<[u8]>) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

pub fn canonical(path: &Path) -> io::Result<PathBuf> {
    // Resolve the nearest existing parent even for pending-creation documents.
    let absolute = std::path::absolute(path)?;
    let mut parent = absolute.as_path();
    loop {
        match dunce::canonicalize(parent) {
            Ok(resolved) => {
                let suffix = absolute.strip_prefix(parent).unwrap();
                return Ok(if suffix.as_os_str().is_empty() {
                    resolved
                } else {
                    resolved.join(suffix)
                });
            }
            Err(e) if e.kind() == ErrorKind::NotFound => {
                parent = parent.parent().ok_or(e)?;
            }
            Err(e) => return Err(e),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Location {
    pub path: PathBuf,
    pub canonical_path: PathBuf,
    pub key: String,
}

impl Location {
    pub fn new(path: &Path) -> Result<Self> {
        let path = std::path::absolute(path).map_err(|e| e.to_string())?;
        let canonical_path = canonical(&path).map_err(|e| e.to_string())?;
        let key = digest(canonical_path.to_string_lossy().as_bytes());
        Ok(Self {
            path,
            canonical_path,
            key,
        })
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Baseline {
    pub exists: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size_bytes: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mtime_ms: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub raw_sha256: Option<String>,
}

impl Baseline {
    pub fn from_bytes(bytes: &[u8], metadata: &fs::Metadata) -> Self {
        Self {
            exists: true,
            size_bytes: Some(bytes.len() as u64),
            mtime_ms: Some(timestamp(metadata.modified())),
            raw_sha256: Some(digest(bytes)),
        }
    }

    pub fn inspect(path: &Path) -> io::Result<Self> {
        let mut file = match File::open(path) {
            Ok(file) => file,
            Err(e) if e.kind() == ErrorKind::NotFound => return Ok(Self::default()),
            Err(e) => return Err(e),
        };
        Self::from_file(&mut file)
    }

    fn from_file(file: &mut File) -> io::Result<Self> {
        let metadata = file.metadata()?;
        let mut hash = Sha256::new();
        io::copy(file, &mut hash)?;
        Ok(Self {
            exists: true,
            size_bytes: Some(metadata.len()),
            mtime_ms: Some(timestamp(metadata.modified())),
            raw_sha256: Some(format!("{:x}", hash.finalize())),
        })
    }

    pub fn matches(&self, other: &Self) -> bool {
        self.exists == other.exists
            && (!self.exists || (self.raw_sha256.is_some() && self.raw_sha256 == other.raw_sha256))
    }
}

pub fn read_bytes(path: &Path) -> io::Result<(Vec<u8>, Baseline)> {
    let mut file = File::open(path)?;
    let before = file.metadata()?;
    let mut bytes = Vec::with_capacity(before.len().min(64 * 1024 * 1024) as usize);
    file.read_to_end(&mut bytes)?;
    let after = file.metadata()?;
    if bytes.len() as u64 != after.len() || before.modified().ok() != after.modified().ok() {
        return Err(io::Error::other("File changed while it was being read"));
    }
    let raw = Baseline::from_bytes(&bytes, &after);
    Ok((bytes, raw))
}

pub fn read_json<T: DeserializeOwned>(path: &Path) -> io::Result<Option<T>> {
    match fs::read(path) {
        Ok(bytes) => serde_json::from_slice::<T>(&bytes)
            .map(Some)
            .map_err(|e| io::Error::new(ErrorKind::InvalidData, e)),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

pub fn write_json(path: &Path, data: &impl Serialize) -> io::Result<()> {
    atomic_write(path, &serde_json::to_vec(data)?, None)
}

/// Move without REPLACE_EXISTING. A check followed by std::fs::rename can
/// overwrite a concurrent creator on Windows. MoveFileW also works on FAT.
pub fn move_new(source: &Path, destination: &Path) -> io::Result<()> {
    use windows::{Win32::Storage::FileSystem::MoveFileW, core::HSTRING};
    let from = HSTRING::from(source.as_os_str());
    let to = HSTRING::from(destination.as_os_str());
    if from.contains(&0) || to.contains(&0) {
        return Err(io::Error::new(ErrorKind::InvalidInput, "Invalid path"));
    }
    // SAFETY: both HSTRINGs stay alive for this synchronous Win32 call.
    unsafe { MoveFileW(&from, &to) }.map_err(|e| io::Error::from_raw_os_error(e.code().0 & 0xffff))
}

fn conflict() -> io::Error {
    io::Error::new(ErrorKind::AlreadyExists, "File changed on disk")
}

// FAT and some network shares cannot rename over an open file. Keep the write
// reservation until the last possible moment there. If the volume cannot be
// queried, keep the reservation and let the OS decide whether rename is safe.
fn requires_closed_destination(file: &File) -> bool {
    use std::os::windows::io::AsRawHandle;
    use windows::Win32::{
        Foundation::HANDLE, Storage::FileSystem::GetVolumeInformationByHandleW,
        System::SystemServices::FILE_SUPPORTS_POSIX_UNLINK_RENAME,
    };

    let mut flags = 0;
    // SAFETY: file owns the live handle, flags is the only requested output.
    let query = unsafe {
        GetVolumeInformationByHandleW(
            HANDLE(file.as_raw_handle()),
            None,
            None,
            None,
            Some(&mut flags),
            None,
        )
    };
    query.is_ok() && flags & FILE_SUPPORTS_POSIX_UNLINK_RENAME == 0
}

fn replace_once(source: &Path, target: &Path, expected: &Baseline) -> io::Result<()> {
    use std::os::windows::fs::OpenOptionsExt;
    use windows::Win32::Storage::FileSystem::{
        FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE,
    };

    // Hold the directory entry stable during the hash, including on slow reads.
    let mut current = match OpenOptions::new()
        .read(true)
        .share_mode((FILE_SHARE_READ | FILE_SHARE_WRITE).0)
        .open(target)
    {
        Err(e) if e.kind() == ErrorKind::NotFound => return Err(conflict()),
        result => result?,
    };
    // Reserve write access without modifying the old file. This excludes
    // concurrent editors, even a writer which allows its file to be replaced.
    // A second save from the same baseline has to retry and recheck the bytes.
    let reservation = OpenOptions::new()
        .write(true)
        .share_mode((FILE_SHARE_READ | FILE_SHARE_DELETE).0)
        .open(target)?;
    if !expected.matches(&Baseline::from_file(&mut current)?) {
        return Err(conflict());
    }
    let close_first = requires_closed_destination(&current);
    drop(current);
    if close_first {
        drop(reservation);
    }
    fs::rename(source, target)
}

/// Only replace a document after checking the exact version that was approved.
/// A missing baseline uses the OS no-replace operation, even for racing creators.
pub fn move_checked(source: &Path, target: &Path, expected: &Baseline) -> io::Result<()> {
    if !expected.exists {
        return move_new(source, target);
    }
    retry_sharing_violation(|| replace_once(source, target, expected))
}

fn retry_sharing_violation(mut operation: impl FnMut() -> io::Result<()>) -> io::Result<()> {
    for attempt in 0..=5 {
        match operation() {
            Err(err) if attempt < 5 && matches!(err.raw_os_error(), Some(5 | 32 | 33)) => {
                thread::sleep(Duration::from_millis(10 << attempt));
            }
            other => return other,
        }
    }
    unreachable!()
}

/// The temporary file and destination must be on the same volume. A failed write
/// or a conflicting edit leaves the last good file intact.
pub fn atomic_write(path: &Path, bytes: &[u8], baseline: Option<&Baseline>) -> io::Result<()> {
    let target = canonical(path)?;
    let directory = target
        .parent()
        .ok_or_else(|| io::Error::other("Missing parent directory"))?;
    if !directory.is_dir() {
        fs::create_dir_all(directory)?;
    }
    if let Ok(info) = target.metadata()
        && (!info.is_file() || info.permissions().readonly())
    {
        return Err(io::Error::new(
            ErrorKind::PermissionDenied,
            "Destination is not writable",
        ));
    }
    let temp = directory.join(format!(".mdre-{}.tmp", id()));
    let mut handle = OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(&temp)?;
    let result = (|| {
        handle.write_all(bytes)?;
        handle.sync_all()?;
        drop(handle);
        match baseline {
            Some(expected) => move_checked(&temp, &target, expected),
            None => retry_sharing_violation(|| fs::rename(&temp, &target)),
        }
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stale_and_missing_baselines_never_overwrite_external_changes() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("笔记").join("一.md");
        let pending = Baseline::default();
        atomic_write(&file, b"one", Some(&pending)).unwrap();
        let old = Baseline::inspect(&file).unwrap();
        fs::write(&file, b"two").unwrap();
        for expected in [pending, old] {
            let error = atomic_write(&file, b"three", Some(&expected)).unwrap_err();
            assert_eq!(error.kind(), ErrorKind::AlreadyExists);
            assert_eq!(fs::read(&file).unwrap(), b"two");
        }
        assert_eq!(fs::read_dir(file.parent().unwrap()).unwrap().count(), 1);
    }

    #[test]
    fn state_identities_match_existing_sha256_and_canonical_paths() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("pending.md");
        let before = Location::new(&path).unwrap();
        fs::write(&path, b"body").unwrap();
        assert_eq!(before, Location::new(&path).unwrap());
        assert_eq!(
            digest(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }
}
