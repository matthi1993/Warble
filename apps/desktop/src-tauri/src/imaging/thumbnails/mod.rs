//! Thumbnail rendering pipeline.
//!
//! 1. Look up an on-disk cached JPEG keyed by `(path, mtime, size)`.
//! 2. On miss, decode the source. JPEGs (and embedded RAW previews) take a
//!    fast DCT-scaled path; everything else falls back to `image`.
//! 3. Resize to the target width with `fast_image_resize` (SIMD).
//! 4. Re-encode JPEG, persist to the disk cache, return the JPEG bytes.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use image::ImageReader;

use super::exif::{self, IDENTITY};
use super::exif_cache;
use super::jpeg_fast_path;
use super::raw_preview;
use super::resize::{downscale_dynamic_to_jpeg, downscale_rgb_to_jpeg, resize_rgb};
use crate::caching::{CacheKeyBuilder, DiskCache};
use crate::tasks::CancelToken;

const TARGET_WIDTH: u32 = 320;
const JPEG_QUALITY: u8 = 80;
/// Bumped when the pipeline changes in a way that invalidates existing
/// on-disk cache entries (e.g. EXIF-orientation rotation added).
const PIPELINE_VERSION: u32 = 6;

const JPEG_EXTENSIONS: &[&str] = &["jpg", "jpeg", "jpe", "jfif"];

static DISK_CACHE: OnceLock<DiskCache> = OnceLock::new();

/// Initialise the on-disk thumbnail cache directory. Safe to call multiple
/// times; only the first call wins.
pub fn init_cache_dir(dir: PathBuf) {
    let _ = DISK_CACHE.set(DiskCache::new(dir, "jpg"));
}

/// Update the maximum number of cached thumbnail files. `0` disables and
/// clears the cache. Triggers an immediate sweep so the new limit is applied even
/// if no further thumbnails are written.
pub fn set_disk_cache_max_entries(max: usize) {
    if let Some(c) = DISK_CACHE.get() {
        c.set_max_entries(max);
    }
}

/// Drop every cached thumbnail file from disk.
pub fn clear_disk_cache() {
    if let Some(c) = DISK_CACHE.get() {
        c.clear();
    }
}

/// Filesystem path of the thumbnail cache directory, or `None` if the
/// cache hasn't been initialised yet.
pub fn cache_root_path() -> Option<PathBuf> {
    DISK_CACHE.get().map(|c| c.root().to_path_buf())
}

/// `(total_bytes, file_count)` for the on-disk thumbnail cache. `None`
/// if the cache hasn't been initialised yet.
pub fn cache_disk_usage() -> Option<(u64, usize)> {
    DISK_CACHE.get().map(|c| c.disk_usage())
}

pub fn cache_status() -> Option<(usize, usize)> {
    DISK_CACHE.get().map(|c| (c.entry_count(), c.max_entries()))
}

/// Generate JPEG thumbnail bytes for the given photo path.
///
/// `cancel` is checked between the major steps (cache lookup, source
/// read, decode, resize) so a cancelled request frees the worker
/// promptly.
pub fn render(path: &str, library_key: &str, cancel: &CancelToken) -> Result<Vec<u8>, String> {
    let p = Path::new(path);
    let cache = DISK_CACHE.get();

    let cache_key = cache.map(|_| cache_key(p));

    if let (Some(c), Some(k)) = (cache, cache_key) {
        if let Some(bytes) = c.get(&k) {
            return Ok(bytes);
        }
    }

    cancel.check()?;
    let ext = lowercase_extension(p);
    let jpeg_bytes = if matches!(ext.as_str(), "heic" | "heif") {
        #[cfg(any(target_os = "ios", target_os = "macos"))]
        {
            let bytes = super::apple_heif::to_jpeg(p, TARGET_WIDTH * 2)?;
            cancel.check()?;
            render_from_jpeg_bytes(&bytes, IDENTITY)?
        }
        #[cfg(not(any(target_os = "ios", target_os = "macos")))]
        return Err("HEIF decoding requires Apple ImageIO".into());
    } else if raw_preview::is_raw_extension(&ext) {
        render_from_raw(p, library_key, cancel)?
    } else if JPEG_EXTENSIONS.iter().any(|e| *e == ext) {
        render_from_jpeg_file(p, library_key, cancel)?
    } else {
        render_via_image_crate(p, IDENTITY)?
    };

    if let (Some(c), Some(k)) = (cache, cache_key) {
        if let Err(error) = c.put(&k, &jpeg_bytes) {
            eprintln!("failed to cache thumbnail for {path}: {error}");
        }
    }
    Ok(jpeg_bytes)
}

fn cache_key(path: &Path) -> crate::caching::CacheKey {
    CacheKeyBuilder::new()
        .with_source_file(path)
        .with(TARGET_WIDTH)
        .with(JPEG_QUALITY)
        .with(PIPELINE_VERSION)
        .build()
}

pub fn cached(path: &str) -> Option<Vec<u8>> {
    DISK_CACHE.get()?.get(&cache_key(Path::new(path)))
}

pub fn cached_offline(path: &Path, size: u64, mtime: u128) -> Option<Vec<u8>> {
    DISK_CACHE.get()?.get(&fingerprint_key(path, size, mtime))
}

pub fn contains(path: &Path) -> bool {
    DISK_CACHE.get().is_some_and(|cache| cache.contains(&cache_key(path)))
}

pub fn offline_entry(path: &Path, size: u64, mtime: u128) -> Option<()> {
    DISK_CACHE.get()?.contains(&fingerprint_key(path, size, mtime)).then_some(())
}

fn fingerprint_key(path: &Path, size: u64, mtime: u128) -> crate::caching::CacheKey {
    CacheKeyBuilder::new()
        .with_source_fingerprint(path, size, mtime)
        .with(TARGET_WIDTH)
        .with(JPEG_QUALITY)
        .with(PIPELINE_VERSION)
        .build()
}

fn render_from_jpeg_file(
    path: &Path,
    library_key: &str,
    cancel: &CancelToken,
) -> Result<Vec<u8>, String> {
    let raw = fs::read(path).map_err(|e| e.to_string())?;
    cancel.check()?;
    // First-touch EXIF parse populates the SQLite metadata cache so
    // the detail panel (and any subsequent HD/full re-render) skips
    // its own parse.
    let orient = exif_cache::orientation_or_warm(library_key, path, &raw);
    render_from_jpeg_bytes(&raw, orient).or_else(|_| render_via_image_crate(path, orient))
}

fn render_from_raw(
    path: &Path,
    library_key: &str,
    cancel: &CancelToken,
) -> Result<Vec<u8>, String> {
    let preview = raw_preview::preview_pixels(path)?;
    cancel.check()?;
    // Parse EXIF once: it fills the info-panel cache and gives the orientation
    // that the embedded preview does not apply itself.
    let _ = exif_cache::get_or_compute(library_key, path);
    let orientation = exif_cache::get(library_key, path)
        .map(|(orientation, _)| orientation)
        .or_else(|| exif::read_full_metadata(path).map(|(orientation, _)| orientation))
        .unwrap_or(IDENTITY);

    // Shrink before rotating so the rotation touches ~2x thumbnail pixels
    // instead of the whole preview (a portrait thumbnail still needs the 2x
    // source on its long side).
    let rgb = preview.into_rgb8();
    let (width, height) = rgb.dimensions();
    let limit = TARGET_WIDTH * 2;
    let (pixels, width, height) = if width.max(height) > limit {
        let scale = limit as f32 / width.max(height) as f32;
        let w = ((width as f32 * scale).round() as u32).max(1);
        let h = ((height as f32 * scale).round() as u32).max(1);
        (resize_rgb(rgb.as_raw(), width, height, w, h)?, w, h)
    } else {
        (rgb.into_raw(), width, height)
    };
    cancel.check()?;
    let (pixels, width, height) = exif::apply_to_rgb8(pixels, width, height, orientation);
    downscale_rgb_to_jpeg(&pixels, width, height, TARGET_WIDTH, JPEG_QUALITY)
}

fn render_from_jpeg_bytes(bytes: &[u8], orient: u32) -> Result<Vec<u8>, String> {
    let decoded = jpeg_fast_path::decode_jpeg_scaled(bytes, TARGET_WIDTH)?;
    let (rgb, w, h) = exif::apply_to_rgb8(decoded.pixels, decoded.width, decoded.height, orient);
    downscale_rgb_to_jpeg(&rgb, w, h, TARGET_WIDTH, JPEG_QUALITY)
}

fn render_via_image_crate(path: &Path, orient: u32) -> Result<Vec<u8>, String> {
    let img = ImageReader::open(path)
        .map_err(|e| e.to_string())?
        .with_guessed_format()
        .map_err(|e| e.to_string())?
        .decode()
        .map_err(|e| format!("Decode failed: {e}"))?;
    downscale_dynamic_to_jpeg(
        exif::apply_to_dynamic(img, orient),
        TARGET_WIDTH,
        JPEG_QUALITY,
    )
}

fn lowercase_extension(p: &Path) -> String {
    p.extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default()
}

#[cfg(test)]
mod bench;
