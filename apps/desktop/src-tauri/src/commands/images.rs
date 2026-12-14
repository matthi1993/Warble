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
use tauri::{Emitter, Manager, State};
use futures_util::future::join_all;

use crate::app_state::AppState;
use crate::imaging::filter_metadata::{normalize_date, PhotoFilterMetadata};
use crate::imaging::{exif_cache, full_image, hd_image, thumbnails};
use crate::library::is_video_extension;
use crate::sidecar::MetadataOverrides;
use crate::tasks::{self, Priority};

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct BackgroundTaskWorkers {
    request_id: u64,
    delta: i8,
}

fn offline_preview<T>(
    state: &AppState,
    key: &str,
    lookup: fn(&std::path::Path, u64, u128) -> Option<T>,
) -> Result<Option<T>, String> {
    let path = match state.bound_library_path(key) {
        Ok(path) => path,
        Err(error) if error.starts_with("PHOTO_UNAVAILABLE:") => return Ok(None),
        Err(error) => return Err(error),
    };
    let Some((size, mtime)) = state.repository()?.photo_cache_fingerprint(key)? else {
        return Ok(None);
    };
    Ok(lookup(&path, size, mtime))
}

fn source_read_error(path: &str, error: String) -> String {
    if error != "cancelled" && std::fs::metadata(path).is_err_and(|e| {
        matches!(e.kind(), std::io::ErrorKind::NotFound | std::io::ErrorKind::NotADirectory)
    }) {
        return format!("PHOTO_UNAVAILABLE: {error}");
    }
    error
}

#[tauri::command]
pub fn media_source_available(photo_path: String, state: State<'_, AppState>) -> Result<bool, String> {
    state.source_available(&photo_path)
}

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
        return Err("PHOTO_UNAVAILABLE: video file is unavailable".into());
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
    let resolved = {
        let state = app.state::<AppState>();
        match state.resolve_library_path(&photo_path) {
            Ok(path) => path.to_string_lossy().into_owned(),
            Err(error) => {
                let cached = offline_preview(&state, &photo_path, |path, size, mtime| {
                thumbnails::cached_offline(path, size, mtime)
                    .or_else(|| hd_image::cached_offline(path, size, mtime))
                })?;
                return cached.map(Response::new).ok_or(error);
            }
        }
    };
    if let Some(bytes) = thumbnails::cached(&resolved) {
        return Ok(Response::new(bytes));
    }
    let bytes = tasks::run(priority, request_id, move |cancel| {
        if let Some(id) = request_id {
            let _ = app.emit("background-task-workers", BackgroundTaskWorkers {
                request_id: id,
                delta: 1,
            });
        }
        let result = if let Some(bytes) = thumbnails::cached(&resolved) {
            Ok(bytes)
        } else {
            thumbnails::render(&resolved, &photo_path, cancel)
                .map_err(|error| source_read_error(&resolved, error))
        };
        if let Some(id) = request_id {
            let _ = app.emit("background-task-workers", BackgroundTaskWorkers {
                request_id: id,
                delta: -1,
            });
        }
        result
    })
    .await?;
    Ok(Response::new(bytes))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ThumbnailWarmupResult {
    processed: usize,
    processed_paths: Vec<String>,
    generated: usize,
    limit_reached: bool,
    failed_paths: Vec<String>,
}

/// Find existing thumbnails without reading their JPEG payloads or decoding sources.
#[tauri::command]
pub async fn get_cached_thumbnail_paths(
    app: tauri::AppHandle,
    photo_paths: Vec<String>,
    request_id: Option<u64>,
) -> Result<Vec<String>, String> {
    tasks::run(Priority::Background, request_id, move |cancel| {
        if let Some(id) = request_id {
            let _ = app.emit("background-task-workers", BackgroundTaskWorkers {
                request_id: id,
                delta: 1,
            });
        }
        let result = cached_thumbnail_paths(&app.state::<AppState>(), photo_paths, cancel);
        if let Some(id) = request_id {
            let _ = app.emit("background-task-workers", BackgroundTaskWorkers {
                request_id: id,
                delta: -1,
            });
        }
        result
    }).await
}

fn cached_thumbnail_paths(
    state: &AppState,
    photo_paths: Vec<String>,
    cancel: &tasks::CancelToken,
) -> Result<Vec<String>, String> {
    let mut cached = Vec::new();
    for key in photo_paths {
        cancel.check()?;
        let exists = match state.resolve_library_path(&key) {
            Ok(path) => thumbnails::contains(&path),
            Err(error) if error.starts_with("PHOTO_UNAVAILABLE:") => {
                offline_preview(state, &key, thumbnails::offline_entry)?.is_some()
            }
            Err(error) => return Err(error),
        };
        if exists {
            cached.push(key);
        }
    }
    Ok(cached)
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

    let request = tasks::request_guard(request_id);
    let cancel = request.token();
    let outcomes = join_all(photos.into_iter().map(|key| {
        let app = app.clone();
        let cancel = cancel.clone();
        tasks::run(Priority::Background, None, move |_| {
            if let Some(id) = request_id {
                let _ = app.emit("background-task-workers", BackgroundTaskWorkers {
                    request_id: id,
                    delta: 1,
                });
            }
            let result = warm_thumbnail(app.clone(), key, &cancel);
            if let Some(id) = request_id {
                let _ = app.emit("background-task-workers", BackgroundTaskWorkers {
                    request_id: id,
                    delta: -1,
                });
            }
            result
        })
    }))
    .await;
    let mut result = ThumbnailWarmupResult {
        processed: 0,
        processed_paths: Vec::new(),
        generated: 0,
        limit_reached: false,
        failed_paths: Vec::new(),
    };
    for outcome in outcomes {
        match outcome? {
            WarmThumbnailOutcome::Processed { key, generated, failed } => {
                result.processed += 1;
                result.processed_paths.push(key.clone());
                result.generated += usize::from(generated);
                if failed {
                    result.failed_paths.push(key);
                }
            }
            WarmThumbnailOutcome::LimitReached => result.limit_reached = true,
        }
    }
    result.limit_reached |= thumbnails::cache_status()
        .is_some_and(|(count, max)| max == 0 || count >= max);
    drop(request);
    Ok(result)
}

enum WarmThumbnailOutcome {
    Processed { key: String, generated: bool, failed: bool },
    LimitReached,
}

fn warm_thumbnail(
    app: tauri::AppHandle,
    key: String,
    cancel: &tasks::CancelToken,
) -> Result<WarmThumbnailOutcome, String> {
    cancel.check()?;
    let Some((count, max)) = thumbnails::cache_status() else {
        return Err("thumbnail cache is unavailable".into());
    };
    if max == 0 || count >= max {
        return Ok(WarmThumbnailOutcome::LimitReached);
    }
    let state = app.state::<AppState>();
    let path = match state.resolve_library_path(&key) {
        Ok(path) => path,
        Err(error) => {
            if offline_preview(&state, &key, thumbnails::cached_offline)?.is_some() {
                return Ok(WarmThumbnailOutcome::Processed {
                    key,
                    generated: false,
                    failed: false,
                });
            }
            eprintln!("thumbnail warmup failed for {key}: {error}");
            return Ok(WarmThumbnailOutcome::Processed {
                key,
                generated: false,
                failed: true,
            });
        }
    };
    let path = path.to_string_lossy().into_owned();
    if thumbnails::contains(std::path::Path::new(&path)) {
        return Ok(WarmThumbnailOutcome::Processed {
            key,
            generated: false,
            failed: false,
        });
    }
    match thumbnails::render(&path, &key, cancel) {
        Ok(_) => Ok(WarmThumbnailOutcome::Processed {
            key,
            generated: true,
            failed: false,
        }),
        Err(error) if cancel.is_cancelled() => Err(error),
        Err(error) => {
            eprintln!("thumbnail warmup failed for {key}: {error}");
            Ok(WarmThumbnailOutcome::Processed {
                key,
                generated: false,
                failed: true,
            })
        }
    }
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
            .map_err(|error| source_read_error(&resolved, error))
    })
    .await?;
    Ok(Response::new(bytes))
}

#[tauri::command]
pub async fn get_hd_image_bytes(
    app: tauri::AppHandle,
    photo_path: String,
    request_id: Option<u64>,
    priority: Option<Priority>,
    state: State<'_, AppState>,
) -> Result<Response, String> {
    let resolved = match state.resolve_library_path(&photo_path) {
        Ok(path) => path,
        Err(error) => return offline_preview(&state, &photo_path, hd_image::cached_offline)?
            .map(Response::new).ok_or(error),
    };
    let resolved = resolved.to_string_lossy().into_owned();
    if let Some(bytes) = hd_image::cached(&resolved) {
        return Ok(Response::new(bytes));
    }
    let bytes = tasks::run(priority.unwrap_or(Priority::Urgent), request_id, move |cancel| {
        if let Some(id) = request_id {
            let _ = app.emit("background-task-workers", BackgroundTaskWorkers {
                request_id: id,
                delta: 1,
            });
        }
        let result = hd_image::load_bytes(&resolved, &photo_path, cancel)
            .map_err(|error| source_read_error(&resolved, error));
        if let Some(id) = request_id {
            let _ = app.emit("background-task-workers", BackgroundTaskWorkers {
                request_id: id,
                delta: -1,
            });
        }
        result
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, sync::Arc, time::UNIX_EPOCH};

    #[test]
    fn offline_previews_reuse_existing_caches_and_online_changes_invalidate_them() {
        let temp = std::env::temp_dir().join(format!("warble-offline-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(temp.join("drive")).unwrap();
        let temp = fs::canonicalize(temp).unwrap();
        let drive = temp.join("drive");
        let source = drive.join("photo.jpg");
        image::RgbImage::from_pixel(32, 24, image::Rgb([120, 40, 20]))
            .save(&source).unwrap();
        let state = AppState::default();
        state.device_storage.init(temp.join("device.json")).unwrap();
        let repo = Arc::new(crate::library::LibraryRepository::open(&temp.join("library.db")).unwrap());
        let library_id = repo.library_id().unwrap();
        state.set_active_library_id(library_id.clone());
        *state.repository.lock().unwrap() = Some(repo.clone());
        let root_id = uuid::Uuid::new_v4().to_string();
        state.device_storage.set_root_binding(&library_id, &root_id, &drive).unwrap();
        let key = format!("{root_id}/photo.jpg");
        let meta = fs::metadata(&source).unwrap();
        let mtime = meta.modified().unwrap().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        repo.set_photo_exif(&key, mtime as i64, meta.len() as i64, 1, "{}").unwrap();
        assert_eq!(repo.photo_cache_fingerprint(&key).unwrap(), Some((meta.len(), mtime)));
        thumbnails::init_cache_dir(temp.join("thumbnails"));
        hd_image::init_cache_dir(temp.join("hd"));
        thumbnails::set_disk_cache_max_entries(100);
        hd_image::set_disk_cache_max_entries(100);
        let request = tasks::request_guard(None);
        let cancel = request.token();
        let path = source.to_str().unwrap();
        let thumbnail = thumbnails::render(path, &key, &cancel).unwrap();
        let hd = hd_image::load_bytes(path, &key, &cancel).unwrap();
        assert!(state.source_available(&key).unwrap());
        let png_source = drive.join("photo.png");
        image::RgbImage::new(32, 24).save(&png_source).unwrap();
        let png_key = format!("{root_id}/photo.png");
        let png_meta = fs::metadata(&png_source).unwrap();
        let png_mtime = png_meta.modified().unwrap().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        repo.with_transaction(|tx| {
            tx.execute(
                "INSERT INTO photo_source_state (path, image_mtime_ns, image_size) VALUES (?1, ?2, ?3)",
                rusqlite::params![png_key, png_mtime as i64, png_meta.len() as i64],
            ).map_err(|e| e.to_string())?;
            Ok(())
        }).unwrap();
        let png_thumbnail = thumbnails::render(png_source.to_str().unwrap(), &png_key, &cancel).unwrap();
        let inventory = vec![key.clone(), png_key.clone(), format!("{root_id}/uncached.jpg")];
        assert_eq!(cached_thumbnail_paths(&state, inventory.clone(), &cancel).unwrap(), vec![key.clone(), png_key.clone()]);

        fs::rename(&drive, temp.join("disconnected")).unwrap();
        assert_eq!(cached_thumbnail_paths(&state, inventory, &cancel).unwrap(), vec![key.clone(), png_key.clone()]);
        assert!(state.resolve_library_path(&key).unwrap_err().starts_with("PHOTO_UNAVAILABLE:"));
        assert!(!state.source_available(&key).unwrap());
        assert_eq!(offline_preview(&state, &key, thumbnails::cached_offline).unwrap(), Some(thumbnail.clone()));
        assert_eq!(offline_preview(&state, &key, hd_image::cached_offline).unwrap(), Some(hd.clone()));
        assert_eq!(offline_preview(&state, &png_key, thumbnails::cached_offline).unwrap(), Some(png_thumbnail));
        assert_eq!(offline_preview(&state, &format!("{root_id}/uncached.jpg"), thumbnails::cached_offline).unwrap(), None);
        assert!(state.bound_library_path(&format!("{root_id}/../photo.jpg")).is_err());
        assert!(state.source_available(&format!("{root_id}/../photo.jpg")).is_err());
        assert!(source_read_error(path, "read failed".into()).starts_with("PHOTO_UNAVAILABLE:"));
        assert_eq!(source_read_error(path, "cancelled".into()), "cancelled");

        fs::rename(temp.join("disconnected"), &drive).unwrap();
        image::RgbImage::from_pixel(64, 48, image::Rgb([20, 40, 120]))
            .save(&source).unwrap();
        assert!(state.resolve_library_path(&key).is_ok());
        assert!(state.source_available(&key).unwrap());
        assert_eq!(source_read_error(path, "decode failed".into()), "decode failed");
        assert!(thumbnails::cached(path).is_none());
        assert_ne!(thumbnails::render(path, &key, &cancel).unwrap(), thumbnail);
        assert_ne!(hd_image::load_bytes(path, &key, &cancel).unwrap(), hd);
        thumbnails::set_disk_cache_max_entries(0);
        hd_image::set_disk_cache_max_entries(0);
        assert!(offline_preview(&state, &key, thumbnails::cached_offline).unwrap().is_none());
        fs::remove_dir_all(&temp).unwrap();
    }
}
