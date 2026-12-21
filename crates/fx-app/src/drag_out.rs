//! Native Windows OLE drag source: lets files be dragged from the explorer
//! window to Explorer, the desktop and any other app that accepts file drops.
//!
//! The drop payload is `CF_HDROP` with a `Preferred DropEffect` of COPY, so
//! dropping always copies the items and never removes the originals.

use std::path::PathBuf;

/// Starts a native file drag for `paths` (synchronous OS drag loop on the main
/// thread; the command returns immediately so the webview is not blocked).
#[tauri::command]
pub fn fx_start_drag(app: tauri::AppHandle, paths: Vec<String>) {
    #[cfg(windows)]
    {
        let existing: Vec<PathBuf> = paths
            .into_iter()
            .map(PathBuf::from)
            .filter(|path| path.exists())
            .collect();
        if existing.is_empty() {
            return;
        }
        let _ = app.run_on_main_thread(move || {
            if let Err(err) = platform::drag_files(&existing) {
                eprintln!("fx_start_drag: {err}");
            }
        });
    }
    #[cfg(not(windows))]
    {
        let _ = (app, paths);
    }
}

#[cfg(windows)]
mod platform {
    use super::PathBuf;
    use std::os::windows::ffi::OsStrExt;

    use windows::Win32::Foundation::{
        DRAGDROP_S_CANCEL, DRAGDROP_S_DROP, DRAGDROP_S_USEDEFAULTCURSORS, DV_E_FORMATETC,
        E_NOTIMPL, HGLOBAL, OLE_E_ADVISENOTSUPPORTED, S_OK,
    };
    use windows::Win32::System::Com::{
        COINIT_APARTMENTTHREADED, CoInitializeEx, CoUninitialize, DATADIR_GET, DVASPECT_CONTENT,
        FORMATETC, IAdviseSink, IDataObject, IDataObject_Impl, IEnumFORMATETC, IEnumSTATDATA,
        STGMEDIUM, STGMEDIUM_0, TYMED_HGLOBAL,
    };
    use windows::Win32::System::DataExchange::RegisterClipboardFormatW;
    use windows::Win32::System::Memory::{
        GMEM_MOVEABLE, GMEM_ZEROINIT, GlobalAlloc, GlobalLock, GlobalUnlock,
    };
    use windows::Win32::System::Ole::{
        CF_HDROP, DROPEFFECT, DROPEFFECT_COPY, DROPEFFECT_NONE, DoDragDrop, IDropSource,
        IDropSource_Impl,
    };
    use windows::Win32::System::SystemServices::MODIFIERKEYS_FLAGS;
    use windows::Win32::UI::Shell::{DROPFILES, SHCreateStdEnumFmtEtc};
    use windows::core::{BOOL, HRESULT, Ref, Result, implement, w};

    /// MK_LBUTTON from the `QueryContinueDrag` key state.
    const MK_LBUTTON: u32 = 0x0001;

    fn format_etc(cf: u16) -> FORMATETC {
        FORMATETC {
            cfFormat: cf,
            ptd: std::ptr::null_mut(),
            dwAspect: DVASPECT_CONTENT.0,
            lindex: -1,
            tymed: TYMED_HGLOBAL.0 as u32,
        }
    }

    /// Wide NUL-separated path list with the final double NUL of `DROPFILES`.
    fn wide_path_list(paths: &[PathBuf]) -> Vec<u16> {
        let mut wide = Vec::new();
        for path in paths {
            wide.extend(path.as_os_str().encode_wide());
            wide.push(0);
        }
        wide.push(0);
        wide
    }

    /// Allocates an HGLOBAL copy of `bytes` for a `TYMED_HGLOBAL` medium.
    fn global_from_bytes(bytes: &[u8]) -> Result<HGLOBAL> {
        unsafe {
            let handle = GlobalAlloc(GMEM_MOVEABLE | GMEM_ZEROINIT, bytes.len())?;
            let pointer = GlobalLock(handle) as *mut u8;
            if pointer.is_null() {
                return Err(windows::core::Error::from(E_NOTIMPL));
            }
            std::ptr::copy_nonoverlapping(bytes.as_ptr(), pointer, bytes.len());
            let _ = GlobalUnlock(handle);
            Ok(handle)
        }
    }

    /// Builds the `CF_HDROP` payload (`DROPFILES` header + wide path list).
    fn hdrop_bytes(paths: &[PathBuf]) -> Vec<u8> {
        let wide = wide_path_list(paths);
        let header = std::mem::size_of::<DROPFILES>();
        let mut bytes = vec![0u8; header + wide.len() * 2];
        let header_value = DROPFILES {
            pFiles: header as u32,
            pt: windows::Win32::Foundation::POINT { x: 0, y: 0 },
            fNC: BOOL(0),
            fWide: BOOL(1),
        };
        unsafe {
            (bytes.as_mut_ptr() as *mut DROPFILES).write_unaligned(header_value);
        }
        let payload =
            unsafe { std::slice::from_raw_parts(wide.as_ptr() as *const u8, wide.len() * 2) };
        bytes[header..].copy_from_slice(payload);
        bytes
    }

    #[implement(IDataObject)]
    struct FileDataObject {
        paths: Vec<PathBuf>,
        hdrop: FORMATETC,
        preferred: FORMATETC,
        preferred_effect: u32,
    }

    impl FileDataObject {
        fn new(paths: Vec<PathBuf>) -> Self {
            let preferred_format =
                unsafe { RegisterClipboardFormatW(w!("Preferred DropEffect")) } as u16;
            Self {
                paths,
                hdrop: format_etc(CF_HDROP.0),
                preferred: format_etc(preferred_format),
                preferred_effect: DROPEFFECT_COPY.0,
            }
        }

        fn matches(&self, format: &FORMATETC) -> bool {
            let tymed_ok = format.tymed & (TYMED_HGLOBAL.0 as u32) != 0;
            let aspect_ok = format.dwAspect == DVASPECT_CONTENT.0 && format.lindex == -1;
            tymed_ok
                && aspect_ok
                && (format.cfFormat == self.hdrop.cfFormat
                    || format.cfFormat == self.preferred.cfFormat)
        }
    }

    #[allow(non_snake_case)]
    impl IDataObject_Impl for FileDataObject_Impl {
        fn GetData(&self, pformatetcin: *const FORMATETC) -> Result<STGMEDIUM> {
            let format = unsafe { &*pformatetcin };
            if !self.matches(format) {
                return Err(DV_E_FORMATETC.into());
            }
            let handle = if format.cfFormat == self.hdrop.cfFormat {
                global_from_bytes(&hdrop_bytes(&self.paths))?
            } else {
                global_from_bytes(&self.preferred_effect.to_le_bytes())?
            };
            Ok(STGMEDIUM {
                tymed: TYMED_HGLOBAL.0 as u32,
                u: STGMEDIUM_0 { hGlobal: handle },
                pUnkForRelease: std::mem::ManuallyDrop::new(None),
            })
        }

        fn GetDataHere(&self, _: *const FORMATETC, _: *mut STGMEDIUM) -> Result<()> {
            Err(E_NOTIMPL.into())
        }

        fn QueryGetData(&self, pformatetc: *const FORMATETC) -> HRESULT {
            let Some(format) = (unsafe { pformatetc.as_ref() }) else {
                return DV_E_FORMATETC;
            };
            if self.matches(format) {
                S_OK
            } else {
                DV_E_FORMATETC
            }
        }

        fn GetCanonicalFormatEtc(&self, _: *const FORMATETC, _: *mut FORMATETC) -> HRESULT {
            E_NOTIMPL
        }

        fn SetData(&self, _: *const FORMATETC, _: *const STGMEDIUM, _: BOOL) -> Result<()> {
            Err(E_NOTIMPL.into())
        }

        fn EnumFormatEtc(&self, dwdirection: u32) -> Result<IEnumFORMATETC> {
            if dwdirection != DATADIR_GET.0 as u32 {
                return Err(E_NOTIMPL.into());
            }
            let formats = [self.hdrop, self.preferred];
            unsafe { SHCreateStdEnumFmtEtc(&formats) }
        }

        fn DAdvise(&self, _: *const FORMATETC, _: u32, _: Ref<IAdviseSink>) -> Result<u32> {
            Err(OLE_E_ADVISENOTSUPPORTED.into())
        }

        fn DUnadvise(&self, _: u32) -> Result<()> {
            Err(OLE_E_ADVISENOTSUPPORTED.into())
        }

        fn EnumDAdvise(&self) -> Result<IEnumSTATDATA> {
            Err(OLE_E_ADVISENOTSUPPORTED.into())
        }
    }

    #[implement(IDropSource)]
    struct FileDropSource;

    #[allow(non_snake_case)]
    impl IDropSource_Impl for FileDropSource_Impl {
        fn QueryContinueDrag(
            &self,
            fescapepressed: BOOL,
            grfkeystate: MODIFIERKEYS_FLAGS,
        ) -> HRESULT {
            if fescapepressed.as_bool() {
                return DRAGDROP_S_CANCEL;
            }
            if grfkeystate.0 & MK_LBUTTON == 0 {
                return DRAGDROP_S_DROP;
            }
            S_OK
        }

        fn GiveFeedback(&self, _dweffect: DROPEFFECT) -> HRESULT {
            DRAGDROP_S_USEDEFAULTCURSORS
        }
    }

    /// Runs the OLE drag loop on the current (STA) thread; blocks until the
    /// user drops the files or cancels.
    pub fn drag_files(paths: &[PathBuf]) -> Result<()> {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            {
                let data_object: IDataObject = FileDataObject::new(paths.to_vec()).into();
                let drop_source: IDropSource = FileDropSource.into();
                let mut effect = DROPEFFECT_NONE;
                let _ = DoDragDrop(&data_object, &drop_source, DROPEFFECT_COPY, &mut effect);
            }
            CoUninitialize();
        }
        Ok(())
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn hdrop_payload_is_wide_double_nul_terminated() {
            let paths = vec![PathBuf::from(r"C:\one.txt"), PathBuf::from(r"D:\two")];
            let bytes = hdrop_bytes(&paths);
            let header = std::mem::size_of::<DROPFILES>();
            let drop_files = unsafe { (bytes.as_ptr() as *const DROPFILES).read_unaligned() };
            assert_eq!(drop_files.pFiles as usize, header);
            assert!(drop_files.fWide.as_bool());

            let wide: Vec<u16> = bytes[header..]
                .chunks(2)
                .map(|pair| u16::from_le_bytes([pair[0], pair[1]]))
                .collect();
            let expected: Vec<u16> = "C:\\one.txt\0D:\\two\0\0".encode_utf16().collect();
            assert_eq!(wide, expected);
        }

        #[test]
        fn data_object_answers_only_hdrop_and_copy_effect() {
            unsafe {
                let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
                let object = FileDataObject::new(vec![PathBuf::from(r"C:\one.txt")]);
                let hdrop = object.hdrop;
                let preferred = object.preferred;
                let unknown = format_etc(49159);
                assert!(object.matches(&hdrop));
                assert!(object.matches(&preferred));
                assert!(!object.matches(&unknown));
                CoUninitialize();
            }
        }

        #[test]
        fn preferred_drop_effect_is_copy() {
            let object = FileDataObject::new(vec![PathBuf::from(r"C:\one.txt")]);
            assert_eq!(object.preferred_effect, DROPEFFECT_COPY.0);
        }
    }
}
