//! Fuzzy name search: fzf-style subsequence matching with a scored ranking,
//! plus a build-once in-memory name index for repeated queries.
//!
//! A match means every character of the query appears in the name in order,
//! but not necessarily adjacent. Scoring prefers tight runs, word boundaries
//! and prefixes, so `abcdef.txt` outranks `a1b2c3.txt` for the query `abc`.
//!
//! [`NameIndex`] is a snapshot: entries added to the tree after `build` are
//! invisible until the index is rebuilt. Rebuilding is the caller's decision;
//! the index itself is cheap to rebuild (one walk) and holds no locks.

use std::fs;
use std::ops::ControlFlow;
use std::path::Path;

use ignore::WalkBuilder;
use serde::{Deserialize, Serialize};

use crate::entry::{Entry, FileKind};
use crate::error::FsError;
use crate::list::{display_path, has_hidden_attribute, map_io_error, modified_ms};
use crate::ops::OpProgress;

/// Options shared by [`fuzzy_search_dir`] and [`NameIndex::search`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FuzzyOptions {
    /// Upper bound on returned entries.
    pub max_results: usize,
    /// When true, dot-prefixed and Windows-hidden entries may match too.
    pub include_hidden: bool,
}

impl Default for FuzzyOptions {
    fn default() -> Self {
        Self {
            max_results: 500,
            include_hidden: false,
        }
    }
}

/// Scores `query` against `name` as an in-order subsequence.
///
/// Returns `None` when the query is blank or its characters do not appear in
/// `name` in order. The exact values are not stable across versions; only
/// their relative order is part of the contract.
pub fn fuzzy_match(name: &str, query: &str) -> Option<i64> {
    let query = query.trim();
    if query.is_empty() {
        return None;
    }

    let haystack: Vec<char> = name.chars().collect();
    let needle: Vec<char> = query.to_lowercase().chars().collect();
    if needle.len() > haystack.len() {
        return None;
    }

    // Greedy leftmost match: record where each query char lands.
    let lowered: Vec<char> = haystack.iter().map(|c| c.to_ascii_lowercase()).collect();
    let mut positions = Vec::with_capacity(needle.len());
    let mut cursor = 0usize;
    for expected in &needle {
        let mut found = None;
        while cursor < lowered.len() {
            if &lowered[cursor] == expected {
                found = Some(cursor);
                cursor += 1;
                break;
            }
            cursor += 1;
        }
        positions.push(found?);
    }

    let mut score = 0i64;
    let mut streak = 0i64;
    for (order, &at) in positions.iter().enumerate() {
        score += 10; // every matched char contributes a base amount

        if order == 0 {
            score += 15; // starting at the very first character is a strong signal
        } else {
            let gap = (at - positions[order - 1]) as i64 - 1;
            if gap == 0 {
                streak = (streak + 1).min(5);
                score += 8 + streak; // consecutive runs keep growing, capped
            } else {
                streak = 0;
                score -= (gap * 2).min(12); // long jumps are penalized, capped
            }
        }

        let boundary = at == 0
            || matches!(
                haystack[at - 1],
                '/' | '\\' | '-' | '_' | '.' | ' ' | '(' | '[' | '{'
            )
            || (haystack[at - 1].is_ascii_lowercase() && haystack[at].is_ascii_uppercase());
        if boundary {
            score += 12;
        }
    }

    Some(score)
}

/// Walks `root` recursively and returns entries whose name fuzzy-matches
/// `query`, best score first (ties broken by path).
///
/// Walking rules match [`crate::search::search_dir`]: symlinks are reported
/// but never followed, unreadable subtrees are skipped, a missing `root` is
/// [`FsError::NotFound`], a blank query yields an empty result.
pub fn fuzzy_search_dir(
    root: &Path,
    query: &str,
    options: &FuzzyOptions,
) -> Result<Vec<Entry>, FsError> {
    let index = NameIndex::build(root)?;
    Ok(index.search(query, options))
}

/// One walked entry kept in a [`NameIndex`], with the pre-lowered name.
#[derive(Debug)]
struct IndexedEntry {
    entry: Entry,
    lower_name: String,
}

/// In-memory snapshot of a directory tree for fuzzy queries.
///
/// Build once per tree state, then call [`NameIndex::search`] as often as
/// needed — queries never touch the file system.
#[derive(Debug)]
pub struct NameIndex {
    entries: Vec<IndexedEntry>,
}

impl NameIndex {
    /// Walks `root` and stores every entry. Hidden entries are stored too;
    /// the `include_hidden` filter is applied at query time.
    pub fn build(root: &Path) -> Result<Self, FsError> {
        Self::build_with_progress(root, &mut |_| ControlFlow::Continue(()))
    }

    /// Walks `root` and stores every entry, reporting one progress tick per
    /// viewed entry: `current` is the entry's path, `bytes_done` counts the
    /// entries seen so far and `bytes_total` is `None` (the walk size is not
    /// known up front). Returning [`ControlFlow::Break`] from the callback
    /// cancels the build with [`FsError::Cancelled`]; the caller keeps the
    /// partially seen entries only through the callback, the returned index
    /// is either complete or absent.
    pub fn build_with_progress(
        root: &Path,
        on_progress: &mut dyn FnMut(OpProgress) -> ControlFlow<()>,
    ) -> Result<Self, FsError> {
        let root = &crate::path::root_path(&crate::path::plain_path(root));
        let root_metadata = fs::metadata(root).map_err(|err| map_io_error(err, root))?;
        if !root_metadata.is_dir() {
            return Err(FsError::NotADirectory(display_path(root)));
        }

        let walker = WalkBuilder::new(root)
            .hidden(false)
            .git_ignore(false)
            .git_global(false)
            .git_exclude(false)
            .ignore(false)
            .parents(false)
            .require_git(false)
            .follow_links(false)
            .build();

        let mut entries = Vec::new();
        let mut viewed: u64 = 0;
        for item in walker {
            let item = match item {
                Ok(item) => item,
                Err(err) => {
                    eprintln!(
                        "fx-core: skipping unwalkable entry under {}: {err}",
                        display_path(root)
                    );
                    continue;
                }
            };

            if item.depth() == 0 {
                continue;
            }

            let name = item.file_name().to_string_lossy().into_owned();
            let file_type = item.file_type();
            let kind = match file_type {
                Some(file_type) if file_type.is_symlink() => FileKind::Symlink,
                Some(file_type) if file_type.is_dir() => FileKind::Dir,
                _ => FileKind::File,
            };

            // The walker's metadata does not follow symlinks, matching `list_dir`.
            let metadata = item.metadata().ok();
            let hidden =
                name.starts_with('.') || metadata.as_ref().is_some_and(has_hidden_attribute);

            viewed += 1;
            let progress = OpProgress {
                bytes_done: viewed,
                bytes_total: None,
                current: item.path().to_string_lossy().into_owned(),
            };
            if on_progress(progress).is_break() {
                return Err(FsError::Cancelled);
            }

            entries.push(IndexedEntry {
                lower_name: name.to_lowercase(),
                entry: Entry {
                    name,
                    path: item.path().to_string_lossy().into_owned(),
                    kind,
                    size: metadata.as_ref().map_or(0, fs::Metadata::len),
                    modified_ms: metadata.as_ref().and_then(modified_ms),
                    hidden,
                },
            });
        }

        Ok(Self { entries })
    }

    /// Fuzzy-searches the snapshot. Blank queries return nothing.
    pub fn search(&self, query: &str, options: &FuzzyOptions) -> Vec<Entry> {
        let needle = query.trim();
        if needle.is_empty() {
            return Vec::new();
        }

        let mut scored: Vec<(i64, &IndexedEntry)> = self
            .entries
            .iter()
            .filter(|indexed| options.include_hidden || !indexed.entry.hidden)
            .filter_map(|indexed| {
                fuzzy_match(&indexed.lower_name, needle).map(|score| (score, indexed))
            })
            .collect();

        scored.sort_by(|left, right| {
            right
                .0
                .cmp(&left.0)
                .then_with(|| left.1.entry.path.cmp(&right.1.entry.path))
        });
        scored.truncate(options.max_results);

        scored
            .into_iter()
            .map(|(_, indexed)| indexed.entry.clone())
            .collect()
    }
}
