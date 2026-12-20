#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod cleanup;
mod clipboard;
mod commands;
mod content_search;
mod convert;
mod icons;
mod plugins;
mod shell;
mod sizes;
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

/// Native acrylic backdrop state, toggled by the frontend personalization.
#[derive(Default)]
pub struct AcrylicState(pub std::sync::atomic::AtomicBool);

/// Applies or clears the classic accent acrylic blur on `hwnd` (via the
/// undocumented `SetWindowCompositionAttribute`). `state` is the accent state
/// constant: 0 = off, 4 = `ACCENT_ENABLE_ACRYLICBLURBEHIND`.
#[cfg(target_os = "windows")]
fn set_accent_policy(hwnd: *mut core::ffi::c_void, state: i32) -> bool {
    use std::mem::size_of;
    use windows::Win32::System::LibraryLoader::{GetModuleHandleW, GetProcAddress};
    use windows::core::{s, w};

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
        data: *mut core::ffi::c_void,
        size: usize,
    }
    const WCA_ACCENT_POLICY: i32 = 19;

    unsafe {
        let Ok(user32) = GetModuleHandleW(w!("user32.dll")) else {
            return false;
        };
        let Some(proc) = GetProcAddress(user32, s!("SetWindowCompositionAttribute")) else {
            return false;
        };
        let set_attr: unsafe extern "system" fn(
            *mut core::ffi::c_void,
            *mut WindowCompositionAttributeData,
        ) -> i32 = std::mem::transmute(proc);
        let mut policy = AccentPolicy {
            state,
            flags: if state == 0 { 0 } else { 2 },
            // Low-alpha dark teal (ABGR); the CSS veil adds the personalized tint.
            gradient_color: if state == 0 { 0 } else { 0x40_2d_29_24 },
            animation_id: 0,
        };
        let mut data = WindowCompositionAttributeData {
            attribute: WCA_ACCENT_POLICY,
            data: &mut policy as *mut AccentPolicy as *mut core::ffi::c_void,
            size: size_of::<AccentPolicy>(),
        };
        set_attr(hwnd, &mut data) != 0
    }
}

/// Tauri's undecorated resize helper is a child window covering the window
/// edges with a border-ring region. With the acrylic backdrop it started
/// painting a grey frame once the window moved; make it strictly paint nothing
/// while keeping its hit-testing (native edge resizing) intact.
#[cfg(target_os = "windows")]
fn make_resize_helper_invisible(parent: *mut core::ffi::c_void) {
    use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
    use windows_sys::Win32::Graphics::Gdi::{
        BeginPaint, EndPaint, InvalidateRect, PAINTSTRUCT, UpdateWindow,
    };
    use windows_sys::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        FindWindowExW, GWL_EXSTYLE, GetWindowLongW, SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOMOVE,
        SWP_NOSIZE, SWP_NOZORDER, SetWindowLongW, SetWindowPos, WM_ERASEBKGND, WM_NCPAINT,
        WM_PAINT, WS_EX_TRANSPARENT,
    };

    unsafe extern "system" fn helper_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
        _id: usize,
        _data: usize,
    ) -> LRESULT {
        unsafe {
            match msg {
                WM_ERASEBKGND => 1,
                WM_PAINT => {
                    let mut paint: PAINTSTRUCT = std::mem::zeroed();
                    let _ = BeginPaint(hwnd, &mut paint);
                    let _ = EndPaint(hwnd, &paint);
                    0
                }
                WM_NCPAINT => 0,
                _ => DefSubclassProc(hwnd, msg, wparam, lparam),
            }
        }
    }

    const SUBCLASS_ID: usize = 0x46_58_41; // "FXA"
    unsafe {
        let class: Vec<u16> = "TAURI_DRAG_RESIZE_BORDERS\0".encode_utf16().collect();
        let title: Vec<u16> = "TAURI_DRAG_RESIZE_WINDOW\0".encode_utf16().collect();
        let child = FindWindowExW(parent, std::ptr::null_mut(), class.as_ptr(), title.as_ptr());
        if child.is_null() {
            return;
        }
        // Let siblings (the webview / acrylic surface) paint underneath it.
        let style = GetWindowLongW(child, GWL_EXSTYLE);
        if style & (WS_EX_TRANSPARENT as i32) == 0 {
            SetWindowLongW(child, GWL_EXSTYLE, style | WS_EX_TRANSPARENT as i32);
            SetWindowPos(
                child,
                std::ptr::null_mut(),
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
            );
        }
        SetWindowSubclass(child, Some(helper_proc), SUBCLASS_ID, 0);
        let _ = InvalidateRect(child, std::ptr::null(), 1);
        let _ = UpdateWindow(child);
    }
}

/// Turns the native acrylic backdrop on or off. When on, the window region is
/// clipped to the rounded client area BEFORE enabling the accent blur, so the
/// invisible resize border around the webview never gets an acrylic fill.
#[cfg(target_os = "windows")]
fn apply_window_acrylic(hwnd: *mut core::ffi::c_void, enabled: bool) {
    use windows_sys::Win32::Foundation::{POINT, RECT};
    use windows_sys::Win32::Graphics::Gdi::{ClientToScreen, CreateRoundRectRgn, SetWindowRgn};
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetClientRect, GetWindowRect};

    unsafe {
        if !enabled {
            set_accent_policy(hwnd, 0);
            SetWindowRgn(hwnd, std::ptr::null_mut(), 1);
            return;
        }
        // Drop the old blur surface; the accent has to be rebuilt after the
        // region changes so DWM clips the acrylic to the rounded client area.
        set_accent_policy(hwnd, 0);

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
        if width <= 0 || height <= 0 {
            return;
        }
        let region = CreateRoundRectRgn(dx, dy, dx + width + 1, dy + height + 1, 36, 36);
        if region.is_null() {
            return;
        }
        SetWindowRgn(hwnd, region, 1);
        make_resize_helper_invisible(hwnd);
        set_accent_policy(hwnd, 4);
    }
}

#[tauri::command]
fn fx_set_acrylic(app: tauri::AppHandle, enabled: bool) {
    #[cfg(target_os = "windows")]
    {
        use std::sync::atomic::Ordering;
        use tauri::Manager;
        app.state::<AcrylicState>()
            .0
            .store(enabled, Ordering::SeqCst);
        if let Some(window) = app.get_webview_window("main")
            && let Ok(hwnd) = window.hwnd()
        {
            apply_window_acrylic(hwnd.0, enabled);
        }
    }
    #[cfg(not(target_os = "windows"))]
    let _ = (app, enabled);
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
        .manage(AcrylicState::default())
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
            if window.label() == "main" {
                if matches!(event, tauri::WindowEvent::Destroyed) {
                    tauri::Manager::app_handle(window).exit(0);
                }
                #[cfg(target_os = "windows")]
                {
                    use std::sync::atomic::Ordering;
                    use tauri::Manager;
                    if matches!(
                        event,
                        tauri::WindowEvent::Resized(_) | tauri::WindowEvent::Moved(_)
                    ) && tauri::Manager::app_handle(window)
                        .state::<AcrylicState>()
                        .0
                        .load(Ordering::SeqCst)
                        && let Ok(hwnd) = window.hwnd()
                    {
                        apply_window_acrylic(hwnd.0, true);
                    }
                }
            }
        })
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
            sizes::fx_dir_sizes,
            content_search::fx_search_content,
            content_search::fx_filter_files,
            cleanup::fx_cleanup_scan,
            cleanup::fx_cleanup_run,
            cleanup::fx_cleanup_cancel,
            fx_set_acrylic,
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
                        make_resize_helper_invisible(hwnd.0);
                    }
                }
                #[cfg(not(target_os = "windows"))]
                let _ = &main;
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("failed to run fial-explorer");
}
