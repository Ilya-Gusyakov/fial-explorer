//! SQLite-backed metadata store for Fial Explorer.
//!
//! Pure library, no Tauri and no async runtime, like `fx-core`. The store keeps
//! notes, folder colors and tags for filesystem entries in one SQLite file.
//!
//! The path is used as a normalized storage key: trailing `\` and `/` are
//! trimmed and the whole string is lowercased, so `C:/a`, `C:\a` and `c:/a/`
//! are one key. Reads (`get`, `get_many`) answer with the keys exactly as the
//! caller sent them; normalization only decides where the row is found.

use std::collections::HashMap;
use std::path::Path;

use fx_core::FsError;
use rusqlite::{Connection, OptionalExtension};

/// Current schema version of the metadata store.
const SCHEMA_VERSION: i64 = 1;

/// The only folder colors the UI offers; anything else is rejected.
pub const FOLDER_COLORS: [&str; 7] = ["red", "orange", "yellow", "green", "blue", "purple", "gray"];

/// Metadata of one filesystem entry: its note, folder color and tags.
#[derive(serde::Serialize, serde::Deserialize, PartialEq, Eq, Debug, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct EntryMeta {
    pub note: Option<String>,
    pub color: Option<String>,
    pub tags: Vec<String>,
}

/// Metadata keyed by path, serialized as a JSON object of `path -> EntryMeta`.
pub type EntryMetaBulk = HashMap<String, EntryMeta>;

/// The storage key of `path`: forward slashes become backslashes, trailing
/// separators are trimmed and the spelling is lowercased. Windows paths are
/// case-insensitive, so `C:\Dir\F.txt`, `C:/dir/f.txt/` and `c:\dir\f.txt`
/// name the same entry and share one key.
fn storage_key(path: &str) -> String {
    path.replace('/', "\\")
        .trim_end_matches('\\')
        .to_lowercase()
}

/// Owner of the SQLite connection. Not a `Send` wrapper: one store per place.
pub struct MetaStore {
    conn: Connection,
}

impl MetaStore {
    /// Opens (or creates) the store at `db_path` and brings its schema up to
    /// date. A file stamped with a version greater than [`SCHEMA_VERSION`] was
    /// written by a newer build and is rejected, so a rollback cannot silently
    /// misread data it does not know about.
    pub fn open(db_path: &Path) -> Result<Self, FsError> {
        let conn = Connection::open(db_path).map_err(|err| FsError::Io(err.to_string()))?;
        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .map_err(|err| FsError::Io(err.to_string()))?;
        if version > SCHEMA_VERSION {
            return Err(FsError::Io(format!(
                "metadata store uses unknown schema version {version}; \
                 this build supports version {SCHEMA_VERSION} and older"
            )));
        }
        if version < SCHEMA_VERSION {
            migrate(&conn)?;
        }
        Ok(Self { conn })
    }

    /// Metadata of `path`. An entry without metadata yields the default:
    /// no note, no color, no tags.
    pub fn get(&self, path: &str) -> Result<EntryMeta, FsError> {
        Self::get_on(&self.conn, &storage_key(path))
    }

    /// Metadata of many paths in one transaction, keyed by path as given.
    /// Paths without metadata still appear in the result with default values.
    pub fn get_many(&self, paths: &[String]) -> Result<EntryMetaBulk, FsError> {
        let mut bulk = EntryMetaBulk::new();
        if paths.is_empty() {
            return Ok(bulk);
        }
        // `transaction()` needs `&mut self`; the store is shared behind a mutex,
        // so an unchecked (deferred) transaction on the same connection is used.
        // There is no concurrent writer on this connection either way.
        let tx = self.conn.unchecked_transaction().map_err(db_error)?;
        for path in paths {
            let meta = Self::get_on(&tx, &storage_key(path))?;
            bulk.insert(path.clone(), meta);
        }
        tx.commit().map_err(db_error)?;
        Ok(bulk)
    }

    /// The single-read implementation, usable both directly on the connection
    /// and inside a transaction (`Transaction` derefs to `Connection`).
    fn get_on(conn: &Connection, path: &str) -> Result<EntryMeta, FsError> {
        let mut stmt = conn
            .prepare("SELECT note, color FROM entry_meta WHERE path = ?1")
            .map_err(db_error)?;
        let row = stmt
            .query_row([path], |row| {
                Ok((
                    row.get::<_, Option<String>>(0)?,
                    row.get::<_, Option<String>>(1)?,
                ))
            })
            .optional()
            .map_err(db_error)?;
        let (note, color) = row.unwrap_or((None, None));
        Ok(EntryMeta {
            note,
            color,
            tags: tags_of(conn, path)?,
        })
    }

    /// Sets or clears the note of `path`. `None` resets it.
    pub fn set_note(&self, path: &str, note: Option<String>) -> Result<(), FsError> {
        self.conn
            .execute(
                "INSERT INTO entry_meta (path, note, color) VALUES (?1, ?2, NULL)
                 ON CONFLICT(path) DO UPDATE SET note = excluded.note",
                rusqlite::params![storage_key(path), note],
            )
            .map_err(db_error)?;
        Ok(())
    }

    /// Sets or clears the color of `path`. Only [`FOLDER_COLORS`] are accepted,
    /// anything else is [`FsError::InvalidName`]; `None` resets the color.
    pub fn set_color(&self, path: &str, color: Option<String>) -> Result<(), FsError> {
        if let Some(color) = &color
            && !FOLDER_COLORS.contains(&color.as_str())
        {
            return Err(FsError::InvalidName(color.clone()));
        }
        self.conn
            .execute(
                "INSERT INTO entry_meta (path, note, color) VALUES (?1, NULL, ?2)
                 ON CONFLICT(path) DO UPDATE SET color = excluded.color",
                rusqlite::params![storage_key(path), color],
            )
            .map_err(db_error)?;
        Ok(())
    }

    /// Adds a tag to `path`. Adding an already present tag changes nothing and
    /// is not an error.
    pub fn add_tag(&self, path: &str, tag: String) -> Result<(), FsError> {
        self.conn
            .execute(
                "INSERT OR IGNORE INTO tags (path, tag) VALUES (?1, ?2)",
                rusqlite::params![storage_key(path), tag],
            )
            .map_err(db_error)?;
        Ok(())
    }

    /// Removes a tag from `path`. Removing an absent tag changes nothing and
    /// is not an error.
    pub fn remove_tag(&self, path: &str, tag: String) -> Result<(), FsError> {
        self.conn
            .execute(
                "DELETE FROM tags WHERE path = ?1 AND tag = ?2",
                rusqlite::params![storage_key(path), tag],
            )
            .map_err(db_error)?;
        Ok(())
    }
}

/// Tags of `path`, sorted alphabetically for a stable order.
fn tags_of(conn: &Connection, path: &str) -> Result<Vec<String>, FsError> {
    let mut stmt = conn
        .prepare("SELECT tag FROM tags WHERE path = ?1 ORDER BY tag")
        .map_err(db_error)?;
    let rows = stmt
        .query_map([path], |row| row.get(0))
        .map_err(db_error)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(db_error)?;
    Ok(rows)
}

/// Schema v1: notes and colors in `entry_meta`, tags one row per `(path, tag)`.
fn migrate(conn: &Connection) -> Result<(), FsError> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS entry_meta (
            path  TEXT PRIMARY KEY,
            note  TEXT,
            color TEXT
        );
        CREATE TABLE IF NOT EXISTS tags (
            path TEXT NOT NULL,
            tag  TEXT NOT NULL,
            PRIMARY KEY (path, tag)
        );
        PRAGMA user_version = 1;",
    )
    .map_err(db_error)
}

fn db_error(err: rusqlite::Error) -> FsError {
    FsError::Io(err.to_string())
}
