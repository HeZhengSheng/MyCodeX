pub mod background;
pub mod base64;
pub mod frame;
pub mod hooks;
pub mod keys;
pub mod lines;
pub mod open_links;
pub mod plan;
pub mod privacy;
pub mod protocol;
pub mod uia;
pub mod winlist;

#[cfg(windows)]
pub mod win;

use std::io::{self, BufRead, BufWriter, Write};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::thread;
use std::time::{Duration, Instant};

use serde_json::{Value, json};

use crate::hooks::Decision;
use crate::lines::Line;
use crate::plan::Mapping;
use crate::privacy::TargetBinding;
use crate::protocol::{
    AxElement, DisplayInfo, LineExecutionResult, Mode, OutgoingMessage, PROTOCOL_VERSION,
    PointerTolerance, Request, WindowSummary,
};
use crate::uia::AxAction;

pub trait AgentBackend {
    fn displays(&mut self) -> Vec<DisplayInfo>;
    fn windows(&mut self) -> Vec<WindowSummary>;
    fn cursor(&mut self) -> protocol::Point2d;
    fn find_target(&mut self, name: &str) -> Result<(TargetBinding, String), String>;
    fn capture_frame(
        &mut self,
        display_id: u32,
        region: Option<[f64; 4]>,
        private_target: Option<TargetBinding>,
        excluded_processes: &[String],
        max_width: u32,
        only_if_changed: bool,
        last_frame_hash: Option<&str>,
    ) -> Result<Value, String>;
    fn ax_tree(
        &mut self,
        target: Option<TargetBinding>,
        region: [f64; 4],
        frame: [u32; 2],
    ) -> Result<(Vec<AxElement>, Option<TargetBinding>), String>;
    fn ax_act(
        &mut self,
        target: TargetBinding,
        element: &AxElement,
        action: &AxAction,
        region: [f64; 4],
        frame: [u32; 2],
        background: bool,
    ) -> Result<&'static str, String>;
    fn execute_planned(
        &mut self,
        events: &[plan::PlannedEvent],
        mode: Mode,
        drive_consent: bool,
        target: Option<TargetBinding>,
    ) -> Result<&'static str, String>;
    fn held(&self) -> Vec<String>;
    fn release_all(&mut self) -> Result<Vec<String>, String>;
    fn let_go(&mut self) -> Result<Vec<String>, String>;
    fn copy_crop(
        &mut self,
        display_id: u32,
        private_target: Option<TargetBinding>,
        excluded_processes: &[String],
        region: [f64; 4],
        frame: [u32; 2],
        crop: [i32; 4],
    ) -> Result<(), String>;
    fn open_target(&mut self, target: &str) -> Result<(), String>;
    fn set_monitor(&mut self, enabled: bool) -> Result<(), String>;
    fn drain_monitor(
        &mut self,
        mode: Mode,
        busy: bool,
        tolerance: PointerTolerance,
    ) -> Vec<Decision>;
    fn now_mono_ms(&self) -> u64;
}

#[cfg(windows)]
pub struct WindowsBackend {
    capture: win::capture::WinCapture,
    ax: win::ax::WinAx,
    input: win::input::WinInput,
    monitor: Option<win::monitor::Monitor>,
    start: Instant,
}

#[cfg(windows)]
impl WindowsBackend {
    pub fn new() -> Result<Self, String> {
        win::init()?;
        Ok(Self {
            capture: win::capture::WinCapture::new()?,
            ax: win::ax::WinAx::new()?,
            input: win::input::WinInput::default(),
            monitor: None,
            start: Instant::now(),
        })
    }
}

#[cfg(windows)]
impl AgentBackend for WindowsBackend {
    fn displays(&mut self) -> Vec<DisplayInfo> {
        self.capture.displays()
    }

    fn windows(&mut self) -> Vec<WindowSummary> {
        win::probe::windows()
            .into_iter()
            .map(|w| WindowSummary {
                hwnd: w.hwnd,
                pid: w.pid,
                start_time: w.start_time,
                owner_pid: w.owner_pid,
                process_name: w.process_name,
                title: w.title,
                rect: w.rect,
                is_tool: w.tool,
            })
            .collect()
    }

    fn cursor(&mut self) -> protocol::Point2d {
        win::input::cursor_pos()
    }

    fn find_target(&mut self, name: &str) -> Result<(TargetBinding, String), String> {
        win::probe::find_target(name)
    }

    fn capture_frame(
        &mut self,
        display_id: u32,
        region: Option<[f64; 4]>,
        private_target: Option<TargetBinding>,
        excluded_processes: &[String],
        max_width: u32,
        only_if_changed: bool,
        last_frame_hash: Option<&str>,
    ) -> Result<Value, String> {
        let hash_filter = if only_if_changed {
            last_frame_hash
        } else {
            None
        };
        let captured = self.capture.grab_encoded(
            display_id,
            region,
            private_target,
            excluded_processes,
            max_width,
            hash_filter,
        )?;
        match captured {
            None => Ok(json!({
                "unchanged": true,
                "capturedAtMonoMs": self.now_mono_ms(),
            })),
            Some(f) => Ok(json!({
                "unchanged": false,
                "jpegBase64": base64::encode(&f.jpeg),
                "width": f.width,
                "height": f.height,
                "region": f.region,
                "frameHash": f.frame_hash,
                "owner": f.owner,
                "capturedAtMonoMs": self.now_mono_ms(),
            })),
        }
    }

    fn ax_tree(
        &mut self,
        target: Option<TargetBinding>,
        region: [f64; 4],
        frame: [u32; 2],
    ) -> Result<(Vec<AxElement>, Option<TargetBinding>), String> {
        self.ax.tree(target, region, frame)
    }

    fn ax_act(
        &mut self,
        target: TargetBinding,
        element: &AxElement,
        action: &AxAction,
        region: [f64; 4],
        frame: [u32; 2],
        background: bool,
    ) -> Result<&'static str, String> {
        self.ax
            .act(target, element, action, region, frame, background)
    }

    fn execute_planned(
        &mut self,
        events: &[plan::PlannedEvent],
        mode: Mode,
        drive_consent: bool,
        target: Option<TargetBinding>,
    ) -> Result<&'static str, String> {
        self.input.post(events, mode, drive_consent, target)
    }

    fn held(&self) -> Vec<String> {
        self.input.held_names()
    }

    fn release_all(&mut self) -> Result<Vec<String>, String> {
        self.input.release_all()
    }

    fn let_go(&mut self) -> Result<Vec<String>, String> {
        self.input.let_go()
    }

    fn copy_crop(
        &mut self,
        display_id: u32,
        private_target: Option<TargetBinding>,
        excluded_processes: &[String],
        region: [f64; 4],
        frame_size: [u32; 2],
        crop_px: [i32; 4],
    ) -> Result<(), String> {
        let cap =
            self.capture
                .grab_raw(display_id, Some(region), private_target, excluded_processes)?;
        let map = Mapping {
            region,
            frame: frame_size,
        };
        let (gx1, gy1) = map.to_global(crop_px[0], crop_px[1])?;
        let rx = (crop_px[2] as f64) * region[2] / (frame_size[0].max(1) as f64);
        let ry = (crop_px[3] as f64) * region[3] / (frame_size[1].max(1) as f64);
        let cropped = frame::crop(
            &cap.bgra,
            [cap.region[0], cap.region[1]],
            [gx1, gy1, rx.max(1.0), ry.max(1.0)],
        )?;
        win::clipboard::copy_bgra_to_clipboard(&cropped)
    }

    fn open_target(&mut self, target: &str) -> Result<(), String> {
        win::open::open_target(target)
    }

    fn set_monitor(&mut self, enabled: bool) -> Result<(), String> {
        if enabled {
            if self.monitor.is_none() {
                self.monitor = Some(win::monitor::Monitor::start()?);
            } else if let Some(m) = &mut self.monitor {
                m.reset();
            }
        } else {
            self.monitor = None;
        }
        Ok(())
    }

    fn drain_monitor(
        &mut self,
        mode: Mode,
        busy: bool,
        tolerance: PointerTolerance,
    ) -> Vec<Decision> {
        match &mut self.monitor {
            Some(m) => m.drain_decisions(mode, busy, tolerance),
            None => Vec::new(),
        }
    }

    fn now_mono_ms(&self) -> u64 {
        self.start.elapsed().as_millis() as u64
    }
}

pub struct FakeBackend {
    start: Instant,
    held: plan::Held,
    last_hash: u64,
}

impl Default for FakeBackend {
    fn default() -> Self {
        Self {
            start: Instant::now(),
            held: plan::Held::default(),
            last_hash: 0,
        }
    }
}

impl AgentBackend for FakeBackend {
    fn displays(&mut self) -> Vec<DisplayInfo> {
        vec![DisplayInfo {
            id: 1,
            width_pt: 1280.0,
            height_pt: 720.0,
            scale: 1.0,
            origin: [0.0, 0.0],
            is_primary: true,
        }]
    }

    fn windows(&mut self) -> Vec<WindowSummary> {
        vec![WindowSummary {
            hwnd: 1001,
            pid: 4242,
            start_time: 1000,
            owner_pid: 4242,
            process_name: "FixtureApp.exe".into(),
            title: "Fixture App".into(),
            rect: [100.0, 100.0, 640.0, 480.0],
            is_tool: false,
        }]
    }

    fn cursor(&mut self) -> protocol::Point2d {
        protocol::Point2d { x: 640.0, y: 360.0 }
    }

    fn find_target(&mut self, name: &str) -> Result<(TargetBinding, String), String> {
        if name.eq_ignore_ascii_case("missing") {
            return Err(format!("no visible window found for target '{name}'"));
        }
        Ok((
            TargetBinding {
                pid: 4242,
                start_time: 1000,
            },
            "FixtureApp.exe".into(),
        ))
    }

    fn capture_frame(
        &mut self,
        _display_id: u32,
        region: Option<[f64; 4]>,
        private_target: Option<TargetBinding>,
        _excluded_processes: &[String],
        _max_width: u32,
        only_if_changed: bool,
        last_frame_hash: Option<&str>,
    ) -> Result<Value, String> {
        let hash = format!("fake-frame-{:04x}", self.last_hash);
        if only_if_changed && last_frame_hash == Some(hash.as_str()) {
            return Ok(json!({
                "unchanged": true,
                "capturedAtMonoMs": self.now_mono_ms(),
            }));
        }
        self.last_hash = self.last_hash.wrapping_add(1);
        let new_hash = format!("fake-frame-{:04x}", self.last_hash);
        // Minimal 1x1 JPEG bytes header+footer for offline fake testing
        let fake_jpeg: [u8; 4] = [0xFF, 0xD8, 0xFF, 0xD9];
        Ok(json!({
            "unchanged": false,
            "jpegBase64": base64::encode(&fake_jpeg),
            "width": 1280,
            "height": 720,
            "region": region.unwrap_or([0.0, 0.0, 1280.0, 720.0]),
            "frameHash": new_hash,
            "owner": private_target,
            "capturedAtMonoMs": self.now_mono_ms(),
        }))
    }

    fn ax_tree(
        &mut self,
        target: Option<TargetBinding>,
        _region: [f64; 4],
        _frame: [u32; 2],
    ) -> Result<(Vec<AxElement>, Option<TargetBinding>), String> {
        let t = target.unwrap_or(TargetBinding {
            pid: 4242,
            start_time: 1000,
        });
        Ok((
            vec![
                AxElement {
                    id: 1,
                    role: "field".into(),
                    title: Some("Search".into()),
                    label: None,
                    value: Some(String::new()),
                    placeholder: None,
                    automation_id: Some("search-input".into()),
                    enabled: Some(true),
                    x: 200,
                    y: 160,
                    w: 300,
                    h: 32,
                },
                AxElement {
                    id: 2,
                    role: "button".into(),
                    title: Some("Search".into()),
                    label: None,
                    value: None,
                    placeholder: None,
                    automation_id: Some("search-btn".into()),
                    enabled: Some(true),
                    x: 520,
                    y: 160,
                    w: 90,
                    h: 32,
                },
            ],
            Some(t),
        ))
    }

    fn ax_act(
        &mut self,
        _target: TargetBinding,
        _element: &AxElement,
        action: &AxAction,
        _region: [f64; 4],
        _frame: [u32; 2],
        background: bool,
    ) -> Result<&'static str, String> {
        if background && matches!(action, AxAction::Focus) {
            return Err("background_focus: focusing steals foreground".into());
        }
        Ok(match action {
            AxAction::Press => "ax-press",
            AxAction::Focus => "ax-focus",
            AxAction::Insert(_) => "ax-value",
        })
    }

    fn execute_planned(
        &mut self,
        events: &[plan::PlannedEvent],
        mode: Mode,
        drive_consent: bool,
        _target: Option<TargetBinding>,
    ) -> Result<&'static str, String> {
        if mode.is_read_only() {
            return Err("bad_command: nothing is posted in this mode".into());
        }
        if mode == Mode::Drive && !drive_consent {
            return Err("drive_consent_required".into());
        }
        for ev in events {
            self.held.apply(ev);
        }
        Ok(if mode == Mode::Background {
            "pid-events"
        } else {
            "hid-events"
        })
    }

    fn held(&self) -> Vec<String> {
        self.held.names()
    }

    fn release_all(&mut self) -> Result<Vec<String>, String> {
        let names = self.held.names();
        self.held.clear();
        Ok(names)
    }

    fn let_go(&mut self) -> Result<Vec<String>, String> {
        self.release_all()
    }

    fn copy_crop(
        &mut self,
        _display_id: u32,
        _private_target: Option<TargetBinding>,
        _excluded_processes: &[String],
        _region: [f64; 4],
        _frame: [u32; 2],
        _crop: [i32; 4],
    ) -> Result<(), String> {
        Ok(())
    }

    fn open_target(&mut self, target: &str) -> Result<(), String> {
        if let Some(err) = open_links::link_error(target) {
            return Err(format!("bad_command: {err}"));
        }
        Ok(())
    }

    fn set_monitor(&mut self, _enabled: bool) -> Result<(), String> {
        Ok(())
    }

    fn drain_monitor(
        &mut self,
        _mode: Mode,
        _busy: bool,
        _tolerance: PointerTolerance,
    ) -> Vec<Decision> {
        Vec::new()
    }

    fn now_mono_ms(&self) -> u64 {
        self.start.elapsed().as_millis() as u64
    }
}

fn send_msg(out: &mut BufWriter<io::StdoutLock<'_>>, msg: &OutgoingMessage) {
    if let Ok(line) = serde_json::to_string(msg) {
        let _ = out.write_all(line.as_bytes());
        let _ = out.write_all(b"\n");
        let _ = out.flush();
    }
}

fn respond_ok(out: &mut BufWriter<io::StdoutLock<'_>>, request_id: String, data: Value) {
    send_msg(
        out,
        &OutgoingMessage::Response {
            request_id,
            ok: true,
            data: Some(data),
            error: None,
        },
    );
}

fn respond_err(out: &mut BufWriter<io::StdoutLock<'_>>, request_id: String, error: String) {
    send_msg(
        out,
        &OutgoingMessage::Response {
            request_id,
            ok: false,
            data: None,
            error: Some(error),
        },
    );
}

fn execute_lines(
    backend: &mut dyn AgentBackend,
    mode: Mode,
    drive_consent: bool,
    target: Option<TargetBinding>,
    target_app: Option<&str>,
    region: [f64; 4],
    frame: [u32; 2],
    raw_lines: &[String],
) -> Result<Vec<LineExecutionResult>, String> {
    let resolved_target = if let Some(t) = target {
        Some(t)
    } else if let Some(app) = target_app {
        Some(backend.find_target(app)?.0)
    } else {
        None
    };

    let map = Mapping { region, frame };
    let mut results = Vec::with_capacity(raw_lines.len());
    let mut cached_elements: Option<Vec<AxElement>> = None;

    for raw in raw_lines {
        let parsed = match lines::parse(raw) {
            Ok(l) => l,
            Err(e) => {
                results.push(LineExecutionResult {
                    line: raw.clone(),
                    ok: false,
                    via: "parse".into(),
                    error: Some(e),
                    planned: None,
                    element: None,
                });
                continue;
            }
        };

        if mode == Mode::Guide && parsed.posts_input() {
            results.push(LineExecutionResult {
                line: raw.clone(),
                ok: false,
                via: "guide-guard".into(),
                error: Some(
                    "guide_mode_read_only: acting commands are refused in Guide mode".into(),
                ),
                planned: None,
                element: None,
            });
            continue;
        }

        match &parsed {
            Line::NoInput { verb } => {
                results.push(LineExecutionResult {
                    line: raw.clone(),
                    ok: true,
                    via: format!("noop:{verb}"),
                    error: None,
                    planned: None,
                    element: None,
                });
            }
            Line::Release { key } if key == "all" => {
                if mode.is_read_only() {
                    results.push(LineExecutionResult {
                        line: raw.clone(),
                        ok: true,
                        via: "dry-run".into(),
                        error: None,
                        planned: Some(vec!["release all".into()]),
                        element: None,
                    });
                } else {
                    match backend.release_all() {
                        Ok(released) => results.push(LineExecutionResult {
                            line: raw.clone(),
                            ok: true,
                            via: "release-all".into(),
                            error: None,
                            planned: Some(released),
                            element: None,
                        }),
                        Err(e) => results.push(LineExecutionResult {
                            line: raw.clone(),
                            ok: false,
                            via: "release-all".into(),
                            error: Some(e),
                            planned: None,
                            element: None,
                        }),
                    }
                }
            }
            Line::Open { target: open_tgt } => {
                if mode.is_read_only() {
                    results.push(LineExecutionResult {
                        line: raw.clone(),
                        ok: true,
                        via: "dry-run".into(),
                        error: None,
                        planned: Some(vec![format!("open {open_tgt}")]),
                        element: None,
                    });
                } else {
                    match backend.open_target(open_tgt) {
                        Ok(()) => results.push(LineExecutionResult {
                            line: raw.clone(),
                            ok: true,
                            via: "shell-open".into(),
                            error: None,
                            planned: None,
                            element: None,
                        }),
                        Err(e) => results.push(LineExecutionResult {
                            line: raw.clone(),
                            ok: false,
                            via: "shell-open".into(),
                            error: Some(e),
                            planned: None,
                            element: None,
                        }),
                    }
                }
            }
            Line::Copy { x, y, w, h } => {
                if mode.is_read_only() {
                    results.push(LineExecutionResult {
                        line: raw.clone(),
                        ok: true,
                        via: "dry-run".into(),
                        error: None,
                        planned: Some(vec![format!("copy {x} {y} {w} {h}")]),
                        element: None,
                    });
                } else {
                    match backend.copy_crop(
                        1,
                        resolved_target,
                        &[],
                        region,
                        frame,
                        [*x, *y, *w, *h],
                    ) {
                        Ok(()) => results.push(LineExecutionResult {
                            line: raw.clone(),
                            ok: true,
                            via: "clipboard".into(),
                            error: None,
                            planned: None,
                            element: None,
                        }),
                        Err(e) => results.push(LineExecutionResult {
                            line: raw.clone(),
                            ok: false,
                            via: "clipboard".into(),
                            error: Some(e),
                            planned: None,
                            element: None,
                        }),
                    }
                }
            }
            Line::PressElement { n } | Line::FocusElement { n } | Line::TypeElement { n, .. } => {
                if cached_elements.is_none() {
                    let (els, _) = backend.ax_tree(resolved_target, region, frame)?;
                    cached_elements = Some(els);
                }
                let els = cached_elements.as_ref().unwrap();
                let Some(el) = els.iter().find(|e| e.id == *n).cloned() else {
                    results.push(LineExecutionResult {
                        line: raw.clone(),
                        ok: false,
                        via: "ax".into(),
                        error: Some(format!("unknown_element: #{n} not in current UIA tree")),
                        planned: None,
                        element: None,
                    });
                    continue;
                };
                let action = match &parsed {
                    Line::PressElement { .. } => AxAction::Press,
                    Line::FocusElement { .. } => AxAction::Focus,
                    Line::TypeElement { text, .. } => AxAction::Insert(text.clone()),
                    _ => unreachable!(),
                };
                let el_summary =
                    json!({ "id": el.id, "role": el.role, "title": el.title, "label": el.label });
                if mode == Mode::DryRun {
                    let verb = match &action {
                        AxAction::Press => "press",
                        AxAction::Focus => "focus",
                        AxAction::Insert(_) => "insert",
                    };
                    results.push(LineExecutionResult {
                        line: raw.clone(),
                        ok: true,
                        via: "dry-run".into(),
                        error: None,
                        planned: Some(vec![format!("ax {verb} #{n}")]),
                        element: Some(el_summary),
                    });
                    continue;
                }
                let act_target = match resolved_target {
                    Some(t) => t,
                    None => {
                        let (_, maybe_t) = backend.ax_tree(None, region, frame)?;
                        maybe_t.ok_or("no_target_app")?
                    }
                };
                match backend.ax_act(
                    act_target,
                    &el,
                    &action,
                    region,
                    frame,
                    mode == Mode::Background,
                ) {
                    Ok(via) => results.push(LineExecutionResult {
                        line: raw.clone(),
                        ok: true,
                        via: via.into(),
                        error: None,
                        planned: None,
                        element: Some(el_summary),
                    }),
                    Err(e) => results.push(LineExecutionResult {
                        line: raw.clone(),
                        ok: false,
                        via: "ax".into(),
                        error: Some(e),
                        planned: None,
                        element: Some(el_summary),
                    }),
                }
            }
            _ => {
                let events = match plan::plan(&parsed, &map) {
                    Ok(ev) => ev,
                    Err(e) => {
                        results.push(LineExecutionResult {
                            line: raw.clone(),
                            ok: false,
                            via: "plan".into(),
                            error: Some(e),
                            planned: None,
                            element: None,
                        });
                        continue;
                    }
                };
                if mode == Mode::DryRun {
                    results.push(LineExecutionResult {
                        line: raw.clone(),
                        ok: true,
                        via: "dry-run".into(),
                        error: None,
                        planned: Some(events.iter().map(ToString::to_string).collect()),
                        element: None,
                    });
                    continue;
                }
                match backend.execute_planned(&events, mode, drive_consent, resolved_target) {
                    Ok(via) => results.push(LineExecutionResult {
                        line: raw.clone(),
                        ok: true,
                        via: via.into(),
                        error: None,
                        planned: None,
                        element: None,
                    }),
                    Err(e) => results.push(LineExecutionResult {
                        line: raw.clone(),
                        ok: false,
                        via: "input".into(),
                        error: Some(e),
                        planned: None,
                        element: None,
                    }),
                }
            }
        }
    }

    Ok(results)
}

pub fn run_stdio(mut backend: Box<dyn AgentBackend>, fake_mode: bool) -> i32 {
    let stdout = io::stdout();
    let mut out = BufWriter::new(stdout.lock());

    send_msg(
        &mut out,
        &OutgoingMessage::Hello {
            version: PROTOCOL_VERSION,
            platform: if cfg!(windows) { "win32" } else { "other" },
            capabilities: vec![
                "capture",
                "ax.query",
                "ax.elements",
                "background",
                "drive",
                "hooks",
                "clipboard",
                "open",
            ],
            fake_mode,
        },
    );

    let (tx, rx) = mpsc::channel::<Option<String>>();
    thread::Builder::new()
        .name("t3-desktop-stdin".into())
        .spawn(move || {
            let stdin = io::stdin();
            for line in stdin.lock().lines() {
                match line {
                    Ok(l) => {
                        if tx.send(Some(l)).is_err() {
                            break;
                        }
                    }
                    Err(_) => break,
                }
            }
            let _ = tx.send(None);
        })
        .expect("stdin thread");

    let mut monitor_mode = Mode::DryRun;
    let mut monitor_busy = false;
    let mut monitor_tolerance = PointerTolerance::Normal;

    loop {
        for decision in backend.drain_monitor(monitor_mode, monitor_busy, monitor_tolerance) {
            let kind = match decision {
                Decision::KillAll => "escape_double",
                Decision::Interrupt => "user_input",
                Decision::Ignore => continue,
            };
            let released = backend.let_go().unwrap_or_default();
            send_msg(
                &mut out,
                &OutgoingMessage::UserEvent {
                    kind,
                    at_mono_ms: backend.now_mono_ms(),
                    released,
                },
            );
        }

        let raw = match rx.recv_timeout(Duration::from_millis(20)) {
            Ok(Some(line)) => line,
            Ok(None) => break,
            Err(RecvTimeoutError::Timeout) => continue,
            Err(RecvTimeoutError::Disconnected) => break,
        };

        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        let req: Request = match serde_json::from_str(trimmed) {
            Ok(r) => r,
            Err(e) => {
                send_msg(
                    &mut out,
                    &OutgoingMessage::Log {
                        level: "warn",
                        message: format!("invalid command JSON: {e}"),
                    },
                );
                continue;
            }
        };

        match req {
            Request::GetDisplays {
                version,
                request_id,
            } => {
                if version != PROTOCOL_VERSION {
                    respond_err(
                        &mut out,
                        request_id,
                        format!("protocol version mismatch: {version}"),
                    );
                    continue;
                }
                let displays = backend.displays();
                let cursor = backend.cursor();
                respond_ok(
                    &mut out,
                    request_id,
                    json!({ "displays": displays, "cursor": cursor }),
                );
            }
            Request::ListWindows {
                version,
                request_id,
            } => {
                if version != PROTOCOL_VERSION {
                    respond_err(
                        &mut out,
                        request_id,
                        format!("protocol version mismatch: {version}"),
                    );
                    continue;
                }
                let windows = backend.windows();
                respond_ok(&mut out, request_id, json!({ "windows": windows }));
            }
            Request::FindTarget {
                version,
                request_id,
                target_app,
            } => {
                if version != PROTOCOL_VERSION {
                    respond_err(
                        &mut out,
                        request_id,
                        format!("protocol version mismatch: {version}"),
                    );
                    continue;
                }
                match backend.find_target(&target_app) {
                    Ok((binding, process_name)) => respond_ok(
                        &mut out,
                        request_id,
                        json!({ "binding": binding, "processName": process_name }),
                    ),
                    Err(e) => respond_err(&mut out, request_id, e),
                }
            }
            Request::CaptureFrame {
                version,
                request_id,
                display_id,
                region,
                private_target,
                excluded_processes,
                max_width,
                only_if_changed,
                last_frame_hash,
            } => {
                if version != PROTOCOL_VERSION {
                    respond_err(
                        &mut out,
                        request_id,
                        format!("protocol version mismatch: {version}"),
                    );
                    continue;
                }
                match backend.capture_frame(
                    display_id,
                    region,
                    private_target,
                    &excluded_processes,
                    max_width,
                    only_if_changed,
                    last_frame_hash.as_deref(),
                ) {
                    Ok(v) => respond_ok(&mut out, request_id, v),
                    Err(e) => respond_err(&mut out, request_id, e),
                }
            }
            Request::AxTree {
                version,
                request_id,
                target,
                target_app,
                region,
                frame_width,
                frame_height,
            } => {
                if version != PROTOCOL_VERSION {
                    respond_err(
                        &mut out,
                        request_id,
                        format!("protocol version mismatch: {version}"),
                    );
                    continue;
                }
                let resolved = match (target, target_app) {
                    (Some(t), _) => Ok(Some(t)),
                    (None, Some(app)) => backend.find_target(&app).map(|(b, _)| Some(b)),
                    (None, None) => Ok(None),
                };
                match resolved.and_then(|t| backend.ax_tree(t, region, [frame_width, frame_height]))
                {
                    Ok((elements, binding)) => respond_ok(
                        &mut out,
                        request_id,
                        json!({ "elements": elements, "target": binding }),
                    ),
                    Err(e) => respond_err(&mut out, request_id, e),
                }
            }
            Request::AxAct {
                version,
                request_id,
                mode,
                target,
                element,
                action,
                text,
                region,
                frame_width,
                frame_height,
            } => {
                if version != PROTOCOL_VERSION {
                    respond_err(
                        &mut out,
                        request_id,
                        format!("protocol version mismatch: {version}"),
                    );
                    continue;
                }
                if mode.is_read_only() {
                    respond_ok(&mut out, request_id, json!({ "via": "dry-run" }));
                    continue;
                }
                let act_kind = match action.as_str() {
                    "press" => Ok(AxAction::Press),
                    "focus" => Ok(AxAction::Focus),
                    "insert" => Ok(AxAction::Insert(text.unwrap_or_default())),
                    _ => Err(format!("unknown ax action '{action}'")),
                };
                match act_kind.and_then(|a| {
                    backend.ax_act(
                        target,
                        &element,
                        &a,
                        region,
                        [frame_width, frame_height],
                        mode == Mode::Background,
                    )
                }) {
                    Ok(via) => respond_ok(&mut out, request_id, json!({ "via": via })),
                    Err(e) => respond_err(&mut out, request_id, e),
                }
            }
            Request::ExecuteLines {
                version,
                request_id,
                mode,
                drive_consent,
                target,
                target_app,
                region,
                frame_width,
                frame_height,
                lines: raw_lines,
            } => {
                if version != PROTOCOL_VERSION {
                    respond_err(
                        &mut out,
                        request_id,
                        format!("protocol version mismatch: {version}"),
                    );
                    continue;
                }
                match execute_lines(
                    backend.as_mut(),
                    mode,
                    drive_consent,
                    target,
                    target_app.as_deref(),
                    region,
                    [frame_width, frame_height],
                    &raw_lines,
                ) {
                    Ok(results) => respond_ok(
                        &mut out,
                        request_id,
                        json!({
                            "results": results,
                            "held": backend.held(),
                            "cursor": backend.cursor(),
                        }),
                    ),
                    Err(e) => respond_err(&mut out, request_id, e),
                }
            }
            Request::ReleaseAll {
                version,
                request_id,
            } => {
                if version != PROTOCOL_VERSION {
                    respond_err(
                        &mut out,
                        request_id,
                        format!("protocol version mismatch: {version}"),
                    );
                    continue;
                }
                match backend.release_all() {
                    Ok(released) => {
                        respond_ok(&mut out, request_id, json!({ "released": released }))
                    }
                    Err(e) => respond_err(&mut out, request_id, e),
                }
            }
            Request::LetGo {
                version,
                request_id,
            } => {
                if version != PROTOCOL_VERSION {
                    respond_err(
                        &mut out,
                        request_id,
                        format!("protocol version mismatch: {version}"),
                    );
                    continue;
                }
                match backend.let_go() {
                    Ok(released) => {
                        respond_ok(&mut out, request_id, json!({ "released": released }))
                    }
                    Err(e) => respond_err(&mut out, request_id, e),
                }
            }
            Request::CopyCrop {
                version,
                request_id,
                mode,
                display_id,
                private_target,
                excluded_processes,
                region,
                frame_width,
                frame_height,
                crop,
            } => {
                if version != PROTOCOL_VERSION {
                    respond_err(
                        &mut out,
                        request_id,
                        format!("protocol version mismatch: {version}"),
                    );
                    continue;
                }
                if mode.is_read_only() {
                    respond_ok(&mut out, request_id, json!({ "via": "dry-run" }));
                    continue;
                }
                match backend.copy_crop(
                    display_id,
                    private_target,
                    &excluded_processes,
                    region,
                    [frame_width, frame_height],
                    crop,
                ) {
                    Ok(()) => respond_ok(&mut out, request_id, json!({ "via": "clipboard" })),
                    Err(e) => respond_err(&mut out, request_id, e),
                }
            }
            Request::OpenTarget {
                version,
                request_id,
                mode,
                target,
            } => {
                if version != PROTOCOL_VERSION {
                    respond_err(
                        &mut out,
                        request_id,
                        format!("protocol version mismatch: {version}"),
                    );
                    continue;
                }
                if mode.is_read_only() {
                    respond_ok(&mut out, request_id, json!({ "via": "dry-run" }));
                    continue;
                }
                match backend.open_target(&target) {
                    Ok(()) => respond_ok(&mut out, request_id, json!({ "via": "shell-open" })),
                    Err(e) => respond_err(&mut out, request_id, e),
                }
            }
            Request::SetMonitorConfig {
                version,
                request_id,
                enabled,
                pointer_tolerance,
                mode,
                busy,
            } => {
                if version != PROTOCOL_VERSION {
                    respond_err(
                        &mut out,
                        request_id,
                        format!("protocol version mismatch: {version}"),
                    );
                    continue;
                }
                monitor_mode = mode;
                monitor_busy = busy;
                monitor_tolerance = pointer_tolerance;
                match backend.set_monitor(enabled) {
                    Ok(()) => respond_ok(&mut out, request_id, json!({ "enabled": enabled })),
                    Err(e) => respond_err(&mut out, request_id, e),
                }
            }
            Request::Shutdown {
                version: _,
                request_id,
            } => {
                let _ = backend.let_go();
                let _ = backend.set_monitor(false);
                if let Some(id) = request_id {
                    respond_ok(&mut out, id, json!({ "shutdown": true }));
                }
                break;
            }
        }
    }

    let _ = backend.let_go();
    let _ = backend.set_monitor(false);
    0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn guide_mode_refuses_acting_commands_and_allows_draw_noops() {
        let mut backend = FakeBackend::default();
        let res = execute_lines(
            &mut backend,
            Mode::Guide,
            true,
            None,
            None,
            [0.0, 0.0, 1280.0, 720.0],
            [1280, 720],
            &[
                "click 100 100".into(),
                r#"arrow 10 10 20 20 "here""#.into(),
                r#"say "Look here""#.into(),
            ],
        )
        .unwrap();
        assert!(!res[0].ok);
        assert!(res[0].error.as_ref().unwrap().contains("Guide mode"));
        assert!(res[1].ok);
        assert!(res[2].ok);
    }

    #[test]
    fn dry_run_plans_actions_without_posting() {
        let mut backend = FakeBackend::default();
        let res = execute_lines(
            &mut backend,
            Mode::DryRun,
            false,
            None,
            None,
            [0.0, 0.0, 1280.0, 720.0],
            [1280, 720],
            &["click 200 160".into(), "press #2".into()],
        )
        .unwrap();
        assert!(res[0].ok);
        assert_eq!(res[0].via, "dry-run");
        assert!(res[1].ok);
        assert_eq!(res[1].via, "dry-run");
    }
}
