//! File operations: rename, directory creation, streaming copy, move, delete.
//!
//! Names coming from the UI are validated here before touching the OS, so a
//! stray separator or `..` cannot escape the parent directory.
//!
//! Copy and move are synchronous and report progress through a callback that
//! returns [`ControlFlow::Break`] to cancel. There is no global state: the
//! caller owns the decision, the core only streams bytes and stops when asked.

use std::fs;
use std::io::{self, Read, Write};
use std::ops::ControlFlow;
use std::path::{Path, PathBuf};

use crate::error::FsError;

/// Size of the copy buffer. Large enough to keep syscall overhead low on SSD,
/// small enough to keep cancellation latency imperceptible.
const COPY_BUFFER: usize = 256 * 1024;

/// One progress tick of a copy or move operation.
///
/// `bytes_done` is cumulative across the whole operation, not per file, and
/// `current` names the source item being processed right now.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpProgress {
    pub bytes_done: u64,
    pub bytes_total: Option<u64>,
    pub current: String,
}

/// Renames `src` to `new_name` inside its own parent directory.
///
/// Returns the new absolute-ish path. An existing destination is never
/// overwritten: on Windows `fs::rename` would silently replace it, so the check
/// happens up front.
pub fn rename_path(src: &Path, new_name: &str) -> Result<PathBuf, FsError> {
    validate_name(new_name)?;
    let src = &crate::path::plain_path(src);
    let parent = src
        .parent()
        .ok_or_else(|| FsError::Io(format!("{}: path has no parent directory", display(src))))?;
    let dst = parent.join(new_name);

    if dst.exists() {
        return Err(FsError::DestinationExists(display(&dst)));
    }

    fs::rename(src, &dst).map_err(|err| map_op_error(err, src, &dst))?;
    Ok(dst)
}

/// Creates `name` as a directory inside `parent` and returns its path.
pub fn create_dir(parent: &Path, name: &str) -> Result<PathBuf, FsError> {
    validate_name(name)?;
    let parent = &crate::path::plain_path(parent);
    let dst = parent.join(name);

    fs::create_dir(&dst).map_err(|err| map_op_error(err, parent, &dst))?;
    Ok(dst)
}

/// Copies `src` (file or directory tree) to `dst`.
///
/// The destination is refused if it already exists: on Windows both `rename`
/// and file creation would happily clobber it, and a case-insensitive collision
/// (`File.txt` → `file.txt`) must fail instead of producing half copies.
///
/// Directory links are never followed, so a junction pointing at an ancestor
/// cannot hang the walk; file links are copied by their target's payload.
pub fn copy_path(
    src: &Path,
    dst: &Path,
    on_progress: &mut dyn FnMut(OpProgress) -> ControlFlow<()>,
) -> Result<(), FsError> {
    let src = &crate::path::plain_path(src);
    let dst = &crate::path::plain_path(dst);
    if dst.exists() {
        return Err(FsError::DestinationExists(display(dst)));
    }

    let metadata = fs::metadata(src).map_err(|err| map_op_error(err, src, dst))?;

    if metadata.is_dir() {
        let mut state = CopyState {
            done: 0,
            total: measure_tree(src),
            on_progress,
        };
        copy_dir(src, dst, &mut state)
    } else {
        let mut state = CopyState {
            done: 0,
            total: metadata.len(),
            on_progress,
        };
        copy_file(src, dst, &mut state)
    }
}

/// Moves `src` to `dst`, falling back to copy + delete when the OS refuses a
/// plain rename (cross-volume moves and files held open by other processes).
pub fn move_path(
    src: &Path,
    dst: &Path,
    on_progress: &mut dyn FnMut(OpProgress) -> ControlFlow<()>,
) -> Result<(), FsError> {
    let src = &crate::path::plain_path(src);
    let dst = &crate::path::plain_path(dst);
    if dst.exists() {
        return Err(FsError::DestinationExists(display(dst)));
    }

    match fs::rename(src, dst) {
        Ok(()) => Ok(()),
        Err(err) if is_fallback_error(&err) => {
            copy_path(src, dst, on_progress)?;
            remove_source(src).map_err(|err| map_op_error(err, src, dst))
        }
        Err(err) => Err(map_op_error(err, src, dst)),
    }
}

/// Deletes `path`, either permanently or through the Windows recycle bin.
///
/// A missing path is a [`FsError::NotFound`] instead of a silent success: the UI
/// must tell the user the item they see no longer exists. Symlinks and
/// junctions are removed as links (`symlink_metadata` is never followed), so
/// deleting a link can never take its target tree with it.
pub fn delete_path(path: &Path, permanent: bool) -> Result<(), FsError> {
    let path = &crate::path::plain_path(path);
    let metadata = fs::symlink_metadata(path).map_err(|err| map_delete_error(err, path))?;

    if !permanent {
        // `trash::Error` is not an `io::Error`; its Display already names the
        // failing path, so wrapping it with the path again would be noise only
        // for the non-path variants. Keep the path prefix anyway: the UI shows
        // exactly one string and the path is the part the user recognises.
        return trash::delete(path).map_err(|err| {
            if path.to_string_lossy().len() > 260 {
                FsError::Io(format!(
                    "{}: путь длиннее 260 символов не помещается в корзину — удалите навсегда (Shift+Delete) ({err})",
                    display(path)
                ))
            } else {
                FsError::Io(format!("{}: {err}", display(path)))
            }
        });
    }

    if metadata.is_dir() {
        fs::remove_dir_all(path).map_err(|err| map_delete_error(err, path))
    } else {
        fs::remove_file(path).map_err(|err| map_delete_error(err, path))
    }
}

/// Rejects names that are not a single path component.
fn validate_name(name: &str) -> Result<(), FsError> {
    let invalid = name.is_empty()
        || name == ".."
        || name.starts_with("../")
        || name.contains('/')
        || name.contains('\\')
        || name.contains('\0');

    if invalid {
        return Err(FsError::InvalidName(name.to_owned()));
    }
    Ok(())
}

fn display(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

fn map_op_error(err: io::Error, src: &Path, dst: &Path) -> FsError {
    match err.kind() {
        io::ErrorKind::AlreadyExists => FsError::DestinationExists(display(dst)),
        io::ErrorKind::NotFound => FsError::NotFound(display(src)),
        io::ErrorKind::PermissionDenied => FsError::PermissionDenied(display(dst)),
        _ => FsError::Io(format!("{}: {err}", display(dst))),
    }
}

fn map_delete_error(err: io::Error, path: &Path) -> FsError {
    match err.kind() {
        io::ErrorKind::NotFound => FsError::NotFound(display(path)),
        io::ErrorKind::PermissionDenied => FsError::PermissionDenied(display(path)),
        _ => FsError::Io(format!("{}: {err}", display(path))),
    }
}

/// Bookkeeping shared by every file of a single copy operation.
struct CopyState<'a> {
    done: u64,
    total: u64,
    on_progress: &'a mut dyn FnMut(OpProgress) -> ControlFlow<()>,
}

impl CopyState<'_> {
    fn report(&mut self, current: &Path) -> Result<(), FsError> {
        let progress = OpProgress {
            bytes_done: self.done,
            bytes_total: Some(self.total),
            current: display(current),
        };
        match (self.on_progress)(progress) {
            ControlFlow::Continue(()) => Ok(()),
            ControlFlow::Break(()) => Err(FsError::Cancelled),
        }
    }
}

/// Streams one file through a reusable buffer and reports after every chunk.
fn copy_file(src: &Path, dst: &Path, state: &mut CopyState<'_>) -> Result<(), FsError> {
    let mut reader = fs::File::open(src).map_err(|err| map_op_error(err, src, dst))?;
    let mut writer = fs::File::create(dst).map_err(|err| map_op_error(err, src, dst))?;
    let mut buffer = vec![0u8; COPY_BUFFER];

    loop {
        let read = match reader.read(&mut buffer) {
            Ok(0) => break,
            Ok(read) => read,
            Err(err) if err.kind() == io::ErrorKind::Interrupted => continue,
            Err(err) => return Err(map_op_error(err, src, dst)),
        };
        writer
            .write_all(&buffer[..read])
            .map_err(|err| map_op_error(err, src, dst))?;
        state.done += read as u64;
        state.report(src)?;
    }

    writer.flush().map_err(|err| map_op_error(err, src, dst))
}

/// Recursively copies a directory. Every failure propagates: a copy that could
/// not take a file must fail loudly instead of reporting success over a half
/// tree. Directory links are the only intentional skip.
fn copy_dir(src: &Path, dst: &Path, state: &mut CopyState<'_>) -> Result<(), FsError> {
    fs::create_dir_all(dst).map_err(|err| map_op_error(err, src, dst))?;
    let read = fs::read_dir(src).map_err(|err| map_op_error(err, src, dst))?;

    for item in read {
        let item = item.map_err(|err| map_op_error(err, src, dst))?;
        let path = item.path();
        let target = dst.join(item.file_name());
        let file_type = item
            .file_type()
            .map_err(|err| map_op_error(err, &path, &target))?;
        copy_entry(&path, &target, &file_type, state)?;
    }

    Ok(())
}

fn copy_entry(
    src: &Path,
    dst: &Path,
    file_type: &fs::FileType,
    state: &mut CopyState<'_>,
) -> Result<(), FsError> {
    if file_type.is_symlink() {
        // A directory link (junction or symlink) would either duplicate a
        // subtree or loop back into an ancestor: skip it, never recurse.
        let metadata = fs::metadata(src).map_err(|err| map_op_error(err, src, dst))?;
        if metadata.is_dir() {
            return Ok(());
        }
    } else if file_type.is_dir() {
        return copy_dir(src, dst, state);
    }

    copy_file(src, dst, state)
}

/// Sums file sizes up front so `bytes_total` stays constant for the operation.
/// Directory links are skipped exactly like in [`copy_dir`].
fn measure_tree(root: &Path) -> u64 {
    let mut total = 0u64;
    let mut pending = vec![root.to_path_buf()];

    while let Some(dir) = pending.pop() {
        let read = match fs::read_dir(&dir) {
            Ok(read) => read,
            Err(err) => {
                eprintln!(
                    "fx-core: skipping unreadable entry in {}: {err}",
                    display(&dir)
                );
                continue;
            }
        };

        for item in read {
            let item = match item {
                Ok(item) => item,
                Err(err) => {
                    eprintln!(
                        "fx-core: skipping unreadable entry in {}: {err}",
                        display(&dir)
                    );
                    continue;
                }
            };
            let file_type = match item.file_type() {
                Ok(file_type) => file_type,
                Err(err) => {
                    eprintln!("fx-core: skipping entry {}: {err}", display(&item.path()));
                    continue;
                }
            };

            if file_type.is_symlink() {
                if let Ok(metadata) = fs::metadata(item.path())
                    && metadata.is_file()
                {
                    total = total.saturating_add(metadata.len());
                }
            } else if file_type.is_dir() {
                pending.push(item.path());
            } else {
                total = total.saturating_add(item.metadata().map_or(0, |meta| meta.len()));
            }
        }
    }

    total
}

fn remove_source(src: &Path) -> io::Result<()> {
    match fs::symlink_metadata(src) {
        Ok(metadata) if metadata.is_dir() => fs::remove_dir_all(src),
        Ok(_) => fs::remove_file(src),
        Err(err) => Err(err),
    }
}

/// Windows refuses `rename` with different codes depending on why: a move
/// across volumes reports 17, a file held open by another process reports 32.
/// Both are worth retrying as copy + delete. [`io::ErrorKind::CrossesDevices`]
/// covers the same case on platforms that classify it properly.
pub(crate) fn is_fallback_error(err: &io::Error) -> bool {
    matches!(err.kind(), io::ErrorKind::CrossesDevices)
        || matches!(err.raw_os_error(), Some(17) | Some(32))
}

#[cfg(test)]
mod tests {
    use super::is_fallback_error;
    use std::io::{Error, ErrorKind};

    #[test]
    fn rename_failure_classification_triggers_fallback() {
        assert!(
            is_fallback_error(&Error::from_raw_os_error(17)),
            "17 is ERROR_NOT_SAME_DEVICE and must fall back to copy + delete"
        );
        assert!(
            is_fallback_error(&Error::from_raw_os_error(32)),
            "32 is ERROR_SHARING_VIOLATION and must fall back to copy + delete"
        );
        assert!(
            !is_fallback_error(&Error::from(ErrorKind::NotFound)),
            "a missing source is a real error, not a fallback trigger"
        );
    }
}
