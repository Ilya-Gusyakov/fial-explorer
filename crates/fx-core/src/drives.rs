//! Enumeration of the system's drive roots for the path bar.
//!
//! Windows-only listing through `windows-sys`; per-drive failures (an empty CD
//! tray, an unpowered removable) degrade to `None` statistics instead of
//! failing the whole list. WSL distributions are appended as UNC roots
//! (`\\wsl.localhost\<distro>`) without touching them: even reading their free
//! space would boot a stopped distribution.

use crate::error::FsError;

/// What kind of root a [`Drive`] is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DriveKind {
    Drive,
    Wsl,
}

/// One drive root as shown in the UI.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Drive {
    /// Root without the trailing backslash, e.g. "C:" (WSL: the distro name).
    pub label: String,
    /// Absolute root path, e.g. "C:\" or "\\wsl.localhost\Ubuntu".
    pub path: String,
    /// Free space in bytes, `None` when the OS could not report it.
    pub free_bytes: Option<u64>,
    /// Total volume size in bytes, `None` when the OS could not report it.
    pub total_bytes: Option<u64>,
    /// Whether this is a regular volume or a WSL distribution share.
    pub kind: DriveKind,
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
            kind: DriveKind::Drive,
        });
    }

    drives.extend(wsl_drives());
    Ok(drives)
}

/// Docker Desktop registers its own internal distributions
/// (`docker-desktop`, `docker-desktop-data`); they hold the Docker VM's
/// filesystem, not user files, so they stay out of the drive list.
fn is_internal_distro(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower == "docker-desktop" || lower == "docker-desktop-data"
}

/// Builds the `Drive` record of a WSL distribution; `None` for names that
/// cannot be a share name (empty or carrying a path separator) and for
/// Docker's internal distributions.
fn wsl_drive(name: &str) -> Option<Drive> {
    let name = name.trim();
    if name.is_empty() || name.contains(['\\', '/']) || is_internal_distro(name) {
        return None;
    }
    Some(Drive {
        label: name.to_owned(),
        path: format!(r"\\wsl.localhost\{name}"),
        free_bytes: None,
        total_bytes: None,
        kind: DriveKind::Wsl,
    })
}

/// Decodes a `REG_SZ` registry value (UTF-16LE, NUL-terminated).
fn decode_reg_sz(bytes: &[u8]) -> Option<String> {
    if bytes.len() < 2 || !bytes.len().is_multiple_of(2) {
        return None;
    }
    let (pairs, _) = bytes.as_chunks::<2>();
    let units: Vec<u16> = pairs.iter().map(|pair| u16::from_le_bytes(*pair)).collect();
    let end = units
        .iter()
        .position(|&unit| unit == 0)
        .unwrap_or(units.len());
    let text = String::from_utf16_lossy(&units[..end]);
    let text = text.trim().to_owned();
    if text.is_empty() { None } else { Some(text) }
}

/// Turns raw distribution names into `Drive` records, skipping invalid ones.
fn wsl_drives_from_names(names: &[String]) -> Vec<Drive> {
    names.iter().filter_map(|name| wsl_drive(name)).collect()
}

/// WSL distributions registered in `HKCU\...\Lxss`, as UNC drive roots.
/// Any registry failure (WSL not installed) simply yields an empty list.
#[cfg(windows)]
fn wsl_drives() -> Vec<Drive> {
    use windows_sys::Win32::System::Registry::{
        HKEY, HKEY_CURRENT_USER, KEY_READ, KEY_WOW64_64KEY, RegCloseKey, RegEnumKeyExW,
        RegOpenKeyExW,
    };

    const LXSS: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Lxss";

    let subkey: Vec<u16> = LXSS.encode_utf16().chain(std::iter::once(0)).collect();
    let mut root: HKEY = std::ptr::null_mut();
    let status = unsafe {
        RegOpenKeyExW(
            HKEY_CURRENT_USER,
            subkey.as_ptr(),
            0,
            KEY_READ | KEY_WOW64_64KEY,
            &mut root,
        )
    };
    if status != 0 {
        return Vec::new();
    }

    let mut names = Vec::new();
    let mut index = 0u32;
    loop {
        let mut buffer = [0u16; 256];
        let mut length = buffer.len() as u32;
        let status = unsafe {
            RegEnumKeyExW(
                root,
                index,
                buffer.as_mut_ptr(),
                &mut length,
                std::ptr::null(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            )
        };
        if status != 0 {
            break;
        }
        let guid = String::from_utf16_lossy(&buffer[..length as usize]);
        if let Some(name) = read_distribution_name(root, &guid) {
            names.push(name);
        }
        index += 1;
    }
    unsafe {
        RegCloseKey(root);
    }
    wsl_drives_from_names(&names)
}

/// Reads `DistributionName` of one `Lxss\{guid}` subkey.
#[cfg(windows)]
fn read_distribution_name(
    root: windows_sys::Win32::System::Registry::HKEY,
    guid: &str,
) -> Option<String> {
    use windows_sys::Win32::System::Registry::{
        HKEY, KEY_READ, KEY_WOW64_64KEY, REG_SZ, REG_VALUE_TYPE, RegCloseKey, RegOpenKeyExW,
        RegQueryValueExW,
    };

    let subkey: Vec<u16> = guid.encode_utf16().chain(std::iter::once(0)).collect();
    let mut key: HKEY = std::ptr::null_mut();
    if unsafe {
        RegOpenKeyExW(
            root,
            subkey.as_ptr(),
            0,
            KEY_READ | KEY_WOW64_64KEY,
            &mut key,
        )
    } != 0
    {
        return None;
    }

    let value_name: Vec<u16> = "DistributionName"
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect();
    let mut kind: REG_VALUE_TYPE = 0;
    let mut size = 0u32;
    let probe = unsafe {
        RegQueryValueExW(
            key,
            value_name.as_ptr(),
            std::ptr::null(),
            &mut kind,
            std::ptr::null_mut(),
            &mut size,
        )
    };
    let result = if probe == 0 && kind == REG_SZ && size > 0 {
        let mut data = vec![0u8; size as usize];
        let mut data_size = size;
        let read = unsafe {
            RegQueryValueExW(
                key,
                value_name.as_ptr(),
                std::ptr::null(),
                &mut kind,
                data.as_mut_ptr(),
                &mut data_size,
            )
        };
        if read == 0 && kind == REG_SZ {
            data.truncate(data_size as usize);
            decode_reg_sz(&data)
        } else {
            None
        }
    } else {
        None
    };
    unsafe {
        RegCloseKey(key);
    }
    result
}

#[cfg(not(windows))]
fn wsl_drives() -> Vec<Drive> {
    Vec::new()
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wsl_drive_builds_a_unc_root_without_space_stats() {
        let drive = wsl_drive("Ubuntu").expect("valid distro name");
        assert_eq!(drive.label, "Ubuntu");
        assert_eq!(drive.path, r"\\wsl.localhost\Ubuntu");
        assert_eq!(drive.free_bytes, None);
        assert_eq!(drive.total_bytes, None);
        assert_eq!(drive.kind, DriveKind::Wsl);
    }

    #[test]
    fn wsl_drives_hide_docker_desktop_internal_distros() {
        let names = vec![
            "Ubuntu".to_owned(),
            "docker-desktop".to_owned(),
            "docker-desktop-data".to_owned(),
            "Docker-Desktop".to_owned(),
        ];
        let drives = wsl_drives_from_names(&names);
        assert_eq!(drives.len(), 1);
        assert_eq!(drives[0].label, "Ubuntu");
    }

    #[test]
    fn wsl_drive_rejects_empty_and_path_like_names() {
        assert!(wsl_drive("").is_none());
        assert!(wsl_drive("   ").is_none());
        assert!(wsl_drive(r"a\b").is_none());
        assert!(wsl_drive("a/b").is_none());
    }

    #[test]
    fn wsl_drives_from_names_skips_invalid_entries() {
        let names = vec!["Ubuntu".to_owned(), "".to_owned(), r"bad\name".to_owned()];
        let drives = wsl_drives_from_names(&names);
        assert_eq!(drives.len(), 1);
        assert_eq!(drives[0].label, "Ubuntu");
    }

    #[test]
    fn decode_reg_sz_reads_utf16_with_terminator() {
        let mut bytes = Vec::new();
        for unit in "docker-desktop\0".encode_utf16() {
            bytes.extend_from_slice(&unit.to_le_bytes());
        }
        assert_eq!(decode_reg_sz(&bytes).as_deref(), Some("docker-desktop"));
    }

    #[test]
    fn decode_reg_sz_rejects_empty_odd_or_empty_text() {
        assert!(decode_reg_sz(&[]).is_none());
        assert!(decode_reg_sz(&[0x41]).is_none());
        assert!(decode_reg_sz(&[0, 0]).is_none());
        assert!(decode_reg_sz(&[0x41, 0x00, 0x00]).is_none());
    }
}
