//! Oriented full-resolution pixels for analysis steps that need more detail
//! than the 1920px preview, such as recognising small faces.

use std::fs;
use std::io::Cursor;
use std::path::Path;

use image::{ImageReader, RgbImage};

use super::exif::{self, IDENTITY};
use super::exif_cache;
use super::raw_preview;
use crate::tasks::CancelToken;

/// A source image must exceed the preview by this much to be worth decoding again.
const MIN_GAIN: f32 = 1.25;

/// The oriented source image, or `Ok(None)` when it is not clearly larger than
/// a preview whose long side is `preview_long_side`. Cancellation and failures
/// are errors, so a photo is never stored as analysed with less detail than
/// it needed.
pub fn load_larger_than(
    path: &Path,
    library_key: &str,
    preview_long_side: u32,
    cancel: &CancelToken,
) -> Result<Option<RgbImage>, String> {
    let (bytes, orientation) = source_bytes(path, library_key)?;
    cancel.check()?;
    let guess = || ImageReader::new(Cursor::new(&bytes)).with_guessed_format().map_err(|e| e.to_string());
    let (width, height) = guess()?.into_dimensions().map_err(|e| e.to_string())?;
    if (width.max(height) as f32) < preview_long_side as f32 * MIN_GAIN {
        return Ok(None);
    }
    let decoded = guess()?.decode().map_err(|e| format!("failed to decode the original: {e}"))?;
    drop(bytes);
    cancel.check()?;
    let oriented = if orientation == IDENTITY { decoded } else { exif::apply_to_dynamic(decoded, orientation) };
    Ok(Some(oriented.into_rgb8()))
}

/// Encoded pixels of the best rendition and the orientation still to apply.
fn source_bytes(path: &Path, library_key: &str) -> Result<(Vec<u8>, u32), String> {
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or_default().to_ascii_lowercase();
    if matches!(ext.as_str(), "heic" | "heif") {
        #[cfg(any(target_os = "ios", target_os = "macos"))]
        return Ok((super::apple_heif::to_jpeg(path, 32768)?, IDENTITY));
        #[cfg(not(any(target_os = "ios", target_os = "macos")))]
        return Err("HEIF decoding requires Apple ImageIO".into());
    }
    if raw_preview::is_raw_extension(&ext) {
        let preview = raw_preview::extract_preview(path)?;
        return Ok((preview.jpeg_bytes, preview.orientation));
    }
    let bytes = fs::read(path).map_err(|e| e.to_string())?;
    let orientation = exif_cache::orientation_or_warm(library_key, path, &bytes);
    Ok((bytes, orientation))
}
