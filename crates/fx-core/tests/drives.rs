//! `list_drives` against the real system: enumeration cannot be faked without a
//! mockable WinAPI layer, so the assertions are limited to shape invariants.

#![cfg(windows)]

use fx_core::{Drive, DriveKind, list_drives};

#[test]
fn list_is_not_empty_on_windows() {
    let drives = list_drives().unwrap();
    assert!(!drives.is_empty());
}

#[test]
fn contains_system_drive_c() {
    let drives = list_drives().unwrap();
    let c = drives
        .iter()
        .find(|drive| drive.label == "C:")
        .expect("no C: drive in the list");
    assert_eq!(c.path, "C:\\");
}

#[test]
fn system_drive_reports_positive_total_bytes() {
    let drives = list_drives().unwrap();
    let c = drives
        .iter()
        .find(|drive| drive.label == "C:")
        .expect("no C: drive in the list");
    let total = c.total_bytes.expect("C: must report total bytes");
    assert!(total > 0);
}

#[test]
fn labels_have_no_trailing_backslash() {
    for drive in list_drives().unwrap() {
        assert!(
            !drive.label.ends_with('\\'),
            "label {} keeps the root backslash",
            drive.label
        );
    }
}

#[test]
fn drive_serializes_camel_case() {
    let value = serde_json::to_value(Drive {
        label: "C:".to_owned(),
        path: "C:\\".to_owned(),
        free_bytes: Some(1),
        total_bytes: Some(2),
        kind: DriveKind::Drive,
    })
    .unwrap();
    assert_eq!(value["label"], "C:");
    assert_eq!(value["path"], "C:\\");
    assert_eq!(value["freeBytes"], 1);
    assert_eq!(value["totalBytes"], 2);
    assert_eq!(value["kind"], "drive");
}

#[test]
fn wsl_entries_are_unc_roots_without_space_stats() {
    for drive in list_drives().unwrap() {
        if drive.kind == DriveKind::Wsl {
            assert!(
                drive.path.starts_with(r"\\wsl.localhost\"),
                "wsl path {} is not a \\\\wsl.localhost share",
                drive.path
            );
            assert!(drive.free_bytes.is_none());
            assert!(drive.total_bytes.is_none());
        }
    }
}
