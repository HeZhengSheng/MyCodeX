use std::mem::size_of;

use windows::Win32::Foundation::HANDLE;
use windows::Win32::Graphics::Gdi::{BI_RGB, BITMAPINFOHEADER};
use windows::Win32::System::DataExchange::{
    CloseClipboard, EmptyClipboard, OpenClipboard, SetClipboardData,
};
use windows::Win32::System::Memory::{GMEM_MOVEABLE, GlobalAlloc, GlobalLock, GlobalUnlock};

use crate::frame::Bgra;

const CF_DIB: u32 = 8;

pub fn copy_bgra_to_clipboard(img: &Bgra) -> Result<(), String> {
    if img.width == 0 || img.height == 0 {
        return Err("clipboard: empty image".into());
    }
    let header_size = size_of::<BITMAPINFOHEADER>();
    let pixel_bytes = img.data.len();
    let total_size = header_size + pixel_bytes;

    // SAFETY: allocates GMEM_MOVEABLE global memory for CF_DIB and transfers ownership to Windows on SetClipboardData.
    unsafe {
        OpenClipboard(None).map_err(|e| format!("clipboard: OpenClipboard failed: {e}"))?;
        let result = (|| {
            EmptyClipboard().map_err(|e| format!("clipboard: EmptyClipboard failed: {e}"))?;
            let hmem = GlobalAlloc(GMEM_MOVEABLE, total_size)
                .map_err(|e| format!("clipboard: GlobalAlloc failed: {e}"))?;
            let ptr = GlobalLock(hmem) as *mut u8;
            if ptr.is_null() {
                return Err("clipboard: GlobalLock failed".into());
            }
            let header = BITMAPINFOHEADER {
                biSize: header_size as u32,
                biWidth: img.width as i32,
                // Negative height indicates top-down DIB matching Bgra row order.
                biHeight: -(img.height as i32),
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                biSizeImage: pixel_bytes as u32,
                ..Default::default()
            };
            std::ptr::copy_nonoverlapping(
                &header as *const BITMAPINFOHEADER as *const u8,
                ptr,
                header_size,
            );
            std::ptr::copy_nonoverlapping(img.data.as_ptr(), ptr.add(header_size), pixel_bytes);
            let _ = GlobalUnlock(hmem);
            SetClipboardData(CF_DIB, Some(HANDLE(hmem.0)))
                .map_err(|e| format!("clipboard: SetClipboardData failed: {e}"))?;
            Ok(())
        })();
        let _ = CloseClipboard();
        result
    }
}
