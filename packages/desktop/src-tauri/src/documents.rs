use crate::{
    markdown::{self, Format},
    storage::{Baseline, Location, Result, atomic_write, digest, id, now, read_json},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    path::{Path, PathBuf},
    sync::Arc,
};
use uuid::Uuid;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Resource {
    Untitled,
    File {
        location: Location,
        pending_creation: bool,
    },
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Content {
    Empty,
    Disk { baseline: Baseline },
    Recovery { content_revision: u64 },
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub id: String,
    pub title: String,
    pub resource: Resource,
    pub content: Content,
    pub read_only: bool,
    pub save_format: Format,
    pub view: Value,
}

impl Snapshot {
    pub fn location(&self) -> Option<&Location> {
        match &self.resource {
            Resource::File { location, .. } => Some(location),
            Resource::Untitled => None,
        }
    }

    pub fn dirty(&self) -> bool {
        matches!(self.content, Content::Recovery { .. })
    }

    pub fn valid(&self) -> bool {
        if !valid_id(&self.id) || !self.save_format.valid() {
            return false;
        }
        if let Some(loc) = self.location()
            && (!loc.path.is_absolute()
                || !loc.canonical_path.is_absolute()
                || loc.key != digest(loc.canonical_path.to_string_lossy().as_bytes()))
        {
            return false;
        }
        match &self.content {
            Content::Disk { baseline } => {
                matches!(
                    self.resource,
                    Resource::File {
                        pending_creation: false,
                        ..
                    }
                ) && baseline.exists
                    && baseline.size_bytes.is_some()
                    && baseline.raw_sha256.as_deref().is_some_and(valid_hash)
            }
            Content::Empty => !matches!(
                self.resource,
                Resource::File {
                    pending_creation: false,
                    ..
                }
            ),
            // Deleting an unedited disk file creates a recovery record at revision zero.
            Content::Recovery { content_revision } => {
                *content_revision <= 9_007_199_254_740_991
                    && (*content_revision > 0
                        || matches!(
                            self.resource,
                            Resource::File {
                                pending_creation: false,
                                ..
                            }
                        ))
            }
        }
    }
}

pub fn valid_hash(key: &str) -> bool {
    key.len() == 64
        && key
            .bytes()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
}

pub fn valid_id(value: &str) -> bool {
    value.len() == 36 && Uuid::try_parse(value).is_ok()
}

#[derive(Clone, Debug)]
pub struct Saved {
    pub hash: String,
    pub format: Format,
    pub baseline: Baseline,
}

#[derive(Clone, Debug)]
pub struct Document {
    pub snapshot: Snapshot,
    pub body: Arc<str>,
    pub revision: u64,
    pub original: Option<Baseline>,
    pub saved: Option<Saved>,
    pub pending: bool,
    pub disk_missing: bool,
    pub disk_conflict: bool,
    pub write_blocked: bool,
    empty_format: Format,
    hash: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Edit {
    pub id: String,
    pub accepted_disk_sha256: Option<String>,
    content: Content,
    read_only: bool,
    save_format: Format,
    view: Value,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Update {
    pub document_id: String,
    pub content_revision: u64,
    pub markdown: Arc<str>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Recovery {
    schema_version: u32,
    owner_window_id: String,
    pub document_id: String,
    pub content_revision: u64,
    pub updated_at_ms: u64,
    pub status: String,
    pub document: Option<Snapshot>,
    markdown: Option<Arc<str>>,
    content_sha256: Option<String>,
    baseline: Option<Baseline>,
}

// Serialize the body by reference. Building a JSON Value for it would copy
// the entire draft before the final JSON buffer is allocated.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DirtyRecord<'a> {
    #[serde(flatten)]
    metadata: Value,
    markdown: &'a str,
    content_sha256: &'a str,
    baseline: Option<&'a Baseline>,
}

pub fn recovery_path(dir: &Path, owner: &str, document: &str) -> Result<PathBuf> {
    if !valid_id(owner) || !valid_id(document) {
        return Err("Invalid recovery identity".into());
    }
    Ok(dir
        .join("recovery")
        .join(owner)
        .join(format!("{document}.json")))
}

impl Recovery {
    pub fn read(dir: &Path, owner: &str, document: &str) -> Result<Option<Self>> {
        let path = recovery_path(dir, owner, document)?;
        let Some(record) = read_json::<Self>(&path).map_err(|e| e.to_string())? else {
            return Ok(None);
        };
        if record.schema_version != 1
            || record.owner_window_id != owner
            || record.document_id != document
        {
            return Err("Recovery identity mismatch".into());
        }
        let snapshot = record
            .document
            .as_ref()
            .filter(|s| s.valid() && s.id == document);
        let valid = match record.status.as_str() {
            "discarded" => true,
            "saved" => snapshot.is_some_and(|s| matches!(s.content, Content::Disk { .. })),
            "dirty" => {
                snapshot.is_some_and(|s| {
                    s.content
                        == Content::Recovery {
                            content_revision: record.content_revision,
                        }
                        && (s.location().is_none() || record.baseline.is_some())
                }) && record.markdown.as_ref().is_some_and(|s| {
                    record.content_sha256.as_deref() == Some(&digest(s.as_bytes()))
                })
            }
            _ => false,
        };
        if !valid {
            return Err("Invalid recovery body or checksum".into());
        }
        Ok(Some(record))
    }
}

impl Document {
    pub fn blank(title: String, text: Arc<str>, prefs: &Value) -> Self {
        let format = Format::new(prefs);
        let dirty = !text.is_empty();
        let snapshot = Snapshot {
            id: id(),
            title,
            resource: Resource::Untitled,
            content: if dirty {
                Content::Recovery {
                    content_revision: 1,
                }
            } else {
                Content::Empty
            },
            read_only: false,
            save_format: format.clone(),
            view: Value::Null,
        };
        Self {
            snapshot,
            hash: digest(text.as_bytes()),
            body: text,
            revision: u64::from(dirty),
            original: None,
            saved: None,
            pending: dirty,
            disk_missing: false,
            disk_conflict: false,
            write_blocked: false,
            empty_format: format,
        }
    }

    pub fn open(
        path: &Path,
        prefs: &Value,
        allow_missing: bool,
        read_only: Option<bool>,
    ) -> Result<Self> {
        let location = Location::new(path)?;
        let title = path
            .file_name()
            .ok_or("Missing document name")?
            .to_string_lossy()
            .into_owned();
        if allow_missing
            && read_only != Some(true)
            && !path.try_exists().map_err(|e| e.to_string())?
            && path.parent().is_some_and(Path::is_dir)
        {
            let mut doc = Self::blank(title, "".into(), prefs);
            doc.snapshot.resource = Resource::File {
                location,
                pending_creation: true,
            };
            doc.original = Some(Baseline::default());
            return Ok(doc);
        }
        let raw = markdown::load(path, prefs)?;
        let hash = digest(raw.markdown.as_bytes());
        let saved = Saved {
            hash: hash.clone(),
            format: raw.format.clone(),
            baseline: raw.baseline.clone(),
        };
        let snapshot = Snapshot {
            id: id(),
            title,
            resource: Resource::File {
                location,
                pending_creation: false,
            },
            content: Content::Disk {
                baseline: raw.baseline.clone(),
            },
            read_only: read_only.unwrap_or(prefs["defaultOpenMode"] == "read"),
            save_format: raw.format.clone(),
            view: Value::Null,
        };
        Ok(Self {
            snapshot,
            body: raw.markdown.into(),
            hash,
            revision: 0,
            original: Some(raw.baseline),
            saved: Some(saved),
            pending: false,
            disk_missing: false,
            disk_conflict: false,
            write_blocked: false,
            empty_format: raw.format,
        })
    }

    pub fn restore(
        mut snapshot: Snapshot,
        record: Option<Recovery>,
        prefs: &Value,
    ) -> Result<Self> {
        if !snapshot.valid() {
            return Err("Invalid document metadata".into());
        }
        normalize_view_fields(&mut snapshot.view);
        if let Content::Recovery { content_revision } = snapshot.content {
            let record = record.ok_or("Missing recovery record")?;
            if record.content_revision != content_revision || record.status != "dirty" {
                return Err("Stale recovery record".into());
            }
            let body = record.markdown.ok_or("Missing recovery body")?;
            let original = record.baseline;
            let mut disk_conflict = false;
            let mut disk_missing = false;
            let mut saved = None;
            if let Some(location) = snapshot.location() {
                match markdown::load(&location.path, prefs) {
                    Ok(raw) => {
                        disk_conflict =
                            !original.as_ref().is_some_and(|b| b.matches(&raw.baseline));
                        saved = Some(Saved {
                            hash: digest(&raw.markdown),
                            format: raw.format,
                            baseline: raw.baseline,
                        });
                    }
                    Err(_) => disk_missing = original.as_ref().is_some_and(|b| b.exists),
                }
            }
            return Ok(Self {
                empty_format: snapshot.save_format.clone(),
                snapshot,
                body,
                revision: content_revision,
                original,
                saved,
                pending: false,
                disk_missing,
                disk_conflict,
                write_blocked: false,
                hash: record.content_sha256.ok_or("Missing content checksum")?,
            });
        }
        let mut doc = match &snapshot.resource {
            Resource::Untitled => Self::blank(snapshot.title.clone(), "".into(), prefs),
            Resource::File {
                location,
                pending_creation,
            } => Self::open(
                &location.path,
                prefs,
                *pending_creation,
                Some(snapshot.read_only),
            )?,
        };
        if let Content::Disk { baseline } = &doc.snapshot.content {
            if let Content::Disk { baseline: expected } = &snapshot.content
                && expected.matches(baseline)
            {
                doc.snapshot.save_format = snapshot.save_format.clone();
                if let Some(saved) = &mut doc.saved {
                    saved.format = snapshot.save_format;
                }
            }
        } else {
            doc.empty_format = snapshot.save_format.clone();
            doc.snapshot.save_format = snapshot.save_format;
        }
        doc.snapshot.id = snapshot.id;
        doc.snapshot.read_only = snapshot.read_only;
        doc.snapshot.view = snapshot.view.take();
        Ok(doc)
    }

    // A renderer owns editor state, never a pathname, the original baseline or the clean flag.
    pub fn apply(&mut self, metadata: Edit, body: Option<Update>) -> Result<()> {
        if metadata.id != self.snapshot.id || !metadata.save_format.valid() {
            return Err("invalid-data".into());
        }
        let before = self.snapshot.dirty();
        let mut changed = self.snapshot.save_format != metadata.save_format;
        let mut revision = self.revision;
        if let Some(update) = body {
            if update.document_id != metadata.id || update.content_revision < revision {
                return Err("invalid-data".into());
            }
            revision = update.content_revision;
            if self.body != update.markdown {
                self.hash = digest(update.markdown.as_bytes());
                self.body = update.markdown;
                changed = true;
            }
        }
        if (changed && revision == self.revision)
            || revision > 9_007_199_254_740_991
            || matches!(metadata.content, Content::Recovery { content_revision } if content_revision != revision)
        {
            return Err("invalid-data".into());
        }
        if let Some(saved) = self.saved.as_ref()
            && metadata.accepted_disk_sha256.is_some()
            && metadata.accepted_disk_sha256 == saved.baseline.raw_sha256
        {
            changed |= self.original.as_ref() != Some(&saved.baseline);
            self.original = Some(saved.baseline.clone());
            self.disk_conflict = false;
            self.disk_missing = false;
        }
        self.snapshot.content = if let Some(saved) = self
            .saved
            .as_ref()
            .filter(|s| s.hash == self.hash && s.format == metadata.save_format)
        {
            self.original = Some(saved.baseline.clone());
            Content::Disk {
                baseline: saved.baseline.clone(),
            }
        } else if self.saved.is_none()
            && self.body.is_empty()
            && metadata.save_format == self.empty_format
            && !matches!(
                self.snapshot.resource,
                Resource::File {
                    pending_creation: false,
                    ..
                }
            )
        {
            Content::Empty
        } else {
            if !matches!(metadata.content, Content::Recovery { .. })
                || (revision == 0
                    && !matches!(
                        self.snapshot.resource,
                        Resource::File {
                            pending_creation: false,
                            ..
                        }
                    ))
            {
                return Err("invalid-data".into());
            }
            Content::Recovery {
                content_revision: revision,
            }
        };
        self.pending |= if self.snapshot.dirty() {
            !before || changed || revision != self.revision
        } else {
            before
        };
        self.revision = revision;
        self.snapshot.save_format = metadata.save_format;
        self.snapshot.read_only = metadata.read_only;
        self.snapshot.view = sanitized_view(metadata.view);
        Ok(())
    }

    /// Keep the latest observed disk version separate from the baseline the
    /// user has accepted. A conflicting change cannot authorize overwriting it.
    pub fn observe(&mut self, path: &Path, disk: Option<&markdown::Loaded>) -> Result<bool> {
        let Some(raw) = disk else {
            if self.disk_missing || self.original.as_ref().is_some_and(|b| !b.exists) {
                return Ok(false);
            }
            self.saved = None;
            self.disk_missing = true;
            self.disk_conflict = false;
            self.snapshot.content = Content::Recovery {
                content_revision: self.revision,
            };
            self.pending = true;
            return Ok(true);
        };
        if !self.disk_missing
            && self
                .saved
                .as_ref()
                .is_some_and(|s| s.baseline.matches(&raw.baseline))
        {
            return Ok(false);
        }
        self.disk_missing = false;
        let hash = digest(raw.markdown.as_bytes());
        if self.hash == hash && self.snapshot.save_format == raw.format {
            self.snapshot.resource = Resource::File {
                location: Location::new(path)?,
                pending_creation: false,
            };
            self.snapshot.content = Content::Disk {
                baseline: raw.baseline.clone(),
            };
            self.original = Some(raw.baseline.clone());
            self.disk_conflict = false;
            self.pending = true;
        } else {
            self.disk_conflict = self.snapshot.dirty();
        }
        self.saved = Some(Saved {
            hash,
            format: raw.format.clone(),
            baseline: raw.baseline.clone(),
        });
        Ok(true)
    }

    pub fn mark_saved(
        &mut self,
        path: &Path,
        baseline: Baseline,
        capture: &Document,
    ) -> Result<()> {
        let location = Location::new(path)?;
        self.snapshot.title = path
            .file_name()
            .ok_or("Invalid file name")?
            .to_string_lossy()
            .into_owned();
        self.snapshot.resource = Resource::File {
            location,
            pending_creation: false,
        };
        self.saved = Some(Saved {
            hash: capture.hash.clone(),
            format: capture.snapshot.save_format.clone(),
            baseline: baseline.clone(),
        });
        self.original = Some(baseline.clone());
        self.disk_conflict = false;
        self.disk_missing = false;
        self.snapshot.content = if self.hash == capture.hash
            && self.snapshot.save_format == capture.snapshot.save_format
        {
            Content::Disk { baseline }
        } else {
            Content::Recovery {
                content_revision: self.revision,
            }
        };
        self.pending = true;
        Ok(())
    }

    pub fn record(&self, dir: &Path, owner: &str, discard: bool) -> Result<PathBuf> {
        let file = recovery_path(dir, owner, &self.snapshot.id)?;
        let bytes = self
            .recovery_bytes(owner, discard)
            .map_err(|e| e.to_string())?;
        atomic_write(&file, &bytes, None).map_err(|e| e.to_string())?;
        Ok(file)
    }

    fn recovery_bytes(&self, owner: &str, discard: bool) -> serde_json::Result<Vec<u8>> {
        let mut fields = json!({
            "schemaVersion": 1, "ownerWindowId": owner, "documentId": self.snapshot.id,
            "contentRevision": self.revision, "updatedAtMs": now(),
        });
        if discard || matches!(self.snapshot.content, Content::Empty) {
            fields["status"] = json!("discarded");
            return serde_json::to_vec(&fields);
        }
        fields["document"] = json!(self.snapshot);
        if !self.snapshot.dirty() {
            fields["status"] = json!("saved");
            return serde_json::to_vec(&fields);
        }
        fields["status"] = json!("dirty");
        let draft = DirtyRecord {
            metadata: fields,
            markdown: &self.body,
            content_sha256: &self.hash,
            baseline: self.original.as_ref(),
        };
        // Leave room for metadata. Escaped text may grow the buffer further.
        let mut bytes = Vec::with_capacity(self.body.len() + 1024);
        serde_json::to_writer(&mut bytes, &draft)?;
        Ok(bytes)
    }

    // Only send counts with the exact text they describe. They are derived
    // on demand, never part of checkpoints, file contents or recovery records.
    pub(crate) fn word_count(&self) -> Value {
        let count = myre_text::word_count(self.body.encode_utf16());
        json!({
            "word": count.word, "paragraph": count.paragraph,
            "character": count.character, "all": count.all,
        })
    }

    pub fn payload(&self, selected: bool, options: &Value, replaced: Vec<String>) -> Value {
        json!({
            "document": self.snapshot, "markdown": self.body, "contentRevision": self.revision,
            "wordCount": self.word_count(),
            "selected": selected, "options": options, "replacedDocumentIds": replaced,
        })
    }
}

pub(crate) fn normalize_view_fields(view: &mut Value) {
    let Some(fields) = view.as_object_mut() else {
        return;
    };
    // Old sessions used the engine name. A new, explicitly cleared selection wins.
    if let Some(selection) = fields.remove("muyaSelection") {
        fields.entry("renderedSelection").or_insert(selection);
    }
    // A bad optional anchor must not discard pixel offsets or selections.
    // Preserve fractional and negative CSS offsets.
    let Some(anchor) = fields.get("sourceScrollAnchor") else {
        return;
    };
    let valid = anchor.as_object().is_some_and(|a| a.len() == 2)
        && anchor["line"]
            .as_f64()
            .is_some_and(|n| (0.0..=9_007_199_254_740_991.0).contains(&n) && n.fract() == 0.0)
        && anchor["offsetPx"].as_f64().is_some_and(f64::is_finite);
    if !valid {
        fields.remove("sourceScrollAnchor");
    }
}

fn sanitized_view(mut view: Value) -> Value {
    if !view["contentSha256"].as_str().is_some_and(valid_hash)
        || !view["sourceScrollTopPx"].as_f64().is_some_and(|n| n >= 0.0)
        || !view["renderedScrollTopPx"]
            .as_f64()
            .is_some_and(|n| n >= 0.0)
    {
        return Value::Null;
    }
    normalize_view_fields(&mut view);
    if let Some(keys) = view["collapsedOutlineKeys"].as_array_mut() {
        keys.retain(Value::is_string);
        keys.truncate(2000);
    } else {
        view["collapsedOutlineKeys"] = json!([]);
    }
    view
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn legacy_rendered_selection_survives_restore_and_checkpoint() {
        let selection = json!({
            "kind": "text", "anchor": {"path": [0], "offset": 2},
            "focus": {"path": [0], "offset": 0}
        });
        let mut view = json!({
            "contentSha256": digest("ab"), "sourceSelection": null,
            "muyaSelection": selection, "sourceScrollTopPx": 4.25,
            "renderedScrollTopPx": 8, "collapsedOutlineKeys": []
        });
        let prefs = json!({});
        let mut doc = Document::blank("doc".into(), "ab".into(), &prefs);
        doc.snapshot.view = view.clone();
        let bytes = doc.recovery_bytes(&id(), false).unwrap();
        let record = serde_json::from_slice(&bytes).unwrap();
        let restored = Document::restore(doc.snapshot, Some(record), &prefs).unwrap();
        let normalized = restored.snapshot.view;
        assert_eq!(normalized["renderedSelection"], selection);
        assert!(normalized.get("muyaSelection").is_none());
        assert_eq!(sanitized_view(view.clone()), normalized);
        view["renderedSelection"] = Value::Null;
        let cleared = sanitized_view(view);
        assert_eq!(cleared.get("renderedSelection"), Some(&Value::Null));
        assert!(cleared.get("muyaSelection").is_none());
    }

    #[test]
    fn source_scroll_anchor_is_optional_on_checkpoint_and_restore() {
        let legacy = json!({
            "contentSha256": digest(""),
            "sourceSelection": {"anchor": {"line": 0, "ch": 0}, "focus": {"line": 0, "ch": 0}},
            "renderedSelection": null, "sourceScrollTopPx": 42.25, "renderedScrollTopPx": 96,
            "collapsedOutlineKeys": ["heading"]
        });
        let prefs = json!({});
        let check = |view: Value, expected: &Value| {
            assert_eq!(&sanitized_view(view.clone()), expected);
            let mut snapshot = Document::blank("empty".into(), "".into(), &prefs).snapshot;
            snapshot.view = view;
            let restored = Document::restore(snapshot, None, &prefs).unwrap();
            assert_eq!(&restored.snapshot.view, expected);
        };
        check(legacy.clone(), &legacy);
        for anchor in [
            json!({"line": 0, "offsetPx": -12.75}),
            json!({"line": 42.0, "offsetPx": 0}),
            json!({"line": 9_007_199_254_740_991_u64, "offsetPx": 3.125}),
        ] {
            let mut view = legacy.clone();
            view["sourceScrollAnchor"] = anchor;
            check(view.clone(), &view);
        }
        for anchor in [
            Value::Null,
            json!([]),
            json!("unknown"),
            json!({"line": 1}),
            json!({"offsetPx": 1}),
            json!({"line": 0, "offsetPx": 0, "version": 2}),
            json!({"line": -1, "offsetPx": 1}),
            json!({"line": 1.5, "offsetPx": 1}),
            json!({"line": 9_007_199_254_740_992_u64, "offsetPx": 1}),
            json!({"line": "1", "offsetPx": 1}),
            json!({"line": 1, "offsetPx": "1"}),
            json!({"line": 1, "offsetPx": null}),
        ] {
            let mut view = legacy.clone();
            view["sourceScrollAnchor"] = anchor;
            check(view, &legacy);
        }
    }

    // Compare with the version 1 JSON shape, including absent fields vs null.
    fn check_record(dir: &Path, owner: &str, doc: &Document, discard: bool, status: &str) {
        let file = doc.record(dir, owner, discard).unwrap();
        let bytes = std::fs::read(file).unwrap();
        let record = Recovery::read(dir, owner, &doc.snapshot.id)
            .unwrap()
            .unwrap();
        let mut expected = json!({
            "schemaVersion": 1, "ownerWindowId": owner, "documentId": doc.snapshot.id,
            "contentRevision": doc.revision, "updatedAtMs": record.updated_at_ms,
        });
        if status != "discarded" {
            expected["document"] = json!(doc.snapshot);
        }
        expected["status"] = json!(status);
        if status == "dirty" {
            expected["markdown"] = json!(doc.body);
            expected["contentSha256"] = json!(digest(doc.body.as_bytes()));
            expected["baseline"] = json!(doc.original);
        }
        assert_eq!(record.status, status);
        assert_eq!(bytes, serde_json::to_vec(&expected).unwrap());
    }

    #[test]
    fn draft_and_tombstone_bytes_match_version_one() {
        let dir = tempfile::tempdir().unwrap();
        let owner = id();
        let prefs = json!({});
        let body = "# 中文📝\r\n\n\"\\\t\0\u{1f} \n".repeat(10_000);
        let draft = Document::blank("未命名".into(), body.into(), &prefs);
        check_record(dir.path(), &owner, &draft, false, "dirty");
        check_record(dir.path(), &owner, &draft, true, "discarded");
        let blank = Document::blank("empty".into(), "".into(), &prefs);
        check_record(dir.path(), &owner, &blank, false, "discarded");
        let file = dir.path().join("saved.md");
        std::fs::write(&file, "saved\n").unwrap();
        let mut saved = Document::open(&file, &prefs, false, None).unwrap();
        check_record(dir.path(), &owner, &saved, false, "saved");
        assert!(saved.observe(&file, None).unwrap());
        check_record(dir.path(), &owner, &saved, false, "dirty");
    }
}
