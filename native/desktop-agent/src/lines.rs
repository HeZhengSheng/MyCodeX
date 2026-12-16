use crate::keys;
use crate::open_links;

pub const MAX_TYPE_CHARS: usize = 500;
pub const MAX_WAIT_MS: u64 = 10_000;
pub const MAX_OPEN_CHARS: usize = 512;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Button {
    Left,
    Right,
    Middle,
}

impl Button {
    pub fn as_str(self) -> &'static str {
        match self {
            Button::Left => "left",
            Button::Right => "right",
            Button::Middle => "middle",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Line {
    Move {
        x: i32,
        y: i32,
    },
    Click {
        x: i32,
        y: i32,
        button: Button,
        count: u32,
    },
    Double {
        x: i32,
        y: i32,
    },
    Drag {
        x1: i32,
        y1: i32,
        x2: i32,
        y2: i32,
    },
    Scroll {
        x: i32,
        y: i32,
        dx: i32,
        dy: i32,
    },
    Type {
        text: String,
    },
    Press {
        keys: Vec<String>,
    },
    Hold {
        key: String,
    },
    Release {
        key: String,
    },
    Wait {
        ms: u64,
    },
    PressElement {
        n: u32,
    },
    TypeElement {
        n: u32,
        text: String,
    },
    FocusElement {
        n: u32,
    },
    Open {
        target: String,
    },
    Copy {
        x: i32,
        y: i32,
        w: i32,
        h: i32,
    },
    NoInput {
        verb: String,
    },
}

impl Line {
    pub fn posts_input(&self) -> bool {
        !matches!(self, Line::NoInput { .. })
    }

    pub fn point(&self) -> Option<(i32, i32)> {
        match *self {
            Line::Move { x, y }
            | Line::Click { x, y, .. }
            | Line::Double { x, y }
            | Line::Scroll { x, y, .. } => Some((x, y)),
            Line::Drag { x1, y1, .. } => Some((x1, y1)),
            Line::Copy { x, y, .. } => Some((x, y)),
            _ => None,
        }
    }
}

fn strip_formatting(raw: &str) -> String {
    let mut s = raw.trim().to_string();
    if s.starts_with('`') && s.ends_with('`') && s.len() >= 2 {
        s = s[1..s.len() - 1].trim().to_string();
    }
    for prefix in ["- ", "* ", "• "] {
        if let Some(rest) = s.strip_prefix(prefix) {
            s = rest.trim_start().to_string();
            break;
        }
    }
    // Strip numbered bullet like `1. ` or `2) `
    let bytes = s.as_bytes();
    let mut i = 0;
    while i < bytes.len() && bytes[i].is_ascii_digit() {
        i += 1;
    }
    if i > 0 && i < bytes.len() && (bytes[i] == b'.' || bytes[i] == b')') {
        if bytes.get(i + 1).is_some_and(|c| c.is_ascii_whitespace()) {
            s = s[i + 1..].trim_start().to_string();
        }
    }
    s
}

fn normalize_verb(v: &str) -> (&str, Option<Button>) {
    match v {
        "doubleclick" | "double_click" | "dblclick" => ("double", None),
        "rightclick" | "right_click" => ("click", Some(Button::Right)),
        "mouse_move" | "hover" => ("move", None),
        "key" | "hotkey" | "keypress" => ("press", None),
        "sleep" => ("wait", None),
        "finish" => ("done", None),
        "write" => ("type", None),
        other => (other, None),
    }
}

fn parse_i32_token(s: &str) -> Result<i32, String> {
    let t = s.trim().trim_end_matches([',', ';']);
    if t.contains('e') || t.contains('E') {
        return Err(format!("bad_command: invalid number '{t}'"));
    }
    if let Ok(n) = t.parse::<i32>() {
        return Ok(n);
    }
    let f: f64 = t
        .parse()
        .map_err(|_| format!("bad_command: invalid number '{t}'"))?;
    if !f.is_finite() || f < i32::MIN as f64 || f > i32::MAX as f64 {
        return Err(format!("bad_command: out-of-range number '{t}'"));
    }
    Ok(f.round_ties_even() as i32)
}

fn unquote(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("bad_command: empty text".into());
    }
    let normalized = trimmed
        .replace(['\u{201C}', '\u{201D}'], "\"")
        .replace(['\u{2018}', '\u{2019}'], "'");
    let first = normalized.chars().next().unwrap();
    if (first == '"' || first == '\'') && normalized.len() >= 2 && normalized.ends_with(first) {
        let inner = &normalized[1..normalized.len() - 1];
        if inner.is_empty() {
            return Err("bad_command: empty quoted string".into());
        }
        let mut out = String::with_capacity(inner.len());
        let mut chars = inner.chars().peekable();
        while let Some(c) = chars.next() {
            if c == '\\' {
                match chars.peek().copied() {
                    Some('n') => {
                        chars.next();
                        out.push('\n');
                    }
                    Some('r') => {
                        chars.next();
                        out.push('\r');
                    }
                    Some('t') => {
                        chars.next();
                        out.push('\t');
                    }
                    Some('\\') => {
                        chars.next();
                        out.push('\\');
                    }
                    Some('"') => {
                        chars.next();
                        out.push('"');
                    }
                    Some('\'') => {
                        chars.next();
                        out.push('\'');
                    }
                    _ => out.push('\\'),
                }
            } else {
                out.push(c);
            }
        }
        return Ok(out);
    }
    if first == '"' || first == '\'' {
        return Err("bad_command: unclosed quote".into());
    }
    Ok(trimmed.to_string())
}

fn split_args(rest: &str) -> Vec<String> {
    let s = rest.trim();
    let s = if let Some(inner) = s.strip_prefix('(').and_then(|x| x.strip_suffix(')')) {
        inner
    } else {
        s
    };
    s.split(|c: char| c.is_whitespace() || c == ',')
        .filter(|t| !t.is_empty())
        .map(|t| t.to_string())
        .collect()
}

fn parse_combo(raw: &str) -> Result<Vec<String>, String> {
    let cleaned = raw
        .trim()
        .replace(" + ", "+")
        .replace("+ ", "+")
        .replace(" +", "+");
    if cleaned.is_empty() {
        return Err("bad_command: empty key combo".into());
    }
    let mut keys_out = Vec::new();
    let mut chars = cleaned.chars().peekable();
    let mut current = String::new();
    while let Some(c) = chars.next() {
        if c == '+' {
            if current.is_empty() {
                // `cmd++` -> trailing `+` key
                if chars.peek().is_none() && !keys_out.is_empty() {
                    keys_out.push("+".into());
                    break;
                }
                return Err("bad_command: malformed key combo".into());
            }
            keys_out.push(keys::normalize_key_name(&current)?);
            current.clear();
            if chars.peek() == Some(&'+') {
                chars.next();
                if chars.peek().is_none() {
                    keys_out.push("+".into());
                    break;
                }
                return Err("bad_command: double '+' in key combo".into());
            }
        } else {
            current.push(c);
        }
    }
    if !current.is_empty() {
        keys_out.push(keys::normalize_key_name(&current)?);
    }
    if keys_out.is_empty() {
        return Err("bad_command: empty key combo".into());
    }
    Ok(keys_out)
}

fn parse_element_ref(token: &str) -> Result<u32, String> {
    let rest = token
        .strip_prefix('#')
        .ok_or_else(|| format!("bad_command: expected element ref, got '{token}'"))?;
    let n: u32 = rest
        .parse()
        .map_err(|_| format!("bad_command: invalid element ref '{token}'"))?;
    if n == 0 {
        return Err("bad_command: element ids start at #1".into());
    }
    Ok(n)
}

pub fn parse(raw: &str) -> Result<Line, String> {
    let s = strip_formatting(raw);
    if s.is_empty() {
        return Err("bad_command: empty line".into());
    }
    // Split verb and remainder (allowing `click(10, 20)` or `type: "a"`).
    let split_idx = s
        .find(|c: char| c.is_whitespace() || c == '(' || c == ':')
        .unwrap_or(s.len());
    let raw_verb = s[..split_idx].to_ascii_lowercase();
    let mut rest = s[split_idx..].trim_start();
    if let Some(after_colon) = rest.strip_prefix(':') {
        rest = after_colon.trim_start();
    }
    let (verb, forced_button) = normalize_verb(&raw_verb);

    match verb {
        "say" | "done" | "note" | "task" | "inspect" | "point" | "circle" | "arrow"
        | "highlight" | "box" | "ellipse" | "line" | "stroke" | "step" | "label" | "card"
        | "text" | "pen" | "marker" | "erase" | "answer" | "clear" | "ink" => Ok(Line::NoInput {
            verb: verb.to_string(),
        }),
        "move" => {
            let args = split_args(rest);
            if args.len() != 2 {
                return Err("bad_command: move expects X Y".into());
            }
            Ok(Line::Move {
                x: parse_i32_token(&args[0])?,
                y: parse_i32_token(&args[1])?,
            })
        }
        "double" => {
            let args = split_args(rest);
            if args.len() != 2 {
                return Err("bad_command: double expects X Y".into());
            }
            Ok(Line::Double {
                x: parse_i32_token(&args[0])?,
                y: parse_i32_token(&args[1])?,
            })
        }
        "click" => {
            let args = split_args(rest);
            if args.is_empty() {
                return Err("bad_command: click expects arguments".into());
            }
            if args[0].starts_with('#') {
                if forced_button.is_some() || args.len() != 1 {
                    return Err("bad_command: element click expects only #N".into());
                }
                return Ok(Line::PressElement {
                    n: parse_element_ref(&args[0])?,
                });
            }
            if args.len() < 2 {
                return Err("bad_command: click expects X Y".into());
            }
            let x = parse_i32_token(&args[0])?;
            let y = parse_i32_token(&args[1])?;
            let mut button = forced_button.unwrap_or(Button::Left);
            let mut count = 1u32;
            for tok in &args[2..] {
                let low = tok.to_ascii_lowercase();
                if let Some(c_str) = low.strip_prefix('x') {
                    let c: u32 = c_str
                        .parse()
                        .map_err(|_| format!("bad_command: invalid repeat '{tok}'"))?;
                    if !(1..=3).contains(&c) {
                        return Err("bad_command: click count must be 1..=3".into());
                    }
                    count = c;
                } else {
                    button = match low.as_str() {
                        "left" => Button::Left,
                        "right" => Button::Right,
                        "middle" => Button::Middle,
                        _ => return Err(format!("bad_command: unknown mouse button '{tok}'")),
                    };
                }
            }
            Ok(Line::Click {
                x,
                y,
                button,
                count,
            })
        }
        "drag" => {
            let args = split_args(rest);
            if args.len() != 4 {
                return Err("bad_command: drag expects X1 Y1 X2 Y2".into());
            }
            Ok(Line::Drag {
                x1: parse_i32_token(&args[0])?,
                y1: parse_i32_token(&args[1])?,
                x2: parse_i32_token(&args[2])?,
                y2: parse_i32_token(&args[3])?,
            })
        }
        "scroll" => {
            let args = split_args(rest);
            if args.len() != 4 {
                return Err("bad_command: scroll expects X Y DX DY".into());
            }
            Ok(Line::Scroll {
                x: parse_i32_token(&args[0])?,
                y: parse_i32_token(&args[1])?,
                dx: parse_i32_token(&args[2])?,
                dy: parse_i32_token(&args[3])?,
            })
        }
        "copy" => {
            let args = split_args(rest);
            if args.len() != 4 {
                return Err("bad_command: copy expects X Y W H".into());
            }
            let x = parse_i32_token(&args[0])?;
            let y = parse_i32_token(&args[1])?;
            let w = parse_i32_token(&args[2])?;
            let h = parse_i32_token(&args[3])?;
            if w <= 0 || h <= 0 {
                return Err("bad_command: copy width and height must be positive".into());
            }
            Ok(Line::Copy { x, y, w, h })
        }
        "type" => {
            if let Some(after_hash) = rest.strip_prefix('#') {
                let mut parts = after_hash.splitn(2, char::is_whitespace);
                let num_tok = format!("#{}", parts.next().unwrap_or(""));
                let n = parse_element_ref(&num_tok)?;
                let text_raw = parts.next().unwrap_or("").trim();
                if !((text_raw.starts_with('"') || text_raw.starts_with('\u{201C}'))
                    || (text_raw.starts_with('\'') || text_raw.starts_with('\u{2018}')))
                {
                    return Err("bad_command: type #N expects quoted text".into());
                }
                let text = unquote(text_raw)?;
                if text.chars().count() > MAX_TYPE_CHARS {
                    return Err("bad_command: type text too long".into());
                }
                return Ok(Line::TypeElement { n, text });
            }
            let text = unquote(rest)?;
            if text.chars().count() > MAX_TYPE_CHARS {
                return Err("bad_command: type text too long".into());
            }
            Ok(Line::Type { text })
        }
        "press" => {
            let args = split_args(rest);
            if args.len() == 1 && args[0].starts_with('#') {
                return Ok(Line::PressElement {
                    n: parse_element_ref(&args[0])?,
                });
            }
            if rest.trim().starts_with('#') {
                return Err("bad_command: press #N takes no modifiers".into());
            }
            Ok(Line::Press {
                keys: parse_combo(rest)?,
            })
        }
        "focus" => {
            let args = split_args(rest);
            if args.len() != 1 || !args[0].starts_with('#') {
                return Err("bad_command: focus expects #N".into());
            }
            Ok(Line::FocusElement {
                n: parse_element_ref(&args[0])?,
            })
        }
        "hold" => {
            let low = rest.trim().to_ascii_lowercase();
            let key = match low.as_str() {
                "mouse" | "mouse left" => "mouse_left".to_string(),
                "mouse right" => "mouse_right".to_string(),
                "mouse middle" => "mouse_middle".to_string(),
                _ if low.starts_with("mouse ") => {
                    return Err(format!("bad_command: unknown mouse button '{low}'"));
                }
                _ => keys::normalize_key_name(rest)?,
            };
            Ok(Line::Hold { key })
        }
        "release" => {
            let low = rest.trim().to_ascii_lowercase();
            let key = match low.as_str() {
                "all" => "all".to_string(),
                "mouse" | "mouse left" => "mouse_left".to_string(),
                "mouse right" => "mouse_right".to_string(),
                "mouse middle" => "mouse_middle".to_string(),
                _ if low.starts_with("mouse ") => {
                    return Err(format!("bad_command: unknown mouse button '{low}'"));
                }
                _ => keys::normalize_key_name(rest)?,
            };
            Ok(Line::Release { key })
        }
        "wait" => {
            let trimmed = rest.trim().trim_end_matches("ms").trim();
            let ms: u64 = trimmed
                .parse()
                .map_err(|_| format!("bad_command: invalid wait ms '{trimmed}'"))?;
            if ms > MAX_WAIT_MS {
                return Err("bad_command: wait exceeds max 10000 ms".into());
            }
            Ok(Line::Wait { ms })
        }
        "open" => {
            let target = unquote(rest)?;
            if target.contains('\n')
                || target.contains('\r')
                || target.chars().count() > MAX_OPEN_CHARS
            {
                return Err("bad_command: invalid open target".into());
            }
            if let Some(err) = open_links::link_error(&target) {
                return Err(format!("bad_command: {err}"));
            }
            Ok(Line::Open { target })
        }
        _ => Err(format!("bad_command: unknown verb '{raw_verb}'")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_core_commands_and_elements() {
        assert_eq!(
            parse("move 640 360").unwrap(),
            Line::Move { x: 640, y: 360 }
        );
        assert_eq!(
            parse("click 640 360 right x2").unwrap(),
            Line::Click {
                x: 640,
                y: 360,
                button: Button::Right,
                count: 2
            }
        );
        assert_eq!(parse("press #3").unwrap(), Line::PressElement { n: 3 });
        assert_eq!(
            parse(r#"type #2 "Jev""#).unwrap(),
            Line::TypeElement {
                n: 2,
                text: "Jev".into()
            }
        );
        assert_eq!(parse("focus #9").unwrap(), Line::FocusElement { n: 9 });
        assert_eq!(
            parse("hotkey ctrl + t").unwrap(),
            Line::Press {
                keys: vec!["ctrl".into(), "t".into()]
            }
        );
        assert_eq!(
            parse("press cmd++").unwrap(),
            Line::Press {
                keys: vec!["cmd".into(), "+".into()]
            }
        );
        assert_eq!(
            parse(r#"open "Notepad""#).unwrap(),
            Line::Open {
                target: "Notepad".into()
            }
        );
        assert!(parse("click 1 2 x9").is_err());
        assert!(parse("press #0").is_err());
        assert!(parse("rm -rf /").is_err());
    }
}
