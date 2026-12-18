//! Win32 long-path helpers.
//!
//! Strings crossing the UI boundary stay plain (`C:\...`, `\\server\share\...`)
//! even when longer than `MAX_PATH`; Rust's `std::fs` adds the `\\?\` verbatim
//! prefix internally. These helpers convert between the two worlds for the
//! places that talk to Win32/shell APIs directly.

use std::path::PathBuf;

#[cfg(windows)]
use std::path::{Component, Prefix};

/// Strips a Windows verbatim prefix: `\\?\C:\a` → `C:\a`,
/// `\\?\UNC\host\share\a` → `\\host\share\a`. Anything else is unchanged.
#[cfg(windows)]
pub fn plain_path(path: &std::path::Path) -> PathBuf {
    let mut components = path.components();
    match components.next() {
        Some(Component::Prefix(prefix)) => match prefix.kind() {
            Prefix::VerbatimDisk(letter) => {
                let mut out = PathBuf::from(format!("{}:\\", letter as char));
                for component in components {
                    out.push(component.as_os_str());
                }
                out
            }
            Prefix::VerbatimUNC(server, share) => {
                let mut out = PathBuf::from(format!(
                    r"\\{}\{}",
                    server.to_string_lossy(),
                    share.to_string_lossy()
                ));
                for component in components {
                    out.push(component.as_os_str());
                }
                out
            }
            _ => path.to_path_buf(),
        },
        _ => path.to_path_buf(),
    }
}

/// Adds the `\\?\` verbatim prefix to an absolute drive or UNC path made of
/// plain components only (verbatim paths skip Win32 normalisation, so `.`,
/// `..` or forward slashes must not be passed through). Already-verbatim,
/// relative and drive-relative paths are returned unchanged.
#[cfg(windows)]
pub fn long_path(path: &std::path::Path) -> PathBuf {
    let mut components = path.components();
    match components.next() {
        Some(Component::Prefix(prefix)) => {
            if matches!(prefix.kind(), Prefix::Disk(_) | Prefix::UNC(_, _)) {
                let plain = path.to_string_lossy();
                if plain.contains('/') {
                    return path.to_path_buf();
                }
                if path
                    .components()
                    .any(|c| matches!(c, Component::CurDir | Component::ParentDir))
                {
                    return path.to_path_buf();
                }
                return match prefix.kind() {
                    Prefix::Disk(_) => PathBuf::from(format!(r"\\?\{}", plain)),
                    Prefix::UNC(_, _) => PathBuf::from(format!(r"\\?\UNC\{}", &plain[2..])),
                    _ => path.to_path_buf(),
                };
            }
            path.to_path_buf()
        }
        _ => path.to_path_buf(),
    }
}

#[cfg(not(windows))]
pub fn plain_path(path: &std::path::Path) -> PathBuf {
    path.to_path_buf()
}

/// Turns a bare drive (`"D:"`, which Win32 treats as drive-relative) into the
/// drive root `"D:\"`; other paths are returned as given.
pub fn root_path(path: &std::path::Path) -> PathBuf {
    let text = path.to_string_lossy();
    let bytes = text.as_bytes();
    if bytes.len() == 2 && bytes[1] == b':' && bytes[0].is_ascii_alphabetic() {
        return PathBuf::from(format!("{text}\\"));
    }
    path.to_path_buf()
}

#[cfg(not(windows))]
pub fn long_path(path: &std::path::Path) -> PathBuf {
    path.to_path_buf()
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use std::path::Path;

    #[test]
    fn plain_path_strips_verbatim_disk_and_unc_prefixes() {
        assert_eq!(
            plain_path(Path::new(r"\\?\C:\a\b")),
            PathBuf::from(r"C:\a\b")
        );
        assert_eq!(
            plain_path(Path::new(r"\\?\UNC\host\share\a")),
            PathBuf::from(r"\\host\share\a")
        );
        assert_eq!(plain_path(Path::new(r"C:\a")), PathBuf::from(r"C:\a"));
        assert_eq!(
            plain_path(Path::new(r"\\host\share")),
            PathBuf::from(r"\\host\share")
        );
    }

    #[test]
    fn long_path_prefixes_disk_and_unc_paths() {
        assert_eq!(
            long_path(Path::new(r"C:\a\b")),
            PathBuf::from(r"\\?\C:\a\b")
        );
        assert_eq!(
            long_path(Path::new(r"\\host\share\a")),
            PathBuf::from(r"\\?\UNC\host\share\a")
        );
    }

    #[test]
    fn long_path_leaves_verbatim_relative_and_non_plain_paths_alone() {
        assert_eq!(
            long_path(Path::new(r"\\?\C:\a")),
            PathBuf::from(r"\\?\C:\a")
        );
        assert_eq!(long_path(Path::new(r"a\b")), PathBuf::from(r"a\b"));
        assert_eq!(
            long_path(Path::new(r"C:\a\..\b")),
            PathBuf::from(r"C:\a\..\b")
        );
        assert_eq!(long_path(Path::new("C:/a")), PathBuf::from("C:/a"));
    }

    #[test]
    fn root_path_expands_a_bare_drive_letter() {
        assert_eq!(root_path(Path::new("D:")), PathBuf::from(r"D:\"));
        assert_eq!(
            root_path(Path::new(r"D:\games")),
            PathBuf::from(r"D:\games")
        );
        assert_eq!(root_path(Path::new("")), PathBuf::from(""));
        assert_eq!(root_path(Path::new("D:x")), PathBuf::from("D:x"));
    }
}
