use std::path::PathBuf;

use windows::Win32::UI::Shell::ShellExecuteW;
use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
use windows::core::{PCWSTR, w};

use crate::open_links;

fn resolve_target(raw: &str) -> String {
    let trimmed = raw.trim();
    if let Ok(profile) = std::env::var("USERPROFILE") {
        let base = PathBuf::from(profile);
        let mapped = match trimmed.to_ascii_lowercase().as_str() {
            "downloads" => Some(base.join("Downloads")),
            "documents" => Some(base.join("Documents")),
            "desktop" => Some(base.join("Desktop")),
            "pictures" => Some(base.join("Pictures")),
            _ => None,
        };
        if let Some(p) = mapped
            && p.exists()
        {
            return p.to_string_lossy().into_owned();
        }
    }
    let lower = trimmed.to_ascii_lowercase();
    if !lower.contains([':', '\\', '/']) {
        match lower.as_str() {
            "notepad" => return "notepad.exe".into(),
            "calculator" | "calc" => return "calc.exe".into(),
            "explorer" | "file explorer" => return "explorer.exe".into(),
            "settings" | "windows settings" => return "ms-settings:".into(),
            "edge" | "microsoft edge" => return "msedge.exe".into(),
            "chrome" | "google chrome" => return "chrome.exe".into(),
            "cmd" | "command prompt" => return "cmd.exe".into(),
            "powershell" | "terminal" | "windows terminal" => return "wt.exe".into(),
            _ => {}
        }
    }
    trimmed.to_string()
}

pub fn open_target(raw: &str) -> Result<(), String> {
    if let Some(err) = open_links::link_error(raw) {
        return Err(format!("bad_command: {err}"));
    }
    let resolved = resolve_target(raw);
    let wide: Vec<u16> = resolved.encode_utf16().chain(Some(0)).collect();
    // SAFETY: wide is NUL-terminated for the ShellExecuteW call.
    let res = unsafe {
        ShellExecuteW(
            None,
            w!("open"),
            PCWSTR(wide.as_ptr()),
            PCWSTR::null(),
            PCWSTR::null(),
            SW_SHOWNORMAL,
        )
    };
    if (res.0 as isize) <= 32 {
        return Err(format!(
            "open_failed: could not open '{resolved}' (code {})",
            res.0 as isize
        ));
    }
    Ok(())
}
