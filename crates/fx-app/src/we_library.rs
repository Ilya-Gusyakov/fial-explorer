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

/// Wallpaper Engine's install folder (`steamapps/common/wallpaper_engine`).
fn we_install_dir() -> Option<PathBuf> {
    steam_libraries()
        .into_iter()
        .map(|library| {
            library
                .join("steamapps")
                .join("common")
                .join("wallpaper_engine")
        })
        .find(|dir| dir.join("config.json").is_file())
}

/// Finds the workshop id of the wallpaper currently set on any monitor in
/// Wallpaper Engine's `config.json`. The file is not a documented API, so
/// every step is best-effort (`None` on any surprise).
fn selected_file_from_config(raw: &str) -> Option<String> {
    let parsed: serde_json::Value = serde_json::from_str(raw).ok()?;
    let user_value = parsed.get("User")?;
    let user = user_value.as_object()?;
    // Current Wallpaper Engine keeps `general` directly under `User`; older
    // layouts nest it one level deeper per account name — accept both.
    let candidates: Vec<&serde_json::Value> = if user.contains_key("general") {
        vec![user_value]
    } else {
        user.values().collect()
    };
    for account in candidates {
        let Some(monitors) = account
            .pointer("/general/wallpaperconfig/selectedwallpapers")
            .and_then(|value| value.as_object())
        else {
            continue;
        };
        for monitor in monitors.values() {
            if let Some(file) = monitor.get("file").and_then(|value| value.as_str()) {
                return Some(file.to_owned());
            }
        }
    }
    None
}

fn item_id_from_file(file: &str) -> Option<String> {
    let parts: Vec<&str> = file.split(['/', '\\']).collect();
    let index = parts.iter().position(|part| *part == WE_APP_ID)?;
    let id = parts.get(index + 1)?;
    if id.is_empty() {
        None
    } else {
        Some((*id).to_owned())
    }
}

#[cfg(test)]
fn current_we_item_id_from_config(raw: &str) -> Option<String> {
    item_id_from_file(&selected_file_from_config(raw)?)
}

fn current_selected_file() -> Option<String> {
    let dir = we_install_dir()?;
    let raw = fs::read_to_string(dir.join("config.json")).ok()?;
    selected_file_from_config(&raw)
}

fn current_we_item_id() -> Option<String> {
    current_selected_file().and_then(|file| item_id_from_file(&file))
}

fn we_control_exe() -> Option<PathBuf> {
    let dir = we_install_dir()?;
    ["wallpaper64.exe", "wallpaper32.exe"]
        .iter()
        .map(|name| dir.join(name))
        .find(|path| path.is_file())
}

/// Asks Wallpaper Engine to show `project_json` on the primary monitor.
fn open_wallpaper(exe: &Path, project_json: &Path) {
    let _ = std::process::Command::new(exe)
        .args(["-control", "openWallpaper", "-file"])
        .arg(project_json)
        .args(["-monitor", "0"])
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status();
}

fn project_json_for_id(id: &str) -> Option<PathBuf> {
    steam_libraries()
        .into_iter()
        .map(|library| {
            library
                .join("steamapps")
                .join("workshop")
                .join("content")
                .join(WE_APP_ID)
                .join(id)
                .join("project.json")
        })
        .find(|path| path.is_file())
}

/// Captures a full-resolution still of scene `id` from Wallpaper Engine's
/// live render. Wallpaper Engine renders scenes only on the desktop and its
/// `config.json` lags behind switches, so when the item is not the configured
/// wallpaper it is shown through the official CLI command and the desktop
/// frame is grabbed after the scene had time to load.
fn capture_scene_frame(target: &str) -> Option<Vec<u8>> {
    let project_json = project_json_for_id(target)?;
    if current_we_item_id().as_deref() != Some(target) {
        let exe = we_control_exe()?;
        open_wallpaper(&exe, &project_json);
        // Let the scene load and its first frames render.
        std::thread::sleep(std::time::Duration::from_millis(2600));
    } else {
        std::thread::sleep(std::time::Duration::from_millis(400));
    }
    let (width, height, rgba) = capture_primary_frame()?;
    encode_rgba_png(width, height, &rgba)
}

/// Renders the live desktop wallpaper (Progman hosts Wallpaper Engine's scene
/// output) and crops the primary monitor out of it.
#[cfg(windows)]
fn capture_primary_frame() -> Option<(u32, u32, Vec<u8>)> {
    use windows::Win32::Foundation::{HWND, LPARAM, RECT};
    use windows::Win32::Graphics::Gdi::{
        BI_RGB, BITMAPINFO, BITMAPINFOHEADER, CreateCompatibleDC, CreateDIBSection, DIB_RGB_COLORS,
        DeleteDC, DeleteObject, HGDIOBJ, SelectObject,
    };
    use windows::Win32::Storage::Xps::{PRINT_WINDOW_FLAGS, PrintWindow};
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetClassNameW, GetSystemMetrics, GetWindowRect, SM_CXSCREEN, SM_CYSCREEN,
    };

    // PW_RENDERFULLCONTENT: capture DirectComposition output (the live scene).
    const RENDER_FULL_CONTENT: PRINT_WINDOW_FLAGS = PRINT_WINDOW_FLAGS(2);

    fn find_progman() -> Option<HWND> {
        struct State {
            found: Option<HWND>,
        }
        unsafe extern "system" fn callback(hwnd: HWND, lparam: LPARAM) -> windows::core::BOOL {
            let state = unsafe { &mut *(lparam.0 as *mut State) };
            let mut class = [0u16; 32];
            let len = unsafe { GetClassNameW(hwnd, &mut class) };
            let name = String::from_utf16_lossy(&class[..len.max(0) as usize]);
            if name == "Progman" {
                state.found = Some(hwnd);
                return windows::core::BOOL(0);
            }
            windows::core::BOOL(1)
        }
        let mut state = State { found: None };
        unsafe {
            let _ = EnumWindows(Some(callback), LPARAM(&mut state as *mut State as isize));
        }
        state.found
    }

    unsafe {
        let hwnd: HWND = find_progman()?;
        let mut rect = RECT::default();
        GetWindowRect(hwnd, &mut rect).ok()?;
        let win_w = rect.right - rect.left;
        let win_h = rect.bottom - rect.top;
        if win_w <= 0 || win_h <= 0 {
            return None;
        }
        let screen_w = GetSystemMetrics(SM_CXSCREEN);
        let screen_h = GetSystemMetrics(SM_CYSCREEN);
        if screen_w <= 0 || screen_h <= 0 {
            return None;
        }

        let mem_dc = CreateCompatibleDC(None);
        if mem_dc.is_invalid() {
            return None;
        }
        let info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: win_w,
                // Negative height = top-down pixel layout.
                biHeight: -win_h,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut bits: *mut core::ffi::c_void = std::ptr::null_mut();
        let bitmap = match CreateDIBSection(None, &info, DIB_RGB_COLORS, &mut bits, None, 0) {
            Ok(bitmap) if !bits.is_null() => bitmap,
            _ => {
                let _ = DeleteDC(mem_dc);
                return None;
            }
        };
        let old = SelectObject(mem_dc, HGDIOBJ(bitmap.0));
        let printed = PrintWindow(hwnd, mem_dc, RENDER_FULL_CONTENT);
        let ok = printed.as_bool();

        // Primary monitor starts at (0, 0); shift into the Progman window.
        let src_x = (-rect.left).clamp(0, win_w - 1);
        let src_y = (-rect.top).clamp(0, win_h - 1);
        let width = screen_w.min(win_w - src_x);
        let height = screen_h.min(win_h - src_y);

        let result = if ok && width > 0 && height > 0 {
            let pixels =
                std::slice::from_raw_parts(bits as *const u8, (win_w * win_h * 4) as usize);
            let mut rgba = Vec::with_capacity((width * height * 4) as usize);
            let mut bright = 0u32;
            for y in src_y..src_y + height {
                let row = (y * win_w * 4) as usize;
                for x in src_x..src_x + width {
                    let offset = row + (x * 4) as usize;
                    let (b, g, r) = (pixels[offset], pixels[offset + 1], pixels[offset + 2]);
                    if r > 12 || g > 12 || b > 12 {
                        bright += 1;
                    }
                    rgba.extend_from_slice(&[r, g, b, 255]);
                }
            }
            // An almost black capture means the scene was not rendered.
            if bright * 100 >= (width * height) as u32 {
                Some((width as u32, height as u32, rgba))
            } else {
                None
            }
        } else {
            None
        };

        SelectObject(mem_dc, old);
        let _ = DeleteObject(HGDIOBJ(bitmap.0));
        let _ = DeleteDC(mem_dc);
        result
    }
}

#[cfg(not(windows))]
fn capture_primary_frame() -> Option<(u32, u32, Vec<u8>)> {
    None
}

fn encode_rgba_png(width: u32, height: u32, rgba: &[u8]) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut out, width, height);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder.write_header().ok()?;
        writer.write_image_data(rgba).ok()?;
    }
    Some(out)
}

/// Full-resolution still of the currently active Wallpaper Engine scene for
/// the library card: scene packages ship only a tiny preview, so the live
/// desktop render is captured once and cached as `<app config>/we-frames/<id>.png`.
/// Returns `None` when the item is not the active desktop wallpaper or the
/// capture is unavailable.
#[tauri::command]
pub async fn fx_we_scene_frame(
    app: tauri::AppHandle,
    id: String,
) -> Result<Option<String>, fx_core::FsError> {
    use tauri::Manager;

    if id.is_empty() || !id.chars().all(|ch| ch.is_ascii_alphanumeric()) {
        return Ok(None);
    }
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|err| fx_core::FsError::Io(err.to_string()))?
        .join("we-frames");
    let target = dir.join(format!("{id}.png"));
    if target.is_file() {
        return Ok(Some(target.to_string_lossy().into_owned()));
    }
    let capture_id = id.clone();
    let captured = tauri::async_runtime::spawn_blocking(move || capture_scene_frame(&capture_id))
        .await
        .ok()
        .flatten();
    let Some(png) = captured else {
        return Ok(None);
    };
    fs::create_dir_all(&dir).map_err(|err| fx_core::FsError::Io(err.to_string()))?;
    fs::write(&target, png).map_err(|err| fx_core::FsError::Io(err.to_string()))?;
    Ok(Some(target.to_string_lossy().into_owned()))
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
    fn reads_the_current_wallpaper_id_from_the_config() {
        // Current Wallpaper Engine layout: general directly under User.
        let direct = r#"{"User":{"general":{"wallpaperconfig":{"selectedwallpapers":{"Monitor0":{"file":"C:/Steam/steamapps/workshop/content/431960/2000680439/scene.pkg"}}}}}}"#;
        assert_eq!(
            current_we_item_id_from_config(direct),
            Some("2000680439".to_owned())
        );

        // Older per-account layout.
        let raw = r#"{"User":{"ilyag":{"general":{"wallpaperconfig":{"selectedwallpapers":{"Monitor0":{"file":"C:/Steam/steamapps/workshop/content/431960/3459506773/scene.pkg"}}}}}}}"#;
        assert_eq!(
            current_we_item_id_from_config(raw),
            Some("3459506773".to_owned())
        );

        let multi = r#"{"User":{"a":{"general":{"wallpaperconfig":{"selectedwallpapers":{"Monitor1":{"file":"D:\\SteamLibrary\\steamapps\\workshop\\content\\431960\\1225833548\\pkg\\project.json"}}}}}}}"#;
        assert_eq!(
            current_we_item_id_from_config(multi),
            Some("1225833548".to_owned())
        );

        assert_eq!(current_we_item_id_from_config("{}"), None);
        assert_eq!(
            current_we_item_id_from_config(
                r#"{"User":{"a":{"general":{"wallpaperconfig":{"selectedwallpapers":{"Monitor0":{"file":"C:/other/1/x.png"}}}}}}}"#
            ),
            None
        );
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
