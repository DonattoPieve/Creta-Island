// Uso de CPU e RAM pela API do Windows, sem dependências.
use std::sync::Mutex;

use serde::Serialize;
use windows_sys::Win32::Foundation::FILETIME;
use windows_sys::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
use windows_sys::Win32::System::Threading::GetSystemTimes;

#[derive(Serialize)]
pub struct Stats {
    cpu: f64,
    ram: f64,
}

static LAST: Mutex<(u64, u64)> = Mutex::new((0, 0)); // (ocioso, total) da leitura anterior

fn ft(f: FILETIME) -> u64 {
    (f.dwHighDateTime as u64) << 32 | f.dwLowDateTime as u64
}

#[tauri::command]
pub fn sys_stats() -> Stats {
    let zero = FILETIME { dwLowDateTime: 0, dwHighDateTime: 0 };
    let (mut idle, mut kernel, mut user) = (zero, zero, zero);
    let mut cpu = 0.0;
    if unsafe { GetSystemTimes(&mut idle, &mut kernel, &mut user) } != 0 {
        // kernel já inclui o tempo ocioso
        let (idle, total) = (ft(idle), ft(kernel) + ft(user));
        let mut last = LAST.lock().unwrap();
        let (di, dt) = (idle.saturating_sub(last.0), total.saturating_sub(last.1));
        if last.1 > 0 && dt > 0 {
            cpu = (1.0 - di as f64 / dt as f64) * 100.0;
        }
        *last = (idle, total);
    }
    let mut mem: MEMORYSTATUSEX = unsafe { std::mem::zeroed() };
    mem.dwLength = size_of::<MEMORYSTATUSEX>() as u32;
    let ram = if unsafe { GlobalMemoryStatusEx(&mut mem) } != 0 { mem.dwMemoryLoad as f64 } else { 0.0 };
    Stats { cpu: cpu.clamp(0.0, 100.0), ram }
}
