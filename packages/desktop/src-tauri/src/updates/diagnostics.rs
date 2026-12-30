//! Keep document paths, profile names, signatures and download URLs out of the log.
use super::feed::VERSION;
use std::{
    fmt::Display,
    fs::{self, File, OpenOptions},
    io::{self, Read, Write},
    os::windows::fs::{MetadataExt, OpenOptionsExt},
    path::Path,
};
use windows::Win32::{
    Storage::FileSystem::FILE_FLAG_OPEN_REPARSE_POINT, System::SystemInformation::GetSystemTime,
};

pub const REPORT: &str = "apply.log";
const ROTATE_AT: u64 = 512 * 1024;

pub fn regular(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|m| m.is_file() && m.file_attributes() & 0x400 == 0)
}

fn line(message: impl Display) -> String {
    // SAFETY: GetSystemTime returns the current UTC time by value.
    let t = unsafe { GetSystemTime() };
    let text = message.to_string().replace(['\r', '\n'], " ");
    format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}.{:03}Z v{VERSION} {text}\n",
        t.wYear, t.wMonth, t.wDay, t.wHour, t.wMinute, t.wSecond, t.wMilliseconds
    )
}

// Diagnostics are best effort. Never interrupt a save, restart or rollback for logging.
pub fn record(preferences: &Path, message: impl Display) -> bool {
    let path = preferences.with_file_name("updates.log");
    let write = || -> io::Result<()> {
        let mut file = OpenOptions::new()
            .append(true)
            .create(true)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT.0)
            .open(&path)?;
        let meta = file.metadata()?;
        if !meta.is_file() || meta.file_attributes() & 0x400 != 0 {
            return Err(io::Error::other("Invalid updates.log"));
        }
        if meta.len() >= ROTATE_AT {
            drop(file);
            fs::rename(&path, preferences.with_file_name("updates.previous.log"))?;
            file = File::create_new(&path)?;
        }
        file.write_all(line(message).as_bytes())
    };
    write().is_ok()
}

// The extracted helper does not trust a profile path from plan.json for writing.
// Leave the result beside the verified package until the host resumes.
pub fn report(stage: &Path, message: impl Display) -> Option<File> {
    let mut file = File::create_new(stage.join(REPORT)).ok()?;
    file.write_all(line(message).as_bytes()).ok()?;
    Some(file)
}

pub fn collect(preferences: &Path, stage: &Path) {
    let path = stage.join(REPORT);
    let mut message = String::new();
    if regular(&path)
        && let Ok(file) = File::open(&path)
        && file.take(4096).read_to_string(&mut message).is_ok()
        && !message.trim().is_empty()
    {
        if record(preferences, format_args!("helper: {}", message.trim())) {
            let _ = fs::remove_file(path);
        }
    } else {
        record(preferences, "setup.exe: no apply result recorded");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_the_helper_report_when_the_profile_log_is_unavailable() {
        let dir = tempfile::tempdir().unwrap();
        let stage = dir.path().join("stage");
        fs::create_dir(&stage).unwrap();
        let blocked = dir.path().join("updates.log");
        fs::create_dir(&blocked).unwrap();
        let preferences = dir.path().join("updates.json");
        report(&stage, "could not replace mdre.exe");
        collect(&preferences, &stage);
        super::super::cleanup(&stage);
        assert!(stage.join(REPORT).is_file());
        fs::remove_dir(&blocked).unwrap();
        collect(&preferences, &stage);
        assert!(!stage.join(REPORT).exists());
        assert!(
            fs::read_to_string(blocked)
                .unwrap()
                .contains("could not replace mdre.exe")
        );
    }

    #[test]
    fn rotates_the_profile_log_and_keeps_each_entry_on_one_line() {
        let dir = tempfile::tempdir().unwrap();
        let log = dir.path().join("updates.log");
        let previous = dir.path().join("updates.previous.log");
        fs::write(&previous, "older").unwrap();
        File::create(&log).unwrap().set_len(ROTATE_AT).unwrap();
        assert!(record(&dir.path().join("updates.json"), "new\r\nentry"));
        assert_eq!(fs::metadata(previous).unwrap().len(), ROTATE_AT);
        let content = fs::read_to_string(log).unwrap();
        assert_eq!(content.lines().count(), 1);
        assert!(content.contains("new  entry"));
    }
}
