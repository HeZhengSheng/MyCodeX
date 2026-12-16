use crate::protocol::AxElement;

pub const MAX_VALUE_CHARS: usize = 200;
pub const MAX_ELEMENTS: usize = 300;

pub mod property {
    pub const BOUNDING_RECTANGLE: i32 = 30001;
    pub const PROCESS_ID: i32 = 30002;
    pub const CONTROL_TYPE: i32 = 30003;
    pub const NAME: i32 = 30005;
    pub const IS_ENABLED: i32 = 30010;
    pub const AUTOMATION_ID: i32 = 30011;
    pub const HELP_TEXT: i32 = 30013;
    pub const IS_PASSWORD: i32 = 30019;
    pub const VALUE_VALUE: i32 = 30045;

    // Value is explicitly excluded from cache requests so passwords cannot be cached.
    pub const CACHED: [i32; 8] = [
        BOUNDING_RECTANGLE,
        PROCESS_ID,
        CONTROL_TYPE,
        NAME,
        IS_ENABLED,
        AUTOMATION_ID,
        HELP_TEXT,
        IS_PASSWORD,
    ];
}

pub mod control {
    pub const BUTTON: i32 = 50000;
    pub const CALENDAR: i32 = 50001;
    pub const CHECK_BOX: i32 = 50002;
    pub const COMBO_BOX: i32 = 50003;
    pub const EDIT: i32 = 50004;
    pub const HYPERLINK: i32 = 50005;
    pub const IMAGE: i32 = 50006;
    pub const LIST_ITEM: i32 = 50007;
    pub const LIST: i32 = 50008;
    pub const MENU: i32 = 50009;
    pub const MENU_BAR: i32 = 50010;
    pub const MENU_ITEM: i32 = 50011;
    pub const PROGRESS_BAR: i32 = 50012;
    pub const RADIO_BUTTON: i32 = 50013;
    pub const SCROLL_BAR: i32 = 50014;
    pub const SLIDER: i32 = 50015;
    pub const SPINNER: i32 = 50016;
    pub const STATUS_BAR: i32 = 50017;
    pub const TAB: i32 = 50018;
    pub const TAB_ITEM: i32 = 50019;
    pub const TEXT: i32 = 50020;
    pub const TOOL_BAR: i32 = 50021;
    pub const TOOL_TIP: i32 = 50022;
    pub const TREE: i32 = 50023;
    pub const TREE_ITEM: i32 = 50024;
    pub const CUSTOM: i32 = 50025;
    pub const GROUP: i32 = 50026;
    pub const THUMB: i32 = 50027;
    pub const DATA_GRID: i32 = 50028;
    pub const DATA_ITEM: i32 = 50029;
    pub const DOCUMENT: i32 = 50030;
    pub const SPLIT_BUTTON: i32 = 50031;
    pub const WINDOW: i32 = 50032;
    pub const PANE: i32 = 50033;
    pub const HEADER: i32 = 50034;
    pub const HEADER_ITEM: i32 = 50035;
    pub const TABLE: i32 = 50036;
    pub const TITLE_BAR: i32 = 50037;
    pub const SEPARATOR: i32 = 50038;
}

pub fn role_name(control_type: i32) -> &'static str {
    match control_type {
        control::BUTTON | control::SPLIT_BUTTON => "button",
        control::CHECK_BOX => "checkbox",
        control::RADIO_BUTTON => "radio",
        control::EDIT => "field",
        control::COMBO_BOX => "combobox",
        control::DOCUMENT => "document",
        control::HYPERLINK => "link",
        control::MENU_ITEM => "menuitem",
        control::TAB_ITEM => "tab",
        control::LIST_ITEM | control::TREE_ITEM | control::DATA_ITEM => "item",
        control::SLIDER => "slider",
        control::TEXT => "text",
        control::WINDOW => "window",
        _ => "group",
    }
}

pub fn is_interactive_role(role: &str) -> bool {
    matches!(
        role,
        "button"
            | "checkbox"
            | "radio"
            | "field"
            | "combobox"
            | "document"
            | "link"
            | "menuitem"
            | "tab"
            | "item"
            | "slider"
    )
}

#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Patterns {
    pub invoke: bool,
    pub toggle: bool,
    pub select: bool,
    pub expand: bool,
    pub value: bool,
    pub default_action: bool,
}

#[derive(Debug, Default, Clone)]
pub struct UiaElement {
    pub handle: usize,
    pub control_type: i32,
    pub name: Option<String>,
    pub automation_id: Option<String>,
    pub help_text: Option<String>,
    pub value: Option<String>,
    pub enabled: bool,
    pub is_password: bool,
    pub rect: [f64; 4],
    pub patterns: Patterns,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AxAction {
    Press,
    Focus,
    Insert(String),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum UiaAct {
    Invoke,
    Toggle,
    Select,
    ExpandCollapse,
    Focus,
    SetValue(String),
    DefaultAction,
}

impl UiaAct {
    pub fn via(&self) -> &'static str {
        match self {
            UiaAct::Invoke
            | UiaAct::Toggle
            | UiaAct::Select
            | UiaAct::ExpandCollapse
            | UiaAct::DefaultAction => "ax-press",
            UiaAct::Focus => "ax-focus",
            UiaAct::SetValue(_) => "ax-value",
        }
    }
}

pub fn reads_value(control_type: i32, is_password: bool, under_password: bool) -> bool {
    !is_password
        && !under_password
        && matches!(
            control_type,
            control::EDIT | control::COMBO_BOX | control::SLIDER | control::SPINNER
        )
}

pub fn clip_value(raw: &str) -> String {
    raw.chars().take(MAX_VALUE_CHARS).collect()
}

pub fn map_rect_to_frame(rect: [f64; 4], region: [f64; 4], frame: [u32; 2]) -> Option<[i32; 4]> {
    if region[2] <= 0.0 || region[3] <= 0.0 || frame[0] == 0 || frame[1] == 0 {
        return None;
    }
    let rx0 = rect[0].max(region[0]);
    let ry0 = rect[1].max(region[1]);
    let rx1 = (rect[0] + rect[2]).min(region[0] + region[2]);
    let ry1 = (rect[1] + rect[3]).min(region[1] + region[3]);
    if rx1 <= rx0 || ry1 <= ry0 {
        return None;
    }
    let sx = frame[0] as f64 / region[2];
    let sy = frame[1] as f64 / region[3];
    let x = ((rx0 - region[0]) * sx).round() as i32;
    let y = ((ry0 - region[1]) * sy).round() as i32;
    let w = ((rx1 - rx0) * sx).round().max(1.0) as i32;
    let h = ((ry1 - ry0) * sy).round().max(1.0) as i32;
    Some([x, y, w, h])
}

pub fn plan_act(
    el: &UiaElement,
    action: &AxAction,
    current_value: Option<&str>,
    background: bool,
) -> Result<UiaAct, String> {
    if el.is_password {
        return Err("password_field_blocked: cannot inspect or automate password fields".into());
    }
    match action {
        AxAction::Focus => {
            if background {
                return Err(
                    "background_focus: focusing would steal foreground in Background mode; use coordinates or Drive mode".into(),
                );
            }
            Ok(UiaAct::Focus)
        }
        AxAction::Press => {
            if matches!(el.control_type, control::EDIT | control::DOCUMENT) {
                if background {
                    return Err(
                        "background_focus: pressing a text field focuses it and steals foreground; use type #N or Drive mode".into(),
                    );
                }
                return Ok(UiaAct::Focus);
            }
            if el.patterns.invoke {
                return Ok(UiaAct::Invoke);
            }
            if el.patterns.toggle {
                return Ok(UiaAct::Toggle);
            }
            if el.patterns.select {
                return Ok(UiaAct::Select);
            }
            if el.patterns.expand {
                return Ok(UiaAct::ExpandCollapse);
            }
            if el.patterns.default_action {
                return Ok(UiaAct::DefaultAction);
            }
            Err("unsupported_element: element has no press pattern".into())
        }
        AxAction::Insert(text) => {
            if !el.patterns.value {
                return Err("unsupported_element: element has no ValuePattern".into());
            }
            let existing = current_value.ok_or("unreadable_element: could not read field value")?;
            Ok(UiaAct::SetValue(format!("{existing}{text}")))
        }
    }
}

pub fn same_element(a: &AxElement, b: &AxElement) -> bool {
    a.role == b.role
        && a.title == b.title
        && a.label == b.label
        && a.placeholder == b.placeholder
        && a.automation_id == b.automation_id
        && (a.x - b.x).abs() <= 2
        && (a.y - b.y).abs() <= 2
        && (a.w - b.w).abs() <= 2
        && (a.h - b.h).abs() <= 2
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn password_fields_are_never_read_or_acted_on() {
        assert!(!reads_value(control::EDIT, true, false));
        assert!(!reads_value(control::EDIT, false, true));
        assert!(reads_value(control::EDIT, false, false));
        let mut pw = UiaElement {
            control_type: control::EDIT,
            is_password: true,
            ..Default::default()
        };
        pw.patterns.value = true;
        assert!(plan_act(&pw, &AxAction::Insert("x".into()), Some(""), false).is_err());
        assert!(plan_act(&pw, &AxAction::Press, None, false).is_err());
    }

    #[test]
    fn background_refuses_focus_stealing_actions() {
        let mut field = UiaElement {
            control_type: control::EDIT,
            ..Default::default()
        };
        field.patterns.value = true;
        assert!(
            plan_act(&field, &AxAction::Focus, None, true)
                .unwrap_err()
                .starts_with("background_focus")
        );
        assert!(
            plan_act(&field, &AxAction::Press, None, true)
                .unwrap_err()
                .starts_with("background_focus")
        );
        assert_eq!(
            plan_act(&field, &AxAction::Insert("hi".into()), Some(""), true).unwrap(),
            UiaAct::SetValue("hi".into())
        );
    }
}
