pub const MAX_WIDTH: u32 = 1920;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Bgra {
    pub width: u32,
    pub height: u32,
    pub data: Vec<u8>,
}

pub fn has_pixels(width: i32, height: i32) -> bool {
    width > 0 && height > 0
}

impl Bgra {
    pub fn black(width: u32, height: u32) -> Bgra {
        let mut data = vec![0u8; width as usize * height as usize * 4];
        for px in data.chunks_exact_mut(4) {
            px[3] = 255;
        }
        Bgra {
            width,
            height,
            data,
        }
    }

    pub fn from_rows(
        width: u32,
        height: u32,
        row_pitch: usize,
        src: &[u8],
    ) -> Result<Bgra, String> {
        let row = width as usize * 4;
        if row_pitch < row || src.len() < row_pitch * (height as usize).saturating_sub(1) + row {
            return Err("capture: short texture readback".into());
        }
        let mut data = Vec::with_capacity(row * height as usize);
        for y in 0..height as usize {
            data.extend_from_slice(&src[y * row_pitch..y * row_pitch + row]);
        }
        Ok(Bgra {
            width,
            height,
            data,
        })
    }

    pub fn mask_black(&mut self, region: [f64; 4], rect: [f64; 4]) {
        let local = [rect[0] - region[0], rect[1] - region[1], rect[2], rect[3]];
        let Some([x, y, w, h]) = clamp_rect(local, self.width, self.height) else {
            return;
        };
        for oy in y..y + h {
            let start = (oy as usize * self.width as usize + x as usize) * 4;
            let row = &mut self.data[start..start + w as usize * 4];
            for px in row.chunks_exact_mut(4) {
                px[0] = 0;
                px[1] = 0;
                px[2] = 0;
                px[3] = 255;
            }
        }
    }

    pub fn fast_hash(&self) -> String {
        // 64-bit FNV-1a sampled across pixels plus dimensions for change gating.
        let mut h: u64 = 0xcbf29ce484222325;
        let prime: u64 = 0x100000001b3;
        for b in self
            .width
            .to_le_bytes()
            .into_iter()
            .chain(self.height.to_le_bytes())
        {
            h ^= b as u64;
            h = h.wrapping_mul(prime);
        }
        let step = (self.data.len() / 16_384).max(1);
        for &b in self.data.iter().step_by(step) {
            h ^= b as u64;
            h = h.wrapping_mul(prime);
        }
        format!("{h:016x}")
    }
}

fn clamp_rect(r: [f64; 4], w: u32, h: u32) -> Option<[u32; 4]> {
    let x0 = r[0].floor().max(0.0) as i64;
    let y0 = r[1].floor().max(0.0) as i64;
    let x1 = ((r[0] + r[2]).ceil() as i64).min(w as i64);
    let y1 = ((r[1] + r[3]).ceil() as i64).min(h as i64);
    (x1 > x0 && y1 > y0).then_some([x0 as u32, y0 as u32, (x1 - x0) as u32, (y1 - y0) as u32])
}

pub fn crop(src: &Bgra, origin: [f64; 2], region: [f64; 4]) -> Result<Bgra, String> {
    let local = [
        region[0] - origin[0],
        region[1] - origin[1],
        region[2],
        region[3],
    ];
    let [x, y, w, h] =
        clamp_rect(local, src.width, src.height).ok_or("capture: region outside the display")?;
    let mut data = Vec::with_capacity(w as usize * h as usize * 4);
    for row in y..y + h {
        let start = (row as usize * src.width as usize + x as usize) * 4;
        data.extend_from_slice(&src.data[start..start + w as usize * 4]);
    }
    Ok(Bgra {
        width: w,
        height: h,
        data,
    })
}

pub struct Layer<'a> {
    pub image: &'a Bgra,
    pub origin: [f64; 2],
    pub keep: [f64; 4],
}

pub fn composite(region: [f64; 4], layers: &[Layer]) -> Bgra {
    let w = region[2].round().max(1.0) as u32;
    let h = region[3].round().max(1.0) as u32;
    let mut out = Bgra::black(w, h);
    for l in layers {
        let local = [
            l.keep[0] - region[0],
            l.keep[1] - region[1],
            l.keep[2],
            l.keep[3],
        ];
        let Some([x, y, kw, kh]) = clamp_rect(local, w, h) else {
            continue;
        };
        let src_x = |ox: u32| region[0] + ox as f64 - l.origin[0];
        let mut ox = x;
        while ox < x + kw {
            let gx = src_x(ox);
            if !(0.0..l.image.width as f64).contains(&gx) {
                ox += 1;
                continue;
            }
            let sx = gx as u32;
            let limit = (x + kw - ox).min(l.image.width - sx);
            let len = (1..limit)
                .find(|&i| src_x(ox + i) as u32 != sx + i)
                .unwrap_or(limit);
            let bytes = len as usize * 4;
            for oy in y..y + kh {
                let gy = region[1] + oy as f64 - l.origin[1];
                if !(0.0..l.image.height as f64).contains(&gy) {
                    continue;
                }
                let sy = gy as u32;
                let src_start = (sy as usize * l.image.width as usize + sx as usize) * 4;
                let dst_start = (oy as usize * w as usize + ox as usize) * 4;
                out.data[dst_start..dst_start + bytes]
                    .copy_from_slice(&l.image.data[src_start..src_start + bytes]);
                for px in out.data[dst_start..dst_start + bytes].chunks_exact_mut(4) {
                    px[3] = 255;
                }
            }
            ox += len;
        }
    }
    out
}

pub fn downscale(img: Bgra, max_width: u32) -> Bgra {
    if max_width == 0 || img.width <= max_width {
        return img;
    }
    let out_w = max_width.max(1);
    let out_h = ((img.height as u64 * out_w as u64) / img.width as u64).max(1) as u32;
    let mut data = Vec::with_capacity(out_w as usize * out_h as usize * 4);
    for oy in 0..out_h {
        let y0 = (oy as u64 * img.height as u64 / out_h as u64) as u32;
        let y1 = (((oy as u64 + 1) * img.height as u64).div_ceil(out_h as u64) as u32)
            .max(y0 + 1)
            .min(img.height);
        for ox in 0..out_w {
            let x0 = (ox as u64 * img.width as u64 / out_w as u64) as u32;
            let x1 = (((ox as u64 + 1) * img.width as u64).div_ceil(out_w as u64) as u32)
                .max(x0 + 1)
                .min(img.width);
            let mut sum = [0u32; 3];
            let mut count = 0u32;
            for sy in y0..y1 {
                for sx in x0..x1 {
                    let i = (sy as usize * img.width as usize + sx as usize) * 4;
                    sum[0] += img.data[i] as u32;
                    sum[1] += img.data[i + 1] as u32;
                    sum[2] += img.data[i + 2] as u32;
                    count += 1;
                }
            }
            data.push((sum[0] / count) as u8);
            data.push((sum[1] / count) as u8);
            data.push((sum[2] / count) as u8);
            data.push(255);
        }
    }
    Bgra {
        width: out_w,
        height: out_h,
        data,
    }
}

pub fn to_bgr24(img: &Bgra) -> (u32, Vec<u8>) {
    let row = img.width as usize * 3;
    let stride = (row + 3) & !3;
    let mut buf = vec![0u8; stride * img.height as usize];
    for y in 0..img.height as usize {
        let src = &img.data[y * img.width as usize * 4..(y + 1) * img.width as usize * 4];
        let dst = &mut buf[y * stride..y * stride + row];
        for (s, d) in src.chunks_exact(4).zip(dst.chunks_exact_mut(3)) {
            d[0] = s[0];
            d[1] = s[1];
            d[2] = s[2];
        }
    }
    (stride as u32, buf)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn solid(w: u32, h: u32, bgr: [u8; 3]) -> Bgra {
        let mut data = Vec::with_capacity(w as usize * h as usize * 4);
        for _ in 0..w * h {
            data.extend_from_slice(&[bgr[0], bgr[1], bgr[2], 255]);
        }
        Bgra {
            width: w,
            height: h,
            data,
        }
    }

    #[test]
    fn downscale_and_mask_black_preserve_dimensions() {
        let mut b = solid(4, 2, [200, 100, 50]);
        b.mask_black([0.0, 0.0, 4.0, 2.0], [0.0, 0.0, 2.0, 2.0]);
        assert_eq!(&b.data[0..4], &[0, 0, 0, 255]);
        assert_eq!(&b.data[8..12], &[200, 100, 50, 255]);
        let d = downscale(b, 2);
        assert_eq!((d.width, d.height), (2, 1));
    }

    #[test]
    fn bgr24_rows_are_padded_to_four_bytes() {
        let (stride, buf) = to_bgr24(&solid(3, 2, [1, 2, 3]));
        assert_eq!(stride, 12);
        assert_eq!(&buf[..9], &[1, 2, 3, 1, 2, 3, 1, 2, 3]);
        assert_eq!(buf.len(), 24);
    }
}
