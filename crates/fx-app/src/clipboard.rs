//! System clipboard access for the app's own context menu ("Копировать путь",
//! cut/copy/paste in text fields). WebView2's built-in context menus are
//! disabled, so the frontend goes through these commands instead of
//! `navigator.clipboard`, which would need a WebView2 permission grant.

use fx_core::FsError;

#[cfg(windows)]
fn open_clipboard_retry() -> Result<(), String> {
    use windows::Win32::System::DataExchange::OpenClipboard;

    // Another process may hold the clipboard for a few milliseconds.
    for attempt in 0..10 {
        if unsafe { OpenClipboard(None) }.is_ok() {
            return Ok(());
        }
        if attempt < 9 {
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
    }
    Err("буфер обмена занят другим приложением".to_owned())
}

#[cfg(windows)]
pub fn read_text() -> Result<String, String> {
    use windows::Win32::Foundation::HGLOBAL;
    use windows::Win32::System::DataExchange::{CloseClipboard, GetClipboardData};
    use windows::Win32::System::Memory::{GlobalLock, GlobalSize, GlobalUnlock};
    use windows::Win32::System::Ole::CF_UNICODETEXT;

    open_clipboard_retry()?;
    let result = (|| {
        let handle = unsafe { GetClipboardData(CF_UNICODETEXT.0 as u32) }
            .map_err(|e| format!("GetClipboardData: {e}"))?;
        if handle.0.is_null() {
            return Ok(String::new());
        }
        let global = HGLOBAL(handle.0);
        let ptr = unsafe { GlobalLock(global) } as *const u16;
        if ptr.is_null() {
            return Ok(String::new());
        }
        let units = unsafe { GlobalSize(global) } / 2;
        // SAFETY: GlobalLock returned a valid block of GlobalSize bytes.
        let slice = unsafe { std::slice::from_raw_parts(ptr, units) };
        let end = slice.iter().position(|&unit| unit == 0).unwrap_or(units);
        let text = String::from_utf16_lossy(&slice[..end]);
        let _ = unsafe { GlobalUnlock(global) };
        Ok(text)
    })();
    let _ = unsafe { CloseClipboard() };
    result
}

#[cfg(windows)]
pub fn write_text(text: &str) -> Result<(), String> {
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::System::DataExchange::{CloseClipboard, EmptyClipboard, SetClipboardData};
    use windows::Win32::System::Memory::{GMEM_MOVEABLE, GlobalAlloc, GlobalLock, GlobalUnlock};
    use windows::Win32::System::Ole::CF_UNICODETEXT;

    let wide: Vec<u16> = text.encode_utf16().chain(std::iter::once(0)).collect();
    open_clipboard_retry()?;
    let result = (|| {
        unsafe { EmptyClipboard() }.map_err(|e| format!("EmptyClipboard: {e}"))?;
        let global = unsafe { GlobalAlloc(GMEM_MOVEABLE, wide.len() * 2) }
            .map_err(|e| format!("GlobalAlloc: {e}"))?;
        let ptr = unsafe { GlobalLock(global) } as *mut u16;
        if ptr.is_null() {
            return Err("GlobalLock: null pointer".to_owned());
        }
        unsafe { std::ptr::copy_nonoverlapping(wide.as_ptr(), ptr, wide.len()) };
        let _ = unsafe { GlobalUnlock(global) };
        // On success the clipboard owns the HGLOBAL; freeing it here would be
        // a double free.
        if unsafe { SetClipboardData(CF_UNICODETEXT.0 as u32, Some(HANDLE(global.0))) }.is_err() {
            return Err("SetClipboardData failed".to_owned());
        }
        Ok(())
    })();
    let _ = unsafe { CloseClipboard() };
    result
}

/// File paths currently on the system clipboard (`CF_HDROP`), e.g. after
/// Ctrl+C in Explorer. Empty when the clipboard holds no files.
#[cfg(windows)]
pub fn read_files() -> Result<Vec<String>, String> {
    use windows::Win32::System::DataExchange::{CloseClipboard, GetClipboardData};
    use windows::Win32::System::Ole::CF_HDROP;
    use windows::Win32::UI::Shell::{DragQueryFileW, HDROP};

    open_clipboard_retry()?;
    let result = (|| {
        let handle = match unsafe { GetClipboardData(CF_HDROP.0 as u32) } {
            Ok(handle) if !handle.0.is_null() => handle,
            _ => return Ok(Vec::new()),
        };
        let hdrop = HDROP(handle.0);
        let count = unsafe { DragQueryFileW(hdrop, u32::MAX, None) };
        let mut paths = Vec::with_capacity(count as usize);
        for index in 0..count {
            let len = unsafe { DragQueryFileW(hdrop, index, None) };
            if len == 0 {
                continue;
            }
            let mut buffer = vec![0u16; len as usize + 1];
            let copied = unsafe { DragQueryFileW(hdrop, index, Some(&mut buffer)) };
            if copied == 0 {
                continue;
            }
            paths.push(String::from_utf16_lossy(&buffer[..copied as usize]));
        }
        Ok(paths)
    })();
    let _ = unsafe { CloseClipboard() };
    result
}

/// Writes file paths to the system clipboard as `CF_HDROP`, so Explorer and
/// other apps can paste them. `cut` adds the MOVE preferred drop effect.
#[cfg(windows)]
pub fn write_files(paths: &[String], cut: bool) -> Result<(), String> {
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::System::DataExchange::{
        CloseClipboard, EmptyClipboard, RegisterClipboardFormatW, SetClipboardData,
    };
    use windows::Win32::System::Memory::{
        GMEM_MOVEABLE, GMEM_ZEROINIT, GlobalAlloc, GlobalLock, GlobalUnlock,
    };
    use windows::Win32::System::Ole::{CF_HDROP, DROPEFFECT_COPY, DROPEFFECT_MOVE};
    use windows::Win32::UI::Shell::DROPFILES;
    use windows::core::{BOOL, w};

    if paths.is_empty() {
        return Ok(());
    }

    fn global_from_bytes(bytes: &[u8]) -> Result<HANDLE, String> {
        unsafe {
            let global = GlobalAlloc(GMEM_MOVEABLE | GMEM_ZEROINIT, bytes.len())
                .map_err(|e| format!("GlobalAlloc: {e}"))?;
            let ptr = GlobalLock(global) as *mut u8;
            if ptr.is_null() {
                return Err("GlobalLock: null pointer".to_owned());
            }
            std::ptr::copy_nonoverlapping(bytes.as_ptr(), ptr, bytes.len());
            let _ = GlobalUnlock(global);
            Ok(HANDLE(global.0))
        }
    }

    let mut wide: Vec<u16> = Vec::new();
    for path in paths {
        wide.extend(path.encode_utf16());
        wide.push(0);
    }
    wide.push(0);
    let header = std::mem::size_of::<DROPFILES>();
    let mut hdrop_bytes = vec![0u8; header + wide.len() * 2];
    let header_value = DROPFILES {
        pFiles: header as u32,
        pt: windows::Win32::Foundation::POINT { x: 0, y: 0 },
        fNC: BOOL(0),
        fWide: BOOL(1),
    };
    unsafe {
        (hdrop_bytes.as_mut_ptr() as *mut DROPFILES).write_unaligned(header_value);
    }
    let payload = unsafe { std::slice::from_raw_parts(wide.as_ptr() as *const u8, wide.len() * 2) };
    hdrop_bytes[header..].copy_from_slice(payload);

    let preferred_format = unsafe { RegisterClipboardFormatW(w!("Preferred DropEffect")) };
    let effect: u32 = if cut {
        DROPEFFECT_MOVE.0
    } else {
        DROPEFFECT_COPY.0
    };

    open_clipboard_retry()?;
    let result = (|| {
        unsafe { EmptyClipboard() }.map_err(|e| format!("EmptyClipboard: {e}"))?;
        let hdrop_handle = global_from_bytes(&hdrop_bytes)?;
        unsafe { SetClipboardData(CF_HDROP.0 as u32, Some(hdrop_handle)) }
            .map_err(|e| format!("SetClipboardData(CF_HDROP): {e}"))?;
        if preferred_format != 0 {
            let effect_handle = global_from_bytes(&effect.to_le_bytes())?;
            unsafe { SetClipboardData(preferred_format, Some(effect_handle)) }
                .map_err(|e| format!("SetClipboardData(Preferred DropEffect): {e}"))?;
        }
        Ok(())
    })();
    let _ = unsafe { CloseClipboard() };
    result
}

#[cfg(not(windows))]
pub fn read_files() -> Result<Vec<String>, String> {
    Ok(Vec::new())
}

#[cfg(not(windows))]
pub fn write_files(_paths: &[String], _cut: bool) -> Result<(), String> {
    Err("clipboard is only implemented on Windows".to_owned())
}

#[cfg(not(windows))]
pub fn read_text() -> Result<String, String> {
    Err("clipboard is only implemented on Windows".to_owned())
}

#[cfg(not(windows))]
pub fn write_text(_text: &str) -> Result<(), String> {
    Err("clipboard is only implemented on Windows".to_owned())
}

#[tauri::command]
pub fn fx_clipboard_read() -> Result<String, FsError> {
    read_text().map_err(FsError::Io)
}

#[tauri::command]
pub fn fx_clipboard_write(text: String) -> Result<(), FsError> {
    write_text(&text).map_err(FsError::Io)
}

#[tauri::command]
pub fn fx_clipboard_files() -> Result<Vec<String>, FsError> {
    read_files().map_err(FsError::Io)
}

#[tauri::command]
pub fn fx_clipboard_write_files(paths: Vec<String>, cut: bool) -> Result<(), FsError> {
    write_files(&paths, cut).map_err(FsError::Io)
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn clipboard_roundtrips_unicode_text() {
        let previous = read_text().ok();
        let text = "fial — проверка буфера";
        write_text(text).expect("write clipboard");
        assert_eq!(read_text().expect("read clipboard"), text);
        if let Some(previous) = previous {
            let _ = write_text(&previous);
        }
    }
}
