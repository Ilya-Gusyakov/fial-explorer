//! Enumeration of the system's drive roots for the path bar.
//!
//! Windows-only listing through `windows-sys`; per-drive failures (an empty CD
//! tray, an unpowered removable) degrade to `None` statistics instead of
//! failing the whole list.

use crate::error::FsError;

/// One drive root as shown in the UI.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Drive {
    /// Root without the trailing backslash, e.g. "C:".
    pub label: String,
    /// Absolute root path, e.g. "C:\".
    pub path: String,
    /// Free space in bytes, `None` when the OS could not report it.
    pub free_bytes: Option<u64>,
    /// Total volume size in bytes, `None` when the OS could not report it.
    pub total_bytes: Option<u64>,
}

#[cfg(windows)]
pub fn list_drives() -> Result<Vec<Drive>, FsError> {
    use windows_sys::Win32::Storage::FileSystem::{GetDriveTypeW, GetLogicalDriveStringsW};
    use windows_sys::Win32::System::WindowsProgramming::{
        DRIVE_CDROM, DRIVE_FIXED, DRIVE_RAMDISK, DRIVE_REMOTE, DRIVE_REMOVABLE,
    };

    let len = unsafe { GetLogicalDriveStringsW(0, std::ptr::null_mut()) };
    if len == 0 {
        return Err(FsError::Io("GetLogicalDriveStringsW failed".to_owned()));
    }
    // The reported length excludes the terminating null, hence the padding.
    let mut buffer = vec![0u16; len as usize + 1];
    let written = unsafe { GetLogicalDriveStringsW(len, buffer.as_mut_ptr()) };
    if written == 0 || written as usize > buffer.len() {
        return Err(FsError::Io("GetLogicalDriveStringsW failed".to_owned()));
    }
    buffer.truncate(written as usize);

    // The buffer is "C:\\\0D:\\\0...\0": each root ends with a null, an empty
    // run marks the end of the string set.
    let mut drives = Vec::new();
    let mut rest: &[u16] = &buffer;
    while !rest.is_empty() {
        let end = rest.iter().position(|&ch| ch == 0).unwrap_or(rest.len());
        let root = &rest[..end];
        rest = &rest[end..];
        while let Some((&0, tail)) = rest.split_first() {
            rest = tail;
        }
        if root.is_empty() {
            continue;
        }

        let drive_type = unsafe { GetDriveTypeW(root.as_ptr()) };
        // Unresolvable roots (phantom mappings) are not user-visible targets.
        if !matches!(
            drive_type,
            DRIVE_REMOVABLE | DRIVE_FIXED | DRIVE_REMOTE | DRIVE_CDROM | DRIVE_RAMDISK
        ) {
            continue;
        }

        let root = String::from_utf16_lossy(root);
        let (free_bytes, total_bytes) = disk_space(&root);
        drives.push(Drive {
            label: root.trim_end_matches('\\').to_owned(),
            path: root,
            free_bytes,
            total_bytes,
        });
    }

    Ok(drives)
}

/// Free and total bytes of `root` ("C:\"), both `None` when the volume is not
/// ready (empty tray, unplugged removable) or the call fails.
#[cfg(windows)]
fn disk_space(root: &str) -> (Option<u64>, Option<u64>) {
    use std::ptr::null_mut;
    use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;

    let mut wide: Vec<u16> = root.encode_utf16().collect();
    wide.push(0);
    let (mut free, mut total) = (0u64, 0u64);
    let ok = unsafe { GetDiskFreeSpaceExW(wide.as_ptr(), &mut free, &mut total, null_mut()) };
    if ok != 0 {
        (Some(free), Some(total))
    } else {
        (None, None)
    }
}

#[cfg(not(windows))]
pub fn list_drives() -> Result<Vec<Drive>, FsError> {
    Err(FsError::Io(
        "drive listing is only implemented on Windows".to_owned(),
    ))
}
