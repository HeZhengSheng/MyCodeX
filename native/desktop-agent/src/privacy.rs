pub use crate::protocol::{AxElement, TargetBinding};

#[derive(Debug, Clone, PartialEq)]
pub struct WindowInfo {
    pub hwnd: isize,
    pub pid: u32,
    pub start_time: u64,
    pub owner_pid: u32,
    pub process_name: String,
    pub title: String,
    pub rect: [f64; 4],
    pub tool: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub struct AxNode {
    pub element: AxElement,
    pub pid: u32,
    pub start_time: u64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct CaptureLayer {
    pub hwnd: isize,
    pub keep: [f64; 4],
}

#[derive(Debug, Clone, PartialEq)]
pub struct CapturePlan {
    pub region: [f64; 4],
    pub layers: Vec<CaptureLayer>,
    pub mask_rects: Vec<[f64; 4]>,
}

pub trait ProcessProbe {
    fn start_time(&self, pid: u32) -> Option<u64>;
}

pub fn matches_target(binding: TargetBinding, pid: u32, start_time: u64) -> bool {
    binding.pid == pid && binding.start_time == start_time
}

pub fn intersect_rect(a: [f64; 4], b: [f64; 4]) -> Option<[f64; 4]> {
    let x1 = a[0].max(b[0]);
    let y1 = a[1].max(b[1]);
    let x2 = (a[0] + a[2]).min(b[0] + b[2]);
    let y2 = (a[1] + a[3]).min(b[1] + b[3]);
    (x2 > x1 && y2 > y1).then_some([x1, y1, x2 - x1, y2 - y1])
}

pub fn is_excluded_process(process_name: &str, excluded: &[String]) -> bool {
    if excluded.is_empty() {
        return false;
    }
    let normalized = process_name
        .rsplit(['\\', '/'])
        .next()
        .unwrap_or(process_name)
        .trim_end_matches(".exe");
    excluded.iter().any(|item| {
        let needle = item
            .trim()
            .rsplit(['\\', '/'])
            .next()
            .unwrap_or(item)
            .trim_end_matches(".exe");
        !needle.is_empty() && normalized.eq_ignore_ascii_case(needle)
    })
}

pub fn build_capture_plan(
    region: [f64; 4],
    windows: &[WindowInfo],
    private_target: Option<TargetBinding>,
    excluded_processes: &[String],
    probe: &dyn ProcessProbe,
) -> Result<CapturePlan, String> {
    if let Some(target) = private_target {
        if probe.start_time(target.pid) != Some(target.start_time) {
            return Err("private_target_exited".into());
        }
        // Paint bottom-to-top so topmost target window wins.
        let mut layers = Vec::new();
        for w in windows.iter().rev() {
            if matches_target(target, w.owner_pid, w.start_time)
                && let Some(keep) = intersect_rect(region, w.rect)
            {
                layers.push(CaptureLayer { hwnd: w.hwnd, keep });
            }
        }
        if layers.is_empty() {
            return Err("private_target_no_visible_window".into());
        }
        return Ok(CapturePlan {
            region,
            layers,
            mask_rects: Vec::new(),
        });
    }

    let mut mask_rects = Vec::new();
    for w in windows {
        if is_excluded_process(&w.process_name, excluded_processes)
            && let Some(clipped) = intersect_rect(region, w.rect)
        {
            mask_rects.push(clipped);
        }
    }
    Ok(CapturePlan {
        region,
        layers: Vec::new(),
        mask_rects,
    })
}

pub fn filter_ax_nodes(
    nodes: Vec<AxNode>,
    target: TargetBinding,
    probe: &dyn ProcessProbe,
) -> Vec<AxElement> {
    if probe.start_time(target.pid) != Some(target.start_time) {
        return Vec::new();
    }
    nodes
        .into_iter()
        .filter(|n| matches_target(target, n.pid, n.start_time))
        .map(|n| n.element)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    struct FakeProbe(u32, u64);
    impl ProcessProbe for FakeProbe {
        fn start_time(&self, pid: u32) -> Option<u64> {
            (pid == self.0).then_some(self.1)
        }
    }

    #[test]
    fn private_plan_keeps_only_target_windows_bottom_to_top() {
        let windows = vec![
            WindowInfo {
                hwnd: 1,
                pid: 10,
                start_time: 100,
                owner_pid: 10,
                process_name: "notepad.exe".into(),
                title: "Top".into(),
                rect: [10.0, 10.0, 100.0, 100.0],
                tool: false,
            },
            WindowInfo {
                hwnd: 2,
                pid: 20,
                start_time: 200,
                owner_pid: 20,
                process_name: "secret.exe".into(),
                title: "Secret".into(),
                rect: [20.0, 20.0, 100.0, 100.0],
                tool: false,
            },
            WindowInfo {
                hwnd: 3,
                pid: 10,
                start_time: 100,
                owner_pid: 10,
                process_name: "notepad.exe".into(),
                title: "Bottom".into(),
                rect: [0.0, 0.0, 200.0, 200.0],
                tool: false,
            },
        ];
        let plan = build_capture_plan(
            [0.0, 0.0, 500.0, 500.0],
            &windows,
            Some(TargetBinding {
                pid: 10,
                start_time: 100,
            }),
            &[],
            &FakeProbe(10, 100),
        )
        .unwrap();
        assert_eq!(
            plan.layers.iter().map(|l| l.hwnd).collect::<Vec<_>>(),
            vec![3, 1]
        );
    }

    #[test]
    fn excluded_apps_generate_mask_rects_in_full_screen() {
        let windows = vec![WindowInfo {
            hwnd: 2,
            pid: 20,
            start_time: 200,
            owner_pid: 20,
            process_name: "C:\\Program Files\\1Password\\1Password.exe".into(),
            title: "Vault".into(),
            rect: [50.0, 50.0, 300.0, 200.0],
            tool: false,
        }];
        let plan = build_capture_plan(
            [0.0, 0.0, 1000.0, 800.0],
            &windows,
            None,
            &["1password".into()],
            &FakeProbe(20, 200),
        )
        .unwrap();
        assert_eq!(plan.mask_rects, vec![[50.0, 50.0, 300.0, 200.0]]);
    }
}
