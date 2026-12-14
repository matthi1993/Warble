//! Tauri commands for offline photo analysis (object, scene and face stages).
//!
//! The frontend drives the work in small batches, like the metadata
//! pipeline: each photo is a background-priority job on the shared task
//! pool, after thumbnail generation, so browsing stays responsive and stale
//! batches can be cancelled.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use image::ImageFormat;
use serde::Serialize;
use tauri::{AppHandle, Emitter, State};

use crate::analysis::{self, timing::Timings, types::PhotoTags, AnalysisStatus};
use crate::app_state::AppState;
use crate::imaging::hd_image;
use crate::library::{is_video_extension, LibraryRepository};
use crate::sidecar;
use crate::tasks::{self, CancelToken, Priority};

static PREPARE_LOCK: Mutex<()> = Mutex::new(());

#[derive(Clone, Serialize)]
struct DownloadProgress {
    downloaded: u64,
    total: u64,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct BackgroundTaskWorkers {
    request_id: u64,
    delta: i8,
}

#[tauri::command]
pub fn get_photo_analysis_status() -> AnalysisStatus {
    analysis::status()
}

/// Download missing models, emitting `photo-analysis-download` progress.
/// Cancellable through `cancel_image_request` with the same `request_id`.
#[tauri::command]
pub async fn prepare_photo_analysis(
    app: AppHandle,
    request_id: Option<u64>,
) -> Result<AnalysisStatus, String> {
    let request = tasks::request_guard(request_id);
    let cancel = request.token();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = PREPARE_LOCK.lock().map_err(|e| e.to_string())?;
        analysis::prepare(&cancel, &|downloaded, total| {
            let _ = app.emit("photo-analysis-download", DownloadProgress { downloaded, total });
        })?;
        drop(request);
        Ok(analysis::status())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn get_photo_tag_index(state: State<'_, AppState>) -> Result<Vec<PhotoTags>, String> {
    let repository = state.repository()?;
    tauri::async_runtime::spawn_blocking(move || repository.photo_tag_index())
        .await
        .map_err(|error| error.to_string())?
}

/// Analyse a batch of photos. Results already stored in a valid sidecar are
/// reused. Photos that fail (unreadable, unsupported) are left out of the result.
#[tauri::command]
pub async fn analyze_photos(
    app: AppHandle,
    photo_paths: Vec<String>,
    request_id: Option<u64>,
    state: State<'_, AppState>,
) -> Result<Vec<PhotoTags>, String> {
    let repo = state.repository()?;
    let mut photos: Vec<(String, PathBuf)> = Vec::new();
    for key in photo_paths.into_iter().filter(|key| !is_video(key)) {
        match state.resolve_library_path(&key) {
            Ok(path) => photos.push((key, path)),
            Err(error) => eprintln!("photo analysis failed for {key}: {error}"),
        }
    }

    let request = tasks::request_guard(request_id);
    if !photos.is_empty() {
        let worker_app = app.clone();
        let cancel = request.token();
        tasks::run(Priority::Deferred, None, move |_| {
            cancel.check()?;
            if let Some(id) = request_id {
                let _ = worker_app.emit("background-task-workers", BackgroundTaskWorkers {
                    request_id: id,
                    delta: 1,
                });
            }
            let result = analysis::ensure_loaded();
            if let Some(id) = request_id {
                let _ = worker_app.emit("background-task-workers", BackgroundTaskWorkers {
                    request_id: id,
                    delta: -1,
                });
            }
            result
        })
        .await?;
    }
    // Every photo is queued at once: while one is in the models, the other
    // workers already decode the next ones and write results.
    let jobs = photos.into_iter().map(|(key, source)| {
        let cancel = request.token();
        let repo = repo.clone();
        let label = key.clone();
        let worker_app = app.clone();
        async move {
            let outcome = tasks::run(Priority::Deferred, None, move |_| {
                cancel.check()?;
                if !analysis::is_enabled() {
                    return Err("photo analysis is disabled".to_string());
                }
                if let Some(id) = request_id {
                    let _ = worker_app.emit("background-task-workers", BackgroundTaskWorkers {
                        request_id: id,
                        delta: 1,
                    });
                }
                let result = analyze_photo(&repo, &key, &source, &cancel);
                if let Some(id) = request_id {
                    let _ = worker_app.emit("background-task-workers", BackgroundTaskWorkers {
                        request_id: id,
                        delta: -1,
                    });
                }
                result
            })
            .await;
            (label, outcome)
        }
    });
    let mut result = Vec::new();
    for (label, outcome) in futures_util::future::join_all(jobs).await {
        match outcome {
            Ok(tags) => result.push(tags),
            Err(error) if request.token().is_cancelled() => return Err(error),
            Err(_) if !analysis::is_enabled() => return Err("photo analysis is disabled".into()),
            Err(error) => eprintln!("photo analysis failed for {label}: {error}"),
        }
    }
    if repo.has_unassigned_faces()? {
        let grouped = tauri::async_runtime::spawn_blocking({
            let repo = repo.clone();
            move || repo.assign_people()
        })
        .await
        .map_err(|e| e.to_string())??;
        if grouped {
            let _ = app.emit("people-changed", ());
        }
    }
    Ok(result)
}

fn analyze_photo(
    repo: &LibraryRepository,
    key: &str,
    source: &Path,
    cancel: &CancelToken,
) -> Result<PhotoTags, String> {
    let features = analysis::active_features();
    let existing = sidecar::read_analysis(source);
    // Only the enabled stages this photo has not been through yet.
    let wanted = existing.as_ref().map_or(features, |analysis| analysis.missing(features));
    if !wanted.any() {
        return match existing {
            Some(existing) => {
                repo.set_photo_analysis(key, &existing)?;
                Ok(existing.tags(key.to_string()))
            }
            None => Err("no analysis stage is enabled".into()),
        };
    }
    let mut timings = Timings::default();
    // The 1920px HD rendition is already EXIF-oriented and handles every
    // supported format (RAW previews, HEIF, …); it may also be disk-cached.
    let jpeg = timings.measure("hd", || hd_image::load_bytes(&source.to_string_lossy(), key, cancel))?;
    cancel.check()?;
    let rgb = timings.measure("decode", || {
        image::load_from_memory_with_format(&jpeg, ImageFormat::Jpeg)
            .map(|decoded| decoded.to_rgb8())
            .map_err(|e| format!("failed to decode analysis image: {e}"))
    })?;
    cancel.check()?;
    let result = analysis::analyze(existing, &rgb, wanted, &mut timings)?;
    // A cancelled run must not be stored as finished.
    cancel.check()?;
    // Read-only folders still get indexed; the sidecar is a portable copy.
    timings.measure("sidecar", || {
        if let Err(error) = sidecar::write_analysis(source, &result) {
            eprintln!("failed to write analysis sidecar for {key}: {error}");
        }
    });
    timings.measure("index", || repo.set_photo_analysis(key, &result))?;
    timings.report(key);
    Ok(result.tags(key.to_string()))
}

fn is_video(key: &str) -> bool {
    Path::new(key)
        .extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(is_video_extension)
}
