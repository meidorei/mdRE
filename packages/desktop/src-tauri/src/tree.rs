//! Metadata-only index for the sidebar. File bodies are read exclusively by
//! document watches, including when that document is also inside a root.
use crate::{profile::is_markdown, storage::timestamp};
use globset::{GlobBuilder, GlobSet, GlobSetBuilder};
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    fs, io,
    os::windows::fs::MetadataExt,
    path::{Path, PathBuf},
};

pub struct Filter {
    names: GlobSet,
    paths: GlobSet,
}

impl Filter {
    pub fn new(patterns: &[String]) -> Self {
        let mut names = GlobSetBuilder::new();
        let mut paths = GlobSetBuilder::new();
        for pattern in patterns {
            let pattern = pattern.replace('\\', "/");
            if pattern.is_empty() {
                continue;
            }
            if let Ok(glob) = GlobBuilder::new(&pattern).literal_separator(true).build() {
                if pattern.contains('/') {
                    paths.add(glob);
                } else {
                    names.add(glob);
                }
            }
        }
        Self {
            names: names.build().unwrap_or_else(|_| GlobSet::empty()),
            paths: paths.build().unwrap_or_else(|_| GlobSet::empty()),
        }
    }

    fn skip(&self, path: &Path) -> bool {
        let name = path.file_name().unwrap_or_default().to_string_lossy();
        name == "node_modules"
            || name.ends_with(".asar")
            || self.names.is_match(name.as_ref())
            || self.paths.is_match(path)
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
struct Entry {
    directory: bool,
    created: f64,
    modified: f64,
    size: u64,
}

impl Entry {
    fn from(path: &Path, metadata: fs::Metadata) -> Option<Self> {
        // A junction can point outside the root or recurse into an ancestor.
        if metadata.file_attributes() & 0x400 != 0
            || !(metadata.is_dir() || (metadata.is_file() && is_markdown(path)))
        {
            return None;
        }
        Some(Self {
            directory: metadata.is_dir(),
            created: timestamp(metadata.created()),
            modified: timestamp(metadata.modified()),
            size: metadata.len(),
        })
    }
    fn add(&self, path: &Path) -> Value {
        let name = path.file_name().unwrap_or_default().to_string_lossy();
        if self.directory {
            json!({"type":"addDir","change":{"pathname":path,"name":name,"isCollapsed":true,
                "isDirectory":true,"isFile":false,"isMarkdown":false,"folders":[],"files":[]}})
        } else {
            json!({"type":"add","change":{"pathname":path,"name":name,"isFile":true,"isDirectory":false,
                "isMarkdown":true,"birthTime":self.created,"mtimeMs":self.modified}})
        }
    }
}

#[derive(Default)]
pub struct Tree {
    entries: BTreeMap<PathBuf, Entry>,
}

impl Tree {
    pub fn scan(
        &mut self,
        root: &Path,
        filter: &Filter,
        emit: &mut impl FnMut(Value),
    ) -> io::Result<()> {
        let mut dirs = vec![root.to_owned()];
        while let Some(dir) = dirs.pop() {
            for child in fs::read_dir(&dir)? {
                let child = child?;
                let path = child.path();
                if filter.skip(&path) {
                    continue;
                }
                let meta = match child.metadata() {
                    Ok(meta) => meta,
                    Err(e) if e.kind() == io::ErrorKind::NotFound => continue,
                    Err(e) => return Err(e),
                };
                if let Some(item) = Entry::from(&path, meta) {
                    if item.directory {
                        dirs.push(path.clone());
                    }
                    self.insert(path, item, emit);
                }
            }
        }
        Ok(())
    }

    fn insert(&mut self, path: PathBuf, entry: Entry, emit: &mut impl FnMut(Value)) {
        if let Some(old) = self.entries.get(&path) {
            if old.directory != entry.directory {
                self.remove(&path, emit);
            } else {
                if !entry.directory && old != &entry {
                    emit(
                        json!({"type":"change","change":{"pathname":path,"mtimeMs":entry.modified}}),
                    );
                    self.entries.insert(path, entry);
                }
                return;
            }
        }
        emit(entry.add(&path));
        self.entries.insert(path, entry);
    }

    fn remove(&mut self, path: &Path, emit: &mut impl FnMut(Value)) {
        let Some(item) = self.entries.remove(path) else {
            return;
        };
        if item.directory {
            // Descendents disappear with their parent in the renderer.
            let children = self
                .entries
                .range(path.to_path_buf()..)
                .take_while(|(p, _)| p.starts_with(path))
                .map(|(p, _)| p.clone())
                .collect::<Vec<_>>();
            for child in children {
                self.entries.remove(&child);
            }
        }
        emit(
            json!({"type":if item.directory {"unlinkDir"} else {"unlink"},"change":{"pathname":path}}),
        );
    }

    /// An incoming rename can contain an entire directory without any events
    /// for its children. Index just that subtree, keeping unrelated roots idle.
    pub fn refresh(
        &mut self,
        root: &Path,
        path: &Path,
        filter: &Filter,
        emit: &mut impl FnMut(Value),
    ) -> io::Result<()> {
        if path == root || !path.starts_with(root) {
            return Ok(());
        }
        if path
            .ancestors()
            .take_while(|p| *p != root)
            .any(|p| filter.skip(p))
        {
            return Ok(());
        }
        for ancestor in path.ancestors().skip(1).take_while(|p| *p != root) {
            if !self.entries.get(ancestor).is_some_and(|e| e.directory) {
                // Parent creation may be coalesced by the Windows watcher.
                return self.refresh(root, ancestor, filter, emit);
            }
        }
        let item = match path.symlink_metadata() {
            Ok(meta) => Entry::from(path, meta),
            Err(e) if e.kind() == io::ErrorKind::NotFound => None,
            Err(e) => return Err(e),
        };
        if let Some(item) = item {
            let scan = item.directory && !self.entries.get(path).is_some_and(|old| old.directory);
            self.insert(path.to_owned(), item, emit);
            if scan {
                self.scan(path, filter, emit)?;
            }
        } else {
            self.remove(path, emit);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn tree_filters_and_follows_a_whole_directory_rename() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        for name in ["ignored", "node_modules", "ok", "other", "deps.asar"] {
            fs::create_dir(root.join(name)).unwrap();
            fs::write(root.join(name).join("甲.MD"), "旧").unwrap();
        }
        fs::write(root.join("photo.png"), "").unwrap();
        let mut tree = Tree::default();
        let mut changes = Vec::new();
        let filter = Filter::new(&["ignor*".to_owned()]);
        tree.scan(root, &filter, &mut |v| changes.push(v)).unwrap();
        assert_eq!(changes.len(), 4);
        assert_eq!(tree.entries.len(), 4);
        let old = root.join("ok");
        let new = root.join("new");
        fs::rename(&old, &new).unwrap();
        changes.clear();
        for path in [&old, &new, &new.join("甲.MD")] {
            tree.refresh(root, path, &filter, &mut |v| changes.push(v))
                .unwrap();
        }
        assert_eq!(
            changes
                .iter()
                .map(|v| v["type"].as_str().unwrap())
                .collect::<Vec<_>>(),
            ["unlinkDir", "addDir", "add"]
        );
        assert_eq!(tree.entries.len(), 4);
        fs::write(new.join("甲.MD"), "变了").unwrap();
        tree.refresh(root, &new.join("甲.MD"), &filter, &mut |v| changes.push(v))
            .unwrap();
        assert_eq!(changes.last().unwrap()["type"], "change");
    }
}
