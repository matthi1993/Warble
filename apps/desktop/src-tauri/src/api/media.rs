use std::net::SocketAddr;
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;

use axum::body::Body;
use axum::extract::{ConnectInfo, State};
use axum::http::{HeaderMap, StatusCode};
use axum::Json;
use futures_util::StreamExt;
use percent_encoding::percent_decode_str;
use serde_json::json;
use tokio::io::AsyncWriteExt;

use super::{authenticate, bad_request, internal, reject_remote, HttpError};
use crate::sync::manifest::missing_items;
use crate::sync::types::{ManifestItem, ManifestResponse};
use crate::sync::SyncService;

const SIZE_HEADER: &str = "x-warble-size";
const SOURCE_ID_HEADER: &str = "x-warble-source-id";
const RELATIVE_PATH_HEADER: &str = "x-warble-relative-path";

pub(super) async fn manifest(
    State(service): State<Arc<SyncService>>,
    ConnectInfo(address): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(items): Json<Vec<ManifestItem>>,
) -> Result<Json<ManifestResponse>, HttpError> {
    reject_remote(address.ip())?;
    let (device_id, state, destination) = authenticate(&service, &headers)?;
    if state != "connected" {
        return Ok(Json(ManifestResponse {
            missing: Vec::new(),
            state,
        }));
    }
    let destination = destination.map(PathBuf::from);
    let missing = missing_items(&service.store, &device_id, destination.as_deref(), &items)
        .map_err(internal)?;
    Ok(Json(ManifestResponse { missing, state }))
}

pub(super) async fn upload(
    State(service): State<Arc<SyncService>>,
    ConnectInfo(address): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    body: Body,
) -> Result<Json<serde_json::Value>, HttpError> {
    reject_remote(address.ip())?;
    let (device_id, state, destination) = authenticate(&service, &headers)?;
    if state != "connected" {
        return Err((
            StatusCode::CONFLICT,
            "Approve the device on the computer first".into(),
        ));
    }
    let destination = PathBuf::from(destination.ok_or_else(|| bad_request("No destination"))?);
    let source_id = required_header(&headers, SOURCE_ID_HEADER)?;
    if source_id.is_empty()
        || source_id.len() > 128
        || !source_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err(bad_request("Invalid source id"));
    }
    let expected_size = required_header(&headers, SIZE_HEADER)?
        .parse::<i64>()
        .map_err(|_| bad_request("Invalid size"))?;
    let encoded_path = required_header(&headers, RELATIVE_PATH_HEADER)?;
    let relative = percent_decode_str(&encoded_path)
        .decode_utf8()
        .map_err(|_| bad_request("Invalid path"))?;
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
            eprintln!(
                "device sync: upload of {} failed: {}",
                relative.display(),
                error.1
            );
            return Err(error);
        }
    };
    if size == 0 {
        let _ = tokio::fs::remove_file(&temp).await;
        eprintln!(
            "device sync: rejected empty upload for {}",
            relative.display()
        );
        return Err(bad_request("Media is empty"));
    }
    if size != expected_size {
        eprintln!(
            "device sync: {} is {size} bytes, phone expected {expected_size}",
            relative.display()
        );
    }
    match commit_upload(
        &service,
        &device_id,
        &source_id,
        &temp,
        target,
        &destination,
        size,
    ) {
        Ok(Some(stored_path)) => Ok(Json(json!({ "ok": true, "path": stored_path }))),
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

fn commit_upload(
    service: &SyncService,
    device_id: &str,
    source_id: &str,
    temp: &Path,
    mut target: PathBuf,
    destination: &Path,
    size: i64,
) -> Result<Option<String>, HttpError> {
    let _guard = service
        .commit_lock
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    if service
        .store
        .missing(device_id, &[source_id.to_owned()])
        .map_err(internal)?
        .is_empty()
    {
        return Ok(None);
    }
    if target.exists() {
        target = collision_path(&target, source_id);
        while target.exists() {
            target = collision_path(&target, &uuid::Uuid::new_v4().to_string());
        }
    }
    std::fs::rename(temp, &target).map_err(internal)?;
    let stored_path = target
        .strip_prefix(destination)
        .unwrap_or(&target)
        .to_string_lossy()
        .into_owned();
    service
        .store
        .mark_synced(device_id, source_id, &stored_path, size)
        .map_err(internal)?;
    Ok(Some(stored_path))
}

async fn receive(body: Body, temp: &Path) -> Result<i64, HttpError> {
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

fn required_header(headers: &HeaderMap, name: &str) -> Result<String, HttpError> {
    headers
        .get(name)
        .and_then(|value| value.to_str().ok())
        .map(str::to_owned)
        .ok_or((StatusCode::BAD_REQUEST, format!("Missing {name} header")))
}

fn safe_relative_path(value: &str) -> Result<PathBuf, HttpError> {
    let path = Path::new(value);
    if path.components().any(|component| {
        matches!(
            component,
            Component::ParentDir | Component::RootDir | Component::Prefix(_)
        )
    }) {
        return Err(bad_request("Unsafe relative path"));
    }
    Ok(path.to_path_buf())
}

fn collision_path(path: &Path, source_id: &str) -> PathBuf {
    let stem = path
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or("media");
    let extension = path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("");
    let suffix = source_id
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .take(8)
        .collect::<String>();
    path.with_file_name(if extension.is_empty() {
        format!("{stem}-{suffix}")
    } else {
        format!("{stem}-{suffix}.{extension}")
    })
}
