//! Overlap decompression of the initial scripts and CSS with WebView2 creation.
//! No second copy is kept after the first request. Tauri still owns URL
//! resolution, CSP injection, MIME types and delivery to every window.
use crate::desktop::lock;
use std::{
    borrow::Cow,
    collections::HashMap,
    sync::{Arc, Mutex},
};
use tauri::{
    App, Assets, Wry,
    utils::assets::{AssetKey, AssetsIter, CspHash},
};

type Pending = Mutex<HashMap<AssetKey, Option<Vec<u8>>>>;

struct Startup {
    source: Arc<dyn Assets<Wry>>,
    pending: Arc<Pending>,
}

pub fn prepare(source: Box<dyn Assets<Wry>>) -> Box<dyn Assets<Wry>> {
    Box::new(Startup {
        source: Arc::from(source),
        pending: Arc::default(),
    })
}

impl Startup {
    fn entries(&self) -> Vec<AssetKey> {
        let Some(index) = self.source.get(&AssetKey::from("index.html")) else {
            return vec![];
        };
        // Only use links present in the embedded Vite entry page. In particular
        // do not load Mermaid, Pandoc, fonts or other optional resources here.
        String::from_utf8_lossy(&index)
            .split('"')
            .filter_map(|s| s.strip_prefix("./"))
            .filter(|s| s.starts_with("assets/") && (s.ends_with(".js") || s.ends_with(".css")))
            .map(AssetKey::from)
            .collect()
    }

    fn warm(source: &dyn Assets<Wry>, pending: &Pending, keys: Vec<AssetKey>) {
        for key in keys {
            if !lock(pending).contains_key(&key) {
                continue;
            }
            // Never hold the lock during decompression or wait for preloading
            // in a request. If the WebView won the race its slot is gone.
            if let Some(Cow::Owned(bytes)) = source.get(&key)
                && let Some(slot) = lock(pending).get_mut(&key)
            {
                *slot = Some(bytes);
            }
        }
    }

    fn reserve(&self) -> Vec<AssetKey> {
        let keys = self.entries();
        lock(&self.pending).extend(keys.iter().cloned().map(|k| (k, None)));
        keys
    }
}

impl Assets<Wry> for Startup {
    fn setup(&self, app: &App<Wry>) {
        self.source.setup(app);
        let keys = self.reserve();
        let source = self.source.clone();
        let pending = self.pending.clone();
        tauri::async_runtime::spawn_blocking(move || Self::warm(source.as_ref(), &pending, keys));
    }

    fn get(&self, key: &AssetKey) -> Option<Cow<'_, [u8]>> {
        let ready = lock(&self.pending).remove(key).flatten();
        ready.map(Cow::Owned).or_else(|| self.source.get(key))
    }

    fn iter(&self) -> Box<AssetsIter<'_>> {
        self.source.iter()
    }

    fn csp_hashes(&self, path: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> {
        self.source.csp_hashes(path)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn first_requests_are_byte_identical_and_early_requests_are_not_retained() {
        let context: tauri::Context<Wry> = tauri::generate_context!();
        let startup = Startup {
            source: Arc::from(context.assets),
            pending: Arc::default(),
        };
        let keys = startup.reserve();
        assert!(keys.iter().any(|key| key.as_ref().ends_with(".js")));
        assert!(keys.iter().any(|key| key.as_ref().ends_with(".css")));
        let early = &keys[0];
        assert_eq!(startup.get(early), startup.source.get(early));
        Startup::warm(startup.source.as_ref(), &startup.pending, keys.clone());
        assert!(!lock(&startup.pending).contains_key(early));
        assert!(lock(&startup.pending).values().any(Option::is_some));
        for key in keys {
            let expected = startup.source.get(&key).unwrap();
            assert_eq!(startup.get(&key).unwrap(), expected);
            assert_eq!(startup.get(&key).unwrap(), expected);
        }
        assert!(lock(&startup.pending).is_empty());
        assert!(
            startup
                .get(&AssetKey::from("assets/no-such-file.css"))
                .is_none()
        );
    }
}
