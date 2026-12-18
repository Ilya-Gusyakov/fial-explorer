//! Shell application icons for the file list.
//!
//! Folders and system file types draw their own vector icons in the UI; every
//! other file asks Windows for the icon of the application associated with it
//! (`SHGetFileInfoW`) and gets it back as a PNG data URL. Icons are cached per
//! path for the lifetime of the process: the visible page re-queries on every
//! scroll, and the shell lookup is not free.

use std::collections::HashMap;
use std::sync::Mutex;

use base64::Engine;

/// Per-path cache of icon data URLs; `None` marks a path the shell could not
/// provide an icon for, so it is not retried on every scroll.
#[derive(Default)]
pub struct IconCache(Mutex<HashMap<String, Option<String>>>);

/// Returns `{ path: dataUrl | null }` for every requested path, reusing the
/// cache for paths already seen.
pub fn icons_for_paths(cache: &IconCache, paths: &[String]) -> HashMap<String, Option<String>> {
    let mut result = HashMap::new();
    let mut missing = Vec::new();

    match cache.0.lock() {
        Ok(guard) => {
            for path in paths {
                match guard.get(path) {
                    Some(cached) => {
                        result.insert(path.clone(), cached.clone());
                    }
                    None => missing.push(path.clone()),
                }
            }
        }
        Err(_) => missing.extend(paths.iter().cloned()),
    }

    if !missing.is_empty() {
        let mut fresh = Vec::with_capacity(missing.len());
        for path in missing {
            fresh.push((path.clone(), app_icon_data_url(&path)));
        }
        if let Ok(mut guard) = cache.0.lock() {
            for (path, icon) in &fresh {
                guard.insert(path.clone(), icon.clone());
            }
        }
        for (path, icon) in fresh {
            result.insert(path, icon);
        }
    }

    result
}

/// Icon Windows associates with `path`, encoded as a PNG data URL.
pub fn app_icon_data_url(path: &str) -> Option<String> {
    let icon = shell_icon_rgba(path)?;
    let png = encode_png(icon.width, icon.height, &icon.pixels).ok()?;
    let b64 = base64::engine::general_purpose::STANDARD.encode(png);
    Some(format!("data:image/png;base64,{b64}"))
}

struct RgbaIcon {
    width: u32,
    height: u32,
    /// Top-down RGBA, 4 bytes per pixel.
    pixels: Vec<u8>,
}

/// Encodes top-down RGBA pixels as a PNG.
fn encode_png(width: u32, height: u32, rgba: &[u8]) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut out, width, height);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder.write_header().map_err(|err| err.to_string())?;
        writer
            .write_image_data(rgba)
            .map_err(|err| err.to_string())?;
    }
    Ok(out)
}

#[cfg(windows)]
fn shell_icon_rgba(path: &str) -> Option<RgbaIcon> {
    use windows_sys::Win32::System::Com::{
        COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE, CoInitializeEx, CoUninitialize,
    };

    // The shell icon lookup goes through COM and is not meant to run on two
    // threads at once: serialize the calls and initialise COM for the thread.
    static SHELL_LOCK: Mutex<()> = Mutex::new(());
    let _guard = SHELL_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let init = unsafe {
        CoInitializeEx(
            std::ptr::null(),
            (COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) as u32,
        )
    };
    // S_OK (0) and S_FALSE (1) both mean this thread must balance with
    // CoUninitialize; any failure (already initialised in another mode) skips it.
    let owns_com = init == 0 || init == 1;
    let result = shell_icon_locked(path);
    if owns_com {
        unsafe {
            CoUninitialize();
        }
    }
    result
}

#[cfg(windows)]
fn shell_icon_locked(path: &str) -> Option<RgbaIcon> {
    use std::ffi::OsStr;
    use std::mem::{size_of, zeroed};
    use std::os::windows::ffi::OsStrExt;
    use std::ptr::null_mut;

    use windows_sys::Win32::Graphics::Gdi::{
        BI_RGB, BITMAP, BITMAPINFO, BITMAPINFOHEADER, CreateCompatibleDC, DIB_RGB_COLORS, DeleteDC,
        DeleteObject, GetDIBits, GetObjectW, HBITMAP, HDC, HGDIOBJ, SelectObject,
    };
    use windows_sys::Win32::UI::Shell::{
        SHFILEINFOW, SHGFI_ICON, SHGFI_LARGEICON, SHGFI_USEFILEATTRIBUTES, SHGetFileInfoW,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{DestroyIcon, GetIconInfo, HICON, ICONINFO};

    /// Frees the two bitmaps `GetIconInfo` hands ownership of.
    struct IconBitmaps {
        color: HBITMAP,
        mask: HBITMAP,
    }
    impl Drop for IconBitmaps {
        fn drop(&mut self) {
            unsafe {
                if !self.color.is_null() {
                    DeleteObject(self.color as HGDIOBJ);
                }
                if !self.mask.is_null() {
                    DeleteObject(self.mask as HGDIOBJ);
                }
            }
        }
    }

    /// Frees a compatible device context.
    struct CompatibleDc(HDC);
    impl Drop for CompatibleDc {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe {
                    DeleteDC(self.0);
                }
            }
        }
    }

    let query = |name: &str, attributes: u32, flags: u32| -> Option<HICON> {
        let wide: Vec<u16> = OsStr::new(name)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        let mut shfi: SHFILEINFOW = unsafe { zeroed() };
        let ok = unsafe {
            SHGetFileInfoW(
                wide.as_ptr(),
                attributes,
                &mut shfi,
                size_of::<SHFILEINFOW>() as u32,
                flags,
            )
        };
        if ok == 0 || shfi.hIcon.is_null() {
            None
        } else {
            Some(shfi.hIcon)
        }
    };
    let hicon = match query(path, 0, SHGFI_ICON | SHGFI_LARGEICON) {
        Some(icon) => icon,
        None => {
            // The shell lookup is MAX_PATH-limited (and skips missing files):
            // fall back to the icon of the file type, using a synthetic name.
            let (name, attributes) = synthetic_icon_target(path);
            query(
                &name,
                attributes,
                SHGFI_ICON | SHGFI_LARGEICON | SHGFI_USEFILEATTRIBUTES,
            )?
        }
    };

    let result = (|| {
        let mut info: ICONINFO = unsafe { zeroed() };
        if unsafe { GetIconInfo(hicon, &mut info) } == 0 {
            return None;
        }
        let bitmaps = IconBitmaps {
            color: info.hbmColor,
            mask: info.hbmMask,
        };
        if bitmaps.color.is_null() {
            // Monochrome icons come without a colour bitmap; let the UI fall
            // back to its own vector icon instead of guessing a palette.
            return None;
        }

        let mut bitmap: BITMAP = unsafe { zeroed() };
        let got = unsafe {
            GetObjectW(
                bitmaps.color as HGDIOBJ,
                size_of::<BITMAP>() as i32,
                &mut bitmap as *mut BITMAP as *mut _,
            )
        };
        if got == 0 {
            return None;
        }
        let width = bitmap.bmWidth;
        let height = bitmap.bmHeight;
        if width <= 0 || height <= 0 || width > 256 || height > 256 {
            return None;
        }

        let dc = CompatibleDc(unsafe { CreateCompatibleDC(null_mut()) });
        if dc.0.is_null() {
            return None;
        }

        let mut info_header: BITMAPINFO = unsafe { zeroed() };
        info_header.bmiHeader = BITMAPINFOHEADER {
            biSize: size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: width,
            biHeight: -height, // top-down rows
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB,
            ..unsafe { zeroed() }
        };

        let pixel_count = (width * height) as usize;
        let mut pixels = vec![0u8; pixel_count * 4];
        let old_obj = unsafe { SelectObject(dc.0, bitmaps.color as HGDIOBJ) };
        let lines = unsafe {
            GetDIBits(
                dc.0,
                bitmaps.color,
                0,
                height as u32,
                pixels.as_mut_ptr() as *mut _,
                &mut info_header,
                DIB_RGB_COLORS,
            )
        };
        unsafe {
            SelectObject(dc.0, old_obj);
        }
        if lines == 0 {
            return None;
        }

        // 32-bit colour bitmaps of older icons carry no alpha channel: the
        // mask marks transparent pixels instead (white = transparent).
        if pixels.as_chunks::<4>().0.iter().all(|px| px[3] == 0) {
            let mut mask_pixels = vec![0u8; pixel_count * 4];
            if !bitmaps.mask.is_null() {
                let mut mask_header: BITMAPINFO = unsafe { zeroed() };
                mask_header.bmiHeader = BITMAPINFOHEADER {
                    biSize: size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: width,
                    biHeight: -height,
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB,
                    ..unsafe { zeroed() }
                };
                let old_mask = unsafe { SelectObject(dc.0, bitmaps.mask as HGDIOBJ) };
                let mask_lines = unsafe {
                    GetDIBits(
                        dc.0,
                        bitmaps.mask,
                        0,
                        height as u32,
                        mask_pixels.as_mut_ptr() as *mut _,
                        &mut mask_header,
                        DIB_RGB_COLORS,
                    )
                };
                unsafe {
                    SelectObject(dc.0, old_mask);
                }
                if mask_lines != 0 {
                    for i in 0..pixel_count {
                        let transparent = mask_pixels[i * 4] != 0;
                        pixels[i * 4 + 3] = if transparent { 0 } else { 255 };
                    }
                } else {
                    for px in pixels.as_chunks_mut::<4>().0 {
                        px[3] = 255;
                    }
                }
            } else {
                for px in pixels.as_chunks_mut::<4>().0 {
                    px[3] = 255;
                }
            }
        }

        // GetDIBits yields BGRA; the PNG encoder expects RGBA.
        for px in pixels.as_chunks_mut::<4>().0 {
            px.swap(0, 2);
        }

        Some(RgbaIcon {
            width: width as u32,
            height: height as u32,
            pixels,
        })
    })();

    unsafe {
        DestroyIcon(hicon);
    }
    result
}

/// Synthetic name and attributes for a type-only shell icon lookup: a folder
/// stays a folder, a file keeps its extension (`file.txt`).
#[cfg(windows)]
fn synthetic_icon_target(path: &str) -> (String, u32) {
    if std::fs::metadata(path).map(|m| m.is_dir()).unwrap_or(false) {
        return ("folder".to_owned(), 0x10); // FILE_ATTRIBUTE_DIRECTORY
    }
    let trimmed = path.trim_end_matches(['\\', '/']);
    let name = trimmed.rsplit(['\\', '/']).next().unwrap_or("");
    let ext = std::path::Path::new(name)
        .extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or("");
    if ext.is_empty() {
        ("file".to_owned(), 0x80) // FILE_ATTRIBUTE_NORMAL
    } else {
        (format!("file.{ext}"), 0x80)
    }
}

#[cfg(not(windows))]
fn shell_icon_rgba(_path: &str) -> Option<RgbaIcon> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_rgba_pixels_as_a_png() {
        let rgba: Vec<u8> = vec![
            255, 0, 0, 255, // red
            0, 255, 0, 128, // half-green
            0, 0, 255, 255, // blue
            255, 255, 255, 0, // transparent
        ];
        let png = encode_png(2, 2, &rgba).unwrap();
        assert_eq!(&png[..8], &[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a]);

        let decoder = png::Decoder::new(std::io::Cursor::new(&png));
        let mut reader = decoder.read_info().unwrap();
        let mut buf = vec![0u8; reader.output_buffer_size().unwrap_or(64)];
        let frame = reader.next_frame(&mut buf).unwrap();
        assert_eq!((frame.width, frame.height), (2, 2));
        assert_eq!(&buf[..frame.buffer_size()], &rgba[..]);
    }

    #[cfg(windows)]
    #[test]
    fn shell_icon_of_a_system_executable_is_a_png_data_url() {
        let root = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".to_owned());
        let path = format!("{root}\\System32\\cmd.exe");
        if !std::path::Path::new(&path).exists() {
            return;
        }
        let url = app_icon_data_url(&path).expect("shell icon for cmd.exe");
        assert!(
            url.starts_with("data:image/png;base64,"),
            "got {}",
            &url[..url.len().min(40)]
        );
        assert!(url.len() > 100);
    }

    #[cfg(windows)]
    #[test]
    fn drive_root_has_a_shell_icon() {
        let drive = std::env::var("SystemDrive").unwrap_or_else(|_| "C:".to_owned());
        let root = format!("{drive}\\");
        let url = app_icon_data_url(&root).expect("shell icon for the system drive");
        assert!(url.starts_with("data:image/png;base64,"));
    }

    #[cfg(windows)]
    #[test]
    fn a_missing_path_falls_back_to_a_type_icon() {
        let url = app_icon_data_url("C:\\definitely\\not\\here\\nope.exe")
            .expect("generic icon by extension");
        assert!(url.starts_with("data:image/png;base64,"));
    }

    #[cfg(windows)]
    #[test]
    fn a_deep_path_beyond_max_path_still_gets_an_icon() {
        let mut dir = std::env::temp_dir();
        for _ in 0..10 {
            dir.push("deep-segment-0123456789abcdef");
        }
        std::fs::create_dir_all(&dir).expect("deep dir");
        let file = dir.join("leaf.txt");
        std::fs::write(&file, b"x").expect("deep file");
        let path = file.to_string_lossy().into_owned();
        assert!(path.len() > 260, "path is {} chars", path.len());
        let url = app_icon_data_url(&path).expect("icon for a deep path");
        assert!(url.starts_with("data:image/png;base64,"));
        std::fs::remove_dir_all(std::env::temp_dir().join("deep-segment-0123456789abcdef")).ok();
    }

    #[test]
    fn cache_serves_repeated_queries_and_remembers_failures() {
        let cache = IconCache::default();
        assert!(icons_for_paths(&cache, &[]).is_empty());

        let paths = vec!["C:\\definitely\\not\\here\\x.txt".to_owned()];
        let first = icons_for_paths(&cache, &paths);
        assert!(first.contains_key(&paths[0]));
        let second = icons_for_paths(&cache, &paths);
        assert_eq!(first, second);
    }
}
