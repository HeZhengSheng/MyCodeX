use crate::privacy::{TargetBinding, WindowInfo};

pub const FRAME_HOST_CLASS: &str = "ApplicationFrameWindow";
pub const CORE_WINDOW_CLASS: &str = "Windows.UI.Core.CoreWindow";
pub const FRAME_HOST_IMAGE: &str = "ApplicationFrameHost.exe";

pub fn stale_monitor_keys(old: &[(isize, [i32; 4])], new: &[(isize, [i32; 4])]) -> Vec<isize> {
    let mut stale = Vec::new();
    for (i, (handle, rect)) in old.iter().enumerate() {
        let survives = new.get(i).is_some_and(|(h, r)| h == handle && r == rect);
        if !survives {
            stale.push(-((i as isize) + 1));
        }
    }
    stale
}

pub fn filetime(low: u32, high: u32) -> u64 {
    ((high as u64) << 32) | (low as u64)
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct RawWindow {
    pub hwnd: isize,
    pub pid: u32,
    pub visible: bool,
    pub cloaked: bool,
    pub iconic: bool,
    pub tool: bool,
    pub bounds: [i32; 4],
    pub class: String,
    pub title: String,
    pub hosted: Vec<(String, u32, isize)>,
    pub frame_host: bool,
}

pub fn is_frame_host_image(image_path: &str) -> bool {
    image_path
        .rsplit(['\\', '/'])
        .next()
        .is_some_and(|f| f.eq_ignore_ascii_case(FRAME_HOST_IMAGE))
}

pub fn owner(w: &RawWindow) -> (u32, isize) {
    if w.class == FRAME_HOST_CLASS
        && w.frame_host
        && let Some((_, pid, hwnd)) = w
            .hosted
            .iter()
            .find(|(class, pid, _)| class == CORE_WINDOW_CLASS && *pid != w.pid)
    {
        return (*pid, *hwnd);
    }
    (w.pid, w.hwnd)
}

impl RawWindow {
    pub fn on_screen(&self) -> bool {
        self.visible
            && !self.cloaked
            && !self.iconic
            && self.bounds[2] > self.bounds[0]
            && self.bounds[3] > self.bounds[1]
    }

    pub fn rect(&self) -> [f64; 4] {
        let [l, t, r, b] = self.bounds;
        [l as f64, t as f64, (r - l) as f64, (b - t) as f64]
    }
}

pub fn process_basename(image_path: &str) -> String {
    image_path
        .rsplit(['\\', '/'])
        .next()
        .unwrap_or(image_path)
        .to_string()
}

pub fn matches_process_name(image_path: &str, name: &str) -> bool {
    let needle = name
        .trim()
        .rsplit(['\\', '/'])
        .next()
        .unwrap_or(name)
        .trim_end_matches(".exe");
    if needle.is_empty() {
        return false;
    }
    let actual = process_basename(image_path);
    let actual_stem = actual.trim_end_matches(".exe");
    actual_stem.eq_ignore_ascii_case(needle) || actual.eq_ignore_ascii_case(name.trim())
}

pub fn window_infos(
    raw: &[RawWindow],
    start_time: &dyn Fn(u32) -> Option<u64>,
    image_path: &dyn Fn(u32) -> Option<String>,
) -> Vec<WindowInfo> {
    let mut out = Vec::new();
    for w in raw {
        if !w.on_screen() {
            continue;
        }
        let (owner_pid, _ax_hwnd) = owner(w);
        let Some(st) = start_time(owner_pid) else {
            continue;
        };
        let proc_name = image_path(owner_pid)
            .map(|p| process_basename(&p))
            .unwrap_or_default();
        out.push(WindowInfo {
            hwnd: w.hwnd,
            pid: w.pid,
            start_time: st,
            owner_pid,
            process_name: proc_name,
            title: w.title.clone(),
            rect: w.rect(),
            tool: w.tool,
        });
    }
    out
}

pub fn find_target(
    windows: &[WindowInfo],
    name: &str,
    image_path: &dyn Fn(u32) -> Option<String>,
) -> Result<(TargetBinding, String), String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("empty target app name".into());
    }
    for w in windows {
        if !w.tool
            && let Some(path) = image_path(w.owner_pid)
            && matches_process_name(&path, trimmed)
        {
            return Ok((
                TargetBinding {
                    pid: w.owner_pid,
                    start_time: w.start_time,
                },
                process_basename(&path),
            ));
        }
    }
    // Fallback to matching window title substring (case-insensitive) if executable name did not match.
    let needle_lower = trimmed.to_ascii_lowercase();
    for w in windows {
        if !w.tool && w.title.to_ascii_lowercase().contains(&needle_lower) {
            return Ok((
                TargetBinding {
                    pid: w.owner_pid,
                    start_time: w.start_time,
                },
                w.process_name.clone(),
            ));
        }
    }
    Err(format!("no visible window found for target '{trimmed}'"))
}

pub fn first_window(candidates: &[isize], fallback: isize) -> isize {
    candidates
        .iter()
        .copied()
        .find(|&h| h != 0)
        .unwrap_or(fallback)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn attributes_store_frame_to_core_window_owner() {
        let w = RawWindow {
            hwnd: 100,
            pid: 500,
            frame_host: true,
            class: FRAME_HOST_CLASS.into(),
            hosted: vec![(CORE_WINDOW_CLASS.into(), 900, 101)],
            ..Default::default()
        };
        assert_eq!(owner(&w), (900, 101));
    }

    #[test]
    fn matches_process_with_or_without_exe_suffix() {
        assert!(matches_process_name(
            r"C:\Windows\System32\notepad.exe",
            "notepad"
        ));
        assert!(matches_process_name(
            r"C:\Windows\System32\notepad.exe",
            "Notepad.exe"
        ));
        assert!(!matches_process_name(
            r"C:\Windows\System32\notepad.exe",
            "calc"
        ));
    }
}
