use image::{codecs::jpeg::JpegEncoder, DynamicImage, ImageDecoder, ImageReader, Limits, RgbImage};
use sha2::{Digest, Sha256};
use std::{
    io::{Cursor, Read},
    path::Path,
};

pub const VERSION: i64 = 1;
const MAX_BYTES: u64 = 64 * 1024 * 1024;

pub fn hash_bytes(bytes: &[u8]) -> Result<String, String> {
    if bytes.is_empty() {
        return Err("图片内容为空".into());
    }
    if bytes.len() as u64 > MAX_BYTES {
        return Err("图片超过 64 MiB".into());
    }
    Ok(Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect())
}

pub fn read(path: &Path) -> Result<(String, Vec<u8>), String> {
    let file = std::fs::File::open(path).map_err(|_| "无法读取原图，请检查文件位置和权限")?;
    if !file
        .metadata()
        .is_ok_and(|m| m.is_file() && m.len() <= MAX_BYTES)
    {
        return Err("仅支持不超过 64 MiB 的图片文件".into());
    }
    let mut bytes = Vec::new();
    file.take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "原图读取失败")?;
    let digest = hash_bytes(&bytes)?;
    Ok((digest, bytes))
}

pub fn decode(bytes: &[u8]) -> Result<DynamicImage, String> {
    let invalid = "无法解码，请检查文件是否损坏或格式不受支持";
    let mut reader = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|_| invalid)?;
    let mut limits = Limits::default();
    limits.max_image_width = Some(24000);
    limits.max_image_height = Some(24000);
    limits.max_alloc = Some(256 * 1024 * 1024);
    reader.limits(limits);
    let mut decoder = reader.into_decoder().map_err(|_| invalid)?;
    let (w, h) = decoder.dimensions();
    if u64::from(w) * u64::from(h) > 48_000_000 || decoder.total_bytes() > 256 * 1024 * 1024 {
        return Err("图片尺寸过大，请先缩小到 4800 万像素以内".into());
    }
    let orientation = decoder.orientation().map_err(|_| invalid)?;
    let mut image = DynamicImage::from_decoder(decoder).map_err(|_| invalid)?;
    image.apply_orientation(orientation);
    Ok(image)
}

pub fn scaled(image: &DynamicImage, edge: u32) -> RgbImage {
    let small = if image.width().max(image.height()) > edge {
        image.thumbnail(edge, edge)
    } else {
        image.clone()
    };
    let mut rgb = small.to_rgb8();
    if small.color().has_alpha() {
        // 透明像素合成到白纸底上，避免泄露完全透明区域的颜色。
        for (pixel, rgba) in rgb.pixels_mut().zip(small.to_rgba8().pixels()) {
            let alpha = u32::from(rgba[3]);
            for c in &mut pixel.0 {
                *c = ((u32::from(*c) * alpha + 255 * (255 - alpha) + 127) / 255) as u8;
            }
        }
    }
    rgb
}

pub fn jpeg(image: &RgbImage) -> image::ImageResult<Vec<u8>> {
    let mut bytes = Vec::new();
    JpegEncoder::new_with_quality(&mut bytes, 88).encode_image(image)?;
    Ok(bytes)
}

// 按 RGB 等宽分箱，按像素数排序，合并近似色，返回最多五种实际采样均色。
pub fn palette(image: &RgbImage) -> Vec<String> {
    let mut bins = [[0u32; 4]; 512];
    for p in image.pixels() {
        let index = (p[0] as usize / 32) * 64 + (p[1] as usize / 32) * 8 + p[2] as usize / 32;
        let b = &mut bins[index];
        b[0] += 1;
        for k in 0..3 {
            b[k + 1] += u32::from(p[k]);
        }
    }
    bins.sort_by_key(|b| std::cmp::Reverse(b[0]));
    let mut colors: Vec<[i32; 3]> = vec![];
    for [n, r, g, b] in bins {
        if n == 0 || colors.len() == 5 {
            break;
        }
        let color = [r, g, b].map(|v| (v / n) as i32);
        if colors
            .iter()
            .all(|old| (0..3).map(|i| (old[i] - color[i]).pow(2)).sum::<i32>() >= 45 * 45)
        {
            colors.push(color);
        }
    }
    colors
        .iter()
        .map(|[r, g, b]| format!("#{r:02X}{g:02X}{b:02X}"))
        .collect()
}
