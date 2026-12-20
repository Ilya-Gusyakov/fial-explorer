//! Windows shell integration: the native context menu (`IContextMenu`) for a
//! path, "Открыть в Fial Explorer" verbs in Explorer's own context menu, and
//! the path passed on the command line when launched from Explorer.

use std::ffi::OsString;
use std::path::Path;
use std::sync::Mutex;

use serde::Serialize;

use fx_core::FsError;

/// Flag that makes a launch start a separate explorer window even when an
/// instance is already running.
pub const NEW_WINDOW_FLAG: &str = "--new-window";

/// Whether command-line arguments ask for a separate window.
pub fn wants_new_window<I: IntoIterator<Item = OsString>>(args: I) -> bool {
    args.into_iter().any(|arg| {
        arg.to_string_lossy()
            .trim()
            .eq_ignore_ascii_case(NEW_WINDOW_FLAG)
    })
}

/// Arguments for a separate explorer window opened on `folder` (if any).
pub fn new_window_args(folder: Option<&str>) -> Vec<String> {
    let mut args = vec![NEW_WINDOW_FLAG.to_owned()];
    if let Some(folder) = folder.map(str::trim).filter(|path| !path.is_empty()) {
        args.push(folder.to_owned());
    }
    args
}

/// Arguments the process was started with (argv[0] already stripped).
/// Blank entries and flags (`--new-window`, …) are dropped: only paths stay.
#[derive(Debug, Default)]
pub struct StartupArgs(pub Vec<String>);

impl StartupArgs {
    pub fn from_args<I: IntoIterator<Item = OsString>>(args: I) -> Self {
        StartupArgs(
            args.into_iter()
                .map(|arg| arg.to_string_lossy().into_owned())
                .filter(|arg| {
                    let trimmed = arg.trim();
                    !trimmed.is_empty() && !trimmed.starts_with('-')
                })
                .collect(),
        )
    }
}

/// Event sent to the running window when a second launch passes paths: the
/// new process connects to the first one and exits, while the paths arrive
/// here as `StartupTarget`s to open as tabs.
pub const OPEN_TARGETS_EVENT: &str = "fx://open-targets";

/// Resolves command-line arguments (argv[0] already stripped) into startup
/// targets; shared by the first launch and second-instance handoff.
pub fn targets_for_args<I: IntoIterator<Item = OsString>>(args: I) -> Vec<StartupTarget> {
    StartupArgs::from_args(args)
        .0
        .iter()
        .map(|arg| resolve_target(arg))
        .collect()
}

/// Where a command-line argument should open: the folder to list and, when
/// the argument is a file, the entry to select in it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StartupTarget {
    pub dir: String,
    pub select: Option<String>,
}

/// Directory argument without trailing separators (drive roots keep theirs).
fn normalize_dir(path: &str) -> String {
    let trimmed = path.trim().trim_end_matches(['\\', '/']);
    if trimmed.len() == 2 && trimmed.ends_with(':') {
        format!("{trimmed}\\")
    } else {
        trimmed.to_owned()
    }
}

/// Resolves one command-line argument into a startup target.
pub fn resolve_target(arg: &str) -> StartupTarget {
    let trimmed = arg.trim();
    let path = Path::new(trimmed);
    let is_dir = std::fs::metadata(path).map(|m| m.is_dir()).unwrap_or(false);
    if is_dir {
        return StartupTarget {
            dir: normalize_dir(trimmed),
            select: None,
        };
    }
    match path.parent() {
        Some(parent) if !parent.as_os_str().is_empty() => StartupTarget {
            dir: normalize_dir(&parent.to_string_lossy()),
            select: Some(trimmed.to_owned()),
        },
        _ => StartupTarget {
            dir: normalize_dir(trimmed),
            select: None,
        },
    }
}

// ---------------------------------------------------------------------------
// Explorer context-menu integration (pure parts + registry wrappers)
// ---------------------------------------------------------------------------

/// Registry key name under each `...\shell` branch.
pub const VERB_KEY_NAME: &str = "FialExplorer";
/// Menu label shown in Explorer.
pub const VERB_LABEL: &str = "Открыть в Fial Explorer";

/// The three `HKCU` subkeys that carry the verb: folders, folder background
/// and drive roots.
pub fn verb_subkeys(base: &str) -> [String; 3] {
    [
        format!(r"{base}\Directory\shell\{VERB_KEY_NAME}"),
        format!(r"{base}\Directory\Background\shell\{VERB_KEY_NAME}"),
        format!(r"{base}\Drive\shell\{VERB_KEY_NAME}"),
    ]
}

/// Command line stored under `...\command`: `"exe" "%V"` (`%V` is the folder,
/// the current folder or the drive root depending on the verb's location).
pub fn verb_command(exe: &Path) -> String {
    format!("\"{}\" \"%V\"", exe.display())
}

/// `Icon` value: the executable itself, first icon.
pub fn verb_icon(exe: &Path) -> String {
    format!("\"{}\",0", exe.display())
}

/// Whether a stored `command` value launches `exe` (quotes, case and trailing
/// spaces are ignored).
pub fn exe_matches(stored: &str, exe: &Path) -> bool {
    let trimmed = stored.trim();
    let executable = if let Some(rest) = trimmed.strip_prefix('"') {
        rest.split('"').next().unwrap_or("")
    } else {
        trimmed.split_whitespace().next().unwrap_or("")
    };
    let stored_path = Path::new(executable.trim());
    let wanted = exe.to_string_lossy();
    stored_path
        .to_string_lossy()
        .trim()
        .eq_ignore_ascii_case(wanted.trim())
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IntegrationStatus {
    /// True when all three verbs point at the current executable.
    pub installed: bool,
    /// The executable path the verbs point at (the first found), if any.
    pub exe: Option<String>,
}

#[cfg(windows)]
mod registry {
    use windows_sys::Win32::Foundation::ERROR_FILE_NOT_FOUND;
    use windows_sys::Win32::System::Registry::{
        HKEY, HKEY_CURRENT_USER, KEY_WRITE, REG_OPTION_NON_VOLATILE, REG_SZ, RRF_RT_REG_SZ,
        RegCloseKey, RegCreateKeyExW, RegDeleteTreeW, RegGetValueW, RegSetValueExW,
    };
    use windows_sys::Win32::UI::Shell::{SHCNE_ASSOCCHANGED, SHCNF_IDLIST, SHChangeNotify};

    use super::exe_matches;
    use super::{IntegrationStatus, VERB_LABEL, verb_command, verb_icon, verb_subkeys};
    use std::path::Path;

    fn wide(text: &str) -> Vec<u16> {
        text.encode_utf16().chain(std::iter::once(0)).collect()
    }

    fn set_string(key: HKEY, name: Option<&str>, value: &str) -> Result<(), String> {
        let name_wide = name.map(wide);
        let value_wide: Vec<u16> = value.encode_utf16().chain(std::iter::once(0)).collect();
        let bytes: Vec<u8> = value_wide
            .iter()
            .flat_map(|unit| unit.to_le_bytes())
            .collect();
        let status = unsafe {
            RegSetValueExW(
                key,
                name_wide.as_ref().map_or(std::ptr::null(), |n| n.as_ptr()),
                0,
                REG_SZ,
                bytes.as_ptr(),
                bytes.len() as u32,
            )
        };
        if status == 0 {
            Ok(())
        } else {
            Err(format!("RegSetValueExW failed: {status}"))
        }
    }

    fn create_key(path: &str) -> Result<HKEY, String> {
        let path_wide = wide(path);
        let mut key: HKEY = std::ptr::null_mut();
        let status = unsafe {
            RegCreateKeyExW(
                HKEY_CURRENT_USER,
                path_wide.as_ptr(),
                0,
                std::ptr::null(),
                REG_OPTION_NON_VOLATILE,
                KEY_WRITE,
                std::ptr::null(),
                &mut key,
                std::ptr::null_mut(),
            )
        };
        if status == 0 {
            Ok(key)
        } else {
            Err(format!("RegCreateKeyExW({path}) failed: {status}"))
        }
    }

    fn read_string(path: &str, name: Option<&str>) -> Option<String> {
        let path_wide = wide(path);
        let name_wide = name.map(wide);
        let mut size = 0u32;
        let probe = unsafe {
            RegGetValueW(
                HKEY_CURRENT_USER,
                path_wide.as_ptr(),
                name_wide.as_ref().map_or(std::ptr::null(), |n| n.as_ptr()),
                RRF_RT_REG_SZ,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                &mut size,
            )
        };
        if probe != 0 || size == 0 {
            return None;
        }
        let mut bytes = vec![0u8; size as usize];
        let read = unsafe {
            RegGetValueW(
                HKEY_CURRENT_USER,
                path_wide.as_ptr(),
                name_wide.as_ref().map_or(std::ptr::null(), |n| n.as_ptr()),
                RRF_RT_REG_SZ,
                std::ptr::null_mut(),
                bytes.as_mut_ptr().cast(),
                &mut size,
            )
        };
        if read != 0 {
            return None;
        }
        let units: Vec<u16> = bytes
            .as_chunks::<2>()
            .0
            .iter()
            .map(|pair| u16::from_le_bytes(*pair))
            .collect();
        let end = units
            .iter()
            .position(|&unit| unit == 0)
            .unwrap_or(units.len());
        Some(String::from_utf16_lossy(&units[..end]))
    }

    fn notify_shell() {
        unsafe {
            SHChangeNotify(
                SHCNE_ASSOCCHANGED as i32,
                SHCNF_IDLIST,
                std::ptr::null(),
                std::ptr::null(),
            );
        }
    }

    /// Writes the three verbs under `base` (in production `Software\Classes`).
    pub fn install_under(base: &str, exe: &Path) -> Result<(), String> {
        let command = verb_command(exe);
        let icon = verb_icon(exe);
        for subkey in verb_subkeys(base) {
            let key = create_key(&subkey)?;
            let result = (|| {
                set_string(key, None, VERB_LABEL)?;
                set_string(key, Some("Icon"), &icon)?;
                Ok::<(), String>(())
            })();
            unsafe {
                RegCloseKey(key);
            }
            result?;

            let command_key = create_key(&format!(r"{subkey}\command"))?;
            let command_result = set_string(command_key, None, &command);
            unsafe {
                RegCloseKey(command_key);
            }
            command_result?;
        }
        notify_shell();
        Ok(())
    }

    /// Removes the three verbs under `base`; absent keys are not an error.
    pub fn uninstall_under(base: &str) -> Result<(), String> {
        for subkey in verb_subkeys(base) {
            let subkey_wide = wide(&subkey);
            let status = unsafe { RegDeleteTreeW(HKEY_CURRENT_USER, subkey_wide.as_ptr()) };
            if status != 0 && status != ERROR_FILE_NOT_FOUND {
                return Err(format!("RegDeleteTreeW({subkey}) failed: {status}"));
            }
        }
        notify_shell();
        Ok(())
    }

    /// Whether all three verbs exist and point at `exe`.
    pub fn status_under(base: &str, exe: &Path) -> IntegrationStatus {
        let mut first_exe: Option<String> = None;
        let mut all_match = true;
        for subkey in verb_subkeys(base) {
            let stored = read_string(&format!(r"{subkey}\command"), None);
            match stored {
                Some(command) => {
                    if first_exe.is_none() {
                        let trimmed = command.trim().trim_start_matches('"');
                        let executable = trimmed.split('"').next().unwrap_or(trimmed);
                        first_exe = Some(executable.to_owned());
                    }
                    if !exe_matches(&command, exe) {
                        all_match = false;
                    }
                }
                None => {
                    all_match = false;
                }
            }
        }
        IntegrationStatus {
            installed: all_match,
            exe: first_exe,
        }
    }

    /// `Software\Classes` is where per-user file-association verbs live.
    pub const CLASSES_BASE: &str = r"Software\Classes";

    pub fn install(exe: &Path) -> Result<(), String> {
        install_under(CLASSES_BASE, exe)
    }

    pub fn uninstall() -> Result<(), String> {
        uninstall_under(CLASSES_BASE)
    }

    pub fn status(exe: &Path) -> IntegrationStatus {
        status_under(CLASSES_BASE, exe)
    }
}

#[cfg(not(windows))]
mod registry {
    use super::IntegrationStatus;
    use std::path::Path;

    pub fn install(_exe: &Path) -> Result<(), String> {
        Err("explorer integration is only implemented on Windows".to_owned())
    }
    pub fn uninstall() -> Result<(), String> {
        Err("explorer integration is only implemented on Windows".to_owned())
    }
    pub fn status(_exe: &Path) -> IntegrationStatus {
        IntegrationStatus {
            installed: false,
            exe: None,
        }
    }
}

/// Current executable path, used for the verbs and their icon.
pub fn current_exe() -> Result<std::path::PathBuf, String> {
    std::env::current_exe().map_err(|err| err.to_string())
}

pub fn integration_status() -> IntegrationStatus {
    match current_exe() {
        Ok(exe) => registry::status(&exe),
        Err(_) => IntegrationStatus {
            installed: false,
            exe: None,
        },
    }
}

pub fn integrate() -> Result<(), String> {
    let exe = current_exe()?;
    registry::install(&exe)
}

pub fn remove_integration() -> Result<(), String> {
    registry::uninstall()
}

// ---------------------------------------------------------------------------
// Native shell context menu
// ---------------------------------------------------------------------------

/// Shows the Windows shell context menu for `paths` at the cursor (several
/// paths get a multi-selection shell menu); with `background` it shows the
/// folder's empty-area menu instead of the item menu. The menu runs on its own
/// STA thread so the webview stays responsive; when it closes the frontend
/// gets `fx://context-menu-done` to refresh the listing.
pub fn show_context_menu(
    app: tauri::AppHandle,
    paths: Vec<String>,
    background: bool,
) -> Result<(), FsError> {
    use tauri::Emitter;

    std::thread::spawn(move || {
        if let Err(err) = menu::show(&paths, background) {
            eprintln!("fx-context-menu: {err}");
            let _ = app.emit("fx://context-menu-error", err);
        }
        let _ = app.emit("fx://context-menu-done", ());
    });
    Ok(())
}

#[cfg(windows)]
mod menu {
    use std::cell::RefCell;
    use std::ffi::c_void;
    use std::mem::{size_of, zeroed};
    use std::ptr::null_mut;

    use windows::Win32::Foundation::{HANDLE, HINSTANCE, HWND, LPARAM, LRESULT, WPARAM};
    use windows::Win32::System::Com::{
        COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE, CoInitializeEx, CoTaskMemFree,
        CoUninitialize, IDataObject,
    };
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::UI::Shell::Common::ITEMIDLIST;
    use windows::Win32::UI::Shell::{
        CMF_EXPLORE, CMF_NORMAL, CMINVOKECOMMANDINFO, GCS_VERBA, IContextMenu, IContextMenu2,
        IContextMenu3, IShellFolder, SHBindToParent, SHMultiFileProperties, SHOP_FILEPATH,
        SHObjectProperties, SHParseDisplayName,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        CreatePopupMenu, CreateWindowExW, DefWindowProcW, DestroyMenu, DestroyWindow, GetCursorPos,
        GetMenuItemCount, PostMessageW, RegisterClassExW, SW_SHOWNORMAL, SetForegroundWindow,
        TPM_RETURNCMD, TPM_RIGHTBUTTON, TrackPopupMenuEx, WINDOW_EX_STYLE, WM_DRAWITEM,
        WM_INITMENUPOPUP, WM_MEASUREITEM, WM_MENUCHAR, WM_NULL, WNDCLASSEXW, WS_POPUP, WS_VISIBLE,
    };
    use windows::core::{Interface, PCSTR, PCWSTR, PSTR, w};

    use super::MENU_LOCK;

    struct ActiveMenu {
        menu3: Option<IContextMenu3>,
        menu2: Option<IContextMenu2>,
    }

    thread_local! {
        static ACTIVE_MENU: RefCell<Option<ActiveMenu>> = const { RefCell::new(None) };
    }

    /// Window procedure of the hidden owner window: shell extensions that draw
    /// themselves or build submenus ("Открыть с помощью", "Отправить") send
    /// their messages here, so they are forwarded to IContextMenu2/3.
    unsafe extern "system" fn menu_wnd_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        let forwarded = ACTIVE_MENU.with(|cell| {
            let borrowed = cell.borrow();
            let active = borrowed.as_ref()?;
            match msg {
                WM_DRAWITEM | WM_MEASUREITEM | WM_INITMENUPOPUP => {
                    if let Some(menu3) = &active.menu3 {
                        let _ = unsafe { menu3.HandleMenuMsg2(msg, wparam, lparam, None) };
                        Some(LRESULT(0))
                    } else if let Some(menu2) = &active.menu2 {
                        let _ = unsafe { menu2.HandleMenuMsg(msg, wparam, lparam) };
                        Some(LRESULT(0))
                    } else {
                        None
                    }
                }
                WM_MENUCHAR => {
                    let menu3 = active.menu3.as_ref()?;
                    let mut result = LRESULT(0);
                    let _ = unsafe { menu3.HandleMenuMsg2(msg, wparam, lparam, Some(&mut result)) };
                    Some(result)
                }
                _ => None,
            }
        });
        forwarded.unwrap_or_else(|| unsafe { DefWindowProcW(hwnd, msg, wparam, lparam) })
    }

    /// Hidden owner window on the menu thread; destroyed on drop.
    struct OwnerWindow(HWND);
    impl Drop for OwnerWindow {
        fn drop(&mut self) {
            let _ = unsafe { DestroyWindow(self.0) };
        }
    }

    fn owner_window() -> Result<OwnerWindow, String> {
        unsafe {
            let instance = GetModuleHandleW(PCWSTR::null()).map_err(|e| e.to_string())?;
            let class_name = w!("FialExplorerShellMenu");
            let class = WNDCLASSEXW {
                cbSize: size_of::<WNDCLASSEXW>() as u32,
                lpfnWndProc: Some(menu_wnd_proc),
                hInstance: HINSTANCE(instance.0),
                lpszClassName: class_name,
                ..zeroed()
            };
            // Ignore ERROR_CLASS_ALREADY_EXISTS: the class is registered once.
            RegisterClassExW(&class);
            // A visible owner parked off-screen: TrackPopupMenuEx needs a
            // foreground, visible owner, otherwise the menu does not take
            // keyboard focus and ignores Escape / clicks outside.
            let hwnd = CreateWindowExW(
                WINDOW_EX_STYLE(0),
                class_name,
                PCWSTR::null(),
                WS_POPUP | WS_VISIBLE,
                -32_000,
                -32_000,
                1,
                1,
                None,
                None,
                Some(HINSTANCE(instance.0)),
                None,
            )
            .map_err(|e| format!("CreateWindowExW: {e}"))?;
            Ok(OwnerWindow(hwnd))
        }
    }

    /// `HMENU` guard.
    struct MenuGuard(windows::Win32::UI::WindowsAndMessaging::HMENU);
    impl Drop for MenuGuard {
        fn drop(&mut self) {
            let _ = unsafe { DestroyMenu(self.0) };
        }
    }

    /// Shows the shell context menu for `paths` and runs the chosen verb.
    pub fn show(paths: &[String], background: bool) -> Result<(), String> {
        let _guard = MENU_LOCK
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        unsafe {
            let init = CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
            // S_OK/S_FALSE both require CoUninitialize; a failure (already
            // initialised in another mode) skips it.
            let owns_com = init.is_ok();
            let result = show_locked(paths, background);
            ACTIVE_MENU.with(|cell| {
                *cell.borrow_mut() = None;
            });
            if owns_com {
                CoUninitialize();
            }
            result
        }
    }

    unsafe fn show_locked(paths: &[String], background: bool) -> Result<(), String> {
        // The background menu works on the folder alone; an item menu takes
        // every selected path (multi-selection menus come from the same parent
        // folder that holds the items).
        let paths: &[String] = if background {
            &paths[..paths.len().min(1)]
        } else {
            paths
        };
        if paths.is_empty() {
            return Err("контекстное меню без путей".to_owned());
        }
        let mut pidls: Vec<*mut ITEMIDLIST> = Vec::with_capacity(paths.len());
        for path in paths {
            let wide: Vec<u16> = path.encode_utf16().chain(std::iter::once(0)).collect();
            let mut pidl: *mut ITEMIDLIST = null_mut();
            let parsed =
                unsafe { SHParseDisplayName(PCWSTR(wide.as_ptr()), None, &mut pidl, 0, None) };
            if let Err(err) = parsed {
                for done in &pidls {
                    unsafe { CoTaskMemFree(Some(*done as *const c_void)) };
                }
                return Err(format!("SHParseDisplayName: {err}"));
            }
            if pidl.is_null() {
                for done in &pidls {
                    unsafe { CoTaskMemFree(Some(*done as *const c_void)) };
                }
                return Err("SHParseDisplayName returned no pidl".to_owned());
            }
            pidls.push(pidl);
        }
        let result = unsafe { show_with_pidls(paths, &pidls, background) };
        for pidl in &pidls {
            unsafe { CoTaskMemFree(Some(*pidl as *const c_void)) };
        }
        result
    }

    unsafe fn show_with_pidls(
        paths: &[String],
        pidls: &[*mut ITEMIDLIST],
        background: bool,
    ) -> Result<(), String> {
        // Bind every item to its parent folder and ask that folder for the
        // context menu: the desktop folder only takes single-level child
        // PIDLs, and a menu built from the wrong folder resolves verbs like
        // "Свойства" to the wrong object (System properties).
        let mut children: Vec<*mut ITEMIDLIST> = Vec::with_capacity(pidls.len());
        let mut first_parent: Option<IShellFolder> = None;
        for pidl in pidls {
            let mut child: *mut ITEMIDLIST = null_mut();
            let parent: IShellFolder = unsafe { SHBindToParent(*pidl, Some(&mut child)) }
                .map_err(|e| format!("SHBindToParent: {e}"))?;
            if first_parent.is_none() {
                first_parent = Some(parent);
            }
            children.push(child);
        }
        let parent = first_parent.ok_or_else(|| "нет родительской папки".to_owned())?;
        let owner = owner_window()?;
        let child_ptrs: Vec<*const ITEMIDLIST> = children
            .iter()
            .map(|child| *child as *const ITEMIDLIST)
            .collect();
        let context: IContextMenu = if background {
            // Empty area of the folder: the folder's view object owns the
            // background menu ("Создать", "Вставить", "Открыть в терминале"…).
            let folder: IShellFolder = unsafe {
                parent.BindToObject(children[0], None::<&windows::Win32::System::Com::IBindCtx>)
            }
            .map_err(|e| format!("BindToObject: {e}"))?;
            unsafe { folder.CreateViewObject(owner.0) }
                .map_err(|e| format!("CreateViewObject: {e}"))?
        } else {
            unsafe { parent.GetUIObjectOf(owner.0, &child_ptrs, None) }
                .map_err(|e| format!("GetUIObjectOf: {e}"))?
        };

        let menu3: Option<IContextMenu3> = context.cast().ok();
        let menu2: Option<IContextMenu2> = if menu3.is_none() {
            context.cast().ok()
        } else {
            None
        };
        ACTIVE_MENU.with(|cell| {
            *cell.borrow_mut() = Some(ActiveMenu {
                menu3: menu3.clone(),
                menu2: menu2.clone(),
            });
        });

        let hmenu = unsafe { CreatePopupMenu() }.map_err(|e| format!("CreatePopupMenu: {e}"))?;
        let _menu_guard = MenuGuard(hmenu);

        let query =
            unsafe { context.QueryContextMenu(hmenu, 0, 1, 0x7FFF, CMF_NORMAL | CMF_EXPLORE) };
        if query.is_err() {
            return Err(format!("QueryContextMenu: {query:?}"));
        }
        if unsafe { GetMenuItemCount(Some(hmenu)) } <= 0 {
            return Err("контекстное меню пустое".to_owned());
        }

        let mut point = unsafe { zeroed() };
        let _ = unsafe { GetCursorPos(&mut point) };
        // Foreground owner + WM_NULL after: the classic recipe so the popup
        // takes keyboard focus and dismisses on Escape / an outside click.
        let _ = unsafe { SetForegroundWindow(owner.0) };
        let flags = TPM_RETURNCMD | TPM_RIGHTBUTTON;
        let chosen = unsafe { TrackPopupMenuEx(hmenu, flags.0, point.x, point.y, owner.0, None) };
        let _ = unsafe { PostMessageW(Some(owner.0), WM_NULL, WPARAM(0), LPARAM(0)) };
        let id = chosen.0 as u32;
        if id == 0 {
            return Ok(());
        }

        // TPM_RETURNCMD gives the menu id; the verb offset is id - idCmdFirst.
        let offset = id - 1;

        // "Свойства" is handled by the shell's default context menu through a
        // view site we do not have: invoked by index it falls back to the
        // desktop. Ask for the properties of the path directly instead.
        let mut verb_name = [0u8; 64];
        let named = unsafe {
            context.GetCommandString(
                offset as usize,
                GCS_VERBA,
                None,
                PSTR(verb_name.as_mut_ptr()),
                verb_name.len() as u32,
            )
        }
        .is_ok();
        let is_properties = named && {
            let end = verb_name
                .iter()
                .position(|&byte| byte == 0)
                .unwrap_or(verb_name.len());
            verb_name[..end].eq_ignore_ascii_case(b"properties")
        };
        if is_properties {
            if paths.len() == 1 {
                let wide: Vec<u16> = paths[0].encode_utf16().chain(std::iter::once(0)).collect();
                let _ = unsafe {
                    SHObjectProperties(None, SHOP_FILEPATH, PCWSTR(wide.as_ptr()), PCWSTR::null())
                };
            } else {
                // Multi-selection properties: the shell needs an IDataObject
                // holding the items.
                let data: IDataObject = unsafe { parent.GetUIObjectOf(owner.0, &child_ptrs, None) }
                    .map_err(|e| format!("GetUIObjectOf(IDataObject): {e}"))?;
                let _ = unsafe { SHMultiFileProperties(&data, 0) };
            }
            return Ok(());
        }

        let info = CMINVOKECOMMANDINFO {
            cbSize: size_of::<CMINVOKECOMMANDINFO>() as u32,
            fMask: 0,
            hwnd: owner.0,
            lpVerb: PCSTR(offset as usize as *const u8),
            lpParameters: PCSTR::null(),
            lpDirectory: PCSTR::null(),
            nShow: SW_SHOWNORMAL.0,
            dwHotKey: 0,
            hIcon: HANDLE::default(),
        };
        unsafe { context.InvokeCommand(&info) }.map_err(|e| format!("InvokeCommand: {e}"))?;
        Ok(())
    }
}

#[cfg(not(windows))]
mod menu {
    pub fn show(_paths: &[String], _background: bool) -> Result<(), String> {
        Err("the shell context menu is only implemented on Windows".to_owned())
    }
}

/// Serializes shell context menus: only one popup at a time.
static MENU_LOCK: Mutex<()> = Mutex::new(());

/// Shows the standard Windows Properties dialog for `path` on its own STA
/// thread (the dialog runs a modal loop there).
pub fn show_properties(path: &str) -> Result<(), String> {
    let path = path.to_owned();
    std::thread::spawn(move || {
        #[cfg(windows)]
        {
            use windows::Win32::System::Com::{
                COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE, CoInitializeEx, CoUninitialize,
            };
            use windows::Win32::UI::Shell::{SHOP_FILEPATH, SHObjectProperties};
            use windows::core::PCWSTR;

            unsafe {
                let init = CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
                let owns_com = init.is_ok();
                let wide: Vec<u16> = path.encode_utf16().chain(std::iter::once(0)).collect();
                let _ =
                    SHObjectProperties(None, SHOP_FILEPATH, PCWSTR(wide.as_ptr()), PCWSTR::null());
                if owns_com {
                    CoUninitialize();
                }
            }
        }
        #[cfg(not(windows))]
        let _ = &path;
    });
    Ok(())
}

/// Opens Explorer with `path` selected in its parent folder.
pub fn reveal_in_explorer(path: &str) -> Result<(), String> {
    #[cfg(windows)]
    {
        std::process::Command::new("explorer.exe")
            .arg(format!("/select,\"{path}\""))
            .spawn()
            .map(|_| ())
            .map_err(|err| err.to_string())
    }
    #[cfg(not(windows))]
    {
        let _ = path;
        Err("reveal in explorer is only implemented on Windows".to_owned())
    }
}

/// Targets for the paths passed on the command line when launched (e.g. from
/// Explorer's "Открыть в Fial Explorer" verb).
#[tauri::command]
pub fn fx_startup_args(args: tauri::State<'_, StartupArgs>) -> Vec<StartupTarget> {
    args.0.iter().map(|arg| resolve_target(arg)).collect()
}

/// Opens `folder` (or the default startup state) in a separate explorer
/// window: the new process is launched with `--new-window`, which skips the
/// single-instance handoff and keeps both windows open side by side.
#[tauri::command]
pub fn fx_open_new_window(folder: Option<String>) -> Result<(), FsError> {
    let exe = std::env::current_exe().map_err(|err| FsError::Io(err.to_string()))?;
    let args = new_window_args(folder.as_deref());
    std::process::Command::new(exe)
        .args(&args)
        .spawn()
        .map_err(|err| FsError::Io(format!("не удалось открыть новое окно: {err}")))?;
    Ok(())
}

/// Shows the native Windows shell context menu for `paths`; `background`
/// selects the folder's empty-area menu instead of the item menu.
#[tauri::command]
pub fn fx_context_menu(
    app: tauri::AppHandle,
    paths: Vec<String>,
    background: bool,
) -> Result<(), FsError> {
    show_context_menu(app, paths, background)
}

/// Opens the standard Properties dialog for `path`.
#[tauri::command]
pub fn fx_properties(path: String) -> Result<(), FsError> {
    show_properties(&path).map_err(FsError::Io)
}

/// Opens Explorer with `path` selected.
#[tauri::command]
pub fn fx_reveal_path(path: String) -> Result<(), FsError> {
    reveal_in_explorer(&path).map_err(FsError::Io)
}

#[tauri::command]
pub fn fx_explorer_status() -> IntegrationStatus {
    integration_status()
}

#[tauri::command]
pub fn fx_explorer_integrate() -> Result<(), String> {
    integrate()
}

#[tauri::command]
pub fn fx_explorer_remove() -> Result<(), String> {
    remove_integration()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[test]
    fn shell_parses_a_temp_path_into_a_pidl() {
        let dir = std::env::temp_dir();
        let path = dir.to_string_lossy().into_owned();
        let wide: Vec<u16> = path.encode_utf16().chain(std::iter::once(0)).collect();
        let mut pidl: *mut windows::Win32::UI::Shell::Common::ITEMIDLIST = std::ptr::null_mut();
        let result = unsafe {
            windows::Win32::UI::Shell::SHParseDisplayName(
                windows::core::PCWSTR(wide.as_ptr()),
                None,
                &mut pidl,
                0,
                None,
            )
        };
        assert!(result.is_ok(), "{result:?}");
        assert!(!pidl.is_null());
        unsafe { windows::Win32::System::Com::CoTaskMemFree(Some(pidl as *const _)) };
    }

    #[test]
    fn startup_args_drop_blanks_and_flags() {
        let args = StartupArgs::from_args([
            OsString::from(r"C:\Work\Proj"),
            OsString::from(""),
            OsString::from("  "),
            OsString::from("--new-window"),
            OsString::from("Кириллица"),
        ]);
        assert_eq!(
            args.0,
            vec![r"C:\Work\Proj".to_owned(), "Кириллица".to_owned()]
        );
    }

    #[test]
    fn new_window_flag_and_arguments_are_recognised() {
        assert!(wants_new_window([
            OsString::from(r"C:\Work"),
            OsString::from("--new-window"),
        ]));
        assert!(!wants_new_window([OsString::from(r"C:\Work")]));
        assert_eq!(new_window_args(None), vec!["--new-window".to_owned()]);
        assert_eq!(
            new_window_args(Some("  C:\\Work  ")),
            vec!["--new-window".to_owned(), "C:\\Work".to_owned()]
        );
        assert_eq!(
            new_window_args(Some("   ")),
            vec!["--new-window".to_owned()]
        );
        // The flag itself never becomes a startup target.
        assert!(targets_for_args([OsString::from("--new-window")]).is_empty());
    }

    #[test]
    fn targets_for_args_resolves_dirs_files_and_skips_blanks() {
        let dir = std::env::temp_dir().join("fx-shell-targets-test");
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("note.txt");
        std::fs::write(&file, b"x").unwrap();

        let targets = targets_for_args([
            OsString::from("  "),
            dir.clone().into_os_string(),
            file.clone().into_os_string(),
        ]);
        assert_eq!(targets.len(), 2);
        assert_eq!(targets[0].dir, dir.to_string_lossy());
        assert_eq!(targets[0].select, None);
        assert_eq!(targets[1].dir, dir.to_string_lossy());
        assert_eq!(
            targets[1].select.as_deref(),
            Some(file.to_string_lossy().as_ref())
        );
        assert!(targets_for_args(Vec::<OsString>::new()).is_empty());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn resolve_target_maps_a_directory_to_itself_and_a_file_to_its_parent() {
        let dir = std::env::temp_dir().join("fx-shell-resolve-test");
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("note.txt");
        std::fs::write(&file, b"x").unwrap();

        let dir_arg = format!("{}\\", dir.display());
        let target = resolve_target(&dir_arg);
        assert_eq!(target.dir, dir.to_string_lossy());
        assert_eq!(target.select, None);

        let target = resolve_target(&file.to_string_lossy());
        assert_eq!(target.dir, dir.to_string_lossy());
        assert_eq!(
            target.select.as_deref(),
            Some(file.to_string_lossy().as_ref())
        );

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn normalize_dir_keeps_drive_roots_and_strips_other_trailing_separators() {
        assert_eq!(normalize_dir(r"C:\"), r"C:\");
        assert_eq!(normalize_dir(r"C:\Work\"), r"C:\Work");
        assert_eq!(
            normalize_dir(r"\\wsl.localhost\Ubuntu\"),
            r"\\wsl.localhost\Ubuntu"
        );
    }

    #[test]
    fn verb_subkeys_cover_folders_background_and_drives() {
        let keys = verb_subkeys("Software\\Classes");
        assert_eq!(keys.len(), 3);
        assert_eq!(keys[0], r"Software\Classes\Directory\shell\FialExplorer");
        assert_eq!(
            keys[1],
            r"Software\Classes\Directory\Background\shell\FialExplorer"
        );
        assert_eq!(keys[2], r"Software\Classes\Drive\shell\FialExplorer");
    }

    #[test]
    fn verb_command_quotes_the_exe_and_passes_percent_v() {
        assert_eq!(
            verb_command(Path::new(r"C:\Program Files\Fial\fx-app.exe")),
            r#""C:\Program Files\Fial\fx-app.exe" "%V""#
        );
        assert_eq!(
            verb_icon(Path::new(r"C:\Tools\fx-app.exe")),
            r#""C:\Tools\fx-app.exe",0"#
        );
    }

    #[test]
    fn exe_matches_compares_quoted_paths_case_insensitively() {
        let exe = Path::new(r"C:\Tools\fx-app.exe");
        assert!(exe_matches(r#""C:\Tools\fx-app.exe" "%V""#, exe));
        assert!(exe_matches(r#""c:\tools\FX-APP.EXE" "%V""#, exe));
        assert!(exe_matches(r"C:\Tools\fx-app.exe %V", exe));
        assert!(!exe_matches(r#""C:\Other\fx-app.exe" "%V""#, exe));
        assert!(!exe_matches("", exe));
    }

    #[cfg(windows)]
    #[test]
    fn registry_verbs_install_status_and_remove_under_a_test_key() {
        let base = r"Software\FialExplorerTest\Classes";
        let exe = Path::new(r"C:\Tools\fx-app.exe");

        // Clean up from a previous failed run, then install.
        registry::uninstall_under(base).ok();
        registry::install_under(base, exe).expect("install verbs");

        let status = registry::status_under(base, exe);
        assert!(status.installed, "{status:?}");
        assert_eq!(status.exe.as_deref(), Some(r"C:\Tools\fx-app.exe"));

        let other = registry::status_under(base, Path::new(r"C:\Other\fx-app.exe"));
        assert!(!other.installed);

        registry::uninstall_under(base).expect("remove verbs");
        assert!(!registry::status_under(base, exe).installed);
        // Removing again is not an error.
        registry::uninstall_under(base).expect("remove absent verbs");
    }
}
