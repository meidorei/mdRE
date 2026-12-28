//! Compare the full event payload against the exact ripgrep in the Windows
//! package. Traversal is parallel, so only the order between files may vary.
use mdre::search::{Matches, SearchRequest};
use serde_json::{Value, json};
use std::{
    fs,
    path::Path,
    process::Command,
    sync::{atomic::AtomicBool, mpsc},
};

fn sorted(mut list: Vec<Value>) -> Vec<Value> {
    list.sort_by_cached_key(|item| {
        item.as_str()
            .or_else(|| item["filePath"].as_str())
            .unwrap()
            .to_owned()
    });
    list
}

fn compare(root: &Path, mode: &str, pattern: &str, options: Value) {
    let request: SearchRequest = serde_json::from_value(json!({
        "searchId": "test", "mode": mode, "directories":[root], "pattern":pattern, "options":options
    }))
    .unwrap();
    // Compare with the same package selected by scripts/windows.mjs, even
    // when an isolated worktree reuses an existing dependency directory.
    let rg = std::env::var_os("MDRE_RIPGREP_WIN_X64_DIR")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|| {
            Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../../../node_modules/@vscode/ripgrep-win32-x64")
        })
        .join("bin/rg.exe");
    let out = Command::new(
        rg.canonicalize()
            .expect("Local Windows ripgrep must be available"),
    )
    .args(request.args(root).unwrap())
    .env_remove("RIPGREP_CONFIG_PATH")
    .current_dir(root)
    .output()
    .unwrap();
    assert!(
        matches!(out.status.code(), Some(0 | 1)),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    let mut expected = vec![];
    let mut state = Matches::default();
    for line in out
        .stdout
        .split(|&b| b == b'\n')
        .filter(|line| !line.is_empty())
    {
        if mode == "files" {
            expected.push(Value::String(
                String::from_utf8_lossy(line)
                    .trim_end_matches('\r')
                    .to_owned(),
            ));
        } else if let Some(item) = state.read(line).unwrap() {
            expected.push(serde_json::to_value(item).unwrap());
        }
    }
    let (tx, rx) = mpsc::sync_channel(512);
    request
        .native_search(root, &tx, &AtomicBool::new(false))
        .expect("expected in-process search")
        .unwrap();
    drop(tx);
    let actual = rx
        .iter()
        .map(|item| serde_json::to_value(item).unwrap())
        .collect();
    assert_eq!(
        sorted(actual),
        sorted(expected),
        "mode={mode}, pattern={pattern:?}, options={options}"
    );
}

#[test]
fn native_matches_bundled_ripgrep() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("文稿 #1");
    fs::create_dir_all(root.join("资料")).unwrap();
    fs::create_dir(root.join(".git")).unwrap();
    fs::write(root.join(".gitignore"), "git.md\n").unwrap();
    fs::write(root.join(".ignore"), "ignored.md\n").unwrap();
    fs::write(root.join(".rgignore"), "rg.md\n").unwrap();
    for name in [
        "git.md",
        "ignored.md",
        "rg.md",
        "notes.MD",
        "plain.txt",
        ".hidden.md",
        "资料/note.md",
        "资料/file.md",
    ] {
        fs::write(
            root.join(name),
            "Hi🦀needleNEEDLE\r\n\r\n中文 needle_NEEDLE needle 中文\r\nneedle",
        )
        .unwrap();
    }
    fs::write(root.join("large.md"), "中文 needle ".repeat(120)).unwrap();
    fs::write(root.join("binary.md"), b"needle\0binary").unwrap();
    fs::write(root.join("invalid.md"), b"bad \xffneedle\n").unwrap();
    let utf16 = "\u{feff}🦀 needle\r\n"
        .encode_utf16()
        .flat_map(u16::to_le_bytes)
        .collect::<Vec<_>>();
    fs::write(root.join("UTF-16.md"), utf16).unwrap();
    for options in [
        json!({}),
        json!({"inclusions":["*.md"]}),
        json!({"includeHidden":true,"noIgnore":true}),
        json!({"includeHidden":true,"inclusions":["*.md","*.txt"],"exclusions":["资料","git.md"]}),
        json!({"inclusions":["文稿 #1/资料/*.md"],"isCaseSensitive":true}),
        json!({"inclusions":["*ote*.md"], "followSymlinks": true}),
        json!({"isWholeWord":true, "maxFileSize":120}),
    ] {
        compare(&root, "files", "", options.clone());
        compare(&root, "text", "needle", options.clone());
        compare(&root, "text", "中文", options.clone());
        compare(&root, "text", "🦀", options);
    }
}

#[test]
fn cancelled_search_does_not_deliver_matches_or_start_fallback() {
    let temp = tempfile::tempdir().unwrap();
    fs::write(temp.path().join("draft.md"), "needle\n").unwrap();
    let (tx, rx) = mpsc::sync_channel(1);
    let mut request: SearchRequest = serde_json::from_value(json!({
        "searchId": "test", "mode":"text","directories":[temp.path()], "pattern":"needle"
    }))
    .unwrap();
    request
        .native_search(temp.path(), &tx, &AtomicBool::new(true))
        .unwrap()
        .unwrap();
    assert!(rx.try_recv().is_err());
    request.mode = "files".to_string();
    request
        .native_search(temp.path(), &tx, &AtomicBool::new(true))
        .unwrap()
        .unwrap();
    assert!(rx.try_recv().is_err());
}
