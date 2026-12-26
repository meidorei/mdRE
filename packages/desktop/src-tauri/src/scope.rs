//! Scope general filesystem commands to live documents, workspace roots and
//! settings for this window. A save dialog grants just the chosen file.
use crate::desktop::{Host, lock};
use mdre::storage::{Result, canonical};
use std::{
    collections::{HashMap, HashSet},
    path::{Component, Path, PathBuf},
};

pub type Grants = HashMap<String, HashSet<PathBuf>>;

#[derive(Clone, Copy, PartialEq)]
pub enum Access {
    Read,
    Write,
    ChangeTree,
    Search,
}

fn resolved(path: &Path) -> Result<PathBuf> {
    if !path.is_absolute() || path.components().any(|component| {
        matches!(component, Component::Normal(name) if name.as_encoded_bytes().contains(&b':'))
    }) {
        return Err("Expected an absolute file path".into());
    }
    canonical(path).map_err(|e| e.to_string())
}

fn within(path: &Path, root: &Path, access: Access) -> bool {
    path.starts_with(root) && (path != root || matches!(access, Access::Read | Access::Search))
}

impl Host {
    pub fn grant_destination(&self, label: &str, path: &Path) -> Result<()> {
        let path = resolved(path)?;
        let session = self.session();
        session.editor(label)?;
        lock(&self.destinations)
            .entry(label.to_owned())
            .or_default()
            .insert(path);
        Ok(())
    }

    pub fn authorize(&self, label: &str, input: &Path, access: Access) -> Result<()> {
        let path = resolved(input)?;
        let (roots, files, untitled) = {
            let session = self.session();
            let editor = session.editor(label)?;
            let roots: Vec<_> = editor
                .data
                .workspace
                .iter()
                .flat_map(|w| &w.roots)
                .map(|r| r.location.canonical_path.clone())
                .collect();
            let files: Vec<_> = editor
                .docs
                .iter()
                .filter_map(|doc| doc.snapshot.location())
                .map(|location| location.canonical_path.clone())
                .collect();
            if access == Access::Write && files.contains(&path) {
                return Err("Open documents require the checked save operation".into());
            }
            if roots.iter().any(|root| within(&path, root, access))
                || (access != Access::ChangeTree
                    && files
                        .iter()
                        .any(|file| file.parent().is_some_and(|dir| within(&path, dir, access))))
            {
                return Ok(());
            }
            let untitled = files.len() < editor.docs.len();
            (roots, files, untitled)
        };
        if matches!(access, Access::ChangeTree | Access::Search) {
            return Err("Outside the current workspace".into());
        }
        if access == Access::Write
            && lock(&self.destinations)
                .get(label)
                .is_some_and(|files| files.contains(&path))
        {
            return Ok(());
        }
        if access == Access::Read
            && resolved(&self.directory.join("themes/export"))
                .is_ok_and(|dir| path.starts_with(dir))
        {
            return Ok(());
        }
        let (global, relative) = {
            let settings = self.settings();
            (
                settings.data()["imageFolderPath"]
                    .as_str()
                    .unwrap_or("")
                    .to_owned(),
                settings.prefs()["imageRelativeDirectoryName"]
                    .as_str()
                    .unwrap_or("")
                    .to_owned(),
            )
        };
        // Match editor.vue's per-file template, including explicit image
        // folders outside the document's directory.
        let allowed = |value: &Path| resolved(value).is_ok_and(|dir| path.starts_with(dir));
        if (untitled || !global.contains("${filename}"))
            && allowed(Path::new(&global.replace("${filename}", "")))
        {
            return Ok(());
        }
        for file in files {
            let stem = file.file_stem().unwrap_or_default().to_string_lossy();
            if allowed(Path::new(&global.replace("${filename}", &stem))) {
                return Ok(());
            }
            let relative = relative.replace("${filename}", &stem);
            if !relative.is_empty()
                && file
                    .parent()
                    .into_iter()
                    .chain(
                        roots
                            .iter()
                            .filter(|root| file.starts_with(root))
                            .map(PathBuf::as_path),
                    )
                    .any(|base| allowed(&base.join(&relative)))
            {
                return Ok(());
            }
        }
        Err("File is outside this window's documents, workspace and chosen destinations".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths_use_directory_boundaries_and_cannot_select_the_root_for_removal() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("Folder");
        assert!(within(&root, &root, Access::Search));
        assert!(!within(&root, &root, Access::ChangeTree));
        assert!(!within(
            &tmp.path().join("Folder1/doc.md"),
            &root,
            Access::Read
        ));
        assert!(within(&root.join("doc.md"), &root, Access::Write));
        assert!(resolved(Path::new("relative")).is_err());
        assert!(resolved(&root.join("doc.md:stream")).is_err());
        let escaped = resolved(&root.join("../other")).unwrap();
        assert!(!within(&escaped, &root, Access::Write));
    }
}
