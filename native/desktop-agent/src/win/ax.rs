use windows::Win32::System::Com::{CLSCTX_INPROC_SERVER, CoCreateInstance};
use windows::Win32::UI::Accessibility::{
    CUIAutomation, IUIAutomation, IUIAutomationCacheRequest, IUIAutomationElement,
    IUIAutomationExpandCollapsePattern, IUIAutomationInvokePattern,
    IUIAutomationLegacyIAccessiblePattern, IUIAutomationSelectionItemPattern,
    IUIAutomationTogglePattern, IUIAutomationValuePattern, TreeScope_Subtree,
    UIA_AutomationIdPropertyId, UIA_BoundingRectanglePropertyId, UIA_ControlTypePropertyId,
    UIA_ExpandCollapsePatternId, UIA_HelpTextPropertyId, UIA_InvokePatternId,
    UIA_IsEnabledPropertyId, UIA_IsPasswordPropertyId, UIA_LegacyIAccessiblePatternId,
    UIA_NamePropertyId, UIA_PROPERTY_ID, UIA_ProcessIdPropertyId, UIA_SelectionItemPatternId,
    UIA_TogglePatternId, UIA_ValuePatternId,
};
use windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow;
use windows::core::{BSTR, Interface};

use super::probe;
use crate::privacy::{self, AxNode, TargetBinding};
use crate::protocol::AxElement;
use crate::uia::{self, AxAction, Patterns, UiaAct, UiaElement, property};
use crate::winlist;

const _: () = {
    assert!(UIA_BoundingRectanglePropertyId.0 == property::BOUNDING_RECTANGLE);
    assert!(UIA_ProcessIdPropertyId.0 == property::PROCESS_ID);
    assert!(UIA_ControlTypePropertyId.0 == property::CONTROL_TYPE);
    assert!(UIA_NamePropertyId.0 == property::NAME);
    assert!(UIA_IsEnabledPropertyId.0 == property::IS_ENABLED);
    assert!(UIA_AutomationIdPropertyId.0 == property::AUTOMATION_ID);
    assert!(UIA_HelpTextPropertyId.0 == property::HELP_TEXT);
    assert!(UIA_IsPasswordPropertyId.0 == property::IS_PASSWORD);
};

const MAX_NODES: usize = 3000;
const MAX_DEPTH: usize = 40;

fn err(what: &'static str) -> impl Fn(windows::core::Error) -> String {
    move |e| format!("uia: {what}: {e}")
}

fn non_empty(b: BSTR) -> Option<String> {
    let s = b.to_string();
    let trimmed = s.trim();
    (!trimmed.is_empty()).then(|| trimmed.to_string())
}

pub struct WinAx {
    uia: IUIAutomation,
    cache: IUIAutomationCacheRequest,
    store: Vec<IUIAutomationElement>,
    last: Vec<UiaElement>,
}

impl WinAx {
    pub fn new() -> Result<WinAx, String> {
        // SAFETY: COM is initialized (MTA) by win::init.
        unsafe {
            let uia: IUIAutomation = CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER)
                .map_err(err("CUIAutomation"))?;
            let cache = uia.CreateCacheRequest().map_err(err("cache request"))?;
            for id in property::CACHED {
                cache
                    .AddProperty(UIA_PROPERTY_ID(id))
                    .map_err(err("cache property"))?;
            }
            cache
                .SetTreeScope(TreeScope_Subtree)
                .map_err(err("tree scope"))?;
            cache
                .SetTreeFilter(&uia.ControlViewCondition().map_err(err("control view"))?)
                .map_err(err("tree filter"))?;
            Ok(WinAx {
                uia,
                cache,
                store: Vec::new(),
                last: Vec::new(),
            })
        }
    }

    fn read_patterns(&self, e: &IUIAutomationElement) -> Patterns {
        // SAFETY: read-only pattern availability probes.
        unsafe {
            let has = |id| e.GetCurrentPattern(id).is_ok();
            Patterns {
                invoke: has(UIA_InvokePatternId),
                toggle: has(UIA_TogglePatternId),
                select: has(UIA_SelectionItemPatternId),
                expand: has(UIA_ExpandCollapsePatternId),
                value: has(UIA_ValuePatternId),
                default_action: has(UIA_LegacyIAccessiblePatternId),
            }
        }
    }

    fn read_value(&self, e: &IUIAutomationElement) -> Option<String> {
        // SAFETY: only called when !is_password && !under_password.
        unsafe {
            let pat = e.GetCurrentPattern(UIA_ValuePatternId).ok()?;
            let val: IUIAutomationValuePattern = pat.cast().ok()?;
            val.CurrentValue().ok().map(|b| b.to_string())
        }
    }

    fn walk(
        &mut self,
        e: &IUIAutomationElement,
        under_password: bool,
        depth: usize,
        expected_pid: Option<u32>,
        out: &mut Vec<(UiaElement, u32)>,
    ) {
        if out.len() >= MAX_NODES || depth >= MAX_DEPTH {
            return;
        }
        // SAFETY: cached reads on elements created from this thread's IUIAutomation client.
        unsafe {
            let pid = e.CachedProcessId().unwrap_or(0) as u32;
            if let Some(exp) = expected_pid
                && pid != 0
                && pid != exp
            {
                return;
            }
            let control_type = e.CachedControlType().map(|c| c.0).unwrap_or(0);
            let is_password = e.CachedIsPassword().map(|b| b.as_bool()).unwrap_or(true);
            let r = e.CachedBoundingRectangle().unwrap_or_default();
            let rect = [
                r.left as f64,
                r.top as f64,
                (r.right - r.left) as f64,
                (r.bottom - r.top) as f64,
            ];
            let name = e.CachedName().ok().and_then(non_empty);
            let automation_id = e.CachedAutomationId().ok().and_then(non_empty);
            let help_text = e.CachedHelpText().ok().and_then(non_empty);
            let enabled = e.CachedIsEnabled().map(|b| b.as_bool()).unwrap_or(false);
            let child_under_pw = under_password || is_password;
            let value = if uia::reads_value(control_type, is_password, under_password) {
                self.read_value(e).map(|v| uia::clip_value(&v))
            } else {
                None
            };
            let patterns = if is_password || under_password {
                Patterns::default()
            } else {
                self.read_patterns(e)
            };

            let handle = self.store.len();
            self.store.push(e.clone());
            out.push((
                UiaElement {
                    handle,
                    control_type,
                    name,
                    automation_id,
                    help_text,
                    value,
                    enabled,
                    is_password: is_password || under_password,
                    rect,
                    patterns,
                },
                pid,
            ));

            if let Ok(children) = e.GetCachedChildren()
                && let Ok(len) = children.Length()
            {
                for i in 0..len {
                    if let Ok(child) = children.GetElement(i) {
                        self.walk(&child, child_under_pw, depth + 1, expected_pid, out);
                    }
                }
            }
        }
    }

    pub fn tree(
        &mut self,
        target: Option<TargetBinding>,
        region: [f64; 4],
        frame: [u32; 2],
    ) -> Result<(Vec<AxElement>, Option<TargetBinding>), String> {
        self.store.clear();
        self.last.clear();

        let (roots, resolved_target): (Vec<(isize, u32, u64)>, Option<TargetBinding>) =
            if let Some(t) = target {
                let windows = probe::windows();
                let list: Vec<(isize, u32, u64)> = windows
                    .into_iter()
                    .filter(|w| privacy::matches_target(t, w.owner_pid, w.start_time))
                    .map(|w| {
                        let (owner_pid, ax_hwnd) = probe::owner_of(probe::hwnd(w.hwnd));
                        (ax_hwnd, owner_pid, w.start_time)
                    })
                    .collect();
                (list, Some(t))
            } else {
                // SAFETY: read-only foreground window query.
                let fg = unsafe { GetForegroundWindow() };
                if fg.0.is_null() {
                    return Ok((Vec::new(), None));
                }
                let (owner_pid, ax_hwnd) = probe::owner_of(fg);
                let Some(st) = probe::start_time(owner_pid) else {
                    return Ok((Vec::new(), None));
                };
                (
                    vec![(ax_hwnd, owner_pid, st)],
                    Some(TargetBinding {
                        pid: owner_pid,
                        start_time: st,
                    }),
                )
            };

        let mut raw_elements = Vec::new();
        for (hwnd_raw, owner_pid, _st) in &roots {
            // SAFETY: ElementFromHandleBuildCache on a verified top-level/CoreWindow HWND.
            let root = unsafe {
                self.uia
                    .ElementFromHandleBuildCache(probe::hwnd(*hwnd_raw), &self.cache)
            };
            let Ok(root) = root else {
                continue;
            };
            self.walk(&root, false, 0, Some(*owner_pid), &mut raw_elements);
        }

        let target_binding = resolved_target;
        let mut nodes = Vec::new();
        for (el, pid) in raw_elements {
            if el.is_password {
                continue;
            }
            let role = uia::role_name(el.control_type);
            if !uia::is_interactive_role(role) {
                continue;
            }
            let Some([x, y, w, h]) = uia::map_rect_to_frame(el.rect, region, frame) else {
                continue;
            };
            let id = (nodes.len() + 1) as u32;
            if id as usize > uia::MAX_ELEMENTS {
                break;
            }
            let st = target_binding
                .filter(|t| t.pid == pid)
                .map(|t| t.start_time)
                .or_else(|| probe::start_time(pid))
                .unwrap_or(0);
            let ax_el = AxElement {
                id,
                role: role.to_string(),
                title: el.name.clone(),
                label: el.help_text.clone(),
                value: el.value.clone(),
                placeholder: None,
                automation_id: el.automation_id.clone(),
                enabled: Some(el.enabled),
                x,
                y,
                w,
                h,
            };
            self.last.push(el);
            nodes.push(AxNode {
                element: ax_el,
                pid,
                start_time: st,
            });
        }

        let elements = if let Some(t) = target_binding {
            privacy::filter_ax_nodes(nodes, t, &probe::WinProbe)
        } else {
            nodes.into_iter().map(|n| n.element).collect()
        };
        Ok((elements, target_binding))
    }

    pub fn act(
        &mut self,
        target: TargetBinding,
        requested: &AxElement,
        action: &AxAction,
        region: [f64; 4],
        frame: [u32; 2],
        background: bool,
    ) -> Result<&'static str, String> {
        let (fresh, _) = self.tree(Some(target), region, frame)?;
        let idx = fresh
            .iter()
            .position(|el| uia::same_element(el, requested))
            .ok_or("stale_target")?;
        let current_ax = &fresh[idx];
        if current_ax.enabled == Some(false) && *action != AxAction::Focus {
            return Err("element_disabled".into());
        }
        let uia_el = &self.last[idx];
        let live_el = &self.store[uia_el.handle];
        let existing_value = if matches!(action, AxAction::Insert(_)) && !uia_el.is_password {
            self.read_value(live_el)
        } else {
            None
        };
        let planned = uia::plan_act(uia_el, action, existing_value.as_deref(), background)?;

        // SAFETY: `live_el` belongs to `target` verified in `tree()` above and is not a password field.
        unsafe {
            match &planned {
                UiaAct::Invoke => {
                    let pat: IUIAutomationInvokePattern = live_el
                        .GetCurrentPattern(UIA_InvokePatternId)
                        .map_err(err("invoke pattern"))?
                        .cast()
                        .map_err(err("invoke cast"))?;
                    pat.Invoke().map_err(err("invoke"))?;
                }
                UiaAct::Toggle => {
                    let pat: IUIAutomationTogglePattern = live_el
                        .GetCurrentPattern(UIA_TogglePatternId)
                        .map_err(err("toggle pattern"))?
                        .cast()
                        .map_err(err("toggle cast"))?;
                    pat.Toggle().map_err(err("toggle"))?;
                }
                UiaAct::Select => {
                    let pat: IUIAutomationSelectionItemPattern = live_el
                        .GetCurrentPattern(UIA_SelectionItemPatternId)
                        .map_err(err("select pattern"))?
                        .cast()
                        .map_err(err("select cast"))?;
                    pat.Select().map_err(err("select"))?;
                }
                UiaAct::ExpandCollapse => {
                    let pat: IUIAutomationExpandCollapsePattern = live_el
                        .GetCurrentPattern(UIA_ExpandCollapsePatternId)
                        .map_err(err("expand pattern"))?
                        .cast()
                        .map_err(err("expand cast"))?;
                    pat.Expand().map_err(err("expand"))?;
                }
                UiaAct::Focus => {
                    live_el.SetFocus().map_err(err("focus"))?;
                }
                UiaAct::SetValue(text) => {
                    let pat: IUIAutomationValuePattern = live_el
                        .GetCurrentPattern(UIA_ValuePatternId)
                        .map_err(err("value pattern"))?
                        .cast()
                        .map_err(err("value cast"))?;
                    pat.SetValue(&BSTR::from(text.as_str()))
                        .map_err(err("set value"))?;
                }
                UiaAct::DefaultAction => {
                    let pat: IUIAutomationLegacyIAccessiblePattern = live_el
                        .GetCurrentPattern(UIA_LegacyIAccessiblePatternId)
                        .map_err(err("legacy pattern"))?
                        .cast()
                        .map_err(err("legacy cast"))?;
                    pat.DoDefaultAction().map_err(err("default action"))?;
                }
            }
        }
        let _ = winlist::first_window(&[], 0);
        Ok(planned.via())
    }
}
