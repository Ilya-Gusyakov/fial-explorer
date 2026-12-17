#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod icons;
mod plugins;
mod sysmetrics;

use commands::{CancelRegistry, MetaState};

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
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("failed to run fial-explorer");
}
