//! Recursive folder sizes, cached with a short TTL so repeated status-bar
//! queries for the same few folders do not re-walk the tree on every refresh.

use std::collections::HashMap;
use std::fs;
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// How long a computed folder size stays fresh.
const DIR_SIZE_TTL: Duration = Duration::from_secs(10);

/// Total size in bytes of regular files under `root`.
///
/// Symlinks and junctions are never followed, unreadable entries are skipped,
/// and a missing or non-directory `root` yields 0.
pub fn dir_size(root: &Path) -> u64 {
    let Ok(meta) = fs::symlink_metadata(root) else {
        return 0;
    };
    if !meta.is_dir() || meta.file_type().is_symlink() {
        return 0;
    }
    let Ok(entries) = fs::read_dir(root) else {
        return 0;
    };
    let mut total = 0u64;
    for entry in entries.flatten() {
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if file_type.is_symlink() {
            continue;
        }
        if file_type.is_dir() {
            total = total.saturating_add(dir_size(&entry.path()));
        } else if file_type.is_file()
            && let Ok(metadata) = entry.metadata()
        {
            total = total.saturating_add(metadata.len());
        }
    }
    total
}

/// Shared cache of `(size, computed_at)` keyed by the requested path string.
#[derive(Clone, Default)]
pub struct DirSizeCache(pub Arc<Mutex<HashMap<String, (u64, Instant)>>>);

/// Computes sizes of `paths`, reusing cache entries younger than 10 seconds.
///
/// With `fresh` the cached values are ignored and recomputed (then stored),
/// which is how the frontend refreshes sizes after file operations.
/// The returned map always contains every requested path; missing paths and
/// paths that are not directories map to 0 and are cached as such.
pub fn cached_dir_sizes(
    paths: &[String],
    cache: &Mutex<HashMap<String, (u64, Instant)>>,
    fresh: bool,
) -> HashMap<String, u64> {
    let mut result = HashMap::with_capacity(paths.len());
    let mut computed: Vec<(String, u64)> = Vec::new();

    for path in paths {
        if result.contains_key(path) {
            continue;
        }
        let cached = if fresh {
            None
        } else {
            let guard = cache.lock().unwrap_or_else(|err| err.into_inner());
            guard
                .get(path)
                .filter(|(_, at)| at.elapsed() < DIR_SIZE_TTL)
                .map(|(size, _)| *size)
        };
        let value = match cached {
            Some(value) => value,
            None => {
                let p = Path::new(path);
                let size = match fs::symlink_metadata(p) {
                    Ok(meta) if meta.is_dir() && !meta.file_type().is_symlink() => dir_size(p),
                    _ => 0,
                };
                computed.push((path.clone(), size));
                size
            }
        };
        result.insert(path.clone(), value);
    }

    if !computed.is_empty() {
        let mut guard = cache.lock().unwrap_or_else(|err| err.into_inner());
        let now = Instant::now();
        for (path, size) in computed {
            guard.insert(path, (size, now));
        }
    }

    result
}

#[tauri::command]
pub async fn fx_dir_sizes(
    paths: Vec<String>,
    fresh: bool,
    app: tauri::AppHandle,
) -> HashMap<String, u64> {
    // An async Tauri command that borrows `State<'_, T>` must return `Result`;
    // taking the owned `AppHandle` keeps the plain map return type while the
    // work still runs on the blocking pool.
    use tauri::Manager;
    let inner = Arc::clone(&app.state::<DirSizeCache>().0);
    tauri::async_runtime::spawn_blocking(move || cached_dir_sizes(&paths, &inner, fresh))
        .await
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "fx-dir-sizes-{tag}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn dir_size_sums_nested_files() {
        let dir = temp_dir("nested");
        fs::write(dir.join("a.txt"), b"12345").unwrap();
        let sub = dir.join("sub");
        fs::create_dir_all(&sub).unwrap();
        fs::write(sub.join("b.txt"), b"123").unwrap();
        let deeper = sub.join("deeper");
        fs::create_dir_all(&deeper).unwrap();
        fs::write(deeper.join("c.txt"), b"12").unwrap();

        assert_eq!(dir_size(&dir), 10);
        assert_eq!(dir_size(&sub), 5);
        assert_eq!(dir_size(&dir.join("a.txt")), 0);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn missing_path_returns_zero() {
        let dir = temp_dir("missing");
        let missing = dir.join("nope");
        let paths = vec![missing.to_string_lossy().into_owned()];
        let cache = Mutex::new(HashMap::new());
        let sizes = cached_dir_sizes(&paths, &cache, false);
        assert_eq!(sizes.get(&paths[0]), Some(&0));

        let file = dir.join("file.txt");
        fs::write(&file, b"abc").unwrap();
        let file_path = file.to_string_lossy().into_owned();
        let sizes = cached_dir_sizes(std::slice::from_ref(&file_path), &cache, false);
        assert_eq!(sizes.get(&file_path), Some(&0));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn cache_serves_previous_value_while_fresh() {
        let dir = temp_dir("cache");
        fs::write(dir.join("a.txt"), b"1234").unwrap();
        let path = dir.to_string_lossy().into_owned();
        let cache = Mutex::new(HashMap::new());

        let first = cached_dir_sizes(std::slice::from_ref(&path), &cache, false);
        assert_eq!(first.get(&path), Some(&4));

        fs::write(dir.join("b.txt"), b"56789").unwrap();
        let second = cached_dir_sizes(std::slice::from_ref(&path), &cache, false);
        assert_eq!(second.get(&path), Some(&4));

        // A fresh request ignores the cached value and updates the cache.
        let fresh = cached_dir_sizes(std::slice::from_ref(&path), &cache, true);
        assert_eq!(fresh.get(&path), Some(&9));
        let after = cached_dir_sizes(std::slice::from_ref(&path), &cache, false);
        assert_eq!(after.get(&path), Some(&9));

        let _ = fs::remove_dir_all(&dir);
    }
}
