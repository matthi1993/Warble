//! Cheap pixel statistics of the analysed image: sharpness, exposure, colour
//! and compact signatures for finding similar-looking photos. No model runs;
//! everything is measured on a 512px copy and takes a few milliseconds.

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use fast_image_resize::FilterType;
use image::RgbImage;

use super::image_metrics::{ImageMetrics, Swatch};
use super::preprocess::resize;

const WORK_LONG_SIDE: u32 = 512;
/// Sharpness is measured per tile of a `TILES × TILES` grid.
const TILES: usize = 8;
/// Side of the colour layout signature.
const LAYOUT_SIDE: u32 = 4;
const PALETTE_COLORS: usize = 5;
/// Palette bins closer than this (RGB distance) count as one colour.
const PALETTE_MERGE_DISTANCE: f32 = 60.0;
/// Gradient magnitude (luma steps of 0–255) from which a pixel counts as an edge.
const EDGE_THRESHOLD: f32 = 40.0;

pub fn compute(rgb: &RgbImage) -> Result<ImageMetrics, String> {
    let scale = WORK_LONG_SIDE as f32 / rgb.width().max(rgb.height()).max(1) as f32;
    let resized;
    let small = if scale < 1.0 {
        let size = |side: u32| ((side as f32 * scale).round() as u32).max(1);
        resized = resize(rgb, size(rgb.width()), size(rgb.height()), FilterType::Bilinear)?;
        &resized
    } else {
        rgb
    };
    let (width, height) = (small.width() as usize, small.height() as usize);
    if width < 8 || height < 8 {
        return Err("image too small for metrics".into());
    }
    let luma: Vec<f32> = small.pixels().map(|p| luma_of(p.0)).collect();

    let mut metrics = ImageMetrics::default();
    tones(&luma, &mut metrics);
    detail(&luma, width, height, &mut metrics);
    colors(small, &mut metrics);
    metrics.palette = palette(small);
    metrics.dhash = dhash(small)?;
    metrics.layout = layout(small)?;
    Ok(metrics)
}

fn luma_of(p: [u8; 3]) -> f32 {
    0.299 * p[0] as f32 + 0.587 * p[1] as f32 + 0.114 * p[2] as f32
}

fn round3(value: f32) -> f32 {
    (value * 1000.0).round() / 1000.0
}

fn tones(luma: &[f32], metrics: &mut ImageMetrics) {
    let count = luma.len() as f32;
    let mut histogram = [0u32; 256];
    let (mut sum, mut sum_squares) = (0f64, 0f64);
    for &value in luma {
        histogram[(value as usize).min(255)] += 1;
        sum += value as f64;
        sum_squares += (value * value) as f64;
    }
    let mean = sum / luma.len() as f64;
    let percentile = |fraction: f32| {
        let target = (count * fraction) as u32;
        let mut seen = 0;
        histogram
            .iter()
            .position(|&n| {
                seen += n;
                seen > target
            })
            .unwrap_or(255) as f32
    };
    let entropy: f32 = histogram
        .iter()
        .filter(|&&n| n > 0)
        .map(|&n| {
            let p = n as f32 / count;
            -p * p.log2()
        })
        .sum();
    metrics.brightness = round3(mean as f32 / 255.0);
    metrics.contrast = round3(((sum_squares / luma.len() as f64 - mean * mean).max(0.0).sqrt() / 255.0) as f32);
    metrics.shadows = round3(histogram[..8].iter().sum::<u32>() as f32 / count);
    metrics.highlights = round3(histogram[248..].iter().sum::<u32>() as f32 / count);
    metrics.dynamic_range = round3((percentile(0.98) - percentile(0.02)) / 255.0);
    metrics.entropy = round3(entropy);
}

/// Laplacian variance per tile, plus the share of pixels on strong edges.
fn detail(luma: &[f32], width: usize, height: usize, metrics: &mut ImageMetrics) {
    let mut tiles = [(0f64, 0f64, 0f64); TILES * TILES];
    let mut edges = 0usize;
    for y in 1..height - 1 {
        for x in 1..width - 1 {
            let at = y * width + x;
            let laplacian = 4.0 * luma[at] - luma[at - 1] - luma[at + 1] - luma[at - width] - luma[at + width];
            let gradient = (luma[at + 1] - luma[at - 1]).abs() + (luma[at + width] - luma[at - width]).abs();
            edges += usize::from(gradient > EDGE_THRESHOLD);
            let tile = &mut tiles[(y * TILES / height) * TILES + x * TILES / width];
            tile.0 += laplacian as f64;
            tile.1 += (laplacian * laplacian) as f64;
            tile.2 += 1.0;
        }
    }
    let variances: Vec<f32> = tiles
        .iter()
        .map(|&(sum, squares, n)| if n > 0.0 { (squares / n - (sum / n).powi(2)).max(0.0) as f32 } else { 0.0 })
        .collect();
    let mut sorted = variances.clone();
    sorted.sort_by(|a, b| b.total_cmp(a));
    let top = sorted[..sorted.len() / 4].iter().sum::<f32>() / (sorted.len() / 4) as f32;
    let median = sorted[sorted.len() / 2];
    let total: f32 = variances.iter().sum();
    let center: f32 = (TILES / 4..TILES - TILES / 4)
        .flat_map(|row| (TILES / 4..TILES - TILES / 4).map(move |col| row * TILES + col))
        .map(|index| variances[index])
        .sum();
    metrics.sharpness = round3(top);
    metrics.focus_contrast = round3(((top + 1.0) / (median + 1.0)).ln());
    metrics.center_detail = round3(if total > 0.0 { center / total } else { 0.25 });
    metrics.edge_density = round3(edges as f32 / ((width - 2) * (height - 2)) as f32);
}

/// Colourfulness, saturation and warmth.
fn colors(rgb: &RgbImage, metrics: &mut ImageMetrics) {
    let n = (rgb.width() * rgb.height()) as f64;
    let (mut rg, mut rg2, mut yb, mut yb2) = (0f64, 0f64, 0f64, 0f64);
    let (mut saturation, mut warmth) = (0f64, 0f64);
    for p in rgb.pixels() {
        let [r, g, b] = p.0.map(f64::from);
        let (a, c) = (r - g, 0.5 * (r + g) - b);
        rg += a;
        rg2 += a * a;
        yb += c;
        yb2 += c * c;
        let max = r.max(g).max(b);
        saturation += if max > 0.0 { (max - r.min(g).min(b)) / max } else { 0.0 };
        warmth += r - b;
    }
    let (mean_rg, mean_yb) = (rg / n, yb / n);
    let spread = ((rg2 / n - mean_rg * mean_rg).max(0.0) + (yb2 / n - mean_yb * mean_yb).max(0.0)).sqrt();
    metrics.colorfulness = round3((spread + 0.3 * (mean_rg * mean_rg + mean_yb * mean_yb).sqrt()) as f32);
    metrics.saturation = round3((saturation / n) as f32);
    metrics.warmth = round3((warmth / n / 255.0) as f32);
}

/// The dominant colours: 3-bit-per-channel bins, nearby bins merged.
fn palette(rgb: &RgbImage) -> Vec<Swatch> {
    let mut bins = vec![(0u64, [0u64; 3]); 512];
    for p in rgb.pixels() {
        let [r, g, b] = p.0;
        let bin = &mut bins[((r >> 5) as usize) << 6 | ((g >> 5) as usize) << 3 | (b >> 5) as usize];
        bin.0 += 1;
        for (sum, value) in bin.1.iter_mut().zip(p.0) {
            *sum += value as u64;
        }
    }
    bins.retain(|bin| bin.0 > 0);
    bins.sort_by(|a, b| b.0.cmp(&a.0));
    let total = (rgb.width() * rgb.height()) as f32;
    let mut swatches: Vec<([f32; 3], u64)> = Vec::new();
    for (count, sums) in bins {
        let color = sums.map(|sum| sum as f32 / count as f32);
        let near = swatches.iter().position(|(other, _)| {
            color.iter().zip(other).map(|(a, b)| (a - b).powi(2)).sum::<f32>().sqrt() < PALETTE_MERGE_DISTANCE
        });
        match near {
            Some(index) => swatches[index].1 += count,
            None if swatches.len() < PALETTE_COLORS => swatches.push((color, count)),
            None => {}
        }
    }
    swatches.sort_by(|a, b| b.1.cmp(&a.1));
    swatches
        .into_iter()
        .map(|(color, count)| Swatch { rgb: color.map(|c| c.round() as u8), share: round3(count as f32 / total) })
        .collect()
}

/// Brightness gradient between horizontal neighbours of a 9×8 greyscale thumbnail.
fn dhash(rgb: &RgbImage) -> Result<String, String> {
    let thumb = resize(rgb, 9, 8, FilterType::Bilinear)?;
    let mut bits = 0u64;
    for row in 0..8 {
        for col in 0..8 {
            let (left, right) = (luma_of(thumb.get_pixel(col, row).0), luma_of(thumb.get_pixel(col + 1, row).0));
            bits = bits << 1 | u64::from(left > right);
        }
    }
    Ok(format!("{bits:016x}"))
}

fn layout(rgb: &RgbImage) -> Result<String, String> {
    let thumb = resize(rgb, LAYOUT_SIDE, LAYOUT_SIDE, FilterType::Bilinear)?;
    Ok(BASE64.encode(thumb.as_raw()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn solid(color: [u8; 3]) -> RgbImage {
        RgbImage::from_pixel(64, 48, image::Rgb(color))
    }

    fn checkerboard() -> RgbImage {
        RgbImage::from_fn(64, 48, |x, y| if (x + y) % 2 == 0 { image::Rgb([255; 3]) } else { image::Rgb([0; 3]) })
    }

    #[test]
    fn detail_and_exposure_are_measured() {
        let flat = compute(&solid([120, 120, 120])).unwrap();
        let busy = compute(&checkerboard()).unwrap();
        assert!(busy.sharpness > flat.sharpness + 1000.0);
        assert!(busy.quality() > flat.quality());
        let white = compute(&solid([255, 255, 255])).unwrap();
        assert_eq!((white.highlights, white.shadows), (1.0, 0.0));
        assert!(white.quality() < busy.quality());
    }

    #[test]
    fn palette_reports_the_dominant_colour() {
        let metrics = compute(&solid([200, 30, 30])).unwrap();
        assert_eq!(metrics.palette, [Swatch { rgb: [200, 30, 30], share: 1.0 }]);
        assert!(metrics.warmth > 0.5 && metrics.saturation > 0.8);
    }

    #[test]
    fn hashes_match_for_identical_photos_and_differ_otherwise() {
        let gradient = |flip: bool| {
            RgbImage::from_fn(64, 48, |x, _| {
                let value = (if flip { 255 - x * 4 } else { x * 4 }) as u8;
                image::Rgb([value; 3])
            })
        };
        let (a, b) = (compute(&gradient(false)).unwrap(), compute(&gradient(true)).unwrap());
        assert_eq!(a.dhash, compute(&gradient(false)).unwrap().dhash);
        assert_eq!((a.dhash_bits().unwrap() ^ b.dhash_bits().unwrap()).count_ones(), 64);
        assert_eq!(a.layout_bytes().unwrap().len(), 48);
    }
}
