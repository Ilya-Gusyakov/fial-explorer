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

/// Matte frosted window: acrylic blur behind the window (so the desktop shows
/// through as a soft matte surface under the translucent CSS tint) clipped to
/// the same 18px rounded corners as the CSS app shell.
#[cfg(target_os = "windows")]
fn apply_matte_backdrop(hwnd: *mut std::ffi::c_void, width: u32, height: u32) {
    use std::ffi::c_void;
    use std::mem::size_of;
    use windows::Win32::Foundation::HWND;
    use windows::Win32::Graphics::Gdi::{CreateRoundRectRgn, SetWindowRgn};
    use windows::Win32::System::LibraryLoader::{GetModuleHandleW, GetProcAddress};
    use windows::core::{s, w};

    let raw = HWND(hwnd);
    // Window region matching the CSS `.app` radius (18px): the blur and the
    // window surface share the same rounded silhouette.
    unsafe {
        let region = CreateRoundRectRgn(0, 0, width as i32 + 1, height as i32 + 1, 36, 36);
        if !region.is_invalid() {
            let _ = SetWindowRgn(raw, Some(region), true);
        }
    }

    // Windows 11 22H2+: the DWM system backdrop (acrylic) is painted behind
    // the client area, so the invisible resize border stays transparent.
    // Older builds fall back to the classic accent blur (which also tints
    // the border, so there the frame stays visible).
    let backdrop: i32 = 3; // DWMSBT_TRANSIENTWINDOW (acrylic)
    let result = unsafe {
        windows_sys::Win32::Graphics::Dwm::DwmSetWindowAttribute(
            hwnd,
            windows_sys::Win32::Graphics::Dwm::DWMWA_SYSTEMBACKDROP_TYPE as u32,
            &backdrop as *const i32 as *const std::ffi::c_void,
            size_of::<i32>() as u32,
        )
    };
    if result >= 0 {
        return;
    }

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
        data: *mut c_void,
        size: usize,
    }
    const WCA_ACCENT_POLICY: i32 = 19;
    const ACCENT_ENABLE_ACRYLICBLURBEHIND: i32 = 4;

    unsafe {
        let Ok(user32) = GetModuleHandleW(w!("user32.dll")) else {
            return;
        };
        let Some(proc) = GetProcAddress(user32, s!("SetWindowCompositionAttribute")) else {
            return;
        };
        let set_attr: unsafe extern "system" fn(HWND, *mut WindowCompositionAttributeData) -> i32 =
            std::mem::transmute(proc);
        let mut policy = AccentPolicy {
            state: ACCENT_ENABLE_ACRYLICBLURBEHIND,
            flags: 2,
            // Low-alpha dark teal tint (ABGR): the CSS layer supplies the rest.
            gradient_color: 0x30_2d_29_24,
            animation_id: 0,
        };
        let mut data = WindowCompositionAttributeData {
            attribute: WCA_ACCENT_POLICY,
            data: &mut policy as *mut AccentPolicy as *mut c_void,
            size: size_of::<AccentPolicy>(),
        };
        set_attr(raw, &mut data);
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
                    if let (Ok(hwnd), Ok(size)) = (main.hwnd(), main.outer_size()) {
                        apply_matte_backdrop(hwnd.0, size.width, size.height);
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
                && matches!(event, tauri::WindowEvent::Resized(_))
                && let (Ok(hwnd), Ok(size)) = (window.hwnd(), window.outer_size())
            {
                apply_matte_backdrop(hwnd.0, size.width, size.height);
            }
            #[cfg(not(target_os = "windows"))]
            let _ = (window, event);
        })
        .run(tauri::generate_context!())
        .expect("failed to run fial-explorer");
}
