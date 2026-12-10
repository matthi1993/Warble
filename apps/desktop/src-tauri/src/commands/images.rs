//! Tauri commands for image rendering: thumbnails and full-resolution
//! bytes for the canvas viewer.
//!
//! Non-destructive edits (crop, etc.) are intentionally NOT applied
//! here. The frontend canvas applies them at render time on the
//! decoded `ImageBitmap`, which is format-agnostic and free — no
//! decode/re-encode round trip per save. The backend's only job is
//! to hand the canvas encoded image bytes (or the embedded preview).
//!
//! Image reads use a small worker queue. The active photo is urgent;
//! visible thumbnails use high priority; bulk filter metadata runs behind
//! interactive image work. The frontend
//! can cancel stale image requests during rapid navigation.

use serde::Serialize;
use tauri::ipc::Response;
use tauri::{Manager, State};

use crate::app_state::AppState;
use crate::imaging::filter_metadata::{normalize_date, PhotoFilterMetadata};
use crate::imaging::{exif_cache, full_image, hd_image, thumbnails};
use crate::library::is_video_extension;
use crate::sidecar::MetadataOverrides;
use crate::tasks::{self, Priority};

#[tauri::command]
pub fn get_video_source(
    photo_path: String,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<String, String> {
    if !is_video_extension(
        std::path::Path::new(&photo_path)
            .extension()
            .and_then(|ext| ext.to_str())
            .unwrap_or_default(),
    ) {
        return Err("Not a supported video".into());
    }
    let path = state.resolve_library_path(&photo_path)?;
    if !path.is_file() {
        return Err("Video file is unavailable".into());
    }
    app.asset_protocol_scope()
        .allow_file(&path)
        .map_err(|error| error.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

#[tauri::command]
pub async fn get_thumbnail(
    app: tauri::AppHandle,
    photo_path: String,
    request_id: Option<u64>,
    priority: Option<Priority>,
) -> Result<Response, String> {
    let priority = priority.unwrap_or(Priority::High);
    let bytes = tasks::run(priority, request_id, move |cancel| {
        let resolved = app
            .state::<AppState>()
            .resolve_library_path(&photo_path)?
            .to_string_lossy()
            .into_owned();
        if let Some(bytes) = thumbnails::cached(&resolved) {
            return Ok(bytes);
        }
        thumbnails::render(&resolved, &photo_path, cancel)
    })
    .await?;
    Ok(Response::new(bytes))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ThumbnailWarmupResult {
    processed: usize,
    generated: usize,
    limit_reached: bool,
}

/// Fill missing on-disk thumbnails in a background-priority batch. The batch
/// ends before decoding once the configured cache limit is reached.
#[tauri::command]
pub async fn warm_thumbnails(
    app: tauri::AppHandle,
    photo_paths: Vec<String>,
    request_id: Option<u64>,
) -> Result<ThumbnailWarmupResult, String> {
    let mut photos = Vec::with_capacity(photo_paths.len());
    for key in photo_paths {
        let extension = std::path::Path::new(&key)
            .extension()
            .and_then(|ext| ext.to_str())
            .unwrap_or_default();
        if is_video_extension(extension) {
            continue;
        }
        photos.push(key);
    }

    tasks::run(Priority::Background, request_id, move |cancel| {
        let mut processed = 0;
        let mut generated = 0;
        let state = app.state::<AppState>();
        for key in photos {
            cancel.check()?;
            let Some((count, max)) = thumbnails::cache_status() else {
                return Err("thumbnail cache is unavailable".into());
            };
            if max == 0 || count >= max {
                return Ok(ThumbnailWarmupResult {
                    processed,
                    generated,
                    limit_reached: true,
                });
            }
            let path = match state.resolve_library_path(&key) {
                Ok(path) => path,
                Err(error) => {
                    eprintln!("thumbnail warmup failed for {key}: {error}");
                    processed += 1;
                    continue;
                }
            };
            let path = path.to_string_lossy().into_owned();
            if thumbnails::cached(&path).is_some() {
                processed += 1;
                continue;
            }
            match thumbnails::render(&path, &key, cancel) {
                Ok(_) => generated += 1,
                Err(error) if cancel.is_cancelled() => return Err(error),
                Err(error) => eprintln!("thumbnail warmup failed for {key}: {error}"),
            }
            processed += 1;
        }
        Ok(ThumbnailWarmupResult {
            processed,
            generated,
            limit_reached: thumbnails::cache_status()
                .is_some_and(|(count, max)| max == 0 || count >= max),
        })
    })
    .await
}

#[tauri::command]
pub async fn get_full_image_bytes(
    photo_path: String,
    request_id: Option<u64>,
    state: State<'_, AppState>,
) -> Result<Response, String> {
    let resolved = state.resolve_library_path(&photo_path)?;
    let resolved = resolved.to_string_lossy().into_owned();
    let bytes = tasks::run(Priority::Urgent, request_id, move |cancel| {
        full_image::load_bytes(&resolved, cancel)
    })
    .await?;
    Ok(Response::new(bytes))
}

#[tauri::command]
pub async fn get_hd_image_bytes(
    photo_path: String,
    request_id: Option<u64>,
    priority: Option<Priority>,
    state: State<'_, AppState>,
) -> Result<Response, String> {
    let resolved = state.resolve_library_path(&photo_path)?;
    let resolved = resolved.to_string_lossy().into_owned();
    let bytes = tasks::run(priority.unwrap_or(Priority::Urgent), request_id, move |cancel| {
        hd_image::load_bytes(&resolved, &photo_path, cancel)
    })
    .await?;
    Ok(Response::new(bytes))
}

/// Cancel a previously submitted image request by id. Idempotent —
/// unknown ids are remembered briefly so a cancel-before-submit race
/// still wins.
#[tauri::command]
pub fn cancel_image_request(request_id: u64) {
    tasks::pool().cancel(request_id);
}

#[tauri::command]
pub fn set_image_request_priority(request_id: u64, priority: Priority) {
    tasks::pool().set_priority(request_id, priority);
}

/// Read EXIF metadata for the photo at `photo_path`. Returns an
/// `ExifMetadata` with `null` for any tags that aren't present so the
/// frontend can decide whether to render each row.
///
/// Backed by a SQLite cache (`photo_exif`): the file is only opened
/// and parsed on first request, or after the file's mtime/size
/// changes. Subsequent panel opens are a single indexed row read.
#[tauri::command]
pub async fn get_exif_metadata(
    photo_path: String,
    request_id: Option<u64>,
    state: State<'_, AppState>,
) -> Result<crate::imaging::exif::ExifMetadata, String> {
    let resolved = state.resolve_library_path(&photo_path)?;
    tasks::run(Priority::Urgent, request_id, move |cancel| {
        cancel.check()?;
        Ok::<_, String>(exif_cache::get_or_compute(&photo_path, &resolved))
    })
    .await
}

#[tauri::command]
pub async fn set_photo_metadata(
    photo_paths: Vec<String>,
    changes: MetadataOverrides,
    state: State<'_, AppState>,
) -> Result<(), String> {
    if let Some(date) = &changes.date_taken {
        if !date.is_empty() && !valid_capture_date(date) {
            return Err("Capture date must be a valid YYYY-MM-DD or YYYY-MM-DD HH:MM:SS".into());
        }
    }
    let mut photos = Vec::with_capacity(photo_paths.len());
    for key in photo_paths {
        photos.push((key.clone(), state.resolve_library_path(&key)?));
    }
    tasks::run(Priority::Urgent, None, move |cancel| {
        for (key, source) in photos {
            cancel.check()?;
            exif_cache::update_metadata(&key, &source, &changes)?;
        }
        Ok(())
    }).await
}

fn valid_capture_date(value: &str) -> bool {
    let (day, time) = value.split_once(' ').unwrap_or((value, ""));
    if day.len() != 10 || normalize_date(day).as_deref() != Some(day) {
        return false;
    }
    let year = day[..4].parse::<i32>().unwrap_or(0);
    let month = day[5..7].parse::<u32>().unwrap_or(0);
    let date = day[8..10].parse::<u32>().unwrap_or(0);
    if year < 1 || ![31, if year % 4 == 0 && (year % 100 != 0 || year % 400 == 0) { 29 } else { 28 }, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
        .get(month.saturating_sub(1) as usize).is_some_and(|days| date >= 1 && date <= *days) {
        return false;
    }
    time.is_empty() || (time.len() == 8 && time.as_bytes()[2] == b':' && time.as_bytes()[5] == b':'
        && time[..2].parse::<u32>().is_ok_and(|n| n < 24)
        && time[3..5].parse::<u32>().is_ok_and(|n| n < 60)
        && time[6..].parse::<u32>().is_ok_and(|n| n < 60))
}

/// Return the query-ready metadata index without resolving or opening source files.
#[tauri::command]
pub async fn get_indexed_photo_filter_metadata(
    state: State<'_, AppState>,
) -> Result<Vec<PhotoFilterMetadata>, String> {
    let repository = state.repository()?;
    tauri::async_runtime::spawn_blocking(move || repository.all_indexed_photo_filter_metadata())
        .await
        .map_err(|error| error.to_string())?
}

fn filter_info(path: String, metadata: &crate::imaging::exif::ExifMetadata) -> PhotoFilterMetadata {
    PhotoFilterMetadata::from_exif(path, metadata)
}

/// Read only existing fingerprint-valid EXIF cache entries. Never parse source
/// photos here; the usual background metadata pipeline fills cache misses.
#[tauri::command]
pub async fn get_cached_photo_filter_metadata(
    photo_paths: Vec<String>,
    state: State<'_, AppState>,
) -> Result<Vec<PhotoFilterMetadata>, String> {
    let mut requests = Vec::with_capacity(photo_paths.len());
    for key in photo_paths {
        if let Ok(resolved) = state.resolve_library_path(&key) {
            requests.push((key, resolved));
        }
    }

    tasks::run(Priority::Normal, None, move |cancel| {
        let mut result = Vec::new();
        for (path, resolved) in requests {
            cancel.check()?;
            if let Some((_, metadata)) = exif_cache::get(&path, &resolved) {
                result.push(filter_info(path, &metadata));
            }
        }
        Ok(result)
    })
    .await
}

/// Read filter metadata for a requested batch. Each item is served by the
/// same fingerprinted EXIF cache used by image rendering and the detail panel.
#[tauri::command]
pub async fn get_photo_filter_metadata(
    photo_paths: Vec<String>,
    request_id: Option<u64>,
    state: State<'_, AppState>,
) -> Result<Vec<PhotoFilterMetadata>, String> {
    let mut requests = Vec::with_capacity(photo_paths.len());
    for key in photo_paths {
        let resolved = state.resolve_library_path(&key)?;
        requests.push((key, resolved));
    }

    let request = tasks::request_guard(request_id);
    let mut result = Vec::with_capacity(requests.len());
    for (path, resolved) in requests {
        let cancel = request.token();
        cancel.check()?;
        let info = tasks::run(Priority::Background, None, move |_| {
            cancel.check()?;
            let metadata = exif_cache::get_or_compute(&path, &resolved);
            cancel.check()?;
            Ok(filter_info(path, &metadata))
        })
        .await?;
        result.push(info);
    }
    Ok(result)
}
