use fx_core::{FsError, ListOptions, SortKey, list_dir};
use std::fs;
use tempfile::tempdir;

fn opts() -> ListOptions {
    ListOptions {
        show_hidden: false,
        dirs_first: true,
        sort: SortKey::Name,
        descending: false,
    }
}

#[test]
fn missing_path_is_not_found() {
    let err = list_dir(std::path::Path::new("C:/definitely/not/here"), &opts()).unwrap_err();
    assert!(matches!(err, FsError::NotFound(_)), "got {err:?}");
}

#[test]
fn file_is_not_a_directory() {
    let d = tempdir().unwrap();
    let f = d.path().join("a.txt");
    fs::write(&f, b"x").unwrap();
    assert!(matches!(
        list_dir(&f, &opts()),
        Err(FsError::NotADirectory(_))
    ));
}

#[test]
fn broken_symlink_is_listed_not_fatal() {
    let d = tempdir().unwrap();
    fs::write(d.path().join("ok.txt"), b"x").unwrap();
    // Creating a symlink needs Developer Mode or SeCreateSymbolicLinkPrivilege;
    // skip honestly instead of failing on machines without it.
    let Ok(()) =
        std::os::windows::fs::symlink_file(d.path().join("gone.txt"), d.path().join("broken.lnk"))
    else {
        eprintln!("skip: symlink privilege unavailable");
        return;
    };
    let names: Vec<String> = list_dir(d.path(), &opts())
        .unwrap()
        .into_iter()
        .map(|e| e.name)
        .collect();
    assert_eq!(names, ["broken.lnk", "ok.txt"]);
}

#[test]
fn error_serializes_with_kind() {
    let v = serde_json::to_value(FsError::NotFound("C:/x".into())).unwrap();
    assert_eq!(v["kind"], "notFound");
    assert_eq!(v["message"], "not found: C:/x");
}
