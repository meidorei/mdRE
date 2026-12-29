mod apply;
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
    intro: bool,
}

pub struct Updates {
    root: Option<PathBuf>,
    path: PathBuf,
    state: Mutex<State>,
}

fn cleanup(stage: &Path) -> bool {
    if fs::symlink_metadata(stage).is_ok_and(|m| m.is_dir() && m.file_attributes() & 0x400 == 0) {
        for name in ["setup.exe", "plan.json"] {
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

impl Updates {
    pub fn new(profile: &Path, development: bool) -> Self {
        let root = std::env::current_exe()
            .ok()
            .and_then(|p| p.parent().map(Path::to_owned))
            .filter(|root| !development && apply::installed(root));
        Self::load(profile, root, VERSION)
    }

    fn load(profile: &Path, root: Option<PathBuf>, version: &str) -> Self {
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
        if let Some(root) = &root {
            let pending = preferences.pending.take();
            if let Some(stage) = pending.as_ref().and_then(|s| Uuid::parse_str(s).ok()) {
                let dir = root.join(apply::stage_name(stage));
                if !intro && dir.join("plan.json").is_file() {
                    phase = "failed";
                }
                // After an immediate restart NSIS may still be exiting.
                if !cleanup(&dir) {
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
            if matches!(saved, Ok(None)) || pending.is_some() {
                let _ = write_json(&path, &preferences);
            }
        }
        Self {
            root,
            path,
            state: Mutex::new(State {
                preferences,
                phase,
                version: None,
                progress: 0,
                ready: None,
                intro,
            }),
        }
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
        write_json(&self.path, &prefs).map_err(|_| "storage")?;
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
    pub fn ready(&self, restart: bool) -> Result<Option<Installer>> {
        let state = lock(&self.state);
        let Some((id, env)) = &state.ready else {
            return Ok(None);
        };
        if !restart && !state.preferences.automatic {
            return Ok(None);
        }
        let info = env.verify(PUBLIC)?;
        let stage = self
            .root
            .as_ref()
            .ok_or("target")?
            .join(apply::stage_name(*id));
        let exe = stage.join("setup.exe");
        let mut file = OpenOptions::new()
            .read(true)
            .share_mode(1)
            .open(&exe)
            .map_err(|_| "file")?;
        if file.metadata().map_err(|_| "file")?.len() != info.size
            || !feed::newer(&info.version, VERSION)?
            || feed::hash(&mut file).map_err(|_| "file")? != info.sha256
        {
            return Err("signature".into());
        }
        Ok(Some(Installer {
            _lock: file,
            exe,
            envelope: env.clone(),
            restart,
        }))
    }
}

pub struct Installer {
    _lock: fs::File,
    exe: PathBuf,
    envelope: Envelope,
    restart: bool,
}

impl Installer {
    pub fn launch(self, profile: Option<PathBuf>) -> std::io::Result<()> {
        let stage = self.exe.parent().unwrap();
        write_json(
            &stage.join("plan.json"),
            &apply::Plan {
                envelope: self.envelope,
                restart: self.restart,
                profile,
            },
        )?;
        Command::new(&self.exe)
            .current_dir(stage)
            .args(["/S", "/MDREUPDATE"])
            .spawn()?;
        Ok(())
    }
}

impl Host {
    pub fn reserve_update(&self, restart: bool) -> Result<Option<Installer>> {
        match self.updates.ready(restart) {
            Ok(reservation) => Ok(reservation),
            Err(error) => {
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
        let phase = match self.fetch_update(background, download) {
            Ok(phase) => phase,
            Err(e) if matches!(e.as_str(), "signature" | "manifest" | "key") => "invalid",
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
        let load = |v| Updates::load(dir.path(), Some(dir.path().to_owned()), v);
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
    fn interrupted_update_reports_once_and_keeps_recovery_files() {
        let dir = tempfile::tempdir().unwrap();
        let load = || Updates::load(dir.path(), Some(dir.path().to_owned()), "1.0.0");
        let old = load();
        let id = Uuid::new_v4();
        let stage = dir.path().join(apply::stage_name(id));
        fs::create_dir(&stage).unwrap();
        for name in ["plan.json", "setup.exe", "backup"] {
            fs::write(stage.join(name), "test").unwrap();
        }
        old.save(&mut lock(&old.state), |p| p.pending = Some(id.to_string()))
            .unwrap();
        assert_eq!(load().status()["phase"], "failed");
        assert!(!stage.join("setup.exe").exists());
        assert!(stage.join("backup").is_file());
        assert_eq!(load().status()["phase"], "idle");
    }
}
