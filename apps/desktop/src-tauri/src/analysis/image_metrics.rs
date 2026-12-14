//! Cheap pixel statistics of one photo, as persisted with its analysis.

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Swatch {
    pub rgb: [u8; 3],
    /// Fraction of the pixels that belong to this colour.
    pub share: f32,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct ImageMetrics {
    /// Variance of the Laplacian, averaged over the sharpest quarter of the
    /// tiles: high when something is in focus, even if the background is not.
    pub sharpness: f32,
    /// `ln` of the sharpest quarter over the median tile: 0 for evenly sharp
    /// photos, large when a small region stands out (shallow depth of field).
    pub focus_contrast: f32,
    /// Share of the tile detail in the central quarter of the frame (0.25 is even).
    pub center_detail: f32,
    /// Mean luma, 0–1.
    pub brightness: f32,
    /// Standard deviation of luma, 0–1.
    pub contrast: f32,
    /// Fractions of nearly black / nearly white pixels.
    pub shadows: f32,
    pub highlights: f32,
    /// Luma range between the 2nd and 98th percentile, 0–1.
    pub dynamic_range: f32,
    /// Shannon entropy of the luma histogram in bits (0–8); visual busyness.
    pub entropy: f32,
    /// Fraction of pixels on a strong edge.
    pub edge_density: f32,
    /// Hasler–Süsstrunk colourfulness on 0–255 channels.
    pub colorfulness: f32,
    /// Mean HSV saturation, 0–1.
    pub saturation: f32,
    /// Red minus blue, −1 (cold) to 1 (warm).
    pub warmth: f32,
    pub palette: Vec<Swatch>,
    /// 64-bit difference hash as 16 hex digits: near-duplicate and burst detection.
    pub dhash: String,
    /// Base64 of a 4×4 RGB thumbnail: compares overall layout and colour.
    pub layout: String,
}

impl ImageMetrics {
    /// Technical quality from 0 (blurry, blown out, flat) to 1.
    pub fn quality(&self) -> f32 {
        let sharp = ((self.sharpness + 1.0).ln() - 15f32.ln()) / (300f32.ln() - 15f32.ln());
        let exposure = 1.0
            - 0.5 * (self.highlights * 8.0).min(1.0)
            - 0.3 * (self.shadows * 4.0).min(1.0)
            - 0.2 * ((self.brightness - 0.45).abs() / 0.45).min(1.0);
        let contrast = self.contrast / 0.22;
        (0.5 * sharp.clamp(0.0, 1.0) + 0.3 * exposure.clamp(0.0, 1.0) + 0.2 * contrast.clamp(0.0, 1.0)).clamp(0.0, 1.0)
    }

    pub fn dhash_bits(&self) -> Option<u64> {
        u64::from_str_radix(&self.dhash, 16).ok()
    }

    pub fn layout_bytes(&self) -> Option<Vec<u8>> {
        BASE64.decode(&self.layout).ok().filter(|bytes| !bytes.is_empty())
    }
}
