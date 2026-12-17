//! Integration tests of the SQLite metadata store.
//!
//! Every test works on a temporary file that is created on demand and removed
//! when the guard is dropped, so tests are isolated and fast.

use std::path::{Path, PathBuf};

use fx_core::FsError;
use fx_meta::{EntryMeta, MetaStore};

struct TempDb(PathBuf);

impl TempDb {
    fn new() -> Self {
        let mut path = std::env::temp_dir();
        path.push(format!(
            "fx-meta-test-{}-{}-meta.db",
            std::process::id(),
            NEXT.fetch_add(1, std::sync::atomic::Ordering::SeqCst)
        ));
        Self(path)
    }

    fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for TempDb {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

static NEXT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);

#[test]
fn get_of_unknown_path_returns_default_meta() {
    let db = TempDb::new();
    let store = MetaStore::open(db.path()).unwrap();

    assert_eq!(store.get("C:/nowhere").unwrap(), EntryMeta::default());
}

#[test]
fn note_is_set_updated_and_reset() {
    let db = TempDb::new();
    let store = MetaStore::open(db.path()).unwrap();
    let path = "C:/tmp/a.txt";

    store.set_note(path, Some("hello".to_owned())).unwrap();
    assert_eq!(
        store.get(path).unwrap(),
        EntryMeta {
            note: Some("hello".to_owned()),
            color: None,
            tags: Vec::new(),
        }
    );

    store.set_note(path, Some("updated".to_owned())).unwrap();
    assert_eq!(store.get(path).unwrap().note.as_deref(), Some("updated"));

    store.set_note(path, None).unwrap();
    assert_eq!(store.get(path).unwrap().note, None);
}

#[test]
fn color_accepts_only_the_preset_and_none_resets() {
    let db = TempDb::new();
    let store = MetaStore::open(db.path()).unwrap();
    let path = "C:/tmp/folder";

    for color in ["red", "orange", "yellow", "green", "blue", "purple", "gray"] {
        store.set_color(path, Some(color.to_owned())).unwrap();
        assert_eq!(store.get(path).unwrap().color.as_deref(), Some(color));
    }

    store.set_color(path, None).unwrap();
    assert_eq!(store.get(path).unwrap().color, None);

    let err = store.set_color(path, Some("pink".to_owned())).unwrap_err();
    assert_eq!(err, FsError::InvalidName("pink".to_owned()));
    assert_eq!(err.kind(), "invalidName");
}

#[test]
fn setting_color_keeps_the_note_and_vice_versa() {
    let db = TempDb::new();
    let store = MetaStore::open(db.path()).unwrap();
    let path = "C:/tmp/folder";

    store.set_note(path, Some("keep me".to_owned())).unwrap();
    store.set_color(path, Some("blue".to_owned())).unwrap();
    assert_eq!(store.get(path).unwrap().note.as_deref(), Some("keep me"));

    store.set_note(path, Some("changed".to_owned())).unwrap();
    assert_eq!(store.get(path).unwrap().color.as_deref(), Some("blue"));
}

#[test]
fn tags_are_added_removed_and_deduplicated() {
    let db = TempDb::new();
    let store = MetaStore::open(db.path()).unwrap();
    let path = "C:/tmp/a.txt";

    store.add_tag(path, "work".to_owned()).unwrap();
    store.add_tag(path, "alpha".to_owned()).unwrap();

    // Repeated add of the same tag is not an error and does not duplicate it.
    store.add_tag(path, "work".to_owned()).unwrap();
    assert_eq!(store.get(path).unwrap().tags, vec!["alpha", "work"]);

    store.remove_tag(path, "work".to_owned()).unwrap();
    assert_eq!(store.get(path).unwrap().tags, vec!["alpha"]);

    // Removing an absent tag is fine too.
    store.remove_tag(path, "ghost".to_owned()).unwrap();
    assert_eq!(store.get(path).unwrap().tags, vec!["alpha"]);
}

#[test]
fn tags_note_and_color_live_on_the_same_row() {
    let db = TempDb::new();
    let store = MetaStore::open(db.path()).unwrap();
    let path = "C:/tmp/a.txt";

    store.set_note(path, Some("n".to_owned())).unwrap();
    store.set_color(path, Some("green".to_owned())).unwrap();
    store.add_tag(path, "t".to_owned()).unwrap();

    assert_eq!(
        store.get(path).unwrap(),
        EntryMeta {
            note: Some("n".to_owned()),
            color: Some("green".to_owned()),
            tags: vec!["t".to_owned()],
        }
    );
}

#[test]
fn reopening_the_store_keeps_all_data() {
    let db = TempDb::new();
    let path = "C:/tmp/a.txt";

    {
        let store = MetaStore::open(db.path()).unwrap();
        store.set_note(path, Some("persistent".to_owned())).unwrap();
        store.set_color(path, Some("purple".to_owned())).unwrap();
        store.add_tag(path, "tag".to_owned()).unwrap();
    }

    let store = MetaStore::open(db.path()).unwrap();
    assert_eq!(
        store.get(path).unwrap(),
        EntryMeta {
            note: Some("persistent".to_owned()),
            color: Some("purple".to_owned()),
            tags: vec!["tag".to_owned()],
        }
    );
}

#[test]
fn a_file_from_a_newer_schema_version_is_rejected() {
    let db = TempDb::new();

    // Simulate a store written by a future build: bump user_version to 2.
    {
        let conn = rusqlite::Connection::open(db.path()).unwrap();
        conn.pragma_update(None, "user_version", 2i64).unwrap();
    }

    let err = MetaStore::open(db.path()).err().unwrap();
    assert!(matches!(err, FsError::Io(_)), "got {err:?}");
    assert_eq!(err.kind(), "io");
    assert!(err.to_string().contains("version"), "got {err:?}");
}

#[test]
fn entry_meta_serializes_camel_case() {
    let json = serde_json::to_value(EntryMeta::default()).unwrap();
    assert!(
        json.get("note").is_some() && json.get("color").is_some() && json.get("tags").is_some()
    );
    assert_eq!(json["tags"], serde_json::json!([]));
}

#[test]
fn get_many_returns_every_requested_path_with_defaults_for_unknown_ones() {
    let db = TempDb::new();
    let store = MetaStore::open(db.path()).unwrap();

    store.set_note("C:/a", Some("note a".to_owned())).unwrap();
    store.set_color("C:/a", Some("red".to_owned())).unwrap();
    store.add_tag("C:/a", "t1".to_owned()).unwrap();
    store.set_color("C:/b", Some("blue".to_owned())).unwrap();

    let bulk = store
        .get_many(&["C:/a".to_owned(), "C:/b".to_owned(), "C:/c".to_owned()])
        .unwrap();

    assert_eq!(
        bulk.get("C:/a").unwrap(),
        &EntryMeta {
            note: Some("note a".to_owned()),
            color: Some("red".to_owned()),
            tags: vec!["t1".to_owned()],
        }
    );
    assert_eq!(
        bulk.get("C:/b").unwrap(),
        &EntryMeta {
            note: None,
            color: Some("blue".to_owned()),
            tags: Vec::new(),
        }
    );
    assert_eq!(bulk.get("C:/c").unwrap(), &EntryMeta::default());
}

#[test]
fn path_keys_match_regardless_of_case_and_trailing_separators() {
    let db = TempDb::new();
    let store = MetaStore::open(db.path()).unwrap();

    // Written through two different spellings of the same path.
    store
        .set_note("C:\\Dir\\File.txt", Some("n".to_owned()))
        .unwrap();
    store
        .set_color("c:/dir/file.txt/", Some("red".to_owned()))
        .unwrap();

    // Read back through a third spelling: case and trailing separators of
    // either slash kind must not matter.
    let meta = store.get("c:/DIR/file.txt\\").unwrap();
    assert_eq!(meta.note.as_deref(), Some("n"));
    assert_eq!(meta.color.as_deref(), Some("red"));
}

#[test]
fn get_many_answers_with_the_keys_the_caller_sent() {
    let db = TempDb::new();
    let store = MetaStore::open(db.path()).unwrap();

    store
        .set_note("C:\\a\\one.txt", Some("one".to_owned()))
        .unwrap();
    store
        .set_color("C:\\b\\two.txt", Some("blue".to_owned()))
        .unwrap();

    let bulk = store
        .get_many(&["c:\\A\\One.txt".to_owned(), "C:\\B\\two.txt\\".to_owned()])
        .unwrap();

    // The storage lookup normalized, the answer keys are exactly as asked.
    assert_eq!(bulk["c:\\A\\One.txt"].note.as_deref(), Some("one"));
    assert_eq!(bulk["C:\\B\\two.txt\\"].color.as_deref(), Some("blue"));
}

#[test]
fn spellings_of_one_path_share_a_single_storage_key() {
    let db = TempDb::new();
    let store = MetaStore::open(db.path()).unwrap();

    store
        .set_note("C:\\Dir\\File.txt", Some("n".to_owned()))
        .unwrap();
    store
        .add_tag("c:\\dir\\file.txt", "work".to_owned())
        .unwrap();
    store
        .set_color("C:\\DIR\\FILE.TXT", Some("blue".to_owned()))
        .unwrap();

    // One normalized key, not three rows pretending to be three paths.
    let conn = rusqlite::Connection::open(db.path()).unwrap();
    let rows: i64 = conn
        .query_row("SELECT COUNT(*) FROM entry_meta", [], |row| row.get(0))
        .unwrap();
    assert_eq!(rows, 1);

    let meta = store.get("c:\\dir\\file.txt").unwrap();
    assert_eq!(meta.note.as_deref(), Some("n"));
    assert_eq!(meta.color.as_deref(), Some("blue"));
    assert_eq!(meta.tags, vec!["work".to_owned()]);
}

#[test]
fn get_many_of_an_empty_list_is_an_empty_object() {
    let db = TempDb::new();
    let store = MetaStore::open(db.path()).unwrap();

    let bulk = store.get_many(&[]).unwrap();
    assert!(bulk.is_empty());
    assert_eq!(serde_json::to_string(&bulk).unwrap(), "{}");
}
