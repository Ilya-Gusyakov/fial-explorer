//! Core file-system logic for Fial Explorer.
//!
//! Deliberately free of Tauri and async runtimes: everything here is synchronous
//! so it can be unit-tested against temporary directories in milliseconds.

pub mod entry;
pub mod error;
pub mod list;
pub mod ops;

pub use entry::{Entry, FileKind, ListOptions, SortKey};
pub use error::FsError;
pub use list::{list_dir, natural_cmp};
pub use ops::{create_dir, rename_path};
