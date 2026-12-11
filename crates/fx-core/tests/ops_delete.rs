//! Deletion: permanent removal and the recycle bin path.

use fx_core::{FsError, delete_path};
use std::fs;
use tempfile::tempdir;

#[test]
fn delete_permanent_removes_tree() {
    let d = tempdir().unwrap();
    let dir = d.path().join("tree");
    fs::create_dir_all(dir.join("nested")).unwrap();
    fs::write(dir.join("nested").join("a.txt"), b"x").unwrap();

    delete_path(&dir, true).unwrap();
    assert!(!dir.exists());
}

#[test]
fn delete_permanent_missing_is_not_found() {
    let d = tempdir().unwrap();
    let missing = d.path().join("nope");

    assert!(
        matches!(delete_path(&missing, true), Err(FsError::NotFound(_))),
        "a missing path must be reported as NotFound"
    );
}

#[test]
fn delete_to_trash_moves_file_out() {
    let d = tempdir().unwrap();
    let file = d.path().join("to-recycle-bin.txt");
    fs::write(&file, b"x").unwrap();

    // Only the source disappearance is asserted: the recycle bin is a shared
    // system resource and its contents are none of core's business.
    delete_path(&file, false).unwrap();
    assert!(!file.exists(), "trashed file must leave its original path");
}
