#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod icons;
mod plugins;
mod sysmetrics;

use commands::{CancelRegistry, MetaState};

/// Windows 11 draws the frame of a frameless window as a square: a 1px accent
/// border plus a rectangular drop shadow around the full window rect, which
/// makes the rounded CSS corners of the glass look square. Ask DWM to round
/// the frame itself and drop its border; the shadow is disabled as well so
/// nothing square is painted outside the rounded glass.
#[cfg(target_os = "windows")]
fn round_window_frame(window: &tauri::WebviewWindow) {
    use windows_sys::Win32::Graphics::Dwm::{
        DWMWA_BORDER_COLOR, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND, DwmSetWindowAttribute,
    };

    let _ = window.set_shadow(false);
    let Ok(hwnd) = window.hwnd() else {
        return;
    };
    let hwnd = hwnd.0;
    let corner: i32 = DWMWCP_ROUND;
    let border: u32 = 0xFFFF_FFFE; // DWMWA_COLOR_NONE
    // SAFETY: both attributes are 4-byte values whose pointers outlive the call.
    unsafe {
        DwmSetWindowAttribute(
            hwnd,
            DWMWA_WINDOW_CORNER_PREFERENCE as u32,
            &corner as *const i32 as *const core::ffi::c_void,
            std::mem::size_of::<i32>() as u32,
        );
        DwmSetWindowAttribute(
            hwnd,
            DWMWA_BORDER_COLOR as u32,
            &border as *const u32 as *const core::ffi::c_void,
            std::mem::size_of::<u32>() as u32,
        );
    }
}

fn main() {
    tauri::Builder::default()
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
            .build()?;
            if let Some(main) = tauri::Manager::get_webview_window(app, "main") {
                #[cfg(target_os = "windows")]
                round_window_frame(&main);
                #[cfg(not(target_os = "windows"))]
                let _ = &main;
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("failed to run fial-explorer");
}
