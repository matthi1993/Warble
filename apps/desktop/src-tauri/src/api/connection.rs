use std::net::SocketAddr;
use std::sync::Arc;

use axum::extract::{ConnectInfo, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::IntoResponse;
use axum::Json;
use serde_json::json;

use super::{authenticate, bad_request, reject_remote, HttpError};
use crate::sync::types::{PairRequest, PairResponse};
use crate::sync::SyncService;

pub(super) async fn health(ConnectInfo(address): ConnectInfo<SocketAddr>) -> impl IntoResponse {
    if let Err(error) = reject_remote(address.ip()) {
        return error;
    }
    (StatusCode::OK, "Warble".to_owned())
}

pub(super) async fn pair(
    State(service): State<Arc<SyncService>>,
    ConnectInfo(address): ConnectInfo<SocketAddr>,
    Json(request): Json<PairRequest>,
) -> Result<Json<PairResponse>, HttpError> {
    reject_remote(address.ip())?;
    let (token, state) = service
        .store
        .pair(
            &request.pairing_id,
            &request.secret,
            &request.device_id,
            &request.name,
        )
        .map_err(bad_request)?;
    Ok(Json(PairResponse { token, state }))
}

pub(super) async fn status(
    State(service): State<Arc<SyncService>>,
    ConnectInfo(address): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Result<Json<serde_json::Value>, HttpError> {
    reject_remote(address.ip())?;
    let (_, state, destination) = authenticate(&service, &headers)?;
    Ok(Json(json!({ "state": state, "destination": destination })))
}
