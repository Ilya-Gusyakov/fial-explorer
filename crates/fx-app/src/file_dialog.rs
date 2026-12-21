//! Native open-file dialog for the home wallpaper picker.

use fx_core::FsError;

#[cfg(windows)]
fn pick_image_blocking(owner: windows::Win32::Foundation::HWND) -> Option<String> {
    use windows::Win32::UI::Controls::Dialogs::{
        GetOpenFileNameW, OFN_EXPLORER, OFN_FILEMUSTEXIST, OFN_NOCHANGEDIR, OFN_PATHMUSTEXIST,
        OPENFILENAMEW,
    };
    use windows::core::{PCWSTR, PWSTR};

    // Double-null-terminated wide filter pairs: label\0pattern\0...\0\0.
    let filter: Vec<u16> = "Изображения (*.png;*.jpg;*.jpeg;*.webp;*.gif;*.bmp)\0*.png;*.jpg;*.jpeg;*.webp;*.gif;*.bmp\0Все файлы (*.*)\0*.*\0"
        .encode_utf16()
        .collect();
    let title: Vec<u16> = "Изображение для обоев\0".encode_utf16().collect();
    let mut buffer = vec![0u16; 1024];
    let mut ofn = OPENFILENAMEW {
        lStructSize: std::mem::size_of::<OPENFILENAMEW>() as u32,
        hwndOwner: owner,
        lpstrFilter: PCWSTR(filter.as_ptr()),
        nFilterIndex: 1,
        lpstrFile: PWSTR(buffer.as_mut_ptr()),
        nMaxFile: buffer.len() as u32,
        lpstrTitle: PCWSTR(title.as_ptr()),
        Flags: OFN_EXPLORER | OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR,
        ..Default::default()
    };
    // The main thread already has COM initialized by the window; ignore a
    // mode mismatch if it came up differently.
    let ok = unsafe {
        let _ = windows::Win32::System::Com::CoInitializeEx(
            None,
            windows::Win32::System::Com::COINIT_APARTMENTTHREADED,
        );
        GetOpenFileNameW(&mut ofn)
    };
    if !ok.as_bool() {
        return None;
    }
    let len = buffer
        .iter()
        .position(|&code| code == 0)
        .unwrap_or(buffer.len());
    Some(String::from_utf16_lossy(&buffer[..len]))
}

/// Opens the system image picker owned by the main window. Resolves to the
/// chosen path, or `None` when the user cancelled.
#[tauri::command]
pub async fn fx_pick_image(app: tauri::AppHandle) -> Result<Option<String>, FsError> {
    #[cfg(windows)]
    {
        use tauri::Manager;

        let owner = app
            .get_webview_window("main")
            .and_then(|window| window.hwnd().ok())
            .map_or(0, |hwnd| hwnd.0 as isize);
        let (tx, rx) = std::sync::mpsc::channel();
        app.run_on_main_thread(move || {
            let owner = windows::Win32::Foundation::HWND(owner as *mut std::ffi::c_void);
            let result = pick_image_blocking(owner);
            let _ = tx.send(result);
        })
        .map_err(|err| FsError::Io(err.to_string()))?;
        tauri::async_runtime::spawn_blocking(move || rx.recv().ok().flatten())
            .await
            .map_err(|err| FsError::Io(err.to_string()))
    }
    #[cfg(not(windows))]
    {
        let _ = app;
        Ok(None)
    }
}
