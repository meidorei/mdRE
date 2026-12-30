mod apply;
mod diagnostics;
mod feed;
mod network;

use crate::desktop::{Host, lock};
pub use apply::apply;
use feed::{Envelope, PUBLIC, VERSION};
use mdre::storage::{Result, read_json, write_json};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    fs::{self, OpenOptions},
    os::windows::fs::{MetadataExt, OpenOptionsExt},
    path::{Path, PathBuf},
    process::Command,
    sync::Mutex,
    thread,
    time::Duration,
};
use tauri::{AppHandle, Manager};
use uuid::Uuid;

#[derive(Serialize, Deserialize, Clone)]
struct Preferences {
    automatic: bool,
    seen: String,
    pending: Option<String>,
}

struct State {
    preferences: Preferences,
    phase: &'static str,
    version: Option<String>,
    progress: u64,
    ready: Option<(Uuid, Envelope)>,
    prompted: bool,
    intro: bool,
}

pub struct Updates {
    root: Option<PathBuf>,
    path: PathBuf,
    state: Mutex<State>,
}

fn stage_directory(stage: &Path) -> bool {
    fs::symlink_metadata(stage).is_ok_and(|m| m.is_dir() && m.file_attributes() & 0x400 == 0)
}

fn cleanup(stage: &Path) -> bool {
    if stage_directory(stage) {
        for name in ["setup.exe", "plan.json", "ready.json"] {
            if let Err(error) = fs::remove_file(stage.join(name))
                && error.kind() != std::io::ErrorKind::NotFound
            {
                return false;
            }
        }
        // Never delete a nonempty folder (including backups from a failed rollback).
        let _ = fs::remove_dir(stage);
    }
    true
}

fn verified_setup(
    stage: &Path,
    envelope: &Envelope,
    version: &str,
    key: &str,
) -> Result<(fs::File, String)> {
    let info = envelope.verify(key)?;
    let exe = stage.join("setup.exe");
    if !feed::newer(&info.version, version)?
        || !stage_directory(stage)
        || !diagnostics::regular(&exe)
    {
        return Err("invalid update target".into());
    }
    let mut file = OpenOptions::new()
        .read(true)
        .share_mode(1)
        .open(exe)
        .map_err(|e| format!("open setup.exe: {e}"))?;
    if file
        .metadata()
        .map_err(|e| format!("stat setup.exe: {e}"))?
        .len()
        != info.size
        || feed::hash(&mut file).map_err(|e| format!("hash setup.exe: {e}"))? != info.sha256
    {
        return Err("setup.exe size or SHA-256 mismatch".into());
    }
    Ok((file, info.version))
}

fn download_manifest(stage: &Path) -> Result<Envelope> {
    let path = stage.join("ready.json");
    if !diagnostics::regular(&path)
        || fs::metadata(&path).map_err(|_| "ready.json")?.len() > 256 * 1024
    {
        return Err("invalid ready.json".into());
    }
    read_json(&path)
        .map_err(|e| format!("read ready.json: {e}"))?
        .ok_or_else(|| "missing ready.json".into())
}

fn restore_download(stage: &Path, version: &str, key: &str) -> Result<(Envelope, String)> {
    let env = download_manifest(stage)?;
    let (_, version) = verified_setup(stage, &env, version, key)?;
    Ok((env, version))
}

impl Updates {
    pub fn log(&self, message: impl std::fmt::Display) {
        diagnostics::record(&self.path, message);
    }

    pub fn new(profile: &Path, development: bool) -> Self {
        let root = std::env::current_exe()
            .ok()
            .and_then(|p| p.parent().map(Path::to_owned))
            .filter(|root| !development && apply::installed(root));
        Self::load(profile, root, VERSION, PUBLIC)
    }

    fn load(profile: &Path, root: Option<PathBuf>, version: &str, key: &str) -> Self {
        let path = profile.join("updates.json");
        let saved = read_json::<Preferences>(&path);
        let mut preferences = saved
            .as_ref()
            .ok()
            .and_then(|p| p.clone())
            .unwrap_or_else(|| Preferences {
                automatic: saved.is_ok(),
                seen: version.into(),
                pending: None,
            });
        let intro = feed::upgraded(version, &preferences.seen).unwrap_or(false);
        let mut phase = "idle";
        let mut ready = None;
        let mut candidate = None;
        if let Some(root) = &root {
            let pending = preferences
                .pending
                .as_ref()
                .and_then(|s| Uuid::parse_str(s).ok());
            if let Some(stage) = pending {
                let dir = root.join(apply::stage_name(stage));
                if stage_directory(&dir) && dir.join("plan.json").is_file() {
                    diagnostics::collect(&path, &dir);
                    // A skipped What's New dialog can leave 'seen' out of date.
                    // Only legacy installers lack a separate signed download record.
                    let incomplete = download_manifest(&dir)
                        .and_then(|env| env.verify(key))
                        .and_then(|info| feed::newer(&info.version, version))
                        .unwrap_or(!intro);
                    if incomplete {
                        phase = "failed";
                        diagnostics::record(&path, format_args!("update {stage} incomplete"));
                    }
                } else if stage_directory(&dir) && dir.join("ready.json").is_file() {
                    // Later leaves a download, never an instruction to install it.
                    match restore_download(&dir, version, key) {
                        Ok((env, v)) => {
                            candidate = Some(v);
                            ready = Some((stage, env));
                            phase = "ready";
                        }
                        Err(e) => {
                            diagnostics::record(
                                &path,
                                format_args!("restore {stage} rejected: {e}"),
                            );
                            phase = "invalid";
                        }
                    }
                }
                // After an immediate restart NSIS may still be exiting.
                if ready.is_none() && !cleanup(&dir) {
                    thread::spawn(move || {
                        for _ in 0..10 {
                            thread::sleep(Duration::from_secs(1));
                            if cleanup(&dir) {
                                break;
                            }
                        }
                    });
                }
            }
            if matches!(saved, Ok(None)) || (ready.is_none() && preferences.pending.is_some()) {
                preferences.pending = None;
                if let Err(e) = write_json(&path, &preferences) {
                    diagnostics::record(&path, format_args!("write updates.json: {e}"));
                }
            }
        }
        Self {
            root,
            path,
            state: Mutex::new(State {
                preferences,
                phase,
                version: candidate,
                progress: if ready.is_some() { 100 } else { 0 },
                ready,
                prompted: false,
                intro,
            }),
        }
    }

    // All editors receive the broadcast. Only the foreground editor may
    // consume this reminder, once per download or explicit application launch.
    pub fn claim_prompt(&self, version: &str) -> bool {
        let mut state = lock(&self.state);
        if state.phase != "ready" || state.version.as_deref() != Some(version) || state.prompted {
            return false;
        }
        state.prompted = true;
        true
    }

    fn take_intro(&self, version: &str) -> Result<bool> {
        let mut state = lock(&self.state);
        if !state.intro || self.root.is_none() {
            return Ok(false);
        }
        self.save(&mut state, |p| p.seen = version.into())?;
        state.intro = false;
        Ok(true)
    }

    fn status(&self) -> Value {
        let s = lock(&self.state);
        json!({
            "automatic": s.preferences.automatic, "packaged": self.root.is_some(),
            "signed": self.root.is_some() && !PUBLIC.trim().is_empty(),
            "phase": s.phase, "version": s.version, "progress": s.progress,
        })
    }

    fn save(&self, state: &mut State, change: impl FnOnce(&mut Preferences)) -> Result<()> {
        let mut prefs = state.preferences.clone();
        change(&mut prefs);
        write_json(&self.path, &prefs).map_err(|e| {
            self.log(format_args!("write updates.json: {e}"));
            "storage"
        })?;
        state.preferences = prefs;
        Ok(())
    }

    pub fn start(app: &AppHandle) {
        if app.state::<Host>().updates.root.is_none() {
            return;
        }
        let app = app.clone();
        thread::spawn(move || {
            thread::sleep(Duration::from_secs(15));
            loop {
                app.state::<Host>().check_update(true, true);
                thread::sleep(Duration::from_secs(3600));
            }
        });
    }

    // Reserve a verified, read-locked executable before starting the normal
    // close dialogue. A canceled close drops the handle without ever spawning.
    fn ready(&self) -> Result<Option<Installer>> {
        let state = lock(&self.state);
        let Some((id, env)) = &state.ready else {
            return Ok(None);
        };
        let stage = self
            .root
            .as_ref()
            .ok_or("target")?
            .join(apply::stage_name(*id));
        let (file, _) = verified_setup(&stage, env, VERSION, PUBLIC)?;
        Ok(Some(Installer {
            _lock: file,
            exe: stage.join("setup.exe"),
            envelope: env.clone(),
        }))
    }
}

pub struct Installer {
    _lock: fs::File,
    exe: PathBuf,
    envelope: Envelope,
}

impl Installer {
    pub fn launch(self, profile: Option<PathBuf>) -> std::io::Result<()> {
        let stage = self.exe.parent().unwrap();
        write_json(
            &stage.join("plan.json"),
            &apply::Plan {
                envelope: self.envelope,
                restart: true,
                profile,
                parent_pid: Some(std::process::id()),
            },
        )
        .map_err(|e| std::io::Error::new(e.kind(), format!("write plan.json: {e}")))?;
        Command::new(&self.exe)
            .current_dir(stage)
            .args(["/S", "/MDREUPDATE"])
            .spawn()?;
        Ok(())
    }
}

impl Host {
    pub fn reserve_update(&self) -> Result<Installer> {
        match self.updates.ready() {
            Ok(reservation) => reservation.ok_or_else(|| "No verified update".into()),
            Err(error) => {
                self.updates
                    .log(format_args!("restart verification failed: {error}"));
                let mut state = lock(&self.updates.state);
                state.phase = "invalid";
                if let Some((id, _)) = state.ready.take()
                    && let Some(root) = self.updates.root.as_ref()
                {
                    cleanup(&root.join(apply::stage_name(id)));
                }
                drop(state);
                self.notify_update();
                Err(error)
            }
        }
    }

    fn notify_update(&self) {
        self.broadcast("mt::updates::changed", json!([self.updates.status()]));
    }

    pub fn update_command(&self, action: &str, value: &Value) -> Result<Value> {
        let updates = &self.updates;
        match action {
            "mt::updates::intro" => return updates.take_intro(VERSION).map(Value::Bool),
            "mt::updates::automatic" => {
                let on = value.as_bool().ok_or("Expected boolean")?;
                let mut state = lock(&updates.state);
                updates.save(&mut state, |p| p.automatic = on)?;
                drop(state);
                self.notify_update();
            }
            "mt::updates::check" => self.check_update(false, false),
            "mt::updates::download" => self.check_update(false, true),
            "mt::updates::status" => {}
            _ => return Err("Unknown update action".into()),
        }
        Ok(updates.status())
    }

    fn check_update(&self, background: bool, download: bool) {
        let mut state = lock(&self.updates.state);
        if matches!(state.phase, "checking" | "downloading" | "ready")
            || (background && (!state.preferences.automatic || state.phase == "failed"))
        {
            return;
        }
        state.phase = "checking";
        state.version = None;
        state.progress = 0;
        drop(state);
        self.notify_update();
        let result = self.fetch_update(background, download);
        if let Err(e) = &result {
            if e == "paused" {
                self.updates.log("automatic download paused");
            } else {
                self.updates.log(format_args!("check/download failed: {e}"));
            }
        }
        let phase = match result {
            Ok(phase) => phase,
            Err(e)
                if matches!(
                    e.as_str(),
                    "signature"
                        | "manifest"
                        | "key"
                        | "setup.exe size mismatch"
                        | "setup.exe SHA-256 mismatch"
                ) =>
            {
                "invalid"
            }
            Err(e) if e == "paused" => "available",
            Err(_) => "error",
        };
        lock(&self.updates.state).phase = phase;
        self.notify_update();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn upgrade_intro_once_across_windows_and_restarts_and_opt_out_survives() {
        let dir = tempfile::tempdir().unwrap();
        let load = |v| Updates::load(dir.path(), Some(dir.path().to_owned()), v, PUBLIC);
        let old = load("1.0.0-dev");
        assert!(!old.take_intro("1.0.0-dev").unwrap());
        old.save(&mut lock(&old.state), |p| p.automatic = false)
            .unwrap();
        let updated = load("1.0.0");
        assert_eq!(updated.status()["automatic"], false);
        assert!(updated.take_intro("1.0.0").unwrap());
        assert!(!updated.take_intro("1.0.0").unwrap());
        assert!(!load("1.0.0").take_intro("1.0.0").unwrap());
        assert!(!load("0.9.0").take_intro("0.9.0").unwrap());
    }

    #[test]
    fn later_keeps_a_verified_download_without_an_install_plan_and_prompts_once_per_run() {
        let dir = tempfile::tempdir().unwrap();
        let (public, env) = feed::signed_setup();
        let load = || Updates::load(dir.path(), Some(dir.path().to_owned()), "1.0.0", public);
        let id = Uuid::new_v4();
        let stage = dir.path().join(apply::stage_name(id));
        fs::create_dir(&stage).unwrap();
        let setup = stage.join("setup.exe");
        fs::write(&setup, "setup").unwrap();
        write_json(&stage.join("ready.json"), &env).unwrap();
        let old = load();
        old.save(&mut lock(&old.state), |p| p.pending = Some(id.to_string()))
            .unwrap();
        for _ in 0..2 {
            let host = load();
            assert_eq!(host.status()["phase"], "ready");
            assert_eq!(host.status()["version"], "2.4.5");
            assert!(!host.claim_prompt("wrong"));
            assert!(host.claim_prompt("2.4.5"));
            assert!(!host.claim_prompt("2.4.5"));
            drop(host);
            assert!(!stage.join("plan.json").exists());
            assert_eq!(fs::read(&setup).unwrap(), b"setup");
        }
        let (lock, _) = verified_setup(&stage, &env, "1.0.0", public).unwrap();
        assert!(fs::write(&setup, "other").is_err());
        drop(lock);
        fs::write(&setup, "other").unwrap();
        let host = load();
        assert_eq!(host.status()["phase"], "invalid");
        assert!(!host.claim_prompt("2.4.5"));
        assert!(!stage.exists());
        let log = fs::read_to_string(dir.path().join("updates.log")).unwrap();
        assert!(log.contains("setup.exe size or SHA-256 mismatch"));
    }

    #[test]
    fn an_unseen_previous_version_does_not_mask_an_install_failure() {
        let dir = tempfile::tempdir().unwrap();
        let (public, env) = feed::signed_setup();
        let load = |v| Updates::load(dir.path(), Some(dir.path().to_owned()), v, public);
        let original = load("1.0.0");
        let id = Uuid::new_v4();
        let stage = dir.path().join(apply::stage_name(id));
        fs::create_dir(&stage).unwrap();
        write_json(&stage.join("ready.json"), &env).unwrap();
        fs::write(stage.join("plan.json"), "{}").unwrap();
        original
            .save(&mut lock(&original.state), |p| {
                p.pending = Some(id.to_string())
            })
            .unwrap();
        assert_eq!(load("1.5.0").status()["phase"], "failed");
        let log = fs::read_to_string(dir.path().join("updates.log")).unwrap();
        assert!(log.contains("no apply result recorded"));
    }

    #[test]
    fn interrupted_update_reports_once_and_keeps_recovery_files() {
        let dir = tempfile::tempdir().unwrap();
        let load = || Updates::load(dir.path(), Some(dir.path().to_owned()), "1.0.0", PUBLIC);
        let old = load();
        let id = Uuid::new_v4();
        let stage = dir.path().join(apply::stage_name(id));
        fs::create_dir(&stage).unwrap();
        for name in ["plan.json", "setup.exe", "backup"] {
            fs::write(stage.join(name), "test").unwrap();
        }
        diagnostics::report(
            &stage,
            "move original mdre.exe: sharing violation (os error 32)",
        );
        old.save(&mut lock(&old.state), |p| p.pending = Some(id.to_string()))
            .unwrap();
        assert_eq!(load().status()["phase"], "failed");
        assert!(!stage.join("setup.exe").exists());
        assert!(!stage.join(diagnostics::REPORT).exists());
        assert!(stage.join("backup").is_file());
        assert_eq!(load().status()["phase"], "idle");
        let log = fs::read_to_string(dir.path().join("updates.log")).unwrap();
        assert_eq!(log.matches("move original mdre.exe").count(), 1);
        assert!(log.contains("os error 32"));
        assert!(log.contains(&id.to_string()));
    }
}
