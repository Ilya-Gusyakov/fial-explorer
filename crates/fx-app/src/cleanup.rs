//! Tauri commands for the junk cleanup page: scan the known categories, clean
//! the selected ones while streaming throttled progress, and stop on request.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant, SystemTime};

use fx_core::{
    CleanupCategory, CleanupProgress, CleanupResult, CleanupRoots, clean_categories, scan_cleanup,
};
use tauri::{AppHandle, Emitter, Manager};

/// Progress event of the running cleanup (payload: `CleanupProgress`).
pub const CLEANUP_PROGRESS_EVENT: &str = "fx://cleanup-progress";

/// At most one progress event per this interval while files are removed.
const PROGRESS_INTERVAL: Duration = Duration::from_millis(60);

/// Cancel flag of the cleanup currently in flight (managed state).
#[derive(Clone, Default)]
pub struct CleanupCancel(pub Arc<AtomicBool>);

/// Whether `progress` is the last tick (all planned files were handled).
fn is_final(progress: &CleanupProgress) -> bool {
    progress.files_done >= progress.files_total
}

#[tauri::command]
pub async fn fx_cleanup_scan() -> Vec<CleanupCategory> {
    tauri::async_runtime::spawn_blocking(|| {
        scan_cleanup(&CleanupRoots::detect(), SystemTime::now())
    })
    .await
    .unwrap_or_default()
}

#[tauri::command]
pub async fn fx_cleanup_run(app: AppHandle, ids: Vec<String>) -> CleanupResult {
    let cancel = Arc::clone(&app.state::<CleanupCancel>().0);
    cancel.store(false, Ordering::SeqCst);

    tauri::async_runtime::spawn_blocking(move || {
        let roots = CleanupRoots::detect();
        let mut last_emit = Instant::now();
        clean_categories(&ids, &roots, SystemTime::now(), &mut |progress| {
            let keep_going = !cancel.load(Ordering::SeqCst);
            if keep_going && (is_final(&progress) || last_emit.elapsed() >= PROGRESS_INTERVAL) {
                last_emit = Instant::now();
                let _ = app.emit(CLEANUP_PROGRESS_EVENT, &progress);
            }
            keep_going
        })
    })
    .await
    .unwrap_or_default()
}

#[tauri::command]
pub fn fx_cleanup_cancel(state: tauri::State<'_, CleanupCancel>) {
    state.0.store(true, Ordering::SeqCst);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn final_progress_is_detected_by_file_count() {
        let mut progress = CleanupProgress {
            files_done: 3,
            files_total: 5,
            ..CleanupProgress::default()
        };
        assert!(!is_final(&progress));

        progress.files_done = 5;
        assert!(is_final(&progress));

        // An empty selection (0 of 0) is final right away.
        assert!(is_final(&CleanupProgress::default()));
    }
}
