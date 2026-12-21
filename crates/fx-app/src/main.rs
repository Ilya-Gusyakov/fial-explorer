#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod cleanup;
mod clipboard;
mod commands;
mod content_search;
mod convert;
mod drag_out;
mod file_dialog;
mod icons;
mod plugins;
mod shell;
mod sizes;
mod sysmetrics;
mod we_library;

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

fn main() {
    let startup_args = shell::StartupArgs::from_args(std::env::args_os().skip(1));
    // `--new-window` asks for a separate explorer window (two folders side by
    // side), so this launch skips the single-instance handoff entirely.
    let separate_window = shell::wants_new_window(std::env::args_os().skip(1));
    let mut builder = tauri::Builder::default()
        .manage(startup_args)
        .manage(CancelRegistry::default())
        .manage(commands::FuzzyIndexCache::default())
        .manage(MetaState::default())
        .manage(icons::IconCache::default())
        .manage(sizes::DirSizeCache::default())
        .manage(cleanup::CleanupCancel::default())
        .manage(sysmetrics::SysMetricsState::default());
    if !separate_window {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            // A second normal launch just focuses the running explorer window
            // and hands its paths over (Explorer verb, command line); the new
            // process exits inside the plugin.
            if let Some(window) = tauri::Manager::get_webview_window(app, "main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
            let targets =
                shell::targets_for_args(argv.into_iter().skip(1).map(std::ffi::OsString::from));
            if !targets.is_empty() {
                let _ = tauri::Emitter::emit(app, shell::OPEN_TARGETS_EVENT, &targets);
            }
        }));
    }
    builder
        .plugin(tauri_plugin_opener::init())
        // The hidden plugin-sandbox webview counts as an open window, so Tauri
        // would keep the process alive after the explorer window is closed.
        // Exit explicitly once the main window is gone; the frontend flushes a
        // pending debounced config save in `onCloseRequested` beforehand.
        .on_window_event(|window, event| {
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                tauri::Manager::app_handle(window).exit(0);
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::fx_list_dir,
            commands::fx_list_drives,
            commands::fx_home_dir,
            commands::fx_user_dirs,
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
            convert::fx_convert_targets,
            convert::fx_convert,
            shell::fx_startup_args,
            shell::fx_open_new_window,
            shell::fx_context_menu,
            shell::fx_properties,
            shell::fx_reveal_path,
            shell::fx_explorer_status,
            shell::fx_explorer_integrate,
            shell::fx_explorer_remove,
            clipboard::fx_clipboard_read,
            clipboard::fx_clipboard_write,
            clipboard::fx_clipboard_files,
            clipboard::fx_clipboard_write_files,
            sizes::fx_dir_sizes,
            content_search::fx_search_content,
            content_search::fx_filter_files,
            cleanup::fx_cleanup_scan,
            cleanup::fx_cleanup_run,
            cleanup::fx_cleanup_cancel,
            drag_out::fx_start_drag,
            file_dialog::fx_pick_image,
            we_library::fx_we_library,
            we_library::fx_we_scene_frame,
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
                }
                #[cfg(not(target_os = "windows"))]
                let _ = &main;
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("failed to run fial-explorer");
}
