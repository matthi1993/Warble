//! Laptop → phone favorites: list, HD JPEG and edits endpoints.

use std::collections::HashMap;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use axum::extract::{ConnectInfo, Path as UrlPath, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::IntoResponse;
use axum::Json;
use serde::Serialize;
use serde_json::json;
use tauri::Manager;

use super::favorites::is_favorite;
use super::server::{authenticate, internal, reject_remote, SyncService};
use crate::app_state::AppState;
use crate::imaging::hd_image;
use crate::tasks::{self, Priority};

type HttpError = (StatusCode, String);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FavoriteItem {
    pub id: String,
    pub name: String,
    pub taken_at: Option<String>,
    pub version: String,
    pub edits_version: String,
}

/// A favorite together with its library key and resolved source file.
struct Favorite {
    item: FavoriteItem,
    key: String,
    resolved: PathBuf,
}

pub async fn list(
    State(service): State<Arc<SyncService>>,
    ConnectInfo(address): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Result<Json<serde_json::Value>, HttpError> {
    reject_remote(address.ip())?;
    let (_, state, _) = authenticate(&service, &headers)?;
    if state != "connected" {
        return Ok(Json(json!({ "state": state, "items": [] })));
    }
    let favorites = load_favorites(&service, None).await?;
    let items: Vec<FavoriteItem> = favorites.into_iter().map(|favorite| favorite.item).collect();
    Ok(Json(json!({ "state": state, "items": items })))
}

pub async fn hd(
    State(service): State<Arc<SyncService>>,
    ConnectInfo(address): ConnectInfo<SocketAddr>,
    UrlPath(id): UrlPath<String>,
    headers: HeaderMap,
) -> Result<impl IntoResponse, HttpError> {
    let favorite = find_favorite(&service, address, &headers, &id).await?;
    let resolved = favorite.resolved.to_string_lossy().into_owned();
    let key = favorite.key;
    let bytes = tasks::run(Priority::Background, None, move |cancel| {
        hd_image::load_bytes(&resolved, &key, cancel)
    })
    .await
    .map_err(internal)?;
    Ok(([(header::CONTENT_TYPE, "image/jpeg")], bytes))
}

pub async fn edits(
    State(service): State<Arc<SyncService>>,
    ConnectInfo(address): ConnectInfo<SocketAddr>,
    UrlPath(id): UrlPath<String>,
    headers: HeaderMap,
) -> Result<Json<serde_json::Value>, HttpError> {
    let favorite = find_favorite(&service, address, &headers, &id).await?;
    let portable = tokio::task::spawn_blocking(move || crate::sidecar::read_portable(&favorite.resolved))
        .await
        .map_err(internal)?;
    Ok(Json(match portable {
        Some((edits, effects)) => json!({ "edits": edits, "effects": effects }),
        None => json!({ "edits": null, "effects": null }),
    }))
}

async fn find_favorite(
    service: &SyncService,
    address: SocketAddr,
    headers: &HeaderMap,
    id: &str,
) -> Result<Favorite, HttpError> {
    reject_remote(address.ip())?;
    let (_, state, _) = authenticate(service, headers)?;
    if state != "connected" {
        return Err((StatusCode::CONFLICT, "Approve the device on the computer first".into()));
    }
    load_favorites(service, Some(id.to_owned()))
        .await?
        .pop()
        .ok_or((StatusCode::NOT_FOUND, "Not a favorite".into()))
}

/// `only` limits the work to one favorite id, so single downloads don't touch every file.
async fn load_favorites(service: &SyncService, only: Option<String>) -> Result<Vec<Favorite>, HttpError> {
    let app = service.app.clone();
    tokio::task::spawn_blocking(move || collect_favorites(&app.state::<AppState>(), only.as_deref()))
        .await
        .map_err(internal)?
        .map_err(internal)
}

/// Current favorites whose source files are reachable, newest first.
fn collect_favorites(state: &AppState, only: Option<&str>) -> Result<Vec<Favorite>, String> {
    let repo = state.repository()?;
    let hidden_photos = repo.hidden_items("photo")?;
    let hidden_folders = repo.hidden_items("folder")?;
    let mut capture_times: HashMap<String, String> = repo
        .all_indexed_photo_filter_metadata()?
        .into_iter()
        // Photos dated only by day (for example from their file name) keep that day.
        .filter_map(|row| Some((row.path, row.capture_time.or(row.date_taken)?)))
        .collect();
    let mut favorites: Vec<Favorite> = repo
        .all_photo_ratings()?
        .into_iter()
        .filter(|(key, ..)| {
            !crate::library::LibraryRepository::photo_hidden_by(
                key,
                &hidden_photos,
                &hidden_folders,
            )
        })
        .filter(|(key, rating, label, _)| is_favorite(*rating, label) && !is_video(key))
        .filter(|(key, ..)| only.is_none_or(|id| favorite_id(key) == id))
        .filter_map(|(key, ..)| {
            let resolved = state.resolve_library_path(&key).ok()?;
            let version = file_version(&resolved)?;
            let edits_version = file_version(&crate::sidecar::existing_warble_path(&resolved))
                .unwrap_or_else(|| "none".to_string());
            let name = resolved.file_name()?.to_string_lossy().into_owned();
            let item = FavoriteItem {
                id: favorite_id(&key),
                name,
                taken_at: capture_times.remove(&key),
                version,
                edits_version,
            };
            Some(Favorite { item, key, resolved })
        })
        .collect();
    favorites.sort_by(|a, b| {
        let (a, b) = (&a.item, &b.item);
        match (&a.taken_at, &b.taken_at) {
            (Some(x), Some(y)) => y.cmp(x),
            (Some(_), None) => std::cmp::Ordering::Less,
            (None, Some(_)) => std::cmp::Ordering::Greater,
            (None, None) => std::cmp::Ordering::Equal,
        }
        .then_with(|| a.name.cmp(&b.name))
    });
    Ok(favorites)
}

fn is_video(key: &str) -> bool {
    Path::new(key)
        .extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| crate::library::is_video_extension(ext))
}

/// `"{size}-{mtime_nanos}"` of a file, or None if it doesn't exist.
fn file_version(path: &Path) -> Option<String> {
    let metadata = std::fs::metadata(path).ok()?;
    if !metadata.is_file() {
        return None;
    }
    let nanos = metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |duration| duration.as_nanos());
    Some(format!("{}-{nanos}", metadata.len()))
}

/// Stable id for a library key: 64-bit FNV-1a as 16 lowercase hex chars.
fn favorite_id(key: &str) -> String {
    let hash = key.bytes().fold(0xcbf2_9ce4_8422_2325_u64, |hash, byte| {
        (hash ^ u64::from(byte)).wrapping_mul(0x0100_0000_01b3)
    });
    format!("{hash:016x}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn favorite_id_is_stable_fnv1a() {
        assert_eq!(favorite_id(""), "cbf29ce484222325");
        assert_eq!(favorite_id("a"), "af63dc4c8601ec8c");
        assert_eq!(favorite_id("foobar"), "85944171f73967e8");
    }
}
