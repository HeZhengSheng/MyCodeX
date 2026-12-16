use std::time::Duration;

use windows::Win32::Foundation::{HWND, LPARAM, POINT, WPARAM};
use windows::Win32::Graphics::Gdi::ScreenToClient;
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, INPUT, INPUT_0, INPUT_KEYBOARD, INPUT_MOUSE, KEYBD_EVENT_FLAGS, KEYBDINPUT,
    MAPVK_VK_TO_VSC, MOUSE_EVENT_FLAGS, MOUSEINPUT, MapVirtualKeyW, SendInput, VIRTUAL_KEY,
};
use windows::Win32::UI::WindowsAndMessaging::{
    GUITHREADINFO, GetCursorPos, GetForegroundWindow, GetGUIThreadInfo, GetSystemMetrics,
    GetWindowThreadProcessId, PostMessageW, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN,
    SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN, WindowFromPoint,
};

use super::{monitor, probe};
use crate::background::{self, Msg};
use crate::keys::{self, EXTRA_INFO, Record};
use crate::plan::{Held, PlannedEvent};
use crate::privacy::TargetBinding;
use crate::protocol::{Mode, Point2d};
use crate::winlist;

#[derive(Default)]
pub struct WinInput {
    held: Held,
}

fn err(what: &'static str) -> impl Fn(windows::core::Error) -> String {
    move |e| format!("input: {what}: {e}")
}

fn owned_by(h: HWND, target: TargetBinding) -> bool {
    !h.0.is_null()
        && probe::pid_of(h) == target.pid
        && probe::start_time(target.pid) == Some(target.start_time)
}

fn focus_window(target: TargetBinding) -> Result<HWND, String> {
    let windows = probe::windows();
    let top = windows
        .into_iter()
        .rev()
        .find(|w| w.owner_pid == target.pid && w.start_time == target.start_time)
        .map(|w| probe::hwnd(w.hwnd))
        .ok_or("off_target_window")?;
    let top = probe::hwnd(probe::owner_of(top).1);
    // SAFETY: plain read-only GUI thread queries on a verified target window.
    unsafe {
        let thread = GetWindowThreadProcessId(top, None);
        let mut gui = GUITHREADINFO {
            cbSize: size_of::<GUITHREADINFO>() as u32,
            ..Default::default()
        };
        let candidates = if GetGUIThreadInfo(thread, &mut gui).is_ok() {
            [gui.hwndFocus, gui.hwndCaret, gui.hwndActive].map(|h| h.0 as isize)
        } else {
            [0; 3]
        };
        let h = probe::hwnd(winlist::first_window(&candidates, top.0 as isize));
        if !owned_by(h, target) {
            return Err("off_target_window".into());
        }
        Ok(h)
    }
}

fn post(h: HWND, msg: u32, wparam: usize, lparam: isize) -> Result<(), String> {
    // SAFETY: window ownership was checked before calling PostMessageW.
    unsafe { PostMessageW(Some(h), msg, WPARAM(wparam), LPARAM(lparam)) }.map_err(err("post"))
}

fn run_background(events: &[PlannedEvent], target: TargetBinding) -> Result<&'static str, String> {
    let msgs = background::messages(events)?;
    let mut focus: Option<HWND> = None;
    for m in msgs {
        match m {
            Msg::Mouse { msg, x, y, wparam } => {
                let screen = POINT {
                    x: x.floor() as i32,
                    y: y.floor() as i32,
                };
                // SAFETY: WindowFromPoint is read-only; result is ownership-checked.
                let h = unsafe { WindowFromPoint(screen) };
                if !owned_by(h, target) {
                    return Err("off_target_window".into());
                }
                let mut client = screen;
                // SAFETY: valid HWND and out POINT.
                unsafe {
                    let _ = ScreenToClient(h, &mut client);
                }
                post(h, msg, wparam, background::point_lparam(client.x, client.y))?;
            }
            Msg::Wheel { msg, x, y, delta } => {
                let screen = POINT {
                    x: x.floor() as i32,
                    y: y.floor() as i32,
                };
                // SAFETY: WindowFromPoint is read-only; result is ownership-checked.
                let h = unsafe { WindowFromPoint(screen) };
                if !owned_by(h, target) {
                    return Err("off_target_window".into());
                }
                post(
                    h,
                    msg,
                    ((delta as u16) as usize) << 16,
                    background::point_lparam(screen.x, screen.y),
                )?;
            }
            Msg::Key { msg, vk } => {
                let h = match focus {
                    Some(h) => h,
                    None => *focus.insert(focus_window(target)?),
                };
                // SAFETY: pure VK-to-scan lookup.
                let scan = unsafe { MapVirtualKeyW(vk as u32, MAPVK_VK_TO_VSC) };
                let extended = keys::EXTENDED_VKS.contains(&vk);
                post(
                    h,
                    msg,
                    vk as usize,
                    background::key_lparam(msg, scan, extended),
                )?;
            }
            Msg::Char { unit } => {
                let h = match focus {
                    Some(h) => h,
                    None => *focus.insert(focus_window(target)?),
                };
                post(h, background::WM_CHAR, unit as usize, 1)?;
            }
            Msg::Sleep { ms } => std::thread::sleep(Duration::from_millis(ms)),
        }
    }
    Ok("pid-events")
}

fn to_win_input(r: &Record) -> Option<INPUT> {
    Some(match *r {
        Record::Mouse {
            dx,
            dy,
            data,
            flags,
        } => INPUT {
            r#type: INPUT_MOUSE,
            Anonymous: INPUT_0 {
                mi: MOUSEINPUT {
                    dx,
                    dy,
                    mouseData: data as u32,
                    dwFlags: MOUSE_EVENT_FLAGS(flags),
                    time: 0,
                    dwExtraInfo: EXTRA_INFO,
                },
            },
        },
        Record::Key { vk, scan, flags } => INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: VIRTUAL_KEY(vk),
                    wScan: scan,
                    dwFlags: KEYBD_EVENT_FLAGS(flags),
                    time: 0,
                    dwExtraInfo: EXTRA_INFO,
                },
            },
        },
        Record::Sleep { .. } => return None,
    })
}

fn send_records(records: &[Record]) -> usize {
    let inputs: Vec<INPUT> = records.iter().filter_map(to_win_input).collect();
    if inputs.is_empty() {
        return records.len();
    }
    // SAFETY: fully initialized INPUT structs.
    unsafe { SendInput(&inputs, size_of::<INPUT>() as i32) as usize }
}

fn virtual_screen() -> keys::VirtualScreen {
    // SAFETY: read-only virtual screen metrics.
    unsafe {
        [
            GetSystemMetrics(SM_XVIRTUALSCREEN),
            GetSystemMetrics(SM_YVIRTUALSCREEN),
            GetSystemMetrics(SM_CXVIRTUALSCREEN),
            GetSystemMetrics(SM_CYVIRTUALSCREEN),
        ]
    }
}

pub fn cursor_pos() -> Point2d {
    let mut pt = POINT::default();
    // SAFETY: plain out pointer.
    unsafe {
        let _ = GetCursorPos(&mut pt);
    }
    Point2d {
        x: pt.x as f64,
        y: pt.y as f64,
    }
}

impl WinInput {
    pub fn held_names(&self) -> Vec<String> {
        self.held.names()
    }

    pub fn post(
        &mut self,
        events: &[PlannedEvent],
        mode: Mode,
        drive_consent: bool,
        target: Option<TargetBinding>,
    ) -> Result<&'static str, String> {
        match mode {
            Mode::Background => run_background(events, target.ok_or("no_target_app")?),
            Mode::Drive => {
                if !drive_consent {
                    return Err(
                        "drive_consent_required: Drive mode requires explicit consent".into(),
                    );
                }
                self.drive(events, target)
            }
            Mode::DryRun | Mode::Guide => Err("bad_command: nothing is posted in this mode".into()),
        }
    }

    fn drive(
        &mut self,
        events: &[PlannedEvent],
        target: Option<TargetBinding>,
    ) -> Result<&'static str, String> {
        // SAFETY: read-only key state query.
        keys::modifier_guard(
            &|vk| unsafe { GetAsyncKeyState(vk as i32) } < 0,
            &keys::held_vks(&self.held),
        )?;

        if let Some(target) = target {
            let mut cursor = POINT::default();
            // SAFETY: plain read-only queries.
            let (cursor, front) = unsafe {
                let _ = GetCursorPos(&mut cursor);
                (cursor, GetForegroundWindow())
            };
            let on_target = |x: f64, y: f64| {
                // SAFETY: read-only window lookup checked against target.
                owned_by(
                    unsafe {
                        WindowFromPoint(POINT {
                            x: x.floor() as i32,
                            y: y.floor() as i32,
                        })
                    },
                    target,
                )
            };
            keys::require_on_target(
                events,
                (cursor.x as f64, cursor.y as f64),
                &on_target,
                owned_by(front, target),
            )?;
        }

        let screen = virtual_screen();
        let user_input = monitor::user_input_count;
        // SAFETY: read-only key state query.
        let modifiers = |held: &Held| {
            keys::modifier_guard(
                &|vk| unsafe { GetAsyncKeyState(vk as i32) } < 0,
                &keys::held_vks(held),
            )
        };
        // SAFETY: plain read.
        let front = || unsafe { GetForegroundWindow() }.0 as isize;
        let on_target = |w: isize| target.is_none_or(|t| owned_by(HWND(w as *mut _), t));
        let mut watch = keys::TypingWatch::new(&user_input, &modifiers, &front, &on_target);

        let recs = keys::records(events, screen)?;
        for (ev, rec) in events.iter().zip(std::iter::repeat(())) {
            let _ = (ev, rec);
        }
        // Track held state and execute chunk by chunk, pausing between keystrokes to catch takeover/Esc.
        let mut idx = 0;
        while idx < recs.len() {
            match recs[idx] {
                Record::Sleep { ms } => {
                    std::thread::sleep(Duration::from_millis(ms));
                    watch.check(&self.held)?;
                    idx += 1;
                }
                _ => {
                    let batch_end = recs[idx..]
                        .iter()
                        .position(|r| matches!(r, Record::Sleep { .. }))
                        .map(|p| idx + p)
                        .unwrap_or(recs.len());
                    for r in &recs[idx..batch_end] {
                        if matches!(r, Record::Key { .. }) {
                            watch.check(&self.held)?;
                        }
                        if send_records(std::slice::from_ref(r)) != 1 {
                            let _ = self.let_go();
                            return Err("send_input_blocked: Windows refused input (foreground window may be elevated)".into());
                        }
                        if matches!(r, Record::Key { .. }) {
                            std::thread::sleep(Duration::from_millis(keys::KEY_TYPING_PAUSE_MS));
                        }
                    }
                    idx = batch_end;
                }
            }
        }
        for ev in events {
            self.held.apply(ev);
        }
        Ok("hid-events")
    }

    pub fn release_all(&mut self) -> Result<Vec<String>, String> {
        self.release_with(keys::release_records)
    }

    pub fn let_go(&mut self) -> Result<Vec<String>, String> {
        self.release_with(keys::let_go_records)
    }

    fn release_with(
        &mut self,
        builder: fn(&Held, keys::VirtualScreen) -> Vec<Record>,
    ) -> Result<Vec<String>, String> {
        if self.held.is_empty() {
            return Ok(Vec::new());
        }
        let names = self.held.names();
        let screen = virtual_screen();
        let recs = builder(&self.held, screen);
        self.held.clear();
        if send_records(&recs) < recs.len() {
            return Err("release_input_incomplete".into());
        }
        Ok(names)
    }
}
