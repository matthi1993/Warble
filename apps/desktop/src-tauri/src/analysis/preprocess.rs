//! Shared image preparation for the analysis models.

use std::num::NonZeroU32;

use fast_image_resize::images::Image as FirImage;
use fast_image_resize::{FilterType, PixelType, ResizeAlg, ResizeOptions, Resizer};
use image::RgbImage;

/// Resize `rgb` to exactly `width`×`height`, ignoring the aspect ratio.
pub fn resize(rgb: &RgbImage, width: u32, height: u32, filter: FilterType) -> Result<RgbImage, String> {
    if rgb.dimensions() == (width, height) {
        return Ok(rgb.clone());
    }
    let src = FirImage::from_vec_u8(
        NonZeroU32::new(rgb.width()).ok_or("empty image")?.get(),
        NonZeroU32::new(rgb.height()).ok_or("empty image")?.get(),
        rgb.as_raw().clone(),
        PixelType::U8x3,
    )
    .map_err(|e| e.to_string())?;
    let mut dst = FirImage::new(width.max(1), height.max(1), PixelType::U8x3);
    Resizer::new()
        .resize(&src, &mut dst, &ResizeOptions::new().resize_alg(ResizeAlg::Convolution(filter)))
        .map_err(|e| e.to_string())?;
    RgbImage::from_raw(dst.width(), dst.height(), dst.into_vec()).ok_or_else(|| "resize failed".into())
}

/// Planar CHW `f32` tensor data: `(pixel / 255 - mean) / std` per channel.
pub fn to_chw(rgb: &RgbImage, mean: [f32; 3], std: [f32; 3]) -> Vec<f32> {
    let plane = (rgb.width() * rgb.height()) as usize;
    let mut data = vec![0f32; plane * 3];
    for (index, pixel) in rgb.pixels().enumerate() {
        for channel in 0..3 {
            data[channel * plane + index] = (pixel[channel] as f32 / 255.0 - mean[channel]) / std[channel];
        }
    }
    data
}

pub fn l2_normalize(values: &mut [f32]) {
    let norm = values.iter().map(|v| v * v).sum::<f32>().sqrt();
    if norm > 0.0 {
        values.iter_mut().for_each(|v| *v /= norm);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chw_layout_is_planar_and_normalised() {
        let rgb = RgbImage::from_raw(2, 1, vec![255, 0, 0, 0, 255, 0]).unwrap();
        let data = to_chw(&rgb, [0.0; 3], [1.0; 3]);
        assert_eq!(data, [1.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
    }

    #[test]
    fn normalises_to_unit_length() {
        let mut values = [3.0, 4.0];
        l2_normalize(&mut values);
        assert_eq!(values, [0.6, 0.8]);
    }
}
