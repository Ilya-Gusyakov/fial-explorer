use fx_core::{FileKind, ListOptions, SortKey, list_dir};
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
fn lists_dirs_first_then_natural_name_order() {
    let d = tempdir().unwrap();
    for n in ["file10.txt", "file2.txt", "File1.txt"] {
        fs::write(d.path().join(n), b"x").unwrap();
    }
    fs::create_dir(d.path().join("zdir")).unwrap();
    fs::create_dir(d.path().join("adir")).unwrap();

    let names: Vec<String> = list_dir(d.path(), &opts())
        .unwrap()
        .into_iter()
        .map(|e| e.name)
        .collect();
    assert_eq!(
        names,
        ["adir", "zdir", "File1.txt", "file2.txt", "file10.txt"]
    );
}

#[test]
fn reports_kind_size_and_modified() {
    let d = tempdir().unwrap();
    fs::write(d.path().join("a.txt"), b"hello").unwrap();
    let e = &list_dir(d.path(), &opts()).unwrap()[0];
    assert_eq!(e.kind, FileKind::File);
    assert_eq!(e.size, 5);
    assert!(e.modified_ms.is_some());
}
