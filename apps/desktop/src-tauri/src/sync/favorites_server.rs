//! Laptop → phone favorites: list, HD JPEG and edits endpoints.

use std::collections::{HashMap, HashSet};
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use axum::extract::{ConnectInfo, Path as UrlPath, Query, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::IntoResponse;
use axum::Json;
use serde::Serialize;
use serde_json::json;
use tauri::Manager;

use super::favorites::FavoriteFilter;
use super::server::{authenticate, internal, reject_remote, SyncService};
use crate::app_state::AppState;
use crate::imaging::hd_image;
use crate::library::LibraryRepository;
use crate::tasks::{self, Priority};

type HttpError = (StatusCode, String);
const POST_PROCESS_PRESETS_KEY: &str = "post_process_presets_v1";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FavoriteItem {
    pub id: String,
    pub name: String,
    pub taken_at: Option<String>,
    /// Capture day (`YYYY-MM-DD`), the one the library groups months by.
    pub date_taken: Option<String>,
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
    Query(query): Query<HashMap<String, String>>,
    headers: HeaderMap,
) -> Result<Json<serde_json::Value>, HttpError> {
    reject_remote(address.ip())?;
    let (_, state, _) = authenticate(&service, &headers)?;
    if state != "connected" {
        return Ok(Json(json!({ "state": state, "items": [] })));
    }
    let filter = FavoriteFilter::from_query(&query);
    let Collected { favorites, complete } = load_favorites(&service, filter, None).await?;
    let app = service.app.clone();
    let presets = tokio::task::spawn_blocking(move || {
        app.state::<AppState>()
            .repository()?
            .get_setting(POST_PROCESS_PRESETS_KEY)
    })
    .await
    .map_err(internal)?
    .map_err(internal)?;
    let items: Vec<FavoriteItem> = favorites.into_iter().map(|favorite| favorite.item).collect();
    Ok(Json(json!({
        "state": state,
        "items": items,
        "presets": presets,
        "complete": complete
    })))
}

pub async fn hd(
    State(service): State<Arc<SyncService>>,
    ConnectInfo(address): ConnectInfo<SocketAddr>,
    UrlPath(id): UrlPath<String>,
    Query(query): Query<HashMap<String, String>>,
    headers: HeaderMap,
) -> Result<impl IntoResponse, HttpError> {
    let favorite = find_favorite(&service, address, &headers, &query, &id).await?;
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
    Query(query): Query<HashMap<String, String>>,
    headers: HeaderMap,
) -> Result<Json<serde_json::Value>, HttpError> {
    let favorite = find_favorite(&service, address, &headers, &query, &id).await?;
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
    query: &HashMap<String, String>,
    id: &str,
) -> Result<Favorite, HttpError> {
    reject_remote(address.ip())?;
    let (_, state, _) = authenticate(service, headers)?;
    if state != "connected" {
        return Err((StatusCode::CONFLICT, "Approve the device on the computer first".into()));
    }
    load_favorites(service, FavoriteFilter::from_query(query), Some(id.to_owned()))
        .await?
        .favorites
        .pop()
        .ok_or((StatusCode::NOT_FOUND, "Not a favorite".into()))
}

/// `only` limits the work to one favorite id, so single downloads don't touch every file.
async fn load_favorites(
    service: &SyncService,
    filter: FavoriteFilter,
    only: Option<String>,
) -> Result<Collected, HttpError> {
    let app = service.app.clone();
    tokio::task::spawn_blocking(move || collect_favorites(&app.state::<AppState>(), &filter, only.as_deref()))
        .await
        .map_err(internal)?
        .map_err(internal)
}

/// The favorites found, and whether that list can be trusted to be everything.
struct Collected {
    favorites: Vec<Favorite>,
    /// False while the library is still loading or scanning, or a matching photo's
    /// file can't be reached (offline drive). Phones then keep photos missing from the list.
    complete: bool,
}

/// The photos the library shows that match `filter`, with reachable source
/// files, newest first. Like the library grid, a RAW/JPEG pair or a photo with
/// variants is one entry, rated under its primary file.
fn collect_favorites(
    state: &AppState,
    filter: &FavoriteFilter,
    only: Option<&str>,
) -> Result<Collected, String> {
    let repo = state.repository()?;
    let hidden_photos = repo.hidden_items("photo")?;
    let hidden_folders = repo.hidden_items("folder")?;
    let ratings: HashMap<String, (i64, String)> = repo
        .all_photo_ratings()?
        .into_iter()
        .map(|(key, rating, label, _)| (key, (rating, label)))
        .collect();
    let mut dates: HashMap<String, (Option<String>, Option<String>)> = repo
        .all_indexed_photo_filter_metadata()?
        .into_iter()
        .map(|row| (row.path, (row.date_taken, row.capture_time)))
        .collect();
    let (photos, library_ready) = {
        let catalog = state.catalog.lock().map_err(|error| error.to_string())?;
        (catalog.all_photos(), catalog.fully_loaded())
    };
    let mut unreachable = false;

    let mut seen = HashSet::new();
    let mut favorites: Vec<Favorite> = photos
        .into_iter()
        .map(|photo| photo.path)
        .filter(|key| {
            !LibraryRepository::photo_hidden_by(key, &hidden_photos, &hidden_folders) && !is_video(key)
        })
        .filter(|key| ratings.get(key).is_some_and(|(rating, label)| filter.matches(*rating, label)))
        .filter(|key| only.is_none_or(|id| favorite_id(key) == id))
        .filter_map(|key| {
            let Ok(resolved) = state.resolve_library_path(&key) else {
                unreachable = true;
                return None;
            };
            // Overlapping library roots can reach one file under two keys.
            if !seen.insert(resolved.clone()) {
                return None;
            }
            let Some(version) = file_version(&resolved) else {
                unreachable = true;
                return None;
            };
            let edits_version = file_version(&crate::sidecar::existing_warble_path(&resolved))
                .unwrap_or_else(|| "none".to_string());
            let name = resolved.file_name()?.to_string_lossy().into_owned();
            let (date_taken, capture_time) = dates.remove(&key).unwrap_or_default();
            let item = FavoriteItem {
                id: favorite_id(&key),
                name,
                // Photos dated only by day (for example from their file name) keep that day.
                taken_at: capture_time.or_else(|| date_taken.clone()),
                date_taken,
                version,
                edits_version,
            };
            Some(Favorite { item, key, resolved })
        })
        .collect();
    favorites.sort_by(|a, b| {
        let (a, b) = (&a.item, &b.item);
        newest_first(&a.date_taken, &b.date_taken)
            .then_with(|| newest_first(&a.taken_at, &b.taken_at))
            .then_with(|| a.name.cmp(&b.name))
    });
    Ok(Collected { favorites, complete: library_ready && !unreachable })
}

/// Later dates first, undated last.
fn newest_first(a: &Option<String>, b: &Option<String>) -> std::cmp::Ordering {
    match (a, b) {
        (Some(x), Some(y)) => y.cmp(x),
        (Some(_), None) => std::cmp::Ordering::Less,
        (None, Some(_)) => std::cmp::Ordering::Greater,
        (None, None) => std::cmp::Ordering::Equal,
    }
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
