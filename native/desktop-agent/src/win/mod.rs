pub mod ax;
pub mod capture;
pub mod clipboard;
pub mod input;
pub mod jpeg;
pub mod monitor;
pub mod open;
pub mod probe;

use windows::Win32::System::Com::{COINIT_MULTITHREADED, CoInitializeEx};
use windows::Win32::UI::HiDpi::{
    DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, SetProcessDpiAwarenessContext,
};

pub fn init() -> Result<(), String> {
    // SAFETY: process-wide DPI awareness and MTA COM initialization before any UI/UIA/WGC object.
    unsafe {
        let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        let hr = CoInitializeEx(None, COINIT_MULTITHREADED);
        if hr.is_err() {
            return Err(format!(
                "COM init failed: {}",
                windows::core::Error::from(hr)
            ));
        }
    }
    Ok(())
}
