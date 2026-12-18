//! Recursive substring search over a directory tree.
//!
//! This is a plain substring match, not a fuzzy matcher: the query is compared
//! against each file name as-is. A file manager must show files that version
//! control would hide, so `.gitignore`, `.ignore` and global git excludes are
//! all switched off; only dot-prefixed (and, on Windows, hidden-attribute)
//! entries are filtered, and only while `include_hidden` is false.

use std::fs;
use std::path::Path;

use ignore::WalkBuilder;
use serde::{Deserialize, Serialize};

use crate::entry::{Entry, FileKind};
use crate::error::FsError;
use crate::list::{display_path, has_hidden_attribute, map_io_error, modified_ms};

/// How `search_dir` should walk and cut the result set.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchOptions {
    /// Upper bound on returned entries; hitting it stops the walk silently.
    pub max_results: usize,
    pub case_sensitive: bool,
    pub include_hidden: bool,
}

impl Default for SearchOptions {
    fn default() -> Self {
        Self {
            max_results: 500,
            case_sensitive: false,
            include_hidden: false,
        }
    }
}

/// Walks `root` recursively and returns entries whose name contains `query`.
///
/// An empty query returns no results without touching the file system. Symlinks
/// are reported as [`FileKind::Symlink`] and never followed. Unreadable
/// subdirectories are skipped instead of failing the whole search; a missing
/// `root` is a [`FsError::NotFound`].
pub fn search_dir(
    root: &Path,
    query: &str,
    options: &SearchOptions,
) -> Result<Vec<Entry>, FsError> {
    let needle = query.trim();
    if needle.is_empty() {
        return Ok(Vec::new());
    }

    let root = &crate::path::root_path(&crate::path::plain_path(root));
    let root_metadata = fs::metadata(root).map_err(|err| map_io_error(err, root))?;
    if !root_metadata.is_dir() {
        return Err(FsError::NotADirectory(display_path(root)));
    }

    let needle = if options.case_sensitive {
        needle.to_owned()
    } else {
        needle.to_lowercase()
    };

    let walker = WalkBuilder::new(root)
        .hidden(!options.include_hidden)
        .git_ignore(false)
        .git_global(false)
        .git_exclude(false)
        .ignore(false)
        .parents(false)
        .require_git(false)
        .follow_links(false)
        .build();

    let mut entries = Vec::new();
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

        // Depth 0 is the root directory itself; it is not part of the results.
        if item.depth() == 0 {
            continue;
        }

        let name = item.file_name().to_string_lossy().into_owned();
        let matched = if options.case_sensitive {
            name.contains(needle.as_str())
        } else {
            name.to_lowercase().contains(needle.as_str())
        };
        if !matched {
            continue;
        }

        let file_type = item.file_type();
        let kind = match file_type {
            Some(file_type) if file_type.is_symlink() => FileKind::Symlink,
            Some(file_type) if file_type.is_dir() => FileKind::Dir,
            _ => FileKind::File,
        };

        // The walker's metadata does not follow symlinks, matching `list_dir`.
        let metadata = item.metadata().ok();
        let hidden = name.starts_with('.') || metadata.as_ref().is_some_and(has_hidden_attribute);

        entries.push(Entry {
            name,
            path: item.path().to_string_lossy().into_owned(),
            kind,
            size: metadata.as_ref().map_or(0, fs::Metadata::len),
            modified_ms: metadata.as_ref().and_then(modified_ms),
            hidden,
        });

        if entries.len() >= options.max_results {
            break;
        }
    }

    entries.sort_by(|left, right| left.path.cmp(&right.path));
    Ok(entries)
}
