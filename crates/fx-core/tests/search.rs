use fx_core::{FileKind, SearchOptions, search_dir};
use std::fs;
use std::path::Path;
use tempfile::tempdir;

fn opts() -> SearchOptions {
    SearchOptions::default()
}

#[test]
fn finds_file_two_levels_down() {
    let root = tempdir().unwrap();
    let deep = root.path().join("a").join("b");
    fs::create_dir_all(&deep).unwrap();
    fs::write(deep.join("target-file.txt"), b"x").unwrap();

    let found = search_dir(root.path(), "target-file", &opts()).unwrap();

    assert_eq!(found.len(), 1, "got {found:?}");
    assert_eq!(found[0].name, "target-file.txt");
    assert_eq!(found[0].kind, FileKind::File);
    assert_eq!(Path::new(&found[0].path), deep.join("target-file.txt"));
}

#[test]
fn case_insensitive_by_default() {
    let root = tempdir().unwrap();
    fs::write(root.path().join("README.md"), b"x").unwrap();

    let found = search_dir(root.path(), "readme", &opts()).unwrap();
    assert_eq!(found.len(), 1, "got {found:?}");

    let strict = SearchOptions {
        case_sensitive: true,
        ..SearchOptions::default()
    };
    assert!(
        search_dir(root.path(), "readme", &strict)
            .unwrap()
            .is_empty()
    );
}

#[test]
fn max_results_caps_walk() {
    let root = tempdir().unwrap();
    for name in ["match-1.txt", "match-2.txt", "match-3.txt"] {
        fs::write(root.path().join(name), b"x").unwrap();
    }

    let capped = SearchOptions {
        max_results: 1,
        ..SearchOptions::default()
    };
    let found = search_dir(root.path(), "match", &capped).unwrap();
    assert_eq!(found.len(), 1, "got {found:?}");
}

#[test]
fn empty_query_does_not_walk() {
    let missing = Path::new("C:/definitely/not/here-fx-search");

    for query in ["", "   "] {
        let found = search_dir(missing, query, &opts()).unwrap();
        assert!(found.is_empty(), "query {query:?} returned {found:?}");
    }
}

#[test]
fn gitignore_files_are_not_hidden() {
    let root = tempdir().unwrap();
    fs::write(root.path().join(".gitignore"), b"secret.txt\n").unwrap();
    fs::write(root.path().join("secret.txt"), b"x").unwrap();

    let names: Vec<String> = search_dir(root.path(), "secret", &opts())
        .unwrap()
        .into_iter()
        .map(|entry| entry.name)
        .collect();

    assert_eq!(names, ["secret.txt"]);
}

#[test]
fn hidden_entries_respect_option() {
    let root = tempdir().unwrap();
    fs::write(root.path().join(".hidden.txt"), b"x").unwrap();

    assert!(
        search_dir(root.path(), "hidden", &opts())
            .unwrap()
            .is_empty()
    );

    let with_hidden = SearchOptions {
        include_hidden: true,
        ..SearchOptions::default()
    };
    let found = search_dir(root.path(), "hidden", &with_hidden).unwrap();
    assert_eq!(found.len(), 1, "got {found:?}");
    assert_eq!(found[0].name, ".hidden.txt");
    assert!(found[0].hidden);
}

#[test]
fn results_are_sorted_by_path() {
    let root = tempdir().unwrap();
    let nested = root.path().join("nested");
    fs::create_dir(&nested).unwrap();
    fs::write(root.path().join("zz-hit.txt"), b"x").unwrap();
    fs::write(root.path().join("aa-hit.txt"), b"x").unwrap();
    fs::write(nested.join("mm-hit.txt"), b"x").unwrap();

    let paths: Vec<String> = search_dir(root.path(), "-hit", &opts())
        .unwrap()
        .into_iter()
        .map(|entry| entry.path)
        .collect();

    assert_eq!(paths.len(), 3, "got {paths:?}");
    let mut sorted = paths.clone();
    sorted.sort();
    assert_eq!(paths, sorted);

    let again: Vec<String> = search_dir(root.path(), "-hit", &opts())
        .unwrap()
        .into_iter()
        .map(|entry| entry.path)
        .collect();
    assert_eq!(paths, again);
}

#[test]
fn hidden_attribute_entries_respect_include_hidden() {
    let root = tempdir().unwrap();
    let file = root.path().join("attr-hidden.txt");
    fs::write(&file, b"x").unwrap();
    let status = std::process::Command::new("attrib")
        .args(["+h", file.to_str().unwrap()])
        .status()
        .expect("attrib must be on PATH");
    assert!(status.success(), "cannot set the hidden attribute");

    let mut hidden_off = opts();
    hidden_off.include_hidden = false;
    assert!(
        search_dir(root.path(), "attr-hidden", &hidden_off)
            .unwrap()
            .is_empty(),
        "a hidden-attribute file leaked past include_hidden=false"
    );

    let mut hidden_on = opts();
    hidden_on.include_hidden = true;
    let found = search_dir(root.path(), "attr-hidden", &hidden_on).unwrap();
    assert_eq!(found.len(), 1, "got {found:?}");
    assert!(found[0].hidden);
}
