use crate::hooks::EVENT_TAG;
use crate::lines::Button;
use crate::plan::{Held, PlannedEvent};

pub const EXTRA_INFO: usize = EVENT_TAG as usize;

pub const KEYEVENTF_EXTENDEDKEY: u32 = 0x0001;
pub const KEYEVENTF_KEYUP: u32 = 0x0002;
pub const KEYEVENTF_UNICODE: u32 = 0x0004;

pub const MOUSEEVENTF_MOVE: u32 = 0x0001;
pub const MOUSEEVENTF_LEFTDOWN: u32 = 0x0002;
pub const MOUSEEVENTF_LEFTUP: u32 = 0x0004;
pub const MOUSEEVENTF_RIGHTDOWN: u32 = 0x0008;
pub const MOUSEEVENTF_RIGHTUP: u32 = 0x0010;
pub const MOUSEEVENTF_MIDDLEDOWN: u32 = 0x0020;
pub const MOUSEEVENTF_MIDDLEUP: u32 = 0x0040;
pub const MOUSEEVENTF_WHEEL: u32 = 0x0800;
pub const MOUSEEVENTF_HWHEEL: u32 = 0x1000;
pub const MOUSEEVENTF_VIRTUALDESK: u32 = 0x4000;
pub const MOUSEEVENTF_ABSOLUTE: u32 = 0x8000;

pub const VK_RETURN: u16 = 0x0D;
pub const VK_TAB: u16 = 0x09;
pub const VK_ESCAPE: u16 = 0x1B;
pub const VK_BACK: u16 = 0x08;
pub const VK_SPACE: u16 = 0x20;
pub const VK_SHIFT: u16 = 0x10;
pub const VK_CONTROL: u16 = 0x11;
pub const VK_MENU: u16 = 0x12;
pub const VK_LWIN: u16 = 0x5B;
pub const VK_RWIN: u16 = 0x5C;
pub const VK_LSHIFT: u16 = 0xA0;
pub const VK_RSHIFT: u16 = 0xA1;
pub const VK_LCONTROL: u16 = 0xA2;
pub const VK_RCONTROL: u16 = 0xA3;
pub const VK_LMENU: u16 = 0xA4;
pub const VK_RMENU: u16 = 0xA5;

pub const WHEEL_DELTA: i32 = 120;
pub const KEY_TYPING_PAUSE_MS: u64 = 12;

pub const EXTENDED_VKS: &[u16] = &[
    0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x28, 0x2D, 0x2E, 0x5B, 0x5C, 0x5D, 0xA3, 0xA5, 0x6F,
];

pub type VirtualScreen = [i32; 4];

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Record {
    Mouse {
        dx: i32,
        dy: i32,
        data: i32,
        flags: u32,
    },
    Key {
        vk: u16,
        scan: u16,
        flags: u32,
    },
    Sleep {
        ms: u64,
    },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Typed {
    Key(u16),
    Unit(u16),
}

pub fn normalize_key_name(raw: &str) -> Result<String, String> {
    let k = raw.trim().to_ascii_lowercase();
    let norm = match k.as_str() {
        "control" | "ctrl" | "ctl" => "ctrl",
        "command" | "cmd" | "super" | "win" | "windows" | "meta" => "cmd",
        "option" | "alt" | "opt" => "alt",
        "shift" => "shift",
        "enter" | "return" => "return",
        "esc" | "escape" => "escape",
        "backspace" | "bksp" => "backspace",
        "del" | "delete" => "delete",
        "space" | "spacebar" => "space",
        "tab" => "tab",
        "up" | "arrowup" => "up",
        "down" | "arrowdown" => "down",
        "left" | "arrowleft" => "left",
        "right" | "arrowright" => "right",
        "pageup" | "page_up" | "pgup" => "page_up",
        "pagedown" | "page_down" | "pgdn" => "page_down",
        "home" => "home",
        "end" => "end",
        "insert" | "ins" => "insert",
        "capslock" | "caps_lock" | "caps" => "caps_lock",
        other => {
            if vk_for_name(other).is_some() {
                return Ok(other.to_string());
            }
            return Err(format!("bad_command: unknown key '{raw}'"));
        }
    };
    Ok(norm.to_string())
}

pub fn vk_for_name(name: &str) -> Option<u16> {
    let low = name.trim().to_ascii_lowercase();
    if low.len() == 1 {
        let ch = low.as_bytes()[0];
        return match ch {
            b'a'..=b'z' => Some((ch - b'a' + b'A') as u16),
            b'0'..=b'9' => Some(ch as u16),
            b';' => Some(0xBA),
            b'=' | b'+' => Some(0xBB),
            b',' => Some(0xBC),
            b'-' => Some(0xBD),
            b'.' => Some(0xBE),
            b'/' => Some(0xBF),
            b'`' => Some(0xC0),
            b'[' => Some(0xDB),
            b'\\' => Some(0xDC),
            b']' => Some(0xDD),
            b'\'' => Some(0xDE),
            _ => None,
        };
    }
    Some(match low.as_str() {
        "ctrl" | "control" => VK_CONTROL,
        "cmd" | "win" | "windows" | "super" | "meta" => VK_LWIN,
        "alt" | "option" => VK_MENU,
        "shift" => VK_SHIFT,
        "return" | "enter" => VK_RETURN,
        "escape" | "esc" => VK_ESCAPE,
        "backspace" => VK_BACK,
        "tab" => VK_TAB,
        "space" => VK_SPACE,
        "caps_lock" => 0x14,
        "page_up" => 0x21,
        "page_down" => 0x22,
        "end" => 0x23,
        "home" => 0x24,
        "left" => 0x25,
        "up" => 0x26,
        "right" => 0x27,
        "down" => 0x28,
        "insert" => 0x2D,
        "delete" => 0x2E,
        "f1" => 0x70,
        "f2" => 0x71,
        "f3" => 0x72,
        "f4" => 0x73,
        "f5" => 0x74,
        "f6" => 0x75,
        "f7" => 0x76,
        "f8" => 0x77,
        "f9" => 0x78,
        "f10" => 0x79,
        "f11" => 0x7A,
        "f12" => 0x7B,
        "plus" => 0xBB,
        "comma" => 0xBC,
        "minus" => 0xBD,
        "period" => 0xBE,
        "slash" => 0xBF,
        _ => return None,
    })
}

pub fn is_modifier_name(name: &str) -> bool {
    matches!(
        name.to_ascii_lowercase().as_str(),
        "ctrl"
            | "control"
            | "cmd"
            | "win"
            | "windows"
            | "super"
            | "meta"
            | "alt"
            | "option"
            | "shift"
    )
}

pub fn held_vks(held: &Held) -> Vec<u16> {
    held.keys().iter().filter_map(|k| vk_for_name(k)).collect()
}

pub fn modifier_guard(is_down: &dyn Fn(u16) -> bool, allowed_vks: &[u16]) -> Result<(), String> {
    const MODIFIERS: &[(u16, u16, &str)] = &[
        (VK_LSHIFT, VK_RSHIFT, "shift"),
        (VK_LCONTROL, VK_RCONTROL, "ctrl"),
        (VK_LMENU, VK_RMENU, "alt"),
        (VK_LWIN, VK_RWIN, "win"),
    ];
    for (l, r, name) in MODIFIERS {
        let general = match *name {
            "shift" => VK_SHIFT,
            "ctrl" => VK_CONTROL,
            "alt" => VK_MENU,
            _ => VK_LWIN,
        };
        if allowed_vks.contains(&general) || allowed_vks.contains(l) || allowed_vks.contains(r) {
            continue;
        }
        if is_down(*l) || is_down(*r) {
            return Err(format!("user_modifier_held: user is holding {name}"));
        }
    }
    Ok(())
}

pub fn normalize_text_units(text: &str) -> Vec<Typed> {
    let mut out = Vec::new();
    let mut chars = text.chars().peekable();
    while let Some(ch) = chars.next() {
        match ch {
            '\r' => {
                if chars.peek() == Some(&'\n') {
                    chars.next();
                }
                out.push(Typed::Key(VK_RETURN));
            }
            '\n' => out.push(Typed::Key(VK_RETURN)),
            '\t' => out.push(Typed::Key(VK_TAB)),
            other => {
                let mut buf = [0u16; 2];
                for u in other.encode_utf16(&mut buf) {
                    out.push(Typed::Unit(*u));
                }
            }
        }
    }
    out
}

pub fn to_abs(x: f64, y: f64, screen: VirtualScreen) -> (i32, i32) {
    let [sx, sy, sw, sh] = screen;
    let sw = sw.max(1) as f64;
    let sh = sh.max(1) as f64;
    let ax = (((x - sx as f64) * 65536.0) / sw)
        .floor()
        .clamp(0.0, 65535.0) as i32;
    let ay = (((y - sy as f64) * 65536.0) / sh)
        .floor()
        .clamp(0.0, 65535.0) as i32;
    (ax, ay)
}

pub fn records(events: &[PlannedEvent], screen: VirtualScreen) -> Result<Vec<Record>, String> {
    let mut out = Vec::new();
    for ev in events {
        match ev {
            PlannedEvent::MouseMove { x, y } => {
                let (dx, dy) = to_abs(*x, *y, screen);
                out.push(Record::Mouse {
                    dx,
                    dy,
                    data: 0,
                    flags: MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK,
                });
            }
            PlannedEvent::MouseDown { button } => {
                let flags = match button {
                    Button::Left => MOUSEEVENTF_LEFTDOWN,
                    Button::Right => MOUSEEVENTF_RIGHTDOWN,
                    Button::Middle => MOUSEEVENTF_MIDDLEDOWN,
                };
                out.push(Record::Mouse {
                    dx: 0,
                    dy: 0,
                    data: 0,
                    flags,
                });
            }
            PlannedEvent::MouseUp { button } => {
                let flags = match button {
                    Button::Left => MOUSEEVENTF_LEFTUP,
                    Button::Right => MOUSEEVENTF_RIGHTUP,
                    Button::Middle => MOUSEEVENTF_MIDDLEUP,
                };
                out.push(Record::Mouse {
                    dx: 0,
                    dy: 0,
                    data: 0,
                    flags,
                });
            }
            PlannedEvent::Scroll { dx, dy } => {
                if *dy != 0 {
                    out.push(Record::Mouse {
                        dx: 0,
                        dy: 0,
                        data: *dy * WHEEL_DELTA,
                        flags: MOUSEEVENTF_WHEEL,
                    });
                }
                if *dx != 0 {
                    out.push(Record::Mouse {
                        dx: 0,
                        dy: 0,
                        data: -(*dx * WHEEL_DELTA),
                        flags: MOUSEEVENTF_HWHEEL,
                    });
                }
            }
            PlannedEvent::Unicode { text } => {
                for unit in normalize_text_units(text) {
                    match unit {
                        Typed::Key(vk) => {
                            out.push(Record::Key {
                                vk,
                                scan: 0,
                                flags: 0,
                            });
                            out.push(Record::Key {
                                vk,
                                scan: 0,
                                flags: KEYEVENTF_KEYUP,
                            });
                        }
                        Typed::Unit(u) => {
                            out.push(Record::Key {
                                vk: 0,
                                scan: u,
                                flags: KEYEVENTF_UNICODE,
                            });
                            out.push(Record::Key {
                                vk: 0,
                                scan: u,
                                flags: KEYEVENTF_UNICODE | KEYEVENTF_KEYUP,
                            });
                        }
                    }
                }
            }
            PlannedEvent::KeyDown { key } => {
                let vk =
                    vk_for_name(key).ok_or_else(|| format!("bad_command: unknown key '{key}'"))?;
                let ext = if EXTENDED_VKS.contains(&vk) {
                    KEYEVENTF_EXTENDEDKEY
                } else {
                    0
                };
                out.push(Record::Key {
                    vk,
                    scan: 0,
                    flags: ext,
                });
            }
            PlannedEvent::KeyUp { key } => {
                let vk =
                    vk_for_name(key).ok_or_else(|| format!("bad_command: unknown key '{key}'"))?;
                let ext = if EXTENDED_VKS.contains(&vk) {
                    KEYEVENTF_EXTENDEDKEY
                } else {
                    0
                };
                out.push(Record::Key {
                    vk,
                    scan: 0,
                    flags: ext | KEYEVENTF_KEYUP,
                });
            }
            PlannedEvent::Sleep { ms } => out.push(Record::Sleep { ms: *ms }),
        }
    }
    Ok(out)
}

pub fn require_on_target(
    events: &[PlannedEvent],
    cursor: (f64, f64),
    on_target: &dyn Fn(f64, f64) -> bool,
    front_on_target: bool,
) -> Result<(), String> {
    let mut pos = cursor;
    for ev in events {
        match ev {
            PlannedEvent::MouseMove { x, y } => {
                pos = (*x, *y);
                if !on_target(pos.0, pos.1) {
                    return Err("off_target_window".into());
                }
            }
            PlannedEvent::MouseDown { .. }
            | PlannedEvent::MouseUp { .. }
            | PlannedEvent::Scroll { .. } => {
                if !on_target(pos.0, pos.1) {
                    return Err("off_target_window".into());
                }
            }
            PlannedEvent::Unicode { .. }
            | PlannedEvent::KeyDown { .. }
            | PlannedEvent::KeyUp { .. } => {
                if !front_on_target {
                    return Err("off_target_window".into());
                }
            }
            PlannedEvent::Sleep { .. } => {}
        }
    }
    Ok(())
}

pub fn release_records(held: &Held, screen: VirtualScreen) -> Vec<Record> {
    records(&held.release_events(), screen).unwrap_or_default()
}

pub fn let_go_records(held: &Held, screen: VirtualScreen) -> Vec<Record> {
    records(&held.let_go_events(), screen).unwrap_or_default()
}

pub struct TypingWatch<'a> {
    user_input: &'a dyn Fn() -> u64,
    modifiers: &'a dyn Fn(&Held) -> Result<(), String>,
    front: &'a dyn Fn() -> isize,
    on_target: &'a dyn Fn(isize) -> bool,
    baseline: u64,
}

impl<'a> TypingWatch<'a> {
    pub fn new(
        user_input: &'a dyn Fn() -> u64,
        modifiers: &'a dyn Fn(&Held) -> Result<(), String>,
        front: &'a dyn Fn() -> isize,
        on_target: &'a dyn Fn(isize) -> bool,
    ) -> Self {
        Self {
            baseline: user_input(),
            user_input,
            modifiers,
            front,
            on_target,
        }
    }

    pub fn check(&mut self, held: &Held) -> Result<(), String> {
        let now = (self.user_input)();
        if now != self.baseline {
            return Err("interrupted_by_user".into());
        }
        (self.modifiers)(held)?;
        if !(self.on_target)((self.front)()) {
            return Err("off_target_window".into());
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_keys_and_builds_records() {
        assert_eq!(normalize_key_name("Command").unwrap(), "cmd");
        assert_eq!(normalize_key_name("Control").unwrap(), "ctrl");
        let r = records(
            &[
                PlannedEvent::MouseMove { x: 10.0, y: 20.0 },
                PlannedEvent::Scroll { dx: 1, dy: -2 },
            ],
            [0, 0, 100, 100],
        )
        .unwrap();
        assert_eq!(
            r[1],
            Record::Mouse {
                dx: 0,
                dy: 0,
                data: -240,
                flags: MOUSEEVENTF_WHEEL
            }
        );
    }

    #[test]
    fn modifier_guard_ignores_agent_held_modifiers() {
        assert!(modifier_guard(&|vk| vk == VK_LCONTROL, &[VK_CONTROL]).is_ok());
        assert!(modifier_guard(&|vk| vk == VK_LCONTROL, &[]).is_err());
    }
}
