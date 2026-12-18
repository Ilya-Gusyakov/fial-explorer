#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod clipboard;
mod commands;
mod docx;
mod icons;
mod plugins;
mod shell;
mod sysmetrics;

use commands::{CancelRegistry, MetaState};

/// Windows 11 draws the frame of a frameless window as a square: a 1px accent
/// border plus a rectangular drop shadow around the full window rect. Disable
/// the shadow and the border, and keep DWM corner rounding off: the rounded
/// silhouette comes from the CSS `.app` corner (18px), while DWM's own
/// rounding is smaller (8px) — the sliver between the two arcs showed the
/// white default window background as a corner artifact.
#[cfg(target_os = "windows")]
fn round_window_frame(window: &tauri::WebviewWindow) {
    use windows_sys::Win32::Graphics::Dwm::{DWMWA_BORDER_COLOR, DwmSetWindowAttribute};

    let _ = window.set_shadow(false);
    let Ok(hwnd) = window.hwnd() else {
        return;
    };
    let hwnd = hwnd.0;
    let border: u32 = 0xFFFF_FFFE; // DWMWA_COLOR_NONE
    // SAFETY: the attribute is a 4-byte value whose pointer outlives the call.
    unsafe {
        DwmSetWindowAttribute(
            hwnd,
            DWMWA_BORDER_COLOR as u32,
            &border as *const u32 as *const core::ffi::c_void,
            std::mem::size_of::<u32>() as u32,
        );
    }
}

/// WebView2's built-in context menu ("Назад", "Обновить", "Сохранить как"…)
/// has no place in a file manager: every right-click is answered by the app's
/// own menu, so the browser menu is switched off at the WebView2 level.
#[cfg(target_os = "windows")]
fn disable_webview_context_menu(window: &tauri::WebviewWindow) {
    let _ = window.with_webview(|webview| unsafe {
        let controller = webview.controller();
        if let Ok(core) = controller.CoreWebView2()
            && let Ok(settings) = core.Settings()
        {
            let _ = settings.SetAreDefaultContextMenusEnabled(false);
        }
    });
}

/// Acrylic behind the window via the classic accent blur, clipped to a
/// rounded (18px) window region so the blur never paints the square window
/// corners or the invisible resize border around the webview. Edge resizing
/// is handled in the UI (`ResizeHandles`, startResizeDragging).
#[cfg(target_os = "windows")]
fn apply_acrylic_backdrop(hwnd: *mut std::ffi::c_void) {
    use std::mem::size_of;
    use windows_sys::Win32::Foundation::{POINT, RECT};
    use windows_sys::Win32::Graphics::Gdi::{ClientToScreen, CreateRoundRectRgn, SetWindowRgn};
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetClientRect, GetWindowRect};

    #[repr(C)]
    struct AccentPolicy {
        state: i32,
        flags: i32,
        gradient_color: u32,
        animation_id: i32,
    }
    #[repr(C)]
    struct WindowCompositionAttributeData {
        attribute: i32,
        data: *mut std::ffi::c_void,
        size: usize,
    }
    const WCA_ACCENT_POLICY: i32 = 19;
    const ACCENT_ENABLE_ACRYLICBLURBEHIND: i32 = 4;

    let set_accent = |state: i32| -> i32 {
        unsafe {
            let Ok(user32) = windows::Win32::System::LibraryLoader::GetModuleHandleW(
                windows::core::w!("user32.dll"),
            ) else {
                return -1;
            };
            let Some(proc) = windows::Win32::System::LibraryLoader::GetProcAddress(
                user32,
                windows::core::s!("SetWindowCompositionAttribute"),
            ) else {
                return -1;
            };
            let set_attr: unsafe extern "system" fn(
                *mut std::ffi::c_void,
                *mut WindowCompositionAttributeData,
            ) -> i32 = std::mem::transmute(proc);
            let mut policy = AccentPolicy {
                state,
                flags: if state == 0 { 0 } else { 2 },
                gradient_color: if state == 0 { 0 } else { 0x30_2d_29_24 },
                animation_id: 0,
            };
            let mut data = WindowCompositionAttributeData {
                attribute: WCA_ACCENT_POLICY,
                data: &mut policy as *mut AccentPolicy as *mut std::ffi::c_void,
                size: size_of::<AccentPolicy>(),
            };
            set_attr(hwnd, &mut data)
        }
    };

    // Drop any previous blur surface, clip the window to the rounded client
    // area, then enable the acrylic again so DWM rebuilds the blur with the
    // current region.
    set_accent(0);

    unsafe {
        let mut window_rect: RECT = std::mem::zeroed();
        let mut client_rect: RECT = std::mem::zeroed();
        let mut origin = POINT { x: 0, y: 0 };
        if GetWindowRect(hwnd, &mut window_rect) == 0
            || GetClientRect(hwnd, &mut client_rect) == 0
            || ClientToScreen(hwnd, &mut origin) == 0
        {
            return;
        }
        let dx = origin.x - window_rect.left;
        let dy = origin.y - window_rect.top;
        let width = client_rect.right - client_rect.left;
        let height = client_rect.bottom - client_rect.top;
        let region = CreateRoundRectRgn(dx, dy, dx + width + 1, dy + height + 1, 36, 36);
        if region.is_null() {
            return;
        }
        SetWindowRgn(hwnd, region, 1);
    };

    set_accent(ACCENT_ENABLE_ACRYLICBLURBEHIND);

    // Tauri's undecorated-resize helper is a child window covering the window
    // with a border-ring region. Once the window is moved it starts painting
    // a grey frame over the app edges (the "rust window" behind); our own
    // ResizeHandles already resize the window, so the helper is hidden.
    unsafe {
        use windows_sys::Win32::UI::WindowsAndMessaging::{FindWindowExW, SW_HIDE, ShowWindow};
        let class: Vec<u16> = "TAURI_DRAG_RESIZE_BORDERS"
            .encode_utf16()
            .chain(std::iter::once(0))
            .collect();
        let title: Vec<u16> = "TAURI_DRAG_RESIZE_WINDOW"
            .encode_utf16()
            .chain(std::iter::once(0))
            .collect();
        let child = FindWindowExW(hwnd, std::ptr::null_mut(), class.as_ptr(), title.as_ptr());
        if !child.is_null() {
            let _ = ShowWindow(child, SW_HIDE);
        }
    }
}

fn main() {
    let startup_args = shell::StartupArgs::from_args(std::env::args_os().skip(1));
    tauri::Builder::default()
        .manage(startup_args)
        .manage(CancelRegistry::default())
        .manage(commands::FuzzyIndexCache::default())
        .manage(MetaState::default())
        .manage(icons::IconCache::default())
        .manage(sysmetrics::SysMetricsState::default())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            commands::fx_list_dir,
            commands::fx_list_drives,
            commands::fx_home_dir,
            commands::fx_rename,
            commands::fx_create_dir,
            commands::fx_delete,
            commands::fx_copy,
            commands::fx_move,
            commands::fx_cancel_op,
            commands::fx_search,
            commands::fx_fuzzy_search,
            commands::fx_read_preview,
            commands::fx_open_path,
            commands::fx_load_config,
            commands::fx_save_config,
            commands::fx_hotkeys_path,
            commands::fx_load_hotkeys,
            commands::fx_save_hotkeys,
            commands::fx_meta_get,
            commands::fx_meta_set_note,
            commands::fx_meta_set_color,
            commands::fx_meta_add_tag,
            commands::fx_meta_remove_tag,
            commands::fx_meta_get_many,
            commands::fx_meta_search,
            commands::fx_plugins_rescan,
            commands::fx_plugins_accept,
            commands::fx_plugins_revoke,
            commands::fx_plugin_api,
            commands::fx_file_icons,
            commands::fx_sys_metrics,
            shell::fx_startup_args,
            shell::fx_context_menu,
            shell::fx_properties,
            shell::fx_reveal_path,
            shell::fx_explorer_status,
            shell::fx_explorer_integrate,
            shell::fx_explorer_remove,
            clipboard::fx_clipboard_read,
            clipboard::fx_clipboard_write,
        ])
        .setup(|app| {
            // One hidden sandbox webview runs the accepted plugin code; the
            // host drives it with fx://plugin-load and fx://plugin-run events.
            // It has no menu and never becomes visible.
            tauri::WebviewWindowBuilder::new(
                app,
                plugins::SANDBOX_WINDOW_LABEL,
                tauri::WebviewUrl::App("plugin-sandbox.html".into()),
            )
            .title("fial-explorer plugin sandbox")
            .visible(false)
            .skip_taskbar(true)
            .additional_browser_args(commands::BROWSER_ARGS)
            .build()?;
            if let Some(main) = tauri::Manager::get_webview_window(app, "main") {
                #[cfg(target_os = "windows")]
                {
                    round_window_frame(&main);
                    disable_webview_context_menu(&main);
                    if let Ok(hwnd) = main.hwnd() {
                        apply_acrylic_backdrop(hwnd.0);
                    }
                }
                #[cfg(not(target_os = "windows"))]
                let _ = &main;
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            #[cfg(target_os = "windows")]
            if window.label() == "main"
                && matches!(
                    event,
                    tauri::WindowEvent::Resized(_) | tauri::WindowEvent::Moved(_)
                )
                && let Ok(hwnd) = window.hwnd()
            {
                apply_acrylic_backdrop(hwnd.0);
            }
            #[cfg(not(target_os = "windows"))]
            let _ = (window, event);
        })
        .run(tauri::generate_context!())
        .expect("failed to run fial-explorer");
}
