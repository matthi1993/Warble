//! Tauri commands for offline photo analysis (object and scene tags).
//!
//! The frontend drives the work in small batches, like the metadata
//! pipeline: each photo is a background-priority job on the shared task
//! pool, so browsing stays responsive and stale batches can be cancelled.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use image::ImageFormat;
use serde::Serialize;
use tauri::{AppHandle, Emitter, State};

use crate::analysis::{self, types::PhotoTags, AnalysisStatus};
use crate::app_state::AppState;
use crate::imaging::{full_rgb, hd_image};
use crate::library::{is_video_extension, LibraryRepository};
use crate::sidecar;
use crate::tasks::{self, CancelToken, Priority};

static PREPARE_LOCK: Mutex<()> = Mutex::new(());

#[derive(Clone, Serialize)]
struct DownloadProgress {
    downloaded: u64,
    total: u64,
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
    let photos: Vec<(String, PathBuf)> = photo_paths
        .into_iter()
        .filter(|key| !is_video(key))
        .filter_map(|key| state.resolve_library_path(&key).ok().map(|path| (key, path)))
        .collect();

    let request = tasks::request_guard(request_id);
    if !photos.is_empty() {
        tasks::run(Priority::Background, None, |_| analysis::ensure_loaded()).await?;
    }
    let mut result = Vec::with_capacity(photos.len());
    for (key, source) in photos {
        let cancel = request.token();
        cancel.check()?;
        if !analysis::is_enabled() {
            return Err("photo analysis is disabled".into());
        }
        let repo = repo.clone();
        let label = key.clone();
        let outcome = tasks::run(Priority::Background, None, move |_| {
            cancel.check()?;
            analyze_photo(&repo, &key, &source, &cancel)
        })
        .await;
        match outcome {
            Ok(tags) => result.push(tags),
            Err(error) if request.token().is_cancelled() => return Err(error),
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
    let existing = sidecar::read_analysis(source);
    if let Some(existing) = existing.as_ref().filter(|analysis| !analysis.needs_faces()) {
        repo.set_photo_analysis(key, existing)?;
        return Ok(existing.tags(key.to_string()));
    }
    // The 1920px HD rendition is already EXIF-oriented and handles every
    // supported format (RAW previews, HEIF, …); it may also be disk-cached.
    let jpeg = hd_image::load_bytes(&source.to_string_lossy(), key, cancel)?;
    cancel.check()?;
    let rgb = image::load_from_memory_with_format(&jpeg, ImageFormat::Jpeg)
        .map_err(|e| format!("failed to decode analysis image: {e}"))?
        .to_rgb8();
    cancel.check()?;
    // Small faces are recognised from the original, which is only decoded when needed.
    let preview_long_side = rgb.width().max(rgb.height());
    let mut full_resolution = || full_rgb::load_larger_than(source, key, preview_long_side, cancel);
    let result = match existing {
        // Analysed before faces existed: only the face stage is missing.
        Some(mut analysis) => {
            analysis::add_faces(&mut analysis, &rgb, &mut full_resolution)?;
            analysis
        }
        None => analysis::analyze_image(&rgb, &mut full_resolution)?,
    };
    // A cancelled run must not be stored as finished.
    cancel.check()?;
    // Read-only folders still get indexed; the sidecar is a portable copy.
    if let Err(error) = sidecar::write_analysis(source, &result) {
        eprintln!("failed to write analysis sidecar for {key}: {error}");
    }
    repo.set_photo_analysis(key, &result)?;
    Ok(result.tags(key.to_string()))
}

fn is_video(key: &str) -> bool {
    Path::new(key)
        .extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(is_video_extension)
}
