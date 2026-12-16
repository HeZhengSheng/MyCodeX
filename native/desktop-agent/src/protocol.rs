use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const PROTOCOL_VERSION: u32 = 1;

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq, Default)]
#[serde(rename_all = "kebab-case")]
pub enum Mode {
    #[default]
    DryRun,
    Background,
    Drive,
    Guide,
}

impl Mode {
    pub fn is_read_only(self) -> bool {
        matches!(self, Mode::DryRun | Mode::Guide)
    }
}

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum PointerTolerance {
    #[default]
    Normal,
    Assistive,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DisplayInfo {
    pub id: u32,
    pub width_pt: f64,
    pub height_pt: f64,
    pub scale: f64,
    pub origin: [f64; 2],
    pub is_primary: bool,
}

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TargetBinding {
    pub pid: u32,
    pub start_time: u64,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WindowSummary {
    pub hwnd: isize,
    pub pid: u32,
    pub start_time: u64,
    pub owner_pid: u32,
    pub process_name: String,
    pub title: String,
    pub rect: [f64; 4],
    pub is_tool: bool,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AxElement {
    pub id: u32,
    pub role: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub placeholder: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub automation_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub enabled: Option<bool>,
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Point2d {
    pub x: f64,
    pub y: f64,
}

#[derive(Deserialize, Debug)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Request {
    GetDisplays {
        version: u32,
        request_id: String,
    },
    ListWindows {
        version: u32,
        request_id: String,
    },
    FindTarget {
        version: u32,
        request_id: String,
        target_app: String,
    },
    CaptureFrame {
        version: u32,
        request_id: String,
        #[serde(default = "default_display")]
        display_id: u32,
        #[serde(default)]
        region: Option<[f64; 4]>,
        #[serde(default)]
        private_target: Option<TargetBinding>,
        #[serde(default)]
        excluded_processes: Vec<String>,
        #[serde(default = "default_max_width")]
        max_width: u32,
        #[serde(default)]
        only_if_changed: bool,
        #[serde(default)]
        last_frame_hash: Option<String>,
    },
    AxTree {
        version: u32,
        request_id: String,
        target: Option<TargetBinding>,
        #[serde(default)]
        target_app: Option<String>,
        region: [f64; 4],
        frame_width: u32,
        frame_height: u32,
    },
    AxAct {
        version: u32,
        request_id: String,
        mode: Mode,
        target: TargetBinding,
        element: AxElement,
        action: String,
        #[serde(default)]
        text: Option<String>,
        region: [f64; 4],
        frame_width: u32,
        frame_height: u32,
    },
    ExecuteLines {
        version: u32,
        request_id: String,
        mode: Mode,
        #[serde(default)]
        drive_consent: bool,
        #[serde(default)]
        target: Option<TargetBinding>,
        #[serde(default)]
        target_app: Option<String>,
        region: [f64; 4],
        frame_width: u32,
        frame_height: u32,
        lines: Vec<String>,
    },
    ReleaseAll {
        version: u32,
        request_id: String,
    },
    LetGo {
        version: u32,
        request_id: String,
    },
    CopyCrop {
        version: u32,
        request_id: String,
        mode: Mode,
        #[serde(default = "default_display")]
        display_id: u32,
        #[serde(default)]
        private_target: Option<TargetBinding>,
        #[serde(default)]
        excluded_processes: Vec<String>,
        region: [f64; 4],
        frame_width: u32,
        frame_height: u32,
        crop: [i32; 4],
    },
    OpenTarget {
        version: u32,
        request_id: String,
        mode: Mode,
        target: String,
    },
    SetMonitorConfig {
        version: u32,
        request_id: String,
        enabled: bool,
        #[serde(default)]
        pointer_tolerance: PointerTolerance,
        #[serde(default)]
        mode: Mode,
        #[serde(default)]
        busy: bool,
    },
    Shutdown {
        version: u32,
        #[serde(default)]
        request_id: Option<String>,
    },
}

fn default_display() -> u32 {
    1
}

fn default_max_width() -> u32 {
    1920
}

#[derive(Serialize, Debug)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum OutgoingMessage {
    Hello {
        version: u32,
        platform: &'static str,
        capabilities: Vec<&'static str>,
        fake_mode: bool,
    },
    Response {
        request_id: String,
        ok: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        data: Option<Value>,
        #[serde(skip_serializing_if = "Option::is_none")]
        error: Option<String>,
    },
    UserEvent {
        kind: &'static str,
        at_mono_ms: u64,
        #[serde(skip_serializing_if = "Vec::is_empty")]
        released: Vec<String>,
    },
    Log {
        level: &'static str,
        message: String,
    },
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LineExecutionResult {
    pub line: String,
    pub ok: bool,
    pub via: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub planned: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub element: Option<Value>,
}
