//! Error type for every core operation.
//!
//! The JSON shape is part of the public interface: the UI switches on the
//! stable `kind` tag, so it is hand-written rather than derived.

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
    #[error("invalid name: {0}")]
    InvalidName(String),
    #[error("cancelled")]
    Cancelled,
    #[error("io error: {0}")]
    Io(String),
}

impl FsError {
    /// Stable machine-readable tag for the UI. Never rename these strings.
    pub fn kind(&self) -> &'static str {
        match self {
            Self::NotFound(_) => "notFound",
            Self::NotADirectory(_) => "notADirectory",
            Self::PermissionDenied(_) => "permissionDenied",
            Self::DestinationExists(_) => "destinationExists",
            Self::InvalidName(_) => "invalidName",
            Self::Cancelled => "cancelled",
            Self::Io(_) => "io",
        }
    }
}

impl serde::Serialize for FsError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        use serde::ser::SerializeStruct;
        let mut state = serializer.serialize_struct("FsError", 2)?;
        state.serialize_field("kind", self.kind())?;
        state.serialize_field("message", &self.to_string())?;
        state.end()
    }
}
