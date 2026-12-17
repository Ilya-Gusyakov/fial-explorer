//! Live CPU / RAM / GPU load for the home dashboard.
//!
//! CPU comes from `GetSystemTimes` (delta between two samples), RAM from
//! `GlobalMemoryStatusEx`, GPU from the PDH counter `GPU Engine(*)\Utilization
//! Percentage` (sum over all engines, clamped to 100). Anything the system
//! does not expose degrades to `None`/zero instead of failing the call.

use std::sync::Mutex;

use serde::Serialize;

/// One snapshot for the dashboard gauges.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SysMetrics {
    /// CPU load percent; the first call after start has no previous sample
    /// and reports 0.
    pub cpu_percent: f32,
    pub mem_total_bytes: u64,
    pub mem_used_bytes: u64,
    pub mem_percent: f32,
    /// GPU load percent, `None` when the system has no GPU engine counters.
    pub gpu_percent: Option<f32>,
}

/// Samples kept between calls (CPU needs two readings, the PDH query stays
/// open so it does not need to re-resolve the counter every time).
#[derive(Default)]
pub struct SysMetricsState {
    cpu: Mutex<Option<CpuSample>>,
    gpu: Mutex<GpuState>,
}

#[derive(Default)]
struct GpuState {
    query: Option<GpuQuery>,
    unavailable: bool,
}

/// Raw cumulative CPU times, in 100 ns ticks.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct CpuSample {
    idle: u64,
    kernel: u64,
    user: u64,
}

/// Busy percent between two `GetSystemTimes` samples; kernel time includes
/// idle time, so `total = kernel + user` and `busy = total - idle`.
fn cpu_percent(previous: Option<CpuSample>, current: CpuSample) -> f32 {
    let Some(previous) = previous else {
        return 0.0;
    };
    let idle = current.idle.saturating_sub(previous.idle) as f64;
    let kernel = current.kernel.saturating_sub(previous.kernel) as f64;
    let user = current.user.saturating_sub(previous.user) as f64;
    let total = kernel + user;
    if total <= 0.0 {
        return 0.0;
    }
    (((total - idle) / total) * 100.0).clamp(0.0, 100.0) as f32
}

/// Reads the gauges; the state updates its CPU baseline and GPU query.
pub fn read_metrics(state: &SysMetricsState) -> SysMetrics {
    let cpu_percent = read_cpu(state);
    let (mem_total_bytes, mem_used_bytes, mem_percent) = read_memory();
    let gpu_percent = read_gpu(state);
    SysMetrics {
        cpu_percent,
        mem_total_bytes,
        mem_used_bytes,
        mem_percent,
        gpu_percent,
    }
}

fn read_cpu(state: &SysMetricsState) -> f32 {
    let Some(current) = system_times() else {
        return 0.0;
    };
    let mut guard = match state.cpu.lock() {
        Ok(guard) => guard,
        Err(poisoned) => poisoned.into_inner(),
    };
    let percent = cpu_percent(*guard, current);
    *guard = Some(current);
    percent
}

fn read_gpu(state: &SysMetricsState) -> Option<f32> {
    let mut guard = match state.gpu.lock() {
        Ok(guard) => guard,
        Err(poisoned) => poisoned.into_inner(),
    };
    if guard.unavailable {
        return None;
    }
    if guard.query.is_none() {
        guard.query = GpuQuery::open();
        if guard.query.is_none() {
            guard.unavailable = true;
            return None;
        }
    }
    guard.query.as_ref().and_then(GpuQuery::sample)
}

#[cfg(windows)]
fn system_times() -> Option<CpuSample> {
    use std::mem::zeroed;

    use windows_sys::Win32::Foundation::FILETIME;
    use windows_sys::Win32::System::Threading::GetSystemTimes;

    let mut idle: FILETIME = unsafe { zeroed() };
    let mut kernel: FILETIME = unsafe { zeroed() };
    let mut user: FILETIME = unsafe { zeroed() };
    let ok = unsafe { GetSystemTimes(&mut idle, &mut kernel, &mut user) };
    if ok == 0 {
        return None;
    }
    let ticks = |ft: FILETIME| ((ft.dwHighDateTime as u64) << 32) | ft.dwLowDateTime as u64;
    Some(CpuSample {
        idle: ticks(idle),
        kernel: ticks(kernel),
        user: ticks(user),
    })
}

#[cfg(windows)]
fn read_memory() -> (u64, u64, f32) {
    use std::mem::{size_of, zeroed};

    use windows_sys::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};

    let mut status: MEMORYSTATUSEX = unsafe { zeroed() };
    status.dwLength = size_of::<MEMORYSTATUSEX>() as u32;
    if unsafe { GlobalMemoryStatusEx(&mut status) } == 0 {
        return (0, 0, 0.0);
    }
    let total = status.ullTotalPhys;
    let used = total.saturating_sub(status.ullAvailPhys);
    let percent = if total > 0 {
        ((used as f64 / total as f64) * 100.0) as f32
    } else {
        0.0
    };
    (total, used, percent)
}

#[cfg(not(windows))]
fn system_times() -> Option<CpuSample> {
    None
}

#[cfg(not(windows))]
fn read_memory() -> (u64, u64, f32) {
    (0, 0, 0.0)
}

#[cfg(windows)]
struct GpuQuery {
    query: windows_sys::Win32::System::Performance::PDH_HQUERY,
    counter: windows_sys::Win32::System::Performance::PDH_HCOUNTER,
}

// PDH handles are plain context handles of the process-wide performance
// library; they are not tied to a thread and are only touched under a mutex.
#[cfg(windows)]
unsafe impl Send for GpuQuery {}

#[cfg(windows)]
impl GpuQuery {
    fn open() -> Option<Self> {
        use std::ptr::null_mut;

        use windows_sys::Win32::System::Performance::{
            PDH_HCOUNTER, PDH_HQUERY, PdhAddEnglishCounterW, PdhCloseQuery, PdhOpenQueryW,
        };

        const COUNTER_PATH: &str = "\\GPU Engine(*)\\Utilization Percentage";
        let wide: Vec<u16> = COUNTER_PATH
            .encode_utf16()
            .chain(std::iter::once(0))
            .collect();

        let mut query: PDH_HQUERY = null_mut();
        if unsafe { PdhOpenQueryW(std::ptr::null(), 0, &mut query) } != 0 {
            return None;
        }
        let mut counter: PDH_HCOUNTER = null_mut();
        let status = unsafe { PdhAddEnglishCounterW(query, wide.as_ptr(), 0, &mut counter) };
        if status != 0 {
            unsafe {
                PdhCloseQuery(query);
            }
            return None;
        }
        Some(Self { query, counter })
    }

    /// Samples the counter array and returns the summed utilization in
    /// percent, or `None` while the query has no usable sample yet.
    fn sample(&self) -> Option<f32> {
        use std::ptr::null_mut;

        use windows_sys::Win32::System::Performance::{
            PDH_FMT_COUNTERVALUE_ITEM_W, PDH_FMT_DOUBLE, PDH_MORE_DATA, PdhCollectQueryData,
            PdhGetFormattedCounterArrayW,
        };

        if unsafe { PdhCollectQueryData(self.query) } != 0 {
            return None;
        }

        let mut buffer_size: u32 = 0;
        let mut item_count: u32 = 0;
        let status = unsafe {
            PdhGetFormattedCounterArrayW(
                self.counter,
                PDH_FMT_DOUBLE,
                &mut buffer_size,
                &mut item_count,
                null_mut(),
            )
        };
        if status != PDH_MORE_DATA || buffer_size == 0 || item_count == 0 {
            return None;
        }

        let mut buffer = vec![0u8; buffer_size as usize];
        let status = unsafe {
            PdhGetFormattedCounterArrayW(
                self.counter,
                PDH_FMT_DOUBLE,
                &mut buffer_size,
                &mut item_count,
                buffer.as_mut_ptr() as *mut PDH_FMT_COUNTERVALUE_ITEM_W,
            )
        };
        if status != 0 {
            return None;
        }

        let items = unsafe {
            std::slice::from_raw_parts(
                buffer.as_ptr() as *const PDH_FMT_COUNTERVALUE_ITEM_W,
                item_count as usize,
            )
        };
        let mut sum = 0.0f64;
        let mut any = false;
        for item in items {
            // PDH_CSTATUS_VALID_DATA (0) or PDH_CSTATUS_NEW_DATA (1).
            if item.FmtValue.CStatus <= 1 {
                let value = unsafe { item.FmtValue.Anonymous.doubleValue };
                if value.is_finite() {
                    sum += value.max(0.0);
                    any = true;
                }
            }
        }
        if !any {
            return None;
        }
        Some(sum.min(100.0) as f32)
    }
}

#[cfg(windows)]
impl Drop for GpuQuery {
    fn drop(&mut self) {
        unsafe {
            windows_sys::Win32::System::Performance::PdhCloseQuery(self.query);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cpu_percent_needs_two_samples_and_uses_the_delta() {
        let first = CpuSample {
            idle: 0,
            kernel: 0,
            user: 0,
        };
        assert_eq!(cpu_percent(None, first), 0.0);

        // 150 ticks total, 50 idle -> 66.67% busy.
        let second = CpuSample {
            idle: 50,
            kernel: 100,
            user: 50,
        };
        let percent = cpu_percent(Some(first), second);
        assert!((percent - 66.6667).abs() < 0.01, "got {percent}");

        // No time passed: stay at zero instead of dividing by zero.
        assert_eq!(cpu_percent(Some(second), second), 0.0);
    }

    #[cfg(windows)]
    #[test]
    fn memory_reading_is_plausible() {
        let (total, used, percent) = read_memory();
        assert!(total > 0, "total physical memory must be positive");
        assert!(used <= total);
        assert!((0.0..=100.0).contains(&percent));
    }

    #[cfg(windows)]
    #[test]
    fn metrics_stay_in_range_between_reads() {
        let state = SysMetricsState::default();
        let first = read_metrics(&state);
        assert_eq!(first.cpu_percent, 0.0);
        std::thread::sleep(std::time::Duration::from_millis(60));
        let second = read_metrics(&state);
        assert!(
            (0.0..=100.0).contains(&second.cpu_percent),
            "cpu {}",
            second.cpu_percent
        );
        assert!((0.0..=100.0).contains(&second.mem_percent));
        if let Some(gpu) = second.gpu_percent {
            assert!((0.0..=100.0).contains(&gpu), "gpu {gpu}");
        }
        // `gpu_percent` may be None on machines without GPU counters.
        let _ = second.gpu_percent;
    }
}
