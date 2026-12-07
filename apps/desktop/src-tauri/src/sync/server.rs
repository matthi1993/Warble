use std::net::{IpAddr, SocketAddr};
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;

use axum::body::Body;
use axum::extract::{ConnectInfo, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::IntoResponse;
use axum::routing::{get, post};
use axum::{extract::DefaultBodyLimit, Json, Router};
use percent_encoding::percent_decode_str;
use serde_json::json;
use tauri::Manager;
use tokio::net::TcpListener;
use tokio::io::AsyncWriteExt;
use tower_http::cors::CorsLayer;
use futures_util::StreamExt;

use super::favorites_server;
use super::manifest::missing_items;
use super::network::{is_private, lan_endpoints, SYNC_PORT};
use super::store::SyncStore;
use super::types::{ManifestItem, ManifestResponse, PairRequest, PairResponse, Pairing, SyncDevice};

const SIZE_HEADER: &str = "x-warble-size";
const SOURCE_ID_HEADER: &str = "x-warble-source-id";
const RELATIVE_PATH_HEADER: &str = "x-warble-relative-path";

pub struct SyncService {
    pub store: Arc<SyncStore>,
    /// Serialises the duplicate check, file naming and rename of finished
    /// uploads, so parallel uploads never claim the same file name.
    commit_lock: std::sync::Mutex<()>,
    pub(super) app: tauri::AppHandle,
}

impl SyncService {
    pub fn create_pairing(&self) -> Result<Pairing, String> {
        let secret = uuid::Uuid::new_v4().to_string();
        let pairing_id = self.store.create_pairing(&secret)?;
        Ok(Pairing {
            version: 2,
            endpoints: lan_endpoints(),
            pairing_id,
            secret,
        })
    }

    pub fn devices(&self) -> Result<Vec<SyncDevice>, String> {
        self.store.devices()
    }

    pub fn approve(&self, id: &str, destination: &Path) -> Result<String, String> {
        let destination = destination.canonicalize().map_err(|error| error.to_string())?;
        if !destination.is_dir() {
            return Err("The sync destination is not a folder".into());
        }
        let destination = destination.to_string_lossy().into_owned();
        self.store.approve(id, &destination)?;
        Ok(destination)
    }
}

pub fn start(app: &tauri::App) -> Result<(), String> {
    let mut db_path = app.path().app_data_dir().map_err(|error| error.to_string())?;
    db_path.push("device-sync.sqlite");
    let service = Arc::new(SyncService {
        store: Arc::new(SyncStore::open(&db_path)?),
        commit_lock: std::sync::Mutex::new(()),
        app: app.handle().clone(),
    });
    let state = app.state::<crate::app_state::AppState>();
    *state.sync.lock().map_err(|error| error.to_string())? = Some(Arc::clone(&service));

    let app_handle = app.handle().clone();
    tauri::async_runtime::spawn(async move {
        let listener = match TcpListener::bind(("0.0.0.0", SYNC_PORT)).await {
            Ok(listener) => listener,
            Err(error) => {
                eprintln!("device sync server could not bind to port {SYNC_PORT}: {error}");
                return;
            }
        };
        let initial = app_handle.state::<crate::app_state::AppState>();
        let current = initial.sync.lock().ok().and_then(|slot| slot.clone());
        let Some(service) = current else { return };
        let router = Router::new()
            .route("/warble/health", get(health))
            .route("/warble/pair", post(pair))
            .route("/warble/status", get(status))
            .route("/warble/manifest", post(manifest))
            .route("/warble/media", post(upload))
            .route("/warble/favorites", get(favorites_server::list))
            .route("/warble/favorites/{id}/hd", get(favorites_server::hd))
            .route("/warble/favorites/{id}/edits", get(favorites_server::edits))
            .layer(DefaultBodyLimit::disable())
            .layer(CorsLayer::permissive())
            .with_state(service);
        if let Err(error) = axum::serve(
            listener,
            router.into_make_service_with_connect_info::<SocketAddr>(),
        ).await {
            eprintln!("device sync server stopped: {error}");
        }
    });
    Ok(())
}

async fn health(ConnectInfo(address): ConnectInfo<SocketAddr>) -> impl IntoResponse {
    if !is_private(&address.ip()) {
        return (StatusCode::FORBIDDEN, "Same-network access only");
    }
    (StatusCode::OK, "Warble")
}

async fn pair(
    State(service): State<Arc<SyncService>>,
    ConnectInfo(address): ConnectInfo<SocketAddr>,
    Json(request): Json<PairRequest>,
) -> Result<Json<PairResponse>, (StatusCode, String)> {
    reject_remote(address.ip())?;
    let (token, state) = service.store.pair(
        &request.pairing_id, &request.secret, &request.device_id, &request.name,
    ).map_err(bad_request)?;
    Ok(Json(PairResponse { token, state }))
}

async fn status(
    State(service): State<Arc<SyncService>>,
    ConnectInfo(address): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    reject_remote(address.ip())?;
    let (_, state, destination) = authenticate(&service, &headers)?;
    Ok(Json(json!({ "state": state, "destination": destination })))
}

async fn manifest(
    State(service): State<Arc<SyncService>>,
    ConnectInfo(address): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(items): Json<Vec<ManifestItem>>,
) -> Result<Json<ManifestResponse>, (StatusCode, String)> {
    reject_remote(address.ip())?;
    let (device_id, state, destination) = authenticate(&service, &headers)?;
    if state != "connected" {
        return Ok(Json(ManifestResponse { missing: Vec::new(), state }));
    }
    let destination = destination.map(PathBuf::from);
    let missing = missing_items(&service.store, &device_id, destination.as_deref(), &items).map_err(internal)?;
    Ok(Json(ManifestResponse { missing, state }))
}

async fn upload(
    State(service): State<Arc<SyncService>>,
    ConnectInfo(address): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    body: Body,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    reject_remote(address.ip())?;
    let (device_id, state, destination) = authenticate(&service, &headers)?;
    if state != "connected" {
        return Err((StatusCode::CONFLICT, "Approve the device on the computer first".into()));
    }
    let destination = PathBuf::from(destination.ok_or_else(|| bad_request("No destination".into()))?);
    let source_id = required_header(&headers, SOURCE_ID_HEADER)?;
    if source_id.is_empty() || source_id.len() > 128
        || !source_id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err(bad_request("Invalid source id".into()));
    }
    let expected_size = required_header(&headers, SIZE_HEADER)?
        .parse::<i64>().map_err(|_| bad_request("Invalid size".into()))?;
    let encoded_path = required_header(&headers, RELATIVE_PATH_HEADER)?;
    let relative = percent_decode_str(&encoded_path).decode_utf8().map_err(|_| bad_request("Invalid path".into()))?;
    let relative = safe_relative_path(&relative)?;
    let target = destination.join(&relative);
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent).map_err(internal)?;
    }
    let temp = target.with_file_name(format!(".warble-upload-{}", uuid::Uuid::new_v4()));
    let size = match receive(body, &temp).await {
        Ok(size) => size,
        Err(error) => {
            let _ = tokio::fs::remove_file(&temp).await;
            eprintln!("device sync: upload of {} failed: {}", relative.display(), error.1);
            return Err(error);
        }
    };
    if size == 0 {
        let _ = tokio::fs::remove_file(&temp).await;
        eprintln!("device sync: rejected empty upload for {}", relative.display());
        return Err(bad_request("Media is empty".into()));
    }
    // Interrupted transfers already fail as body errors (chunked or Content-Length framing);
    // a mismatch here means the phone's size index was stale, so keep the complete file.
    if size != expected_size {
        eprintln!("device sync: {} is {size} bytes, phone expected {expected_size}", relative.display());
    }
    match commit_upload(&service, &device_id, &source_id, &temp, target, &destination, size) {
        Ok(Some(stored_path)) => Ok(Json(json!({ "ok": true, "path": stored_path }))),
        // A retried upload whose first attempt already landed: keep the original file.
        Ok(None) => {
            let _ = tokio::fs::remove_file(&temp).await;
            Ok(Json(json!({ "ok": true, "duplicate": true })))
        }
        Err(error) => {
            let _ = tokio::fs::remove_file(&temp).await;
            Err(error)
        }
    }
}

/// Moves a received upload into place under a free name and records it.
/// Returns None when the item was already recorded. Runs under the commit
/// lock so parallel uploads never claim the same name or record twice.
fn commit_upload(
    service: &SyncService, device_id: &str, source_id: &str, temp: &Path,
    mut target: PathBuf, destination: &Path, size: i64,
) -> Result<Option<String>, (StatusCode, String)> {
    let _guard = service.commit_lock.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    if service.store.missing(device_id, &[source_id.to_owned()]).map_err(internal)?.is_empty() {
        return Ok(None);
    }
    if target.exists() {
        target = collision_path(&target, source_id);
        while target.exists() {
            target = collision_path(&target, &uuid::Uuid::new_v4().to_string());
        }
    }
    std::fs::rename(temp, &target).map_err(internal)?;
    let stored_path = target.strip_prefix(destination).unwrap_or(&target).to_string_lossy().into_owned();
    service.store.mark_synced(device_id, source_id, &stored_path, size).map_err(internal)?;
    Ok(Some(stored_path))
}

/// Streams the request body into `temp`, returning the byte count.
async fn receive(body: Body, temp: &Path) -> Result<i64, (StatusCode, String)> {
    let mut file = tokio::fs::File::create(temp).await.map_err(internal)?;
    let mut stream = body.into_data_stream();
    let mut size = 0_i64;
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|error| bad_request(format!("Upload interrupted: {error}")))?;
        file.write_all(&chunk).await.map_err(internal)?;
        size += chunk.len() as i64;
    }
    file.sync_all().await.map_err(internal)?;
    Ok(size)
}

pub(super) fn authenticate(service: &SyncService, headers: &HeaderMap) -> Result<(String, String, Option<String>), (StatusCode, String)> {
    let token = headers.get("authorization")
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "))
        .ok_or((StatusCode::UNAUTHORIZED, "Missing device token".into()))?;
    service.store.authenticate(token).map_err(|error| (StatusCode::UNAUTHORIZED, error))
}

fn required_header(headers: &HeaderMap, name: &str) -> Result<String, (StatusCode, String)> {
    headers.get(name).and_then(|value| value.to_str().ok()).map(str::to_owned)
        .ok_or((StatusCode::BAD_REQUEST, format!("Missing {name} header")))
}

fn safe_relative_path(value: &str) -> Result<PathBuf, (StatusCode, String)> {
    let path = Path::new(value);
    if path.components().any(|component| matches!(component, Component::ParentDir | Component::RootDir | Component::Prefix(_))) {
        return Err((StatusCode::BAD_REQUEST, "Unsafe relative path".into()));
    }
    Ok(path.to_path_buf())
}

fn collision_path(path: &Path, source_id: &str) -> PathBuf {
    let stem = path.file_stem().and_then(|value| value.to_str()).unwrap_or("media");
    let extension = path.extension().and_then(|value| value.to_str()).unwrap_or("");
    let suffix = source_id.chars().filter(char::is_ascii_alphanumeric).take(8).collect::<String>();
    path.with_file_name(if extension.is_empty() {
        format!("{stem}-{suffix}")
    } else {
        format!("{stem}-{suffix}.{extension}")
    })
}

pub(super) fn reject_remote(ip: IpAddr) -> Result<(), (StatusCode, String)> {
    if is_private(&ip) { Ok(()) } else { Err((StatusCode::FORBIDDEN, "Same-network access only".into())) }
}

fn bad_request(error: String) -> (StatusCode, String) { (StatusCode::BAD_REQUEST, error) }
pub(super) fn internal<E: std::fmt::Display>(error: E) -> (StatusCode, String) {
    (StatusCode::INTERNAL_SERVER_ERROR, error.to_string())
}
