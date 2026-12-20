//! Core file-system logic for Fial Explorer.
//!
//! Deliberately free of Tauri and async runtimes: everything here is synchronous
//! so it can be unit-tested against temporary directories in milliseconds.

pub mod cleanup;
pub mod convert;
pub mod drives;
pub mod entry;
pub mod error;
pub mod fuzzy;
pub mod list;
pub mod ops;
pub mod path;
pub mod search;

pub use cleanup::{
    ALL_CATEGORIES as CLEANUP_CATEGORIES, CleanupCategory, CleanupProgress, CleanupResult,
    CleanupRoots, browser_cache_roots, clean_categories, scan_cleanup,
};
pub use convert::{convert_file, convert_targets, docx_html};
pub use drives::{Drive, DriveKind, list_drives};
pub use entry::{Entry, FileKind, ListOptions, SortKey};
pub use error::FsError;
pub use fuzzy::{FuzzyOptions, NameIndex, fuzzy_match, fuzzy_search_dir};
pub use list::{list_dir, natural_cmp};
pub use ops::{OpProgress, copy_path, create_dir, delete_path, move_path, rename_path};
pub use path::{long_path, plain_path};
pub use search::{SearchOptions, search_dir};
