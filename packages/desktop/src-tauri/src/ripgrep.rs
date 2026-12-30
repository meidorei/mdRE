use crate::desktop::{Host, lock, ripgrep};
use mdre::{
    search::{Matches, SearchItem, SearchRequest},
    storage::Result,
};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Read},
    os::windows::process::CommandExt,
    process::{Child, Command, Stdio},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicUsize, Ordering},
        mpsc::{self, SyncSender},
    },
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager, WebviewWindow};
use windows::Win32::System::Threading::CREATE_NO_WINDOW;

pub type Searches = HashMap<(String, String), Arc<Job>>;

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct Batch<'a> {
    search_id: &'a str,
    start: usize,
    items: Vec<SearchItem>,
}

#[derive(Default)]
pub struct Job {
    cancel: AtomicBool,
    children: Mutex<HashMap<usize, Child>>,
}

impl Job {
    fn stop(&self) {
        self.cancel.store(true, Ordering::Release);
        for child in lock(&self.children).values_mut() {
            let _ = child.kill();
        }
    }

    fn stopped(&self) -> bool {
        self.cancel.load(Ordering::Acquire)
    }

    fn run(&self, query: &SearchRequest, index: usize, tx: &SyncSender<SearchItem>) -> Result<()> {
        #[cfg(feature = "parity-tests")]
        if index == 0 {
            crate::test_timing::mark(&query.search_id, "scan");
        }
        let directory = &query.directories[index];
        let args = query.args(directory)?;
        if std::env::var_os("MARKTEXT_RIPGREP_PATH").is_none()
            && std::env::var_os("RIPGREP_CONFIG_PATH").is_none()
            && let Some(result) = query.native_search(directory, tx, &self.cancel)
        {
            return result;
        }
        let mut child = Command::new(ripgrep())
            .args(args)
            .current_dir(directory)
            .creation_flags(CREATE_NO_WINDOW.0)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| e.to_string())?;
        let stdout = child.stdout.take().unwrap();
        let stderr = child.stderr.take().unwrap();
        {
            let mut children = lock(&self.children);
            if self.stopped() {
                let _ = child.kill();
            }
            children.insert(index, child);
        }
        let errors = thread::spawn(move || {
            let mut message = Vec::new();
            let mut errors = BufReader::new(stderr);
            // Drain the pipe even for a long list of inaccessible files.
            let _ = errors.by_ref().take(65536).read_to_end(&mut message);
            let _ = std::io::copy(&mut errors, &mut std::io::sink());
            String::from_utf8_lossy(&message).into_owned()
        });
        let mut reader = BufReader::with_capacity(65536, stdout);
        let mut line = Vec::new();
        let mut matches = Matches::default();
        let reading: Result<()> = (|| {
            while !self.stopped() {
                line.clear();
                if reader
                    .read_until(b'\n', &mut line)
                    .map_err(|e| e.to_string())?
                    == 0
                {
                    break;
                }
                while matches!(line.last(), Some(b'\n' | b'\r')) {
                    line.pop();
                }
                if line.is_empty() {
                    continue;
                }
                let item = if query.mode == "files" {
                    Some(SearchItem::File(
                        String::from_utf8_lossy(&line).into_owned(),
                    ))
                } else {
                    matches.read(&line)?
                };
                if let Some(item) = item {
                    tx.send(item).map_err(|_| "Search closed")?;
                }
            }
            Ok(())
        })();
        drop(reader);
        let mut child = lock(&self.children)
            .remove(&index)
            .ok_or("Missing search process")?;
        if reading.is_err() || self.stopped() {
            let _ = child.kill();
        }
        let status = child.wait().map_err(|e| e.to_string())?;
        let errors = errors.join().unwrap_or_default();
        reading?;
        if !matches!(status.code(), Some(0 | 1)) && !self.stopped() {
            return Err(if errors.is_empty() {
                format!("Ripgrep exited with {status}")
            } else {
                errors
            });
        }
        Ok(())
    }

    fn search(&self, app: &AppHandle, label: &str, query: &SearchRequest) -> Vec<String> {
        let host = app.state::<Host>();
        let next = AtomicUsize::new(0);
        let errors = Mutex::new(Vec::new());
        // A bounded queue prevents multiple large workspaces filling memory
        // while the UI consumes prior results. Return the first match immediately.
        thread::scope(|scope| {
            let (tx, rx) = mpsc::sync_channel(128);
            for _ in 0..query.directories.len().min(4) {
                let tx = tx.clone();
                let next = &next;
                let errors = &errors;
                scope.spawn(move || {
                    while !self.stopped() {
                        let index = next.fetch_add(1, Ordering::Relaxed);
                        if index >= query.directories.len() {
                            break;
                        }
                        if let Err(error) = self.run(query, index, &tx) {
                            lock(errors).push(error);
                        }
                    }
                });
            }
            drop(tx);
            // Bound results across every root and worker, including CLI fallback.
            // Cancelling from the UI alone can race a whole queue of IPC batches.
            let limit = query.path_limit();
            let mut count = 0usize;
            while let Ok(item) = rx.recv() {
                if self.stopped() {
                    continue;
                }
                let mut items = vec![item];
                if count != 0 {
                    let deadline = Instant::now() + Duration::from_millis(8);
                    while items.len() < 64.min(limit - count) {
                        let Some(left) = deadline.checked_duration_since(Instant::now()) else {
                            break;
                        };
                        match rx.recv_timeout(left) {
                            Ok(item) => items.push(item),
                            Err(_) => break,
                        }
                    }
                }
                if self.stopped() {
                    continue;
                }
                let start = count;
                count += items.len();
                let payload = Batch {
                    search_id: &query.search_id,
                    start,
                    items,
                };
                #[cfg(feature = "parity-tests")]
                if start == 0 {
                    crate::test_timing::mark(&query.search_id, "first");
                }
                if !host.event(label, "mt::search-batch", [payload]) || count == limit {
                    self.stop();
                }
            }
        });
        errors.into_inner().unwrap_or_default()
    }
}

impl Host {
    pub fn start_search(&self, window: &WebviewWindow, value: Value) -> Result<Value> {
        let query: SearchRequest = serde_json::from_value(value).map_err(|e| e.to_string())?;
        #[cfg(feature = "parity-tests")]
        crate::test_timing::mark(&query.search_id, "authorize");
        for root in &query.directories {
            self.authorize(window.label(), root, crate::scope::Access::Search)?;
        }
        #[cfg(feature = "parity-tests")]
        crate::test_timing::mark(&query.search_id, "authorized");
        if query.search_id.is_empty() {
            return Err("Missing search id".into());
        }
        let key = (window.label().to_owned(), query.search_id.clone());
        let job = Arc::new(Job::default());
        let app = window.app_handle().clone();
        {
            let mut searches = lock(&self.searches);
            if searches.contains_key(&key) {
                return Err("Search already running".into());
            }
            searches.insert(key.clone(), job.clone());
        }
        let result = json!({"searchId":query.search_id});
        #[cfg(feature = "parity-tests")]
        crate::test_timing::mark(&query.search_id, "spawn");
        thread::spawn(move || {
            #[cfg(feature = "parity-tests")]
            crate::test_timing::mark(&query.search_id, "worker");
            let errors = job.search(&app, &key.0, &query);
            let host = app.state::<Host>();
            let mut searches = lock(&host.searches);
            if !searches
                .get(&key)
                .is_some_and(|running| Arc::ptr_eq(running, &job))
            {
                return;
            }
            searches.remove(&key);
            #[cfg(feature = "parity-tests")]
            crate::test_timing::mark(&key.1, "terminal");
            if job.stopped() {
                host.event(&key.0, "mt::rg::cancelled", json!([{"searchId":key.1}]));
            } else if !errors.is_empty() {
                host.event(
                    &key.0,
                    "mt::rg::error",
                    json!([{"searchId":key.1,"error":errors.join("\n")}]),
                );
            } else {
                host.event(&key.0, "mt::rg::done", json!([{"searchId":key.1}]));
            }
        });
        Ok(result)
    }

    pub fn cancel_searches(&self, label: &str, id: Option<&str>) {
        let active = lock(&self.searches);
        for ((owner, search), job) in active.iter() {
            if owner == label && id.is_none_or(|s| s == search) {
                job.stop();
            }
        }
    }
}
