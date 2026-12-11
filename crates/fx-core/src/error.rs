//! Error type for every core operation.
//!
//! Task 1 only needs the variants and their `Display` messages; the stable
//! JSON shape (`{"kind", "message"}`) is added in Task 2.

use thiserror::Error;

#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum FsError {
    #[error("not found: {0}")]
    NotFound(String),
    #[error("not a directory: {0}")]
    NotADirectory(String),
    #[error("permission denied: {0}")]
    PermissionDenied(String),
    #[error("destination exists: {0}")]
    DestinationExists(String),
    #[error("cancelled")]
    Cancelled,
    #[error("io error: {0}")]
    Io(String),
}
