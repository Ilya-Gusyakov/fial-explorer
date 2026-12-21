//! Installed Wallpaper Engine workshop wallpapers for the in-app picker.
//!
//! Wallpaper Engine keeps its Steam Workshop downloads under
//! `<library>/steamapps/workshop/content/431960/<id>/`, each with a
//! `project.json` describing the type (`video`, `scene`, `web`) and the entry
//! file, plus a `preview.*` image. Video wallpapers can be played right in
//! the webview; scene and web ones fall back to their preview picture.

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;

/// Wallpaper Engine's Steam application id (workshop content folder).
const WE_APP_ID: &str = "431960";

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WeWallpaper {
    /// Workshop item id (the folder name).
    pub id: String,
    pub title: String,
    /// Lowercase `video`, `scene` or `web`.
    pub kind: String,
    /// Absolute path of the playable video file (`kind == "video"`).
    pub video: Option<String>,
    /// Absolute path of the preview picture, when the item ships one.
    pub preview: Option<String>,
}

/// Reads one workshop item folder; `None` when it has no readable `project.json`.
fn read_item(dir: &Path) -> Option<WeWallpaper> {
    let raw = fs::read_to_string(dir.join("project.json")).ok()?;
    let project: serde_json::Value = serde_json::from_str(&raw).ok()?;
    let id = dir.file_name()?.to_string_lossy().into_owned();
    let title = project
        .get("title")
        .and_then(|value| value.as_str())
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or(&id)
        .to_owned();
    let kind = project
        .get("type")
        .and_then(|value| value.as_str())
        .map(str::to_ascii_lowercase)
        .unwrap_or_else(|| "scene".to_owned());
    let file = project.get("file").and_then(|value| value.as_str());
    let video = if kind == "video" {
        file.map(|name| dir.join(name))
            .filter(|path| path.is_file())
            .map(|path| path.to_string_lossy().into_owned())
    } else {
        None
    };
    let preview = ["preview.jpg", "preview.png", "preview.gif", "preview.webp"]
        .iter()
        .map(|name| dir.join(name))
        .find(|path| path.is_file())
        .map(|path| path.to_string_lossy().into_owned());
    Some(WeWallpaper {
        id,
        title,
        kind,
        video,
        preview,
    })
}

/// Scans every workshop content root and returns wallpapers sorted by title.
fn collect_library(content_roots: &[PathBuf]) -> Vec<WeWallpaper> {
    let mut items = Vec::new();
    // The same Steam library can be reached through several roots (registry
    // slash style, vdf entries), so each workshop id is kept once.
    let mut seen: HashSet<String> = HashSet::new();
    for root in content_roots {
        let Ok(entries) = fs::read_dir(root) else {
            continue;
        };
        for entry in entries.flatten() {
            if let Some(item) = read_item(&entry.path())
                && seen.insert(item.id.clone())
            {
                items.push(item);
            }
        }
    }
    items.sort_by(|a, b| {
        a.title
            .to_lowercase()
            .cmp(&b.title.to_lowercase())
            .then_with(|| a.id.cmp(&b.id))
    });
    items
}

/// Extracts the library `path` values out of Steam's `libraryfolders.vdf`.
fn parse_library_folders(text: &str) -> Vec<PathBuf> {
    let mut out = Vec::new();
    for line in text.lines() {
        let quoted: Vec<&str> = line.split('"').skip(1).step_by(2).collect();
        if quoted.len() >= 2 && quoted[0].eq_ignore_ascii_case("path") {
            let path = quoted[1].replace("\\\\", "\\");
            if !path.is_empty() {
                out.push(PathBuf::from(path));
            }
        }
    }
    out
}

#[cfg(windows)]
fn steam_path_from_registry() -> Option<PathBuf> {
    use windows::Win32::System::Registry::{HKEY_CURRENT_USER, RRF_RT_REG_SZ, RegGetValueW};
    use windows::core::w;

    let subkey = w!("Software\\Valve\\Steam");
    let value = w!("SteamPath");
    let mut size: u32 = 0;
    let probe = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            subkey,
            value,
            RRF_RT_REG_SZ,
            None,
            None,
            Some(&mut size),
        )
    };
    if probe.0 != 0 || size == 0 {
        return None;
    }
    let mut buffer = vec![0u16; (size as usize / 2) + 1];
    let read = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            subkey,
            value,
            RRF_RT_REG_SZ,
            None,
            Some(buffer.as_mut_ptr() as *mut core::ffi::c_void),
            Some(&mut size),
        )
    };
    if read.0 != 0 {
        return None;
    }
    let len = buffer
        .iter()
        .position(|&code| code == 0)
        .unwrap_or(buffer.len());
    if len == 0 {
        return None;
    }
    Some(PathBuf::from(String::from_utf16_lossy(&buffer[..len])))
}

#[cfg(not(windows))]
fn steam_path_from_registry() -> Option<PathBuf> {
    None
}

/// Steam install folder plus every library listed in `libraryfolders.vdf`.
fn steam_libraries() -> Vec<PathBuf> {
    let steam = steam_path_from_registry().or_else(|| {
        [
            "C:\\Steam",
            "C:\\Program Files (x86)\\Steam",
            "C:\\Program Files\\Steam",
        ]
        .iter()
        .map(PathBuf::from)
        .find(|path| path.is_dir())
    });
    let Some(steam) = steam else {
        return Vec::new();
    };
    let canonical = |path: PathBuf| fs::canonicalize(&path).unwrap_or(path);
    let mut roots = vec![canonical(steam.clone())];
    if let Ok(text) = fs::read_to_string(steam.join("steamapps").join("libraryfolders.vdf")) {
        for library in parse_library_folders(&text) {
            let resolved = canonical(library);
            if !roots.contains(&resolved) {
                roots.push(resolved);
            }
        }
    }
    roots
}

/// Installed Wallpaper Engine wallpapers across all Steam libraries.
#[tauri::command]
pub fn fx_we_library() -> Vec<WeWallpaper> {
    let content_roots: Vec<PathBuf> = steam_libraries()
        .into_iter()
        .map(|library| {
            library
                .join("steamapps")
                .join("workshop")
                .join("content")
                .join(WE_APP_ID)
        })
        .filter(|path| path.is_dir())
        .collect();
    collect_library(&content_roots)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("fx_we_library_{name}_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn reads_video_scene_and_web_items_sorted_by_title() {
        let root = temp_dir("scan");
        let video = root.join("111");
        fs::create_dir_all(&video).unwrap();
        fs::write(
            video.join("project.json"),
            r#"{"title":"Zebra Fox","type":"video","file":"fox.mp4"}"#,
        )
        .unwrap();
        fs::write(video.join("fox.mp4"), b"video").unwrap();
        fs::write(video.join("preview.jpg"), b"preview").unwrap();

        let scene = root.join("222");
        fs::create_dir_all(&scene).unwrap();
        fs::write(
            scene.join("project.json"),
            r#"{"title":"Mountain Fog","type":"scene","file":"scene.json"}"#,
        )
        .unwrap();
        fs::write(scene.join("preview.png"), b"preview").unwrap();

        let web = root.join("333");
        fs::create_dir_all(&web).unwrap();
        fs::write(
            web.join("project.json"),
            r#"{"type":"Web","file":"index.html"}"#,
        )
        .unwrap();

        // Broken folder without project.json is skipped.
        fs::create_dir_all(root.join("444")).unwrap();

        let items = collect_library(std::slice::from_ref(&root));
        let _ = fs::remove_dir_all(&root);

        assert_eq!(items.len(), 3);
        // Titles sorted case-insensitively: "333" (fallback title) -> "Mountain Fog" -> "Zebra Fox".
        let fog = items.iter().find(|item| item.id == "222").unwrap();
        assert_eq!(fog.title, "Mountain Fog");
        assert_eq!(fog.kind, "scene");
        assert_eq!(fog.video, None);
        assert!(fog.preview.as_deref().unwrap().ends_with("preview.png"));

        let fox = items.iter().find(|item| item.id == "111").unwrap();
        assert_eq!(fox.kind, "video");
        assert!(fox.video.as_deref().unwrap().ends_with("fox.mp4"));
        assert!(fox.preview.as_deref().unwrap().ends_with("preview.jpg"));

        let fallback = items.iter().find(|item| item.id == "333").unwrap();
        assert_eq!(fallback.title, "333");
        assert_eq!(fallback.kind, "web");
        assert_eq!(fallback.preview, None);
    }

    #[test]
    fn duplicate_roots_do_not_repeat_items() {
        let root = temp_dir("dupes");
        let dir = root.join("777");
        fs::create_dir_all(&dir).unwrap();
        fs::write(
            dir.join("project.json"),
            r#"{"title":"Once","type":"scene"}"#,
        )
        .unwrap();
        let items = collect_library(&[root.clone(), root.clone()]);
        let _ = fs::remove_dir_all(&root);
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].id, "777");
    }

    #[test]
    fn missing_video_file_leaves_video_empty() {
        let root = temp_dir("missing");
        let dir = root.join("555");
        fs::create_dir_all(&dir).unwrap();
        fs::write(
            dir.join("project.json"),
            r#"{"title":"Gone","type":"video","file":"missing.mp4"}"#,
        )
        .unwrap();
        let items = collect_library(std::slice::from_ref(&root));
        let _ = fs::remove_dir_all(&root);
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].video, None);
    }

    #[test]
    fn parses_library_folders_vdf() {
        let vdf = "\"libraryfolders\"\n{\n\t\"0\"\n\t{\n\t\t\"path\"\t\t\"C:\\\\Steam\"\n\t}\n\t\"1\"\n\t{\n\t\t\"path\"\t\t\"D:\\\\SteamLibrary\"\n\t}\n}\n";
        assert_eq!(
            parse_library_folders(vdf),
            vec![
                PathBuf::from("C:\\Steam"),
                PathBuf::from("D:\\SteamLibrary")
            ]
        );
        assert!(parse_library_folders("").is_empty());
    }
}
