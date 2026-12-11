//! Basic single-item operations: rename and directory creation.
//!
//! Names coming from the UI are validated here before touching the OS, so a
//! stray separator or `..` cannot escape the parent directory.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use crate::error::FsError;

/// Renames `src` to `new_name` inside its own parent directory.
///
/// Returns the new absolute-ish path. An existing destination is never
/// overwritten: on Windows `fs::rename` would silently replace it, so the check
/// happens up front.
pub fn rename_path(src: &Path, new_name: &str) -> Result<PathBuf, FsError> {
    validate_name(new_name)?;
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
    let dst = parent.join(name);

    fs::create_dir(&dst).map_err(|err| map_op_error(err, parent, &dst))?;
    Ok(dst)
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
