//! Fast path for file listings and literal searches. Use the same traversal,
//! BOM detection, binary policy and matching libraries as the shipped rg.
//! Advanced searches and custom search binaries keep using the CLI.
use super::{Cursor, Hit, SearchItem, SearchRequest, globs};
use crate::storage::Result;
use grep_matcher::Matcher;
use grep_regex::{RegexMatcher, RegexMatcherBuilder};
use grep_searcher::{BinaryDetection, Searcher, SearcherBuilder, sinks::Bytes};
use ignore::{WalkBuilder, WalkState, overrides::OverrideBuilder};
use std::{
    io,
    path::Path,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
        mpsc::SyncSender,
    },
};

fn find(
    path: &Path,
    matcher: &RegexMatcher,
    searcher: &mut Searcher,
    cancel: &AtomicBool,
) -> io::Result<Vec<Hit>> {
    let mut hits = Vec::new();
    searcher.search_path(
        matcher,
        path,
        Bytes(|line, body| {
            if cancel.load(Ordering::Relaxed) {
                return Ok(false);
            }
            let body = body.strip_suffix(b"\n").unwrap_or(body);
            let mut text = None;
            let mut cursor = Cursor::default();
            let offset = (line - 1) as usize;
            let mut error = None;
            matcher
                .find_iter(body, |m| {
                    if cancel.load(Ordering::Relaxed) {
                        return false;
                    }
                    let Ok(start) = cursor.advance(body, m.start(), offset) else {
                        error = Some(io::Error::other("Invalid match start"));
                        return false;
                    };
                    let Ok(end) = cursor.advance(body, m.end(), offset) else {
                        error = Some(io::Error::other("Invalid match end"));
                        return false;
                    };
                    let line_text: &Arc<str> = text
                        .get_or_insert_with(|| Arc::from(String::from_utf8_lossy(body).as_ref()));
                    hits.push(Hit {
                        match_text: String::from_utf8_lossy(&body[m.start()..m.end()]).into_owned(),
                        line_text: line_text.clone(),
                        range: [start, end],
                        leading_context_lines: [],
                        trailing_context_lines: [],
                    });
                    true
                })
                .map_err(io::Error::other)?;
            if let Some(err) = error {
                return Err(err);
            }
            Ok(!cancel.load(Ordering::Relaxed))
        }),
    )?;
    Ok(hits)
}

impl SearchRequest {
    pub fn native_search(
        &self,
        root: &Path,
        tx: &SyncSender<SearchItem>,
        cancel: &AtomicBool,
    ) -> Option<Result<()>> {
        let options = &self.options;
        let text = self.mode == "text";
        let mut size = None;
        let matcher = if text {
            if options.is_regexp
                || self.pattern.is_empty()
                || self.pattern.contains(['\n', '\r', '\0'])
                || options.leading_context_line_count != 0
                || options.trailing_context_line_count != 0
            {
                return None;
            }
            // Let the CLI validate size suffixes, invalid flags and errors.
            match &options.max_file_size {
                serde_json::Value::Null => (),
                serde_json::Value::String(s) if s.is_empty() => (),
                serde_json::Value::Number(n) => size = n.as_u64().filter(|n| *n > 0),
                _ => return None,
            }
            Some(
                RegexMatcherBuilder::new()
                    .fixed_strings(true)
                    .line_terminator(Some(b'\n'))
                    .case_insensitive(!options.is_case_sensitive)
                    .word(options.is_whole_word)
                    .build(&self.pattern)
                    .ok()?,
            )
        } else {
            None
        };
        let mut overrides = OverrideBuilder::new(root);
        overrides.case_insensitive(true).ok()?;
        for glob in globs(&options.inclusions, root) {
            overrides.add(&glob).ok()?;
        }
        if text {
            for glob in globs(&options.exclusions, root) {
                overrides.add(&format!("!{glob}")).ok()?;
            }
        }
        let mut walk = WalkBuilder::new(root);
        walk.current_dir(root)
            .threads(if self.directories.len() == 1 { 4 } else { 2 })
            .follow_links(options.follow_symlinks)
            .max_filesize(size)
            .overrides(overrides.build().ok()?)
            .standard_filters(!options.no_ignore)
            .hidden(!options.include_hidden);
        if !options.no_ignore {
            walk.add_custom_ignore_filename(".rgignore");
        }
        let errors = Mutex::new(Vec::new());
        walk.build_parallel().run(|| {
            let mut searcher = SearcherBuilder::new()
                .binary_detection(BinaryDetection::quit(0))
                .bom_sniffing(true)
                .line_number(true)
                .build();
            let matcher = matcher.clone();
            let report = |message: String| {
                errors
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .push(message);
            };
            Box::new(move |entry| {
                if cancel.load(Ordering::Acquire) {
                    return WalkState::Quit;
                }
                let entry = match entry {
                    Ok(entry) => entry,
                    Err(e) => {
                        report(e.to_string());
                        return WalkState::Continue;
                    }
                };
                if !entry.file_type().is_some_and(|ty| ty.is_file()) {
                    return WalkState::Continue;
                }
                let path = entry.path();
                let item = if let Some(matcher) = &matcher {
                    match find(path, matcher, &mut searcher, cancel) {
                        Ok(items) if items.is_empty() => return WalkState::Continue,
                        Ok(matches) => SearchItem::Text {
                            file_path: path.to_string_lossy().into_owned(),
                            matches,
                        },
                        Err(e) => {
                            report(format!("{}: {e}", path.display()));
                            return WalkState::Continue;
                        }
                    }
                } else {
                    SearchItem::File(path.to_string_lossy().into_owned())
                };
                if cancel.load(Ordering::Acquire) || tx.send(item).is_err() {
                    WalkState::Quit
                } else {
                    WalkState::Continue
                }
            })
        });
        let errors = errors.into_inner().unwrap_or_else(|e| e.into_inner());
        Some(if errors.is_empty() {
            Ok(())
        } else {
            Err(errors.join("\n"))
        })
    }
}
