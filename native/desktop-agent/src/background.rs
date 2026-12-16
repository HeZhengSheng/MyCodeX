use crate::keys::{self, Typed};
use crate::lines::Button;
use crate::plan::PlannedEvent;

pub const WM_KEYDOWN: u32 = 0x0100;
pub const WM_KEYUP: u32 = 0x0101;
pub const WM_CHAR: u32 = 0x0102;
pub const WM_LBUTTONDOWN: u32 = 0x0201;
pub const WM_LBUTTONUP: u32 = 0x0202;
pub const WM_RBUTTONDOWN: u32 = 0x0204;
pub const WM_RBUTTONUP: u32 = 0x0205;
pub const WM_MBUTTONDOWN: u32 = 0x0207;
pub const WM_MBUTTONUP: u32 = 0x0208;
pub const WM_MOUSEWHEEL: u32 = 0x020A;
pub const WM_MOUSEHWHEEL: u32 = 0x020E;

pub const MK_LBUTTON: usize = 0x0001;
pub const MK_RBUTTON: usize = 0x0002;
pub const MK_MBUTTON: usize = 0x0010;

#[derive(Debug, Clone, PartialEq)]
pub enum Msg {
    Mouse {
        msg: u32,
        x: f64,
        y: f64,
        wparam: usize,
    },
    Wheel {
        msg: u32,
        x: f64,
        y: f64,
        delta: i32,
    },
    Key {
        msg: u32,
        vk: u16,
    },
    Char {
        unit: u16,
    },
    Sleep {
        ms: u64,
    },
}

pub fn messages(events: &[PlannedEvent]) -> Result<Vec<Msg>, String> {
    let mut out = Vec::new();
    let mut pos: Option<(f64, f64)> = None;
    for ev in events {
        match ev {
            PlannedEvent::MouseMove { x, y } => pos = Some((*x, *y)),
            PlannedEvent::MouseDown { button } => {
                let (x, y) = pos.ok_or("bad_command: mouse down needs a point")?;
                let (msg, wparam) = match button {
                    Button::Left => (WM_LBUTTONDOWN, MK_LBUTTON),
                    Button::Right => (WM_RBUTTONDOWN, MK_RBUTTON),
                    Button::Middle => (WM_MBUTTONDOWN, MK_MBUTTON),
                };
                out.push(Msg::Mouse { msg, x, y, wparam });
            }
            PlannedEvent::MouseUp { button } => {
                let (x, y) = pos.ok_or("bad_command: mouse up needs a point")?;
                let msg = match button {
                    Button::Left => WM_LBUTTONUP,
                    Button::Right => WM_RBUTTONUP,
                    Button::Middle => WM_MBUTTONUP,
                };
                out.push(Msg::Mouse {
                    msg,
                    x,
                    y,
                    wparam: 0,
                });
            }
            PlannedEvent::Scroll { dx, dy } => {
                let (x, y) = pos.ok_or("bad_command: scroll needs a point")?;
                if *dy != 0 {
                    out.push(Msg::Wheel {
                        msg: WM_MOUSEWHEEL,
                        x,
                        y,
                        delta: *dy * keys::WHEEL_DELTA,
                    });
                }
                if *dx != 0 {
                    out.push(Msg::Wheel {
                        msg: WM_MOUSEHWHEEL,
                        x,
                        y,
                        delta: -(*dx * keys::WHEEL_DELTA),
                    });
                }
            }
            PlannedEvent::KeyDown { key } => {
                if keys::is_modifier_name(key) {
                    return Err(
                        "background_modifier: key chords with modifiers require Drive mode".into(),
                    );
                }
                let vk = keys::vk_for_name(key)
                    .ok_or_else(|| format!("bad_command: unknown key '{key}'"))?;
                out.push(Msg::Key {
                    msg: WM_KEYDOWN,
                    vk,
                });
            }
            PlannedEvent::KeyUp { key } => {
                if keys::is_modifier_name(key) {
                    return Err(
                        "background_modifier: key chords with modifiers require Drive mode".into(),
                    );
                }
                let vk = keys::vk_for_name(key)
                    .ok_or_else(|| format!("bad_command: unknown key '{key}'"))?;
                out.push(Msg::Key { msg: WM_KEYUP, vk });
            }
            PlannedEvent::Unicode { text } => {
                for unit in keys::normalize_text_units(text) {
                    match unit {
                        Typed::Key(vk) => {
                            out.push(Msg::Key {
                                msg: WM_KEYDOWN,
                                vk,
                            });
                            out.push(Msg::Key { msg: WM_KEYUP, vk });
                        }
                        Typed::Unit(u) => out.push(Msg::Char { unit: u }),
                    }
                }
            }
            PlannedEvent::Sleep { ms } => out.push(Msg::Sleep { ms: *ms }),
        }
    }
    Ok(out)
}

pub fn key_lparam(msg: u32, scan: u32, extended: bool) -> isize {
    let mut l = 1u32 | ((scan & 0xFF) << 16);
    if extended {
        l |= 1 << 24;
    }
    if msg == WM_KEYUP {
        l |= (1 << 30) | (1 << 31);
    }
    l as i32 as isize
}

pub fn point_lparam(x: i32, y: i32) -> isize {
    (((y as u16 as u32) << 16) | (x as u16 as u32)) as i32 as isize
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn modifier_shortcuts_are_refused_in_background() {
        let ev = [
            PlannedEvent::KeyDown { key: "ctrl".into() },
            PlannedEvent::KeyDown { key: "s".into() },
        ];
        assert!(messages(&ev).unwrap_err().contains("Drive mode"));
    }

    #[test]
    fn unicode_newlines_and_tabs_emit_key_messages() {
        let got = messages(&[PlannedEvent::Unicode {
            text: "a\r\nb\tc".into(),
        }])
        .unwrap();
        assert_eq!(
            got,
            vec![
                Msg::Char { unit: b'a' as u16 },
                Msg::Key {
                    msg: WM_KEYDOWN,
                    vk: keys::VK_RETURN
                },
                Msg::Key {
                    msg: WM_KEYUP,
                    vk: keys::VK_RETURN
                },
                Msg::Char { unit: b'b' as u16 },
                Msg::Key {
                    msg: WM_KEYDOWN,
                    vk: keys::VK_TAB
                },
                Msg::Key {
                    msg: WM_KEYUP,
                    vk: keys::VK_TAB
                },
                Msg::Char { unit: b'c' as u16 },
            ]
        );
    }
}
