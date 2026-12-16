use std::collections::HashMap;
use std::time::{Duration, Instant};

use windows::Graphics::Capture::{
    Direct3D11CaptureFramePool, GraphicsCaptureItem, GraphicsCaptureSession,
};
use windows::Graphics::DirectX::Direct3D11::IDirect3DDevice;
use windows::Graphics::DirectX::DirectXPixelFormat;
use windows::Graphics::SizeInt32;
use windows::Win32::Foundation::{HMODULE, LPARAM, RECT};
use windows::Win32::Graphics::Direct3D::D3D_DRIVER_TYPE_HARDWARE;
use windows::Win32::Graphics::Direct3D11::{
    D3D11_CPU_ACCESS_READ, D3D11_CREATE_DEVICE_BGRA_SUPPORT, D3D11_MAP_READ,
    D3D11_MAPPED_SUBRESOURCE, D3D11_SDK_VERSION, D3D11_TEXTURE2D_DESC, D3D11_USAGE_STAGING,
    D3D11CreateDevice, ID3D11Device, ID3D11DeviceContext, ID3D11Multithread, ID3D11Texture2D,
};
use windows::Win32::Graphics::Dxgi::IDXGIDevice;
use windows::Win32::Graphics::Gdi::{
    EnumDisplayMonitors, GetMonitorInfoW, HDC, HMONITOR, MONITORINFO,
};
use windows::Win32::System::WinRT::Direct3D11::{
    CreateDirect3D11DeviceFromDXGIDevice, IDirect3DDxgiInterfaceAccess,
};
use windows::Win32::System::WinRT::Graphics::Capture::IGraphicsCaptureItemInterop;
use windows::Win32::UI::WindowsAndMessaging::MONITORINFOF_PRIMARY;
use windows::core::{BOOL, Interface};

use super::jpeg::Jpeg;
use super::probe;
use crate::frame::{self, Bgra, Layer};
use crate::privacy::{self, TargetBinding};
use crate::protocol::DisplayInfo;
use crate::winlist;

const FORMAT: DirectXPixelFormat = DirectXPixelFormat::B8G8R8A8UIntNormalized;
const FIRST_FRAME_WAIT: Duration = Duration::from_secs(2);

fn err(what: &'static str) -> impl Fn(windows::core::Error) -> String {
    move |e| format!("capture: {what}: {e}")
}

struct D3d {
    device: ID3D11Device,
    context: ID3D11DeviceContext,
    winrt: IDirect3DDevice,
}

impl D3d {
    fn new() -> Result<D3d, String> {
        let mut device: Option<ID3D11Device> = None;
        let mut context: Option<ID3D11DeviceContext> = None;
        // SAFETY: out pointers are valid for the call.
        unsafe {
            D3D11CreateDevice(
                None,
                D3D_DRIVER_TYPE_HARDWARE,
                HMODULE::default(),
                D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                None,
                D3D11_SDK_VERSION,
                Some(&mut device),
                None,
                Some(&mut context),
            )
            .map_err(err("d3d11 device"))?;
            let device = device.ok_or("capture: no d3d11 device")?;
            let context = context.ok_or("capture: no d3d11 context")?;
            let mt: ID3D11Multithread = device.cast().map_err(err("d3d11 multithread"))?;
            let _ = mt.SetMultithreadProtected(true);
            let dxgi: IDXGIDevice = device.cast().map_err(err("dxgi device"))?;
            let inspectable =
                CreateDirect3D11DeviceFromDXGIDevice(&dxgi).map_err(err("winrt d3d"))?;
            let winrt: IDirect3DDevice = inspectable.cast().map_err(err("winrt cast"))?;
            Ok(D3d {
                device,
                context,
                winrt,
            })
        }
    }

    fn read(&self, texture: &ID3D11Texture2D, size: SizeInt32) -> Result<Bgra, String> {
        let mut desc = D3D11_TEXTURE2D_DESC::default();
        // SAFETY: staging texture is created, copied, mapped and unmapped on this thread.
        unsafe {
            texture.GetDesc(&mut desc);
            desc.Usage = D3D11_USAGE_STAGING;
            desc.BindFlags = 0;
            desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ.0 as u32;
            desc.MiscFlags = 0;
            let mut staging: Option<ID3D11Texture2D> = None;
            self.device
                .CreateTexture2D(&desc, None, Some(&mut staging))
                .map_err(err("staging texture"))?;
            let staging = staging.ok_or("capture: no staging texture")?;
            self.context.CopyResource(&staging, texture);
            let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
            self.context
                .Map(&staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped))
                .map_err(err("map"))?;
            let w = (size.Width.max(1) as u32).min(desc.Width);
            let h = (size.Height.max(1) as u32).min(desc.Height);
            let pitch = mapped.RowPitch as usize;
            let row = w as usize * 4;
            let img = if mapped.pData.is_null() || h == 0 || row == 0 || pitch < row {
                Err("capture: short texture readback".into())
            } else {
                let len = pitch * (h as usize - 1) + row;
                let bytes = std::slice::from_raw_parts(mapped.pData as *const u8, len);
                Bgra::from_rows(w, h, pitch, bytes)
            };
            self.context.Unmap(&staging, 0);
            img
        }
    }
}

struct Stream {
    pool: Direct3D11CaptureFramePool,
    session: GraphicsCaptureSession,
    size: SizeInt32,
    last: Option<Bgra>,
}

impl Stream {
    fn open(d3d: &D3d, item: GraphicsCaptureItem) -> Result<Stream, String> {
        let size = item.Size().map_err(err("item size"))?;
        let pool = Direct3D11CaptureFramePool::CreateFreeThreaded(&d3d.winrt, FORMAT, 2, size)
            .map_err(err("frame pool"))?;
        let session = pool.CreateCaptureSession(&item).map_err(err("session"))?;
        session.StartCapture().map_err(err("start"))?;
        Ok(Stream {
            pool,
            session,
            size,
            last: None,
        })
    }

    fn latest(&mut self, d3d: &D3d) -> Result<&Bgra, String> {
        let deadline = Instant::now()
            + if self.last.is_none() {
                FIRST_FRAME_WAIT
            } else {
                Duration::ZERO
            };
        loop {
            let mut newest = None;
            while let Ok(f) = self.pool.TryGetNextFrame() {
                if let Some(old) = newest.replace(f) {
                    let _ = old.Close();
                }
            }
            if let Some(f) = newest {
                let content = f.ContentSize().map_err(err("content size"))?;
                if !frame::has_pixels(content.Width, content.Height) {
                    let _ = f.Close();
                } else {
                    let surface = f.Surface().map_err(err("surface"))?;
                    let access: IDirect3DDxgiInterfaceAccess =
                        surface.cast().map_err(err("surface access"))?;
                    // SAFETY: surface wraps a D3D11 texture on our device.
                    let texture: ID3D11Texture2D =
                        unsafe { access.GetInterface() }.map_err(err("texture"))?;
                    let img = d3d.read(&texture, content);
                    let _ = f.Close();
                    if content.Width != self.size.Width || content.Height != self.size.Height {
                        self.pool
                            .Recreate(&d3d.winrt, FORMAT, 2, content)
                            .map_err(err("recreate"))?;
                        self.size = content;
                    }
                    self.last = Some(img?);
                }
            }
            if self.last.is_some() || Instant::now() >= deadline {
                break;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        self.last
            .as_ref()
            .ok_or_else(|| "capture: Windows.Graphics.Capture sent no frame".into())
    }
}

impl Drop for Stream {
    fn drop(&mut self) {
        let _ = self.session.Close();
        let _ = self.pool.Close();
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
struct Monitor {
    handle: HMONITOR,
    rect: [i32; 4],
    is_primary: bool,
}

unsafe extern "system" fn collect_monitor(
    m: HMONITOR,
    _: HDC,
    _: *mut RECT,
    lparam: LPARAM,
) -> BOOL {
    // SAFETY: lparam points to caller-owned Vec.
    let out = unsafe { &mut *(lparam.0 as *mut Vec<(HMONITOR, bool, RECT)>) };
    let mut info = MONITORINFO {
        cbSize: size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    // SAFETY: valid monitor handle and sized struct.
    if unsafe { GetMonitorInfoW(m, &mut info) }.as_bool() {
        out.push((m, info.dwFlags & MONITORINFOF_PRIMARY != 0, info.rcMonitor));
    }
    BOOL(1)
}

fn monitors() -> Vec<Monitor> {
    let mut found: Vec<(HMONITOR, bool, RECT)> = Vec::new();
    // SAFETY: callback appends into `found`.
    let _ = unsafe {
        EnumDisplayMonitors(
            None,
            None,
            Some(collect_monitor),
            LPARAM(&mut found as *mut _ as isize),
        )
    };
    found.sort_by_key(|(_, primary, r)| (!primary, r.left, r.top));
    found
        .into_iter()
        .map(|(handle, is_primary, r)| Monitor {
            handle,
            rect: [r.left, r.top, r.right, r.bottom],
            is_primary,
        })
        .collect()
}

pub struct CapturedFrame {
    pub bgra: Bgra,
    pub region: [f64; 4],
    pub owner: Option<TargetBinding>,
}

pub struct EncodedFrame {
    pub jpeg: Vec<u8>,
    pub width: u32,
    pub height: u32,
    pub region: [f64; 4],
    pub frame_hash: String,
    pub owner: Option<TargetBinding>,
}

pub struct WinCapture {
    d3d: D3d,
    jpeg: Jpeg,
    monitors: Vec<Monitor>,
    streams: HashMap<isize, Stream>,
}

impl WinCapture {
    pub fn new() -> Result<WinCapture, String> {
        if !GraphicsCaptureSession::IsSupported().unwrap_or(false) {
            return Err(
                "capture: Windows.Graphics.Capture is not supported (requires Windows 10 1903+)"
                    .into(),
            );
        }
        let monitors = monitors();
        if monitors.is_empty() {
            return Err("capture: no monitor".into());
        }
        Ok(WinCapture {
            d3d: D3d::new()?,
            jpeg: Jpeg::new()?,
            monitors,
            streams: HashMap::new(),
        })
    }

    fn interop() -> Result<IGraphicsCaptureItemInterop, String> {
        windows::core::factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>()
            .map_err(err("interop"))
    }

    pub fn refresh_layout(&mut self) {
        let fresh = monitors();
        if fresh.is_empty() {
            return;
        }
        let old_pairs: Vec<(isize, [i32; 4])> = self
            .monitors
            .iter()
            .map(|m| (m.handle.0 as isize, m.rect))
            .collect();
        let new_pairs: Vec<(isize, [i32; 4])> = fresh
            .iter()
            .map(|m| (m.handle.0 as isize, m.rect))
            .collect();
        for key in winlist::stale_monitor_keys(&old_pairs, &new_pairs) {
            self.streams.remove(&key);
        }
        self.monitors = fresh;
    }

    pub fn displays(&mut self) -> Vec<DisplayInfo> {
        self.refresh_layout();
        self.monitors
            .iter()
            .enumerate()
            .map(|(i, m)| DisplayInfo {
                id: i as u32 + 1,
                width_pt: (m.rect[2] - m.rect[0]) as f64,
                height_pt: (m.rect[3] - m.rect[1]) as f64,
                scale: 1.0,
                origin: [m.rect[0] as f64, m.rect[1] as f64],
                is_primary: m.is_primary,
            })
            .collect()
    }

    pub fn display_bounds(&self, display: u32) -> Option<[f64; 4]> {
        self.monitors
            .get(display.wrapping_sub(1) as usize)
            .map(|m| {
                [
                    m.rect[0] as f64,
                    m.rect[1] as f64,
                    (m.rect[2] - m.rect[0]) as f64,
                    (m.rect[3] - m.rect[1]) as f64,
                ]
            })
    }

    fn monitor_stream(&mut self, display: u32) -> Result<(&Bgra, [i32; 4]), String> {
        self.refresh_layout();
        let m = *self
            .monitors
            .get(display.wrapping_sub(1) as usize)
            .ok_or("capture: unknown display")?;
        let key = -(display as isize);
        if !self.streams.contains_key(&key) {
            // SAFETY: valid HMONITOR from EnumDisplayMonitors.
            let item: GraphicsCaptureItem = unsafe { Self::interop()?.CreateForMonitor(m.handle) }
                .map_err(err("monitor item"))?;
            self.streams.insert(key, Stream::open(&self.d3d, item)?);
        }
        let d3d = &self.d3d;
        let img = self.streams.get_mut(&key).unwrap().latest(d3d)?;
        Ok((img, m.rect))
    }

    fn window_image(&mut self, hwnd: isize) -> Result<Bgra, String> {
        if !self.streams.contains_key(&hwnd) {
            // SAFETY: valid top-level window handle belonging to the bound target.
            let item: GraphicsCaptureItem =
                unsafe { Self::interop()?.CreateForWindow(probe::hwnd(hwnd)) }
                    .map_err(err("window item"))?;
            self.streams.insert(hwnd, Stream::open(&self.d3d, item)?);
        }
        let d3d = &self.d3d;
        Ok(self.streams.get_mut(&hwnd).unwrap().latest(d3d)?.clone())
    }

    pub fn grab_raw(
        &mut self,
        display_id: u32,
        region_override: Option<[f64; 4]>,
        private_target: Option<TargetBinding>,
        excluded_processes: &[String],
    ) -> Result<CapturedFrame, String> {
        self.refresh_layout();
        let display_bounds = self
            .display_bounds(display_id)
            .ok_or("capture: unknown display")?;
        let region = region_override.unwrap_or(display_bounds);
        let windows = probe::windows();
        let plan = privacy::build_capture_plan(
            region,
            &windows,
            private_target,
            excluded_processes,
            &probe::WinProbe,
        )?;

        if let Some(target) = private_target {
            let mut images: Vec<(Bgra, [f64; 2], [f64; 4])> = Vec::with_capacity(plan.layers.len());
            for layer in &plan.layers {
                let win = windows
                    .iter()
                    .find(|w| w.hwnd == layer.hwnd)
                    .ok_or("private_target_window_closed")?;
                let img = self.window_image(layer.hwnd)?;
                images.push((img, [win.rect[0], win.rect[1]], layer.keep));
            }
            let layers: Vec<Layer> = images
                .iter()
                .map(|(image, origin, keep)| Layer {
                    image,
                    origin: *origin,
                    keep: *keep,
                })
                .collect();
            let bgra = frame::composite(plan.region, &layers);
            return Ok(CapturedFrame {
                bgra,
                region: plan.region,
                owner: Some(target),
            });
        }

        let (full, mrect) = self.monitor_stream(display_id)?;
        let mut bgra = frame::crop(full, [mrect[0] as f64, mrect[1] as f64], plan.region)?;
        for mask in &plan.mask_rects {
            bgra.mask_black(plan.region, *mask);
        }
        Ok(CapturedFrame {
            bgra,
            region: plan.region,
            owner: None,
        })
    }

    pub fn grab_encoded(
        &mut self,
        display_id: u32,
        region_override: Option<[f64; 4]>,
        private_target: Option<TargetBinding>,
        excluded_processes: &[String],
        max_width: u32,
        last_frame_hash: Option<&str>,
    ) -> Result<Option<EncodedFrame>, String> {
        let cap = self.grab_raw(
            display_id,
            region_override,
            private_target,
            excluded_processes,
        )?;
        let scaled = frame::downscale(cap.bgra, max_width);
        let frame_hash = scaled.fast_hash();
        if last_frame_hash.is_some_and(|prev| prev == frame_hash) {
            return Ok(None);
        }
        let jpeg = self.jpeg.encode(&scaled)?;
        Ok(Some(EncodedFrame {
            jpeg,
            width: scaled.width,
            height: scaled.height,
            region: cap.region,
            frame_hash,
            owner: cap.owner,
        }))
    }
}
