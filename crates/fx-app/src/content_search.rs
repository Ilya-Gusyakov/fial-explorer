//! Search for files whose text content contains a query string.

use std::collections::HashSet;
use std::fs::File;
use std::io::Read;
use std::path::Path;
use std::time::UNIX_EPOCH;

use fx_core::{Entry, FileKind};
use ignore::WalkBuilder;
use serde::{Deserialize, Serialize};

const DEFAULT_MAX_RESULTS: usize = 100;
const MAX_RESULTS_CAP: usize = 500;
/// `filter_files` backs the client-side regex/glob scan, so it may collect a
/// whole tree's worth of regular files instead of a short preview list.
const FILTER_MAX_RESULTS_CAP: usize = 20_000;
const DEFAULT_MAX_FILE_BYTES: u64 = 512 * 1024;
const DEFAULT_MAX_FILES: usize = 5000;
const SNIPPET_CHARS: usize = 200;
const SNIPPET_CONTEXT_BEFORE: usize = 40;
const BINARY_PROBE_BYTES: usize = 8192;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ContentSearchOptions {
    pub max_results: usize,
    pub max_file_bytes: u64,
    pub max_files: usize,
    pub case_sensitive: bool,
    pub include_hidden: bool,
    pub extensions: Vec<String>,
}

impl Default for ContentSearchOptions {
    fn default() -> Self {
        Self {
            max_results: DEFAULT_MAX_RESULTS,
            max_file_bytes: DEFAULT_MAX_FILE_BYTES,
            max_files: DEFAULT_MAX_FILES,
            case_sensitive: false,
            include_hidden: false,
            extensions: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ContentHit {
    pub name: String,
    pub path: String,
    pub kind: String,
    pub size: u64,
    pub modified_ms: Option<i64>,
    pub line: usize,
    pub snippet: String,
}

/// Options of the preliminary file listing shown while only search filters
/// (extensions, size, date) are set and no query has been typed yet.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct FilterFilesOptions {
    pub max_results: usize,
    pub include_hidden: bool,
    pub extensions: Vec<String>,
}

impl Default for FilterFilesOptions {
    fn default() -> Self {
        Self {
            max_results: DEFAULT_MAX_RESULTS,
            include_hidden: false,
            extensions: Vec::new(),
        }
    }
}

/// Walks `root` and returns regular files matching the extension filter (or
/// every regular file when it is empty), sorted by path. Symlinks are never
/// followed; unreadable entries are skipped.
pub fn filter_files(root: &Path, options: &FilterFilesOptions) -> Vec<Entry> {
    let Ok(root_meta) = std::fs::metadata(root) else {
        return Vec::new();
    };
    if !root_meta.is_dir() {
        return Vec::new();
    }
    let max_results = if options.max_results == 0 {
        DEFAULT_MAX_RESULTS
    } else {
        options.max_results.clamp(1, FILTER_MAX_RESULTS_CAP)
    };
    let extensions: HashSet<String> = options
        .extensions
        .iter()
        .filter_map(|ext| normalize_extension(ext))
        .collect();
    let walker = WalkBuilder::new(root)
        .hidden(!options.include_hidden)
        .git_ignore(false)
        .git_global(false)
        .git_exclude(false)
        .ignore(false)
        .parents(false)
        .require_git(false)
        .follow_links(false)
        .build();
    let mut entries = Vec::new();
    for item in walker {
        if entries.len() >= max_results {
            break;
        }
        let Ok(item) = item else {
            continue;
        };
        if item.depth() == 0 {
            continue;
        }
        let Some(file_type) = item.file_type() else {
            continue;
        };
        if file_type.is_symlink() || !file_type.is_file() {
            continue;
        }
        let path = item.path();
        if !extensions.is_empty() {
            let ext = path
                .extension()
                .map(|ext| ext.to_string_lossy().to_lowercase())
                .unwrap_or_default();
            if !extensions.contains(&ext) {
                continue;
            }
        }
        let Ok(metadata) = item.metadata() else {
            continue;
        };
        if !metadata.is_file() {
            continue;
        }
        let name = item.file_name().to_string_lossy().into_owned();
        entries.push(Entry {
            hidden: name.starts_with('.'),
            name,
            path: path.to_string_lossy().into_owned(),
            kind: FileKind::File,
            size: metadata.len(),
            modified_ms: modified_ms(&metadata),
        });
    }
    entries.sort_by(|left, right| left.path.cmp(&right.path));
    entries
}

fn modified_ms(metadata: &std::fs::Metadata) -> Option<i64> {
    let modified = metadata.modified().ok()?;
    let since = modified.duration_since(UNIX_EPOCH).ok()?;
    i64::try_from(since.as_millis()).ok()
}

fn normalize_extension(ext: &str) -> Option<String> {
    let trimmed = ext.trim().trim_start_matches('.');
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed.to_lowercase())
    }
}

/// Character index of the match in `line`, computed on the original text.
fn match_char_index(line: &str, needle: &str, case_sensitive: bool) -> Option<usize> {
    if case_sensitive {
        return Some(line[..line.find(needle)?].chars().count());
    }
    let needle = needle.to_lowercase();
    for (byte, _) in line.char_indices() {
        if line[byte..].to_lowercase().starts_with(&needle) {
            return Some(line[..byte].chars().count());
        }
    }
    None
}

/// Trims the line and cuts a window of at most ~200 chars around the match,
/// marking trimmed edges with an ellipsis.
fn make_snippet(line: &str, needle: &str, case_sensitive: bool) -> Option<String> {
    let trimmed = line.trim();
    let match_char = match_char_index(trimmed, needle, case_sensitive)?;
    let total = trimmed.chars().count();
    if total <= SNIPPET_CHARS {
        return Some(trimmed.to_owned());
    }
    let start = match_char.saturating_sub(SNIPPET_CONTEXT_BEFORE);
    let end = (start + SNIPPET_CHARS).min(total);
    let mut out = String::new();
    if start > 0 {
        out.push('…');
    }
    out.extend(trimmed.chars().skip(start).take(end - start));
    if end < total {
        out.push('…');
    }
    Some(out)
}

fn line_matches(line: &str, needle: &str, case_sensitive: bool) -> bool {
    if case_sensitive {
        line.contains(needle)
    } else {
        line.to_lowercase().contains(needle)
    }
}

/// Walks `root` and returns up to `max_results` files with a line containing
/// `query`. Each file produces at most one hit. The walk is sequential and
/// deterministic.
pub fn search_content(root: &Path, query: &str, options: &ContentSearchOptions) -> Vec<ContentHit> {
    let needle = query.trim();
    if needle.is_empty() {
        return Vec::new();
    }

    let Ok(root_meta) = std::fs::metadata(root) else {
        return Vec::new();
    };
    if !root_meta.is_dir() {
        return Vec::new();
    }

    let max_results = if options.max_results == 0 {
        DEFAULT_MAX_RESULTS
    } else {
        options.max_results.clamp(1, MAX_RESULTS_CAP)
    };
    let max_file_bytes = if options.max_file_bytes == 0 {
        DEFAULT_MAX_FILE_BYTES
    } else {
        options.max_file_bytes
    };
    let max_files = if options.max_files == 0 {
        DEFAULT_MAX_FILES
    } else {
        options.max_files
    };

    let extensions: HashSet<String> = options
        .extensions
        .iter()
        .filter_map(|ext| normalize_extension(ext))
        .collect();

    let lower_needle = if options.case_sensitive {
        String::new()
    } else {
        needle.to_lowercase()
    };

    let walker = WalkBuilder::new(root)
        .hidden(!options.include_hidden)
        .git_ignore(false)
        .git_global(false)
        .git_exclude(false)
        .ignore(false)
        .parents(false)
        .require_git(false)
        .follow_links(false)
        .build();

    let mut hits = Vec::new();
    let mut examined = 0usize;
    'walk: for item in walker {
        if hits.len() >= max_results || examined >= max_files {
            break;
        }
        let Ok(item) = item else {
            continue;
        };
        if item.depth() == 0 {
            continue;
        }
        let Some(file_type) = item.file_type() else {
            continue;
        };
        if file_type.is_symlink() || !file_type.is_file() {
            continue;
        }

        examined += 1;

        let path = item.path();
        if !extensions.is_empty() {
            let ext = path
                .extension()
                .map(|e| e.to_string_lossy().to_lowercase())
                .unwrap_or_default();
            if !extensions.contains(&ext) {
                continue;
            }
        }

        let Ok(metadata) = item.metadata() else {
            continue;
        };
        if !metadata.is_file() || metadata.len() > max_file_bytes {
            continue;
        }

        let Ok(file) = File::open(path) else {
            continue;
        };
        let mut bytes = Vec::new();
        if file.take(max_file_bytes).read_to_end(&mut bytes).is_err() {
            continue;
        }
        if bytes.len() as u64 > max_file_bytes {
            continue;
        }
        let probe_len = bytes.len().min(BINARY_PROBE_BYTES);
        if bytes[..probe_len].contains(&0) {
            continue;
        }

        let text = String::from_utf8_lossy(&bytes);
        let needle_for_line = if options.case_sensitive {
            needle
        } else {
            lower_needle.as_str()
        };
        for (index, line) in text.lines().enumerate() {
            if line_matches(line, needle_for_line, options.case_sensitive) {
                let snippet = make_snippet(line, needle, options.case_sensitive)
                    .unwrap_or_else(|| line.trim().to_owned());
                let name = item.file_name().to_string_lossy().into_owned();
                hits.push(ContentHit {
                    name,
                    path: path.to_string_lossy().into_owned(),
                    kind: "file".to_owned(),
                    size: metadata.len(),
                    modified_ms: modified_ms(&metadata),
                    line: index + 1,
                    snippet,
                });
                if hits.len() >= max_results {
                    break 'walk;
                }
                break;
            }
        }
    }

    hits
}

#[tauri::command]
pub async fn fx_search_content(
    root: String,
    query: String,
    options: ContentSearchOptions,
) -> Vec<ContentHit> {
    tauri::async_runtime::spawn_blocking(move || search_content(Path::new(&root), &query, &options))
        .await
        .unwrap_or_default()
}

/// Preliminary results for the Ctrl+P overlay: files under `root` matching the
/// extension filter while the query field is still empty.
#[tauri::command]
pub async fn fx_filter_files(root: String, options: FilterFilesOptions) -> Vec<Entry> {
    tauri::async_runtime::spawn_blocking(move || filter_files(Path::new(&root), &options))
        .await
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "fx-content-search-{tag}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn finds_line_and_snippet() {
        let dir = temp_dir("basic");
        let file = dir.join("notes.txt");
        fs::write(&file, "first line\n  hello world  \nlast\n").unwrap();

        let hits = search_content(&dir, "hello", &ContentSearchOptions::default());
        assert_eq!(hits.len(), 1);
        let hit = &hits[0];
        assert_eq!(hit.name, "notes.txt");
        assert_eq!(hit.path, file.to_string_lossy());
        assert_eq!(hit.kind, "file");
        assert_eq!(hit.size, 32);
        assert_eq!(hit.line, 2);
        assert_eq!(hit.snippet, "hello world");
        assert!(hit.modified_ms.is_some());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn case_sensitivity_and_long_snippet_window() {
        let dir = temp_dir("case");
        let long = format!("{} NEEDLE {}", "a".repeat(150), "b".repeat(300));
        fs::write(dir.join("long.txt"), long).unwrap();

        let sensitive = ContentSearchOptions {
            case_sensitive: true,
            ..Default::default()
        };
        assert!(search_content(&dir, "needle", &sensitive).is_empty());
        let hits = search_content(&dir, "NEEDLE", &sensitive);
        assert_eq!(hits.len(), 1);

        let hits = search_content(&dir, "needle", &ContentSearchOptions::default());
        assert_eq!(hits.len(), 1);
        let snippet = &hits[0].snippet;
        assert!(snippet.starts_with('…'));
        assert!(snippet.ends_with('…'));
        assert!(snippet.chars().count() <= SNIPPET_CHARS + 2);
        assert!(snippet.contains("NEEDLE"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn filters_extensions_with_or_without_dot() {
        let dir = temp_dir("ext");
        fs::write(dir.join("a.rs"), "target").unwrap();
        fs::write(dir.join("b.txt"), "target").unwrap();
        fs::write(dir.join("c.md"), "target").unwrap();

        let opts = ContentSearchOptions {
            extensions: vec![" .RS ".to_owned(), "md".to_owned()],
            ..Default::default()
        };
        let hits = search_content(&dir, "target", &opts);
        let mut names: Vec<_> = hits.iter().map(|h| h.name.clone()).collect();
        names.sort();
        assert_eq!(names, vec!["a.rs".to_owned(), "c.md".to_owned()]);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn skips_binary_and_oversized_files() {
        let dir = temp_dir("binary");
        fs::write(dir.join("bin.txt"), b"target\0more").unwrap();
        fs::write(dir.join("big.txt"), "target ".repeat(100)).unwrap();
        fs::write(dir.join("ok.txt"), "target").unwrap();

        let opts = ContentSearchOptions {
            max_file_bytes: 64,
            ..Default::default()
        };
        let hits = search_content(&dir, "target", &opts);
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].name, "ok.txt");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn respects_max_results_and_empty_query_and_missing_root() {
        let dir = temp_dir("limits");
        for i in 0..5 {
            fs::write(dir.join(format!("f{i}.txt")), "target").unwrap();
        }
        let opts = ContentSearchOptions {
            max_results: 2,
            ..Default::default()
        };
        let hits = search_content(&dir, "target", &opts);
        assert_eq!(hits.len(), 2);

        assert!(search_content(&dir, "   ", &ContentSearchOptions::default()).is_empty());
        assert!(
            search_content(
                &dir.join("missing"),
                "target",
                &ContentSearchOptions::default()
            )
            .is_empty()
        );

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn filter_files_returns_files_by_extension_sorted_by_path() {
        let dir = temp_dir("filter");
        fs::create_dir_all(dir.join("sub")).unwrap();
        fs::write(dir.join("b.pdf"), b"12345").unwrap();
        fs::write(dir.join("a.txt"), b"12").unwrap();
        fs::write(dir.join("sub").join("c.PDF"), b"123").unwrap();
        fs::write(dir.join("sub").join("d.log"), b"1").unwrap();

        let pdf_only = filter_files(
            &dir,
            &FilterFilesOptions {
                extensions: vec![".pdf".to_owned(), "txt".to_owned()],
                ..Default::default()
            },
        );
        let names: Vec<&str> = pdf_only.iter().map(|entry| entry.name.as_str()).collect();
        assert_eq!(names, vec!["a.txt", "b.pdf", "c.PDF"]);
        assert!(pdf_only.iter().all(|entry| entry.kind == FileKind::File));
        assert!(pdf_only.iter().any(|entry| entry.size == 5));
        assert!(pdf_only.iter().all(|entry| entry.modified_ms.is_some()));

        let all = filter_files(&dir, &FilterFilesOptions::default());
        assert_eq!(all.len(), 4);

        let limited = filter_files(
            &dir,
            &FilterFilesOptions {
                max_results: 2,
                ..Default::default()
            },
        );
        assert_eq!(limited.len(), 2);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn filter_files_skips_hidden_by_default_and_handles_missing_root() {
        let dir = temp_dir("filter-hidden");
        fs::write(dir.join(".secret.txt"), b"x").unwrap();
        fs::write(dir.join("visible.txt"), b"y").unwrap();

        let visible = filter_files(&dir, &FilterFilesOptions::default());
        assert_eq!(visible.len(), 1);
        assert_eq!(visible[0].name, "visible.txt");

        let with_hidden = filter_files(
            &dir,
            &FilterFilesOptions {
                include_hidden: true,
                ..Default::default()
            },
        );
        assert_eq!(with_hidden.len(), 2);
        assert!(filter_files(&dir.join("missing"), &FilterFilesOptions::default()).is_empty());
        assert!(filter_files(&dir.join("visible.txt"), &FilterFilesOptions::default()).is_empty());

        let _ = fs::remove_dir_all(&dir);
    }
}
