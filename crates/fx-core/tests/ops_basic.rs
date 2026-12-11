use fx_core::{FsError, create_dir, rename_path};
use std::fs;
use tempfile::tempdir;

#[test]
fn rename_returns_new_path_and_old_disappears() {
    let d = tempdir().unwrap();
    let src = d.path().join("a.txt");
    fs::write(&src, b"hello").unwrap();

    let dst = rename_path(&src, "b.txt").unwrap();

    assert_eq!(dst, d.path().join("b.txt"));
    assert!(dst.exists(), "new path must exist");
    assert!(!src.exists(), "old path must disappear");
    assert_eq!(fs::read(&dst).unwrap(), b"hello");
}

#[test]
fn rename_rejects_empty_separators_and_dot_dot() {
    let d = tempdir().unwrap();
    let src = d.path().join("b.txt");
    fs::write(&src, b"x").unwrap();

    for bad in ["", "a/b", "a\\b", "..", "../evil"] {
        let err = rename_path(&src, bad).unwrap_err();
        assert!(
            matches!(err, FsError::InvalidName(_)),
            "name {bad:?} produced {err:?}"
        );
        assert!(src.exists(), "source vanished after rejecting {bad:?}");
    }
}

#[test]
fn rename_onto_existing_name_is_refused() {
    let d = tempdir().unwrap();
    let src = d.path().join("a.txt");
    let existing = d.path().join("b.txt");
    fs::write(&src, b"first").unwrap();
    fs::write(&existing, b"second").unwrap();

    let err = rename_path(&src, "b.txt").unwrap_err();

    assert!(matches!(err, FsError::DestinationExists(_)), "got {err:?}");
    assert!(src.exists(), "source must be untouched");
    assert_eq!(fs::read(&existing).unwrap(), b"second");
}

#[test]
fn create_dir_creates_and_returns_path() {
    let d = tempdir().unwrap();

    let created = create_dir(d.path(), "newdir").unwrap();

    assert_eq!(created, d.path().join("newdir"));
    assert!(created.is_dir());
}

#[test]
fn create_dir_existing_is_destination_exists() {
    let d = tempdir().unwrap();
    create_dir(d.path(), "newdir").unwrap();

    let err = create_dir(d.path(), "newdir").unwrap_err();

    assert!(matches!(err, FsError::DestinationExists(_)), "got {err:?}");
}
