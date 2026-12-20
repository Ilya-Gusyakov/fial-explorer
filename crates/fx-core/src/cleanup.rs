//! Safe cleanup of disposable junk: temporary files older than a day, crash
//! dumps, browser caches and the Windows recycle bin.
//!
//! Only fixed, well-known locations are ever touched. Symlinks and junctions
//! are never followed or removed, files in use are skipped and counted, and
//! root directories themselves are never deleted.

use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Serialize;

/// Temp files younger than this may belong to running apps and installers.
pub const TEMP_MIN_AGE: Duration = Duration::from_secs(24 * 60 * 60);

pub const USER_TEMP: &str = "user-temp";
pub const SYSTEM_TEMP: &str = "system-temp";
pub const CRASH_DUMPS: &str = "crash-dumps";
pub const BROWSER_CACHE: &str = "browser-cache";
pub const RECYCLE_BIN: &str = "recycle-bin";

pub const ALL_CATEGORIES: [&str; 5] = [
    USER_TEMP,
    SYSTEM_TEMP,
    CRASH_DUMPS,
    BROWSER_CACHE,
    RECYCLE_BIN,
];

/// Sub-directories of a browser profile that hold only disposable caches
/// (never cookies, history or profile settings).
const BROWSER_CACHE_SUBDIRS: [&str; 3] = ["Cache", "Code Cache", "GPUCache"];

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupCategory {
    pub id: String,
    pub bytes: u64,
    pub files: u64,
    pub available: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupProgress {
    pub bytes_done: u64,
    pub bytes_total: u64,
    pub files_done: u64,
    pub files_total: u64,
    pub current: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupResult {
    pub freed_bytes: u64,
    pub removed_files: u64,
    pub skipped_files: u64,
    pub cancelled: bool,
}

/// Directories scanned and cleaned; separate from `detect` so tests can point
/// every category at temporary folders.
#[derive(Debug, Clone, Default)]
pub struct CleanupRoots {
    pub user_temp: Option<PathBuf>,
    pub system_temp: Option<PathBuf>,
    pub crash_dumps: Option<PathBuf>,
    pub browser_caches: Vec<PathBuf>,
    /// Enables the recycle-bin category (only meaningful on Windows).
    pub recycle_bin: bool,
}

impl CleanupRoots {
    /// Detects the known cleanup locations of the current user.
    pub fn detect() -> Self {
        let env_dir = |name: &str| std::env::var_os(name).map(PathBuf::from);
        let local = env_dir("LOCALAPPDATA");
        let user_temp = env_dir("TEMP").or_else(|| local.as_ref().map(|dir| dir.join("Temp")));
        let system_temp = env_dir("SystemRoot")
            .or_else(|| env_dir("WINDIR"))
            .map(|dir| dir.join("Temp"));
        let crash_dumps = local.as_ref().map(|dir| dir.join("CrashDumps"));

        let mut browser_bases = Vec::new();
        if let Some(local) = &local {
            browser_bases.push(local.join("Microsoft").join("Edge").join("User Data"));
            browser_bases.push(local.join("Google").join("Chrome").join("User Data"));
            browser_bases.push(local.join("Yandex").join("YandexBrowser").join("User Data"));
        }
        let browser_caches = browser_cache_roots(&browser_bases);

        Self {
            user_temp,
            system_temp,
            crash_dumps,
            browser_caches,
            recycle_bin: cfg!(windows),
        }
    }
}

/// Existing browser profile cache directories (`Cache`, `Code Cache`,
/// `GPUCache`) under the given `User Data` roots.
pub fn browser_cache_roots(user_data_dirs: &[PathBuf]) -> Vec<PathBuf> {
    let mut roots = Vec::new();
    for base in user_data_dirs {
        let Ok(entries) = fs::read_dir(base) else {
            continue;
        };
        for entry in entries.flatten() {
            let Ok(file_type) = entry.file_type() else {
                continue;
            };
            if !file_type.is_dir() || file_type.is_symlink() {
                continue;
            }
            for sub in BROWSER_CACHE_SUBDIRS {
                let path = entry.path().join(sub);
                if is_real_dir(&path) {
                    roots.push(path);
                }
            }
        }
    }
    roots
}

/// Scans every category against `roots` at time `now`.
pub fn scan_cleanup(roots: &CleanupRoots, now: SystemTime) -> Vec<CleanupCategory> {
    let cutoff = now.checked_sub(TEMP_MIN_AGE).unwrap_or(UNIX_EPOCH);
    let mut categories = Vec::with_capacity(ALL_CATEGORIES.len());

    for id in ALL_CATEGORIES {
        let (bytes, files, available) = match id {
            USER_TEMP => match roots.user_temp.as_deref().filter(|dir| is_real_dir(dir)) {
                Some(root) => summary(file_entries(root, Some(cutoff))),
                None => (0, 0, false),
            },
            SYSTEM_TEMP => match roots.system_temp.as_deref().filter(|dir| is_real_dir(dir)) {
                Some(root) => summary(file_entries(root, Some(cutoff))),
                None => (0, 0, false),
            },
            CRASH_DUMPS => match roots.crash_dumps.as_deref().filter(|dir| is_real_dir(dir)) {
                Some(root) => summary(file_entries(root, None)),
                None => (0, 0, false),
            },
            BROWSER_CACHE => {
                let roots: Vec<&PathBuf> = roots
                    .browser_caches
                    .iter()
                    .filter(|dir| is_real_dir(dir))
                    .collect();
                if roots.is_empty() {
                    (0, 0, false)
                } else {
                    let mut files = Vec::new();
                    for root in roots {
                        files.extend(file_entries(root, None));
                    }
                    summary(files)
                }
            }
            RECYCLE_BIN => match roots.recycle_bin.then(recycle_bin_info).flatten() {
                Some((bytes, files)) => (bytes, files, true),
                None => (0, 0, false),
            },
            _ => (0, 0, false),
        };
        categories.push(CleanupCategory {
            id: id.to_string(),
            bytes,
            files,
            available,
        });
    }

    categories
}

/// Deletes the requested categories against `roots`, reporting combined
/// progress across the whole selection. `on_progress` returns `false` to stop
/// after the current file (the result is then flagged `cancelled`).
pub fn clean_categories(
    ids: &[String],
    roots: &CleanupRoots,
    now: SystemTime,
    on_progress: &mut dyn FnMut(CleanupProgress) -> bool,
) -> CleanupResult {
    let cutoff = now.checked_sub(TEMP_MIN_AGE).unwrap_or(UNIX_EPOCH);
    let mut plans = Vec::new();
    for id in ids {
        if let Some(plan) = build_plan(id, roots, cutoff) {
            plans.push(plan);
        }
    }

    let total_bytes: u64 = plans
        .iter()
        .map(|plan| match plan {
            CleanPlan::Files { files, .. } => files.iter().map(|(_, size)| *size).sum::<u64>(),
            CleanPlan::RecycleBin { bytes, .. } => *bytes,
        })
        .sum();
    let total_files: u64 = plans
        .iter()
        .map(|plan| match plan {
            CleanPlan::Files { files, .. } => files.len() as u64,
            CleanPlan::RecycleBin { files, .. } => *files,
        })
        .sum();

    let mut result = CleanupResult::default();
    let mut processed_bytes = 0u64;
    let mut processed_files = 0u64;

    let mut report = |bytes_done: u64, files_done: u64, current: String| -> bool {
        on_progress(CleanupProgress {
            bytes_done,
            bytes_total: total_bytes,
            files_done,
            files_total: total_files,
            current,
        })
    };

    if !report(0, 0, String::new()) {
        result.cancelled = true;
        return result;
    }

    'outer: for plan in plans {
        match plan {
            CleanPlan::Files { root, files, prune } => {
                for (path, size) in files {
                    match fs::remove_file(&path) {
                        Ok(()) => {
                            result.freed_bytes = result.freed_bytes.saturating_add(size);
                            result.removed_files += 1;
                        }
                        Err(_) => {
                            result.skipped_files += 1;
                        }
                    }
                    processed_bytes = processed_bytes.saturating_add(size);
                    processed_files += 1;
                    let current = path.to_string_lossy().into_owned();
                    if !report(processed_bytes, processed_files, current) {
                        result.cancelled = true;
                        break 'outer;
                    }
                }
                if prune {
                    prune_empty_dirs(&root);
                }
            }
            CleanPlan::RecycleBin { bytes, files } => {
                if empty_recycle_bin() {
                    result.freed_bytes = result.freed_bytes.saturating_add(bytes);
                    result.removed_files = result.removed_files.saturating_add(files);
                } else {
                    result.skipped_files = result.skipped_files.saturating_add(files);
                }
                processed_bytes = processed_bytes.saturating_add(bytes);
                processed_files = processed_files.saturating_add(files);
                if !report(processed_bytes, processed_files, "Корзина".to_string()) {
                    result.cancelled = true;
                    break 'outer;
                }
            }
        }
    }

    result
}

enum CleanPlan {
    Files {
        root: PathBuf,
        files: Vec<(PathBuf, u64)>,
        prune: bool,
    },
    RecycleBin {
        bytes: u64,
        files: u64,
    },
}

fn build_plan(id: &str, roots: &CleanupRoots, cutoff: SystemTime) -> Option<CleanPlan> {
    match id {
        USER_TEMP => {
            let root = roots
                .user_temp
                .as_ref()
                .filter(|dir| is_real_dir(dir))?
                .clone();
            let files = file_entries(&root, Some(cutoff));
            Some(CleanPlan::Files {
                root,
                files,
                prune: true,
            })
        }
        SYSTEM_TEMP => {
            let root = roots
                .system_temp
                .as_ref()
                .filter(|dir| is_real_dir(dir))?
                .clone();
            let files = file_entries(&root, Some(cutoff));
            Some(CleanPlan::Files {
                root,
                files,
                prune: true,
            })
        }
        CRASH_DUMPS => {
            let root = roots
                .crash_dumps
                .as_ref()
                .filter(|dir| is_real_dir(dir))?
                .clone();
            let files = file_entries(&root, None);
            Some(CleanPlan::Files {
                root,
                files,
                prune: false,
            })
        }
        BROWSER_CACHE => {
            if roots.browser_caches.is_empty() {
                return None;
            }
            let mut files = Vec::new();
            for root in &roots.browser_caches {
                if is_real_dir(root) {
                    files.extend(file_entries(root, None));
                }
            }
            Some(CleanPlan::Files {
                root: PathBuf::new(),
                files,
                prune: false,
            })
        }
        RECYCLE_BIN => {
            if !roots.recycle_bin {
                return None;
            }
            let (bytes, files) = recycle_bin_info().unwrap_or((0, 0));
            Some(CleanPlan::RecycleBin { bytes, files })
        }
        _ => None,
    }
}

fn is_real_dir(path: &Path) -> bool {
    match fs::symlink_metadata(path) {
        Ok(meta) => meta.is_dir() && !meta.file_type().is_symlink(),
        Err(_) => false,
    }
}

/// Regular files under `root` (without following symlinks or junctions),
/// optionally keeping only files last modified at or before `cutoff`.
fn file_entries(root: &Path, cutoff: Option<SystemTime>) -> Vec<(PathBuf, u64)> {
    let mut files = Vec::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let Ok(meta) = fs::symlink_metadata(&path) else {
                continue;
            };
            let file_type = meta.file_type();
            if file_type.is_symlink() {
                continue;
            }
            if file_type.is_dir() {
                stack.push(path);
            } else if file_type.is_file() {
                if let Some(cutoff) = cutoff {
                    match meta.modified() {
                        Ok(modified) if modified <= cutoff => {}
                        _ => continue,
                    }
                }
                files.push((path, meta.len()));
            }
        }
    }
    files
}

fn summary(files: Vec<(PathBuf, u64)>) -> (u64, u64, bool) {
    let bytes = files.iter().map(|(_, size)| *size).sum();
    let count = files.len() as u64;
    (bytes, count, true)
}

/// Removes empty sub-directories left behind under a temp root (deepest
/// first); the root itself is kept.
fn prune_empty_dirs(root: &Path) {
    let mut dirs = Vec::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let Ok(meta) = fs::symlink_metadata(&path) else {
                continue;
            };
            if meta.is_dir() && !meta.file_type().is_symlink() {
                dirs.push(path.clone());
                stack.push(path);
            }
        }
    }
    dirs.sort_by_key(|path| std::cmp::Reverse(path.components().count()));
    for dir in dirs {
        let _ = fs::remove_dir(&dir);
    }
}

#[cfg(windows)]
fn recycle_bin_info() -> Option<(u64, u64)> {
    use windows_sys::Win32::UI::Shell::{SHQUERYRBINFO, SHQueryRecycleBinW};
    let mut info: SHQUERYRBINFO = unsafe { std::mem::zeroed() };
    info.cbSize = std::mem::size_of::<SHQUERYRBINFO>() as u32;
    // A null root path asks for the totals across all drives.
    let hr = unsafe { SHQueryRecycleBinW(std::ptr::null(), &mut info) };
    if hr >= 0 {
        Some((info.i64Size.max(0) as u64, info.i64NumItems.max(0) as u64))
    } else {
        None
    }
}

#[cfg(not(windows))]
fn recycle_bin_info() -> Option<(u64, u64)> {
    None
}

#[cfg(windows)]
fn empty_recycle_bin() -> bool {
    use windows_sys::Win32::UI::Shell::{
        SHERB_NOCONFIRMATION, SHERB_NOPROGRESSUI, SHERB_NOSOUND, SHEmptyRecycleBinW,
    };
    let flags = SHERB_NOCONFIRMATION | SHERB_NOPROGRESSUI | SHERB_NOSOUND;
    let hr = unsafe { SHEmptyRecycleBinW(std::ptr::null_mut(), std::ptr::null(), flags) };
    hr >= 0
}

#[cfg(not(windows))]
fn empty_recycle_bin() -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs::File;
    use std::io::Write;
    use std::time::{Duration, SystemTime};

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "fx-cleanup-{tag}-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn write(path: &Path, bytes: usize) {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).unwrap();
        }
        let mut file = File::create(path).unwrap();
        file.write_all(&vec![b'x'; bytes]).unwrap();
    }

    /// A `now` far enough ahead that freshly written files are older than a day.
    fn future_now() -> SystemTime {
        SystemTime::now() + Duration::from_secs(48 * 60 * 60)
    }

    fn category<'a>(categories: &'a [CleanupCategory], id: &str) -> &'a CleanupCategory {
        categories.iter().find(|item| item.id == id).unwrap()
    }

    #[test]
    fn scan_skips_temp_files_younger_than_a_day() {
        let dir = temp_dir("age");
        write(&dir.join("old.tmp"), 10);

        let roots = CleanupRoots {
            user_temp: Some(dir.clone()),
            ..CleanupRoots::default()
        };

        let fresh_scan = scan_cleanup(&roots, SystemTime::now());
        assert!(matches!(
            fresh_scan.iter().find(|c| c.id == USER_TEMP),
            Some(item) if item.available && item.bytes == 0 && item.files == 0
        ));

        let old_scan = scan_cleanup(&roots, future_now());
        let temp = category(&old_scan, USER_TEMP);
        assert!(temp.available);
        assert_eq!(temp.bytes, 10);
        assert_eq!(temp.files, 1);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn scan_sums_nested_files_and_marks_missing_roots_unavailable() {
        let dir = temp_dir("nested");
        write(&dir.join("a.txt"), 5);
        write(&dir.join("sub").join("b.txt"), 7);

        let roots = CleanupRoots {
            crash_dumps: Some(dir.clone()),
            ..CleanupRoots::default()
        };
        let categories = scan_cleanup(&roots, SystemTime::now());

        let dumps = category(&categories, CRASH_DUMPS);
        assert!(dumps.available);
        assert_eq!(dumps.bytes, 12);
        assert_eq!(dumps.files, 2);

        let temp = category(&categories, USER_TEMP);
        assert!(!temp.available);
        assert_eq!(temp.bytes, 0);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn browser_cache_roots_find_only_cache_subdirs_of_profiles() {
        let base = temp_dir("browser");
        write(&base.join("Default").join("Cache").join("data_0"), 3);
        write(
            &base.join("Default").join("Code Cache").join("js").join("x"),
            4,
        );
        write(&base.join("Default").join("GPUCache").join("g"), 5);
        write(&base.join("Default").join("Cookies"), 9);
        write(&base.join("Profile 1").join("Cache").join("c"), 6);

        let roots = browser_cache_roots(std::slice::from_ref(&base));

        assert_eq!(roots.len(), 4);
        assert!(roots.iter().all(|root| root.is_dir()));

        let cleanup_roots = CleanupRoots {
            browser_caches: roots,
            ..CleanupRoots::default()
        };
        let categories = scan_cleanup(&cleanup_roots, SystemTime::now());
        let cache = category(&categories, BROWSER_CACHE);
        assert!(cache.available);
        assert_eq!(cache.bytes, 18);
        assert_eq!(cache.files, 4);

        // Profile data next to caches is never part of the scan.
        assert!(base.join("Default").join("Cookies").is_file());
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn clean_removes_files_prunes_temp_dirs_and_reports_progress() {
        let temp = temp_dir("clean-temp");
        write(&temp.join("old.tmp"), 10);
        write(&temp.join("sub").join("deep.tmp"), 5);
        let dumps = temp_dir("clean-dumps");
        write(&dumps.join("crash.dmp"), 20);

        let roots = CleanupRoots {
            user_temp: Some(temp.clone()),
            crash_dumps: Some(dumps.clone()),
            ..CleanupRoots::default()
        };
        let mut ticks = Vec::new();
        let result = clean_categories(
            &[USER_TEMP.to_string(), CRASH_DUMPS.to_string()],
            &roots,
            future_now(),
            &mut |progress| {
                ticks.push(progress);
                true
            },
        );

        assert_eq!(result.freed_bytes, 35);
        assert_eq!(result.removed_files, 3);
        assert_eq!(result.skipped_files, 0);
        assert!(!result.cancelled);

        assert!(!temp.join("old.tmp").exists());
        assert!(!temp.join("sub").exists());
        assert!(temp.exists(), "the temp root itself stays");
        assert!(!dumps.join("crash.dmp").exists());

        assert_eq!(ticks.first().unwrap().bytes_total, 35);
        assert_eq!(ticks.first().unwrap().files_total, 3);
        let last = ticks.last().unwrap();
        assert_eq!(last.bytes_done, 35);
        assert_eq!(last.files_done, 3);
        assert!(ticks.iter().any(|tick| tick.current.ends_with("old.tmp")));

        let _ = fs::remove_dir_all(&temp);
        let _ = fs::remove_dir_all(&dumps);
    }

    #[test]
    fn clean_stops_after_cancellation() {
        let dir = temp_dir("cancel");
        write(&dir.join("one.tmp"), 3);
        write(&dir.join("two.tmp"), 4);
        let roots = CleanupRoots {
            crash_dumps: Some(dir.clone()),
            ..CleanupRoots::default()
        };

        let mut calls = 0;
        let result = clean_categories(
            &[CRASH_DUMPS.to_string()],
            &roots,
            SystemTime::now(),
            &mut |_| {
                calls += 1;
                // First call is the initial report, the second follows file one:
                // returning false then stops before the next file starts.
                calls < 2
            },
        );

        assert!(result.cancelled);
        assert_eq!(result.removed_files, 1);
        assert_eq!(result.skipped_files, 0);
        assert!(!dir.join("one.tmp").exists());
        assert!(dir.join("two.tmp").exists());

        let _ = fs::remove_dir_all(&dir);
    }

    #[cfg(windows)]
    #[test]
    fn clean_skips_files_that_cannot_be_removed() {
        use std::os::windows::fs::OpenOptionsExt;

        let dir = temp_dir("locked");
        let locked = dir.join("locked.tmp");
        write(&locked, 6);
        // An open handle without FILE_SHARE_DELETE makes DeleteFileW fail.
        let handle = fs::OpenOptions::new()
            .write(true)
            .share_mode(0x1 | 0x2)
            .open(&locked)
            .unwrap();

        let roots = CleanupRoots {
            crash_dumps: Some(dir.clone()),
            ..CleanupRoots::default()
        };
        let result = clean_categories(
            &[CRASH_DUMPS.to_string()],
            &roots,
            SystemTime::now(),
            &mut |_| true,
        );

        assert_eq!(result.removed_files, 0);
        assert_eq!(result.skipped_files, 1);
        assert_eq!(result.freed_bytes, 0);

        drop(handle);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn unknown_categories_and_disabled_recycle_bin_are_ignored() {
        let roots = CleanupRoots::default();
        let result = clean_categories(
            &["nope".to_string(), RECYCLE_BIN.to_string()],
            &roots,
            SystemTime::now(),
            &mut |_| true,
        );
        assert_eq!(result, CleanupResult::default());

        let categories = scan_cleanup(&roots, SystemTime::now());
        assert!(!category(&categories, RECYCLE_BIN).available);
    }
}
