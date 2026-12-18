//! Directory listing and natural-order comparison.

use std::cmp::Ordering;
use std::fs;
use std::path::Path;
use std::time::UNIX_EPOCH;

use crate::entry::{Entry, FileKind, ListOptions, SortKey};
use crate::error::FsError;

/// Reads a directory into a sorted list of entries.
///
/// Symlinks are reported as [`FileKind::Symlink`] and never dereferenced, so a
/// junction pointing at an ancestor cannot create loops. Individual unreadable
/// entries are skipped instead of failing the whole listing.
pub fn list_dir(dir: &Path, options: &ListOptions) -> Result<Vec<Entry>, FsError> {
    // Entry paths are built from this root, so a verbatim prefix coming in
    // must not leak into the UI.
    let dir = &crate::path::root_path(&crate::path::plain_path(dir));
    let root = fs::metadata(dir).map_err(|err| map_io_error(err, dir))?;
    if !root.is_dir() {
        return Err(FsError::NotADirectory(display_path(dir)));
    }

    let read = fs::read_dir(dir).map_err(|err| map_io_error(err, dir))?;
    let mut entries = Vec::new();

    for item in read {
        let item = match item {
            Ok(item) => item,
            Err(err) => {
                eprintln!(
                    "fx-core: skipping unreadable entry in {}: {err}",
                    display_path(dir)
                );
                continue;
            }
        };

        let name = item.file_name().to_string_lossy().into_owned();
        let file_type = match item.file_type() {
            Ok(file_type) => file_type,
            Err(err) => {
                eprintln!(
                    "fx-core: skipping entry {name} in {}: {err}",
                    display_path(dir)
                );
                continue;
            }
        };

        let kind = if file_type.is_symlink() {
            FileKind::Symlink
        } else if file_type.is_dir() {
            FileKind::Dir
        } else {
            FileKind::File
        };

        // `DirEntry::metadata` does not follow symlinks, which is what we want.
        let metadata = item.metadata().ok();
        let hidden = name.starts_with('.') || metadata.as_ref().is_some_and(has_hidden_attribute);
        if hidden && !options.show_hidden {
            continue;
        }

        entries.push(Entry {
            name,
            path: item.path().to_string_lossy().into_owned(),
            kind,
            size: metadata.as_ref().map_or(0, fs::Metadata::len),
            modified_ms: metadata.as_ref().and_then(modified_ms),
            hidden,
        });
    }

    sort_entries(&mut entries, options);
    Ok(entries)
}

/// Compares two names the way a human expects: digit runs compare as numbers,
/// everything else case-insensitively. Ties fall back to the raw strings so the
/// order is total and stable.
pub fn natural_cmp(left: &str, right: &str) -> Ordering {
    let left_chars: Vec<char> = left.chars().collect();
    let right_chars: Vec<char> = right.chars().collect();
    let (mut i, mut j) = (0usize, 0usize);

    while i < left_chars.len() && j < right_chars.len() {
        let digits = left_chars[i].is_ascii_digit() && right_chars[j].is_ascii_digit();
        let ordering = if digits {
            let left_run = take_run(&left_chars, &mut i, true);
            let right_run = take_run(&right_chars, &mut j, true);
            compare_digit_runs(&left_run, &right_run)
        } else {
            let left_run = take_run(&left_chars, &mut i, false);
            let right_run = take_run(&right_chars, &mut j, false);
            left_run.to_lowercase().cmp(&right_run.to_lowercase())
        };
        if ordering != Ordering::Equal {
            return ordering;
        }
    }

    match (i < left_chars.len(), j < right_chars.len()) {
        (true, false) => Ordering::Greater,
        (false, true) => Ordering::Less,
        _ => left.cmp(right),
    }
}

fn take_run(chars: &[char], cursor: &mut usize, digits: bool) -> String {
    let start = *cursor;
    while *cursor < chars.len() && chars[*cursor].is_ascii_digit() == digits {
        *cursor += 1;
    }
    chars[start..*cursor].iter().collect()
}

fn compare_digit_runs(left: &str, right: &str) -> Ordering {
    let left = left.trim_start_matches('0');
    let right = right.trim_start_matches('0');
    left.len().cmp(&right.len()).then_with(|| left.cmp(right))
}

fn sort_entries(entries: &mut [Entry], options: &ListOptions) {
    entries.sort_by(|left, right| {
        if options.dirs_first {
            let group = group_rank(left).cmp(&group_rank(right));
            if group != Ordering::Equal {
                return group;
            }
        }

        let primary = match options.sort {
            SortKey::Name => natural_cmp(&left.name, &right.name),
            SortKey::Size => left.size.cmp(&right.size),
            SortKey::Modified => left.modified_ms.cmp(&right.modified_ms),
        };
        let primary = if options.descending {
            primary.reverse()
        } else {
            primary
        };
        primary.then_with(|| natural_cmp(&left.name, &right.name))
    });
}

fn group_rank(entry: &Entry) -> u8 {
    if entry.kind == FileKind::Dir { 0 } else { 1 }
}

pub(crate) fn modified_ms(metadata: &fs::Metadata) -> Option<i64> {
    let modified = metadata.modified().ok()?;
    let since = modified.duration_since(UNIX_EPOCH).ok()?;
    i64::try_from(since.as_millis()).ok()
}

#[cfg(windows)]
pub(crate) fn has_hidden_attribute(metadata: &fs::Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    metadata.file_attributes() & 0x2 != 0
}

#[cfg(not(windows))]
pub(crate) fn has_hidden_attribute(_metadata: &fs::Metadata) -> bool {
    false
}

pub(crate) fn display_path(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

pub(crate) fn map_io_error(err: std::io::Error, path: &Path) -> FsError {
    let path = display_path(path);
    match err.kind() {
        std::io::ErrorKind::NotFound => FsError::NotFound(path),
        std::io::ErrorKind::PermissionDenied => FsError::PermissionDenied(path),
        std::io::ErrorKind::NotADirectory => FsError::NotADirectory(path),
        _ => FsError::Io(format!("{path}: {err}")),
    }
}
