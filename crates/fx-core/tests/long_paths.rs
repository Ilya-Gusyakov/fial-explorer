//! Paths beyond the legacy `MAX_PATH` (260 chars): the core must list, search
//! and operate on them, and every path handed back to the UI must stay plain
//! (no `\\?\` verbatim prefix).

use std::fs;
use std::path::{Path, PathBuf};

use fx_core::{
    FileKind, FuzzyOptions, ListOptions, NameIndex, SearchOptions, copy_path, create_dir,
    delete_path, list_dir, long_path, move_path, plain_path, rename_path, search_dir,
};
use tempfile::tempdir;

/// Nests ten ~27-char segments under `base` until the path passes MAX_PATH.
fn make_deep_dir(base: &Path) -> PathBuf {
    let mut dir = base.to_path_buf();
    for index in 0..10 {
        dir.push(format!("segment-{index}-abcdefghijklmnop"));
    }
    fs::create_dir_all(&dir).expect("create deep dir");
    assert!(
        dir.to_string_lossy().len() > 260,
        "path is only {} chars",
        dir.to_string_lossy().len()
    );
    dir
}

#[test]
fn lists_a_directory_beyond_max_path_with_plain_entry_paths() {
    let root = tempdir().unwrap();
    let deep = make_deep_dir(root.path());
    fs::write(deep.join("leaf.txt"), b"hello").unwrap();

    let entries = list_dir(&deep, &ListOptions::default()).unwrap();
    assert_eq!(entries.len(), 1, "got {entries:?}");
    assert_eq!(entries[0].name, "leaf.txt");
    assert_eq!(entries[0].kind, FileKind::File);
    assert_eq!(entries[0].size, 5);
    assert!(!entries[0].path.starts_with(r"\\?\"), "{}", entries[0].path);
    assert_eq!(Path::new(&entries[0].path), deep.join("leaf.txt"));
}

#[test]
fn list_dir_strips_a_verbatim_prefix_from_entries() {
    let root = tempdir().unwrap();
    let deep = make_deep_dir(root.path());
    fs::write(deep.join("leaf.txt"), b"x").unwrap();

    let verbatim = long_path(&deep);
    assert!(verbatim.to_string_lossy().starts_with(r"\\?\"));
    let entries = list_dir(&verbatim, &ListOptions::default()).unwrap();
    assert_eq!(entries.len(), 1);
    assert!(!entries[0].path.starts_with(r"\\?\"), "{}", entries[0].path);
    assert_eq!(entries[0].path, deep.join("leaf.txt").to_string_lossy());
}

#[test]
fn rename_create_copy_move_and_delete_work_on_deep_paths() {
    let root = tempdir().unwrap();
    let deep = make_deep_dir(root.path());
    let leaf = deep.join("leaf.txt");
    fs::write(&leaf, b"payload").unwrap();

    let renamed = rename_path(&leaf, "renamed.txt").unwrap();
    assert_eq!(renamed, deep.join("renamed.txt"));
    assert!(renamed.exists());

    let created = create_dir(&deep, "sub").unwrap();
    assert_eq!(created, deep.join("sub"));
    assert!(created.is_dir());

    let copy_dst = deep.join("sub").join("copy.txt");
    let mut progress = |_| std::ops::ControlFlow::Continue(());
    copy_path(&renamed, &copy_dst, &mut progress).unwrap();
    assert_eq!(fs::read(&copy_dst).unwrap(), b"payload");

    let moved = deep.join("sub").join("moved.txt");
    move_path(&copy_dst, &moved, &mut progress).unwrap();
    assert!(moved.exists());
    assert!(!copy_dst.exists());

    delete_path(&moved, true).unwrap();
    assert!(!moved.exists());

    delete_path(&deep, true).unwrap();
    assert!(!deep.exists());
}

#[test]
fn search_and_fuzzy_find_deep_entries_with_plain_paths() {
    let root = tempdir().unwrap();
    let deep = make_deep_dir(root.path());
    fs::write(deep.join("needle-deep.txt"), b"x").unwrap();

    let found = search_dir(root.path(), "needle-deep", &SearchOptions::default()).unwrap();
    assert_eq!(found.len(), 1, "got {found:?}");
    assert!(!found[0].path.starts_with(r"\\?\"), "{}", found[0].path);
    assert_eq!(Path::new(&found[0].path), deep.join("needle-deep.txt"));

    let index = NameIndex::build(root.path()).unwrap();
    let hits = index.search("needle-deep", &FuzzyOptions::default());
    assert_eq!(hits.len(), 1, "got {hits:?}");
    assert!(!hits[0].path.starts_with(r"\\?\"), "{}", hits[0].path);
    assert_eq!(Path::new(&hits[0].path), deep.join("needle-deep.txt"));
}

#[cfg(windows)]
#[test]
fn plain_path_round_trips_a_deep_directory() {
    let root = tempdir().unwrap();
    let deep = make_deep_dir(root.path());
    assert_eq!(plain_path(&long_path(&deep)), deep);
}
