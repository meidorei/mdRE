//! Windows desktop file operations shared by the editor, sidebar and export.
use crate::storage::{atomic_write, canonical, id, move_new, read_json, timestamp, write_json};
use base64::{
    Engine,
    engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD},
};
use serde_json::{Value, json};
use sha1::{Digest, Sha1};
use std::{
    collections::HashSet,
    env,
    fs::{self, File},
    io::{self, Read, Write},
    os::windows::fs::MetadataExt,
    path::{Path, PathBuf},
};

pub const IMAGES: &[&str] = &["jpeg", "jpg", "png", "gif", "svg", "webp"];

pub fn extension(path: &Path) -> String {
    path.extension()
        .unwrap_or_default()
        .to_string_lossy()
        .to_lowercase()
}

pub fn stat(path: &Path) -> io::Result<Value> {
    let meta = path.metadata()?;
    Ok(json!({
        "size": meta.len(), "birthtimeMs":timestamp(meta.created()),
        "mtimeMs":timestamp(meta.modified()), "ctimeMs":timestamp(meta.modified()),
        "isFile":meta.is_file(),"isDirectory":meta.is_dir(),"isSymbolicLink":meta.is_symlink()
    }))
}

pub fn list(path: &Path) -> io::Result<Vec<String>> {
    let mut files = fs::read_dir(path)?
        .map(|entry| entry.map(|e| e.file_name().to_string_lossy().into_owned()))
        .collect::<io::Result<Vec<_>>>()?;
    files.sort();
    Ok(files)
}

fn is_reparse(meta: &fs::Metadata) -> bool {
    meta.file_attributes() & 0x400 != 0
}

pub fn empty(path: &Path) -> io::Result<()> {
    let real = canonical(path)?;
    if real.parent().is_none() || path.symlink_metadata().is_ok_and(|m| is_reparse(&m)) {
        return Err(io::Error::other("Refusing to empty a root or junction"));
    }
    fs::create_dir_all(path)?;
    for entry in fs::read_dir(path)? {
        let entry = entry?;
        let path = entry.path();
        let meta = path.symlink_metadata()?;
        if meta.file_attributes() & 0x10 == 0 {
            fs::remove_file(path)?;
        } else if is_reparse(&meta) {
            fs::remove_dir(path)?;
        } else {
            fs::remove_dir_all(path)?;
        }
    }
    Ok(())
}

pub fn copy(source: &Path, dest: &Path) -> io::Result<()> {
    let src = canonical(source)?;
    let out = canonical(dest)?;
    if out.starts_with(&src) || same_file::is_same_file(&src, &out).unwrap_or(false) {
        return Err(io::Error::other("Cannot copy a path onto or inside itself"));
    }
    if src.is_file() {
        if let Some(parent) = out.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::copy(&src, &out)?;
    } else {
        fs::create_dir_all(&out)?;
        for entry in fs::read_dir(&src)? {
            let entry = entry?;
            if is_reparse(&entry.path().symlink_metadata()?) {
                return Err(io::Error::other("Cannot recursively follow a junction"));
            }
            copy(&entry.path(), &out.join(entry.file_name()))?;
        }
    }
    Ok(())
}

/// Legacy image names use the SHA-1 of the original bytes, preserving extension
/// case. Stage beside the destination, and never overwrite a concurrent copy.
pub fn copy_hashed(source: &Path, directory: &Path) -> io::Result<PathBuf> {
    let mut reader = File::open(source)?;
    let temp = directory.join(format!(".{}.tmp", id()));
    let mut output = File::create_new(&temp)?;
    let result = (|| {
        let mut hash = Sha1::new();
        let mut chunk = [0u8; 64 * 1024];
        loop {
            let n = reader.read(&mut chunk)?;
            if n == 0 {
                break;
            }
            output.write_all(&chunk[..n])?;
            hash.update(&chunk[..n]);
        }
        output.sync_all()?;
        drop(output);
        let mut dest = directory.join(format!("{:x}", hash.finalize()));
        if let Some(ext) = source.extension() {
            dest.set_extension(ext);
        }
        match move_new(&temp, &dest) {
            Ok(()) => (),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists && dest.is_file() => {
                fs::remove_file(&temp)?
            }
            Err(e) => return Err(e),
        }
        Ok(dest)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result
}

pub fn read_encoded(bytes: &[u8], encoding: &str) -> io::Result<String> {
    Ok(
        match encoding.to_ascii_lowercase().replace('-', "").as_str() {
            "utf8" => String::from_utf8_lossy(bytes).into_owned(),
            "base64" => STANDARD.encode(bytes),
            "base64url" => URL_SAFE_NO_PAD.encode(bytes),
            "hex" => bytes.iter().map(|n| format!("{n:02x}")).collect(),
            "latin1" | "binary" => bytes.iter().map(|n| char::from(*n)).collect(),
            "ascii" => bytes.iter().map(|n| char::from(n & 0x7f)).collect(),
            "utf16le" | "ucs2" => String::from_utf16_lossy(
                &bytes
                    .as_chunks::<2>()
                    .0
                    .iter()
                    .map(|&word| u16::from_le_bytes(word))
                    .collect::<Vec<_>>(),
            ),
            _ => return Err(io::Error::other("Unsupported encoding")),
        },
    )
}

pub fn write(path: &Path, bytes: &[u8], create_parent: bool) -> io::Result<()> {
    if !create_parent
        && !std::path::absolute(path)?
            .parent()
            .is_some_and(Path::is_dir)
    {
        return Err(io::Error::new(io::ErrorKind::NotFound, "Missing parent"));
    }
    atomic_write(path, bytes, None)
}

pub fn command(name: &str) -> Option<PathBuf> {
    if name.trim().is_empty() || name.contains(['/', '\\', ':', '\0']) || matches!(name, "." | "..")
    {
        return None;
    }
    let mut paths = env::var_os("PATH")
        .map(|s| env::split_paths(&s).collect::<Vec<_>>())
        .unwrap_or_default();
    for (var, suffix) in [
        ("LOCALAPPDATA", "Microsoft/WindowsApps"),
        ("USERPROFILE", "scoop/shims"),
        ("ProgramData", "chocolatey/bin"),
        ("APPDATA", "npm"),
    ] {
        if let Some(base) = env::var_os(var) {
            paths.push(PathBuf::from(base).join(suffix));
        }
    }
    for folder in paths.into_iter().filter(|dir| dir.is_absolute()) {
        for suffix in [".exe", ".com", ".cmd", ".bat", ""] {
            let path = folder.join(format!("{name}{suffix}"));
            if path.is_file() {
                return Some(path);
            }
        }
    }
    None
}

pub fn pandoc(resources: &Path) -> Option<PathBuf> {
    if let Some(custom) = env::var_os("MARKTEXT_PANDOC").filter(|s| !s.is_empty()) {
        let path = PathBuf::from(custom);
        return (path.is_file() && !matches!(extension(&path).trim(), "bat" | "cmd"))
            .then_some(path);
    }
    let bundled = resources.join("resources/pandoc/pandoc.exe");
    if bundled.is_file() {
        return Some(bundled);
    }
    for var in ["ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"] {
        if let Some(dir) = env::var_os(var) {
            let path = PathBuf::from(dir).join("Pandoc/pandoc.exe");
            if path.is_file() {
                return Some(path);
            }
        }
    }
    command("pandoc.exe")
}

/// The persisted list includes disconnected drives. Only live entries are
/// visible in the menu, while a file removed from a live directory is pruned.
pub fn recent(directory: &Path, update: impl FnOnce(&mut Vec<PathBuf>)) -> io::Result<Value> {
    let path = directory.join("recently-used-documents.json");
    let original: Vec<PathBuf> = read_json(&path)?.unwrap_or_default();
    let mut paths = original.clone();
    update(&mut paths);
    let mut seen = HashSet::new();
    let mut entries = Vec::new();
    paths.retain(|p| {
        if p.as_os_str().is_empty() || !seen.insert(p.clone()) {
            return false;
        }
        if let Ok(meta) = p.metadata() {
            entries.push(json!({"pathname":p, "isDirectory":meta.is_dir()}));
            return true;
        }
        !p.parent().is_some_and(Path::is_dir)
    });
    if paths != original {
        write_json(&path, &paths)?;
    }
    Ok(Value::Array(entries))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn identical_images_share_original_name_and_leave_no_staging_file() {
        let folder = tempfile::tempdir().unwrap();
        let source = folder.path().join("粘贴.PnG");
        fs::write(&source, b"abc").unwrap();
        for _ in 0..2 {
            let path = copy_hashed(&source, folder.path()).unwrap();
            assert!(path.ends_with("a9993e364706816aba3e25717850c26c9cd0d89d.PnG"));
            assert_eq!(fs::read(path).unwrap(), b"abc");
        }
        assert_eq!(list(folder.path()).unwrap().len(), 2);
    }

    #[test]
    fn recents_deduplicate_and_keep_unavailable_folders() {
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path();
        let file = root.join("新文件.md");
        let offline = root.join("离线").join("2.md");
        fs::write(&file, b"file").unwrap();
        let shown = recent(root, |paths| {
            paths.extend([
                file.clone(),
                file.clone(),
                offline.clone(),
                root.join("gone.md"),
            ])
        })
        .unwrap();
        assert_eq!(shown, json!([{"pathname":file,"isDirectory":false}]));
        assert_eq!(
            read_json::<Vec<PathBuf>>(&root.join("recently-used-documents.json"))
                .unwrap()
                .unwrap(),
            [file, offline]
        );
    }

    #[test]
    fn recursive_copy_preserves_bytes_and_rejects_self() {
        let dir = tempfile::tempdir().unwrap();
        let src = dir.path().join("a");
        let dest = dir.path().join("b");
        let file = src.join("c/test.md");
        assert!(write(&file, b"x", false).is_err());
        write(&file, b"abc", true).unwrap();
        assert!(copy(&src, &src.join("c")).is_err());
        copy(&src, &dest).unwrap();
        assert_eq!(fs::read(dest.join("c/test.md")).unwrap(), b"abc");
        empty(&dest).unwrap();
        assert_eq!(list(&dest).unwrap().len(), 0);
        assert!(file.is_file());
    }
}
