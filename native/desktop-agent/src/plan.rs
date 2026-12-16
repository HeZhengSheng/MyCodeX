use std::fmt;

use crate::lines::{Button, Line};

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Mapping {
    pub region: [f64; 4],
    pub frame: [u32; 2],
}

impl Mapping {
    pub fn to_global(&self, x: i32, y: i32) -> Result<(f64, f64), String> {
        let [fw, fh] = self.frame;
        if fw == 0 || fh == 0 {
            return Err("bad_command: empty frame".into());
        }
        if x < 0 || y < 0 || x as u32 >= fw || y as u32 >= fh {
            return Err(format!("bad_command: ({x}, {y}) outside frame {fw}x{fh}"));
        }
        let gx = self.region[0] + (x as f64 + 0.5) * self.region[2] / fw as f64;
        let gy = self.region[1] + (y as f64 + 0.5) * self.region[3] / fh as f64;
        Ok((gx, gy))
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum PlannedEvent {
    MouseMove { x: f64, y: f64 },
    MouseDown { button: Button },
    MouseUp { button: Button },
    Scroll { dx: i32, dy: i32 },
    Unicode { text: String },
    KeyDown { key: String },
    KeyUp { key: String },
    Sleep { ms: u64 },
}

impl fmt::Display for PlannedEvent {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            PlannedEvent::MouseMove { x, y } => write!(f, "mouse_move {x:.1} {y:.1}"),
            PlannedEvent::MouseDown { button } => write!(f, "mouse_down {}", button.as_str()),
            PlannedEvent::MouseUp { button } => write!(f, "mouse_up {}", button.as_str()),
            PlannedEvent::Scroll { dx, dy } => write!(f, "scroll {dx} {dy}"),
            PlannedEvent::Unicode { text } => write!(f, "unicode {} chars", text.chars().count()),
            PlannedEvent::KeyDown { key } => write!(f, "key_down {key}"),
            PlannedEvent::KeyUp { key } => write!(f, "key_up {key}"),
            PlannedEvent::Sleep { ms } => write!(f, "sleep {ms}ms"),
        }
    }
}

#[derive(Debug, Default, Clone)]
pub struct Held {
    keys: Vec<String>,
    buttons: Vec<(Button, (f64, f64))>,
    last_move: Option<(f64, f64)>,
}

impl Held {
    pub fn apply(&mut self, event: &PlannedEvent) {
        match event {
            PlannedEvent::MouseMove { x, y } => self.last_move = Some((*x, *y)),
            PlannedEvent::MouseDown { button } => {
                if !self.buttons.iter().any(|(b, _)| b == button) {
                    self.buttons
                        .push((*button, self.last_move.unwrap_or((0.0, 0.0))));
                }
            }
            PlannedEvent::MouseUp { button } => {
                self.buttons.retain(|(b, _)| b != button);
            }
            PlannedEvent::KeyDown { key } => {
                if !self.keys.iter().any(|k| k == key) {
                    self.keys.push(key.clone());
                }
            }
            PlannedEvent::KeyUp { key } => {
                self.keys.retain(|k| k != key);
            }
            _ => {}
        }
    }

    pub fn is_empty(&self) -> bool {
        self.keys.is_empty() && self.buttons.is_empty()
    }

    pub fn keys(&self) -> &[String] {
        &self.keys
    }

    pub fn names(&self) -> Vec<String> {
        let mut out = self.keys.clone();
        for (b, _) in &self.buttons {
            out.push(format!("mouse_{}", b.as_str()));
        }
        out
    }

    pub fn release_events(&self) -> Vec<PlannedEvent> {
        let mut out = Vec::new();
        for (b, _) in self.buttons.iter().rev() {
            out.push(PlannedEvent::MouseUp { button: *b });
        }
        for k in self.keys.iter().rev() {
            out.push(PlannedEvent::KeyUp { key: k.clone() });
        }
        out
    }

    pub fn let_go_events(&self) -> Vec<PlannedEvent> {
        let mut out = Vec::new();
        for (b, (x, y)) in self.buttons.iter().rev() {
            out.push(PlannedEvent::MouseMove { x: *x, y: *y });
            out.push(PlannedEvent::MouseUp { button: *b });
        }
        for k in self.keys.iter().rev() {
            out.push(PlannedEvent::KeyUp { key: k.clone() });
        }
        out
    }

    pub fn clear(&mut self) {
        self.keys.clear();
        self.buttons.clear();
    }
}

fn mouse_button(name: &str) -> Option<Button> {
    match name {
        "mouse_left" => Some(Button::Left),
        "mouse_right" => Some(Button::Right),
        "mouse_middle" => Some(Button::Middle),
        _ => None,
    }
}

pub fn plan(line: &Line, map: &Mapping) -> Result<Vec<PlannedEvent>, String> {
    use PlannedEvent::*;
    let at = |x, y| {
        map.to_global(x, y)
            .map(|(gx, gy)| MouseMove { x: gx, y: gy })
    };
    let click = |b: Button, count: u32| {
        (0..count).flat_map(move |_| [MouseDown { button: b }, MouseUp { button: b }])
    };
    Ok(match line {
        Line::Move { x, y } => vec![at(*x, *y)?],
        Line::Click {
            x,
            y,
            button,
            count,
        } => std::iter::once(at(*x, *y)?)
            .chain(click(*button, *count))
            .collect(),
        Line::Double { x, y } => std::iter::once(at(*x, *y)?)
            .chain(click(Button::Left, 2))
            .collect(),
        Line::Drag { x1, y1, x2, y2 } => vec![
            at(*x1, *y1)?,
            MouseDown {
                button: Button::Left,
            },
            at(*x2, *y2)?,
            MouseUp {
                button: Button::Left,
            },
        ],
        Line::Scroll { x, y, dx, dy } => vec![at(*x, *y)?, Scroll { dx: *dx, dy: *dy }],
        Line::Type { text } => vec![Unicode { text: text.clone() }],
        Line::Press { keys } => keys
            .iter()
            .map(|k| KeyDown { key: k.clone() })
            .chain(keys.iter().rev().map(|k| KeyUp { key: k.clone() }))
            .collect(),
        Line::Hold { key } => vec![match mouse_button(key) {
            Some(button) => MouseDown { button },
            None => KeyDown { key: key.clone() },
        }],
        Line::Release { key } if key == "all" => vec![],
        Line::Release { key } => vec![match mouse_button(key) {
            Some(button) => MouseUp { button },
            None => KeyUp { key: key.clone() },
        }],
        Line::Wait { ms } => vec![Sleep { ms: *ms }],
        Line::PressElement { .. }
        | Line::TypeElement { .. }
        | Line::FocusElement { .. }
        | Line::Open { .. }
        | Line::Copy { .. }
        | Line::NoInput { .. } => vec![],
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lines::parse;

    const MAP: Mapping = Mapping {
        region: [100.0, 50.0, 640.0, 400.0],
        frame: [1280, 800],
    };

    #[test]
    fn maps_frame_pixels_into_region_and_tracks_drag_rollback() {
        assert_eq!(MAP.to_global(0, 0).unwrap(), (100.25, 50.25));
        let mut h = Held::default();
        for line in ["move 10 72", "hold mouse", "move 70 74"] {
            for e in plan(&parse(line).unwrap(), &MAP).unwrap() {
                h.apply(&e);
            }
        }
        let back = MAP.to_global(10, 72).unwrap();
        assert_eq!(
            h.let_go_events(),
            [
                PlannedEvent::MouseMove {
                    x: back.0,
                    y: back.1
                },
                PlannedEvent::MouseUp {
                    button: Button::Left
                }
            ]
        );
    }
}
