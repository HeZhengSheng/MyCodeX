use crate::protocol::{Mode, PointerTolerance};

pub const EVENT_TAG: i64 = 0x05C7_D1FE;
pub const ESCAPE_WINDOW_S: f64 = 1.0;

pub const WM_KEYDOWN: u32 = 0x0100;
pub const WM_SYSKEYDOWN: u32 = 0x0104;
pub const WM_MOUSEMOVE: u32 = 0x0200;
pub const WM_LBUTTONDOWN: u32 = 0x0201;
pub const WM_RBUTTONDOWN: u32 = 0x0204;
pub const WM_MBUTTONDOWN: u32 = 0x0207;
pub const WM_MOUSEWHEEL: u32 = 0x020A;
pub const WM_MOUSEHWHEEL: u32 = 0x020E;

pub const VK_ESCAPE: u32 = 0x1B;

#[derive(Debug, Clone, PartialEq)]
pub enum UserEvent {
    EscapeDown { at_s: f64 },
    KeyDown { at_s: f64 },
    MouseButton { at_s: f64 },
    MouseMove { at_s: f64 },
    HooksLost { at_s: f64 },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Decision {
    Ignore,
    Interrupt,
    KillAll,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Pumped {
    Message,
    Quit,
    Failed,
}

pub fn pumped(ret: i32) -> Pumped {
    if ret > 0 {
        Pumped::Message
    } else if ret == 0 {
        Pumped::Quit
    } else {
        Pumped::Failed
    }
}

pub fn keyboard(msg: u32, vk: u32, extra_info: usize, at_s: f64) -> Option<UserEvent> {
    if extra_info as i64 == EVENT_TAG {
        return None;
    }
    if msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN {
        if vk == VK_ESCAPE {
            return Some(UserEvent::EscapeDown { at_s });
        }
        return Some(UserEvent::KeyDown { at_s });
    }
    None
}

pub fn mouse(msg: u32, extra_info: usize, at_s: f64) -> Option<UserEvent> {
    if extra_info as i64 == EVENT_TAG {
        return None;
    }
    match msg {
        WM_LBUTTONDOWN | WM_RBUTTONDOWN | WM_MBUTTONDOWN | WM_MOUSEWHEEL | WM_MOUSEHWHEEL => {
            Some(UserEvent::MouseButton { at_s })
        }
        WM_MOUSEMOVE => Some(UserEvent::MouseMove { at_s }),
        _ => None,
    }
}

pub fn counts_as_user_input(event: &UserEvent, tolerance: PointerTolerance) -> bool {
    match event {
        UserEvent::EscapeDown { .. }
        | UserEvent::KeyDown { .. }
        | UserEvent::MouseButton { .. }
        | UserEvent::HooksLost { .. } => true,
        UserEvent::MouseMove { .. } => tolerance == PointerTolerance::Normal,
    }
}

#[derive(Debug, Default)]
pub struct KillSwitch {
    last_escape_s: Option<f64>,
    stopped: bool,
}

impl KillSwitch {
    pub fn observe(&mut self, event: &UserEvent) -> bool {
        match *event {
            UserEvent::EscapeDown { at_s } => {
                if let Some(prev) = self.last_escape_s
                    && at_s - prev <= ESCAPE_WINDOW_S
                {
                    self.stopped = true;
                    self.last_escape_s = None;
                    return true;
                }
                self.last_escape_s = Some(at_s);
                false
            }
            UserEvent::HooksLost { .. } => {
                self.stopped = true;
                true
            }
            _ => false,
        }
    }

    pub fn reset(&mut self) {
        self.last_escape_s = None;
        self.stopped = false;
    }

    pub fn is_stopped(&self) -> bool {
        self.stopped
    }
}

#[derive(Debug, Default)]
pub struct InputArbiter {
    kill: KillSwitch,
}

impl InputArbiter {
    pub fn observe(
        &mut self,
        event: &UserEvent,
        mode: Mode,
        busy: bool,
        tolerance: PointerTolerance,
    ) -> Decision {
        if self.kill.observe(event) {
            return Decision::KillAll;
        }
        if !busy || matches!(mode, Mode::Background | Mode::Guide) {
            return Decision::Ignore;
        }
        if counts_as_user_input(event, tolerance) {
            Decision::Interrupt
        } else {
            Decision::Ignore
        }
    }

    pub fn reset(&mut self) {
        self.kill.reset();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn double_escape_triggers_kill_all_even_in_background() {
        let mut arb = InputArbiter::default();
        assert_eq!(
            arb.observe(
                &UserEvent::EscapeDown { at_s: 1.0 },
                Mode::Background,
                false,
                PointerTolerance::Normal
            ),
            Decision::Ignore
        );
        assert_eq!(
            arb.observe(
                &UserEvent::EscapeDown { at_s: 1.4 },
                Mode::Background,
                false,
                PointerTolerance::Normal
            ),
            Decision::KillAll
        );
    }

    #[test]
    fn assistive_mode_ignores_mouse_drift_but_takes_over_on_click() {
        let mut arb = InputArbiter::default();
        assert_eq!(
            arb.observe(
                &UserEvent::MouseMove { at_s: 1.0 },
                Mode::Drive,
                true,
                PointerTolerance::Assistive
            ),
            Decision::Ignore
        );
        assert_eq!(
            arb.observe(
                &UserEvent::MouseButton { at_s: 1.1 },
                Mode::Drive,
                true,
                PointerTolerance::Assistive
            ),
            Decision::Interrupt
        );
    }

    #[test]
    fn tagged_agent_events_are_ignored() {
        assert!(keyboard(WM_KEYDOWN, VK_ESCAPE, EVENT_TAG as usize, 1.0).is_none());
        assert!(mouse(WM_MOUSEMOVE, EVENT_TAG as usize, 1.0).is_none());
    }
}
