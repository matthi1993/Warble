mod connection;
mod favorites;
mod mcp;
mod media;

use std::net::IpAddr;
use std::sync::Arc;

use axum::extract::DefaultBodyLimit;
use axum::http::{HeaderMap, StatusCode};
use axum::routing::{get, post};
use axum::Router;
use tower_http::cors::CorsLayer;

use crate::sync::{is_private, SyncService};

pub(crate) fn router(service: Arc<SyncService>) -> Router {
    Router::new()
        .route("/warble/health", get(connection::health))
        .route("/warble/pair", post(connection::pair))
        .route("/warble/status", get(connection::status))
        .route("/warble/manifest", post(media::manifest))
        .route("/warble/media", post(media::upload))
        .route("/warble/favorites", get(favorites::list))
        .route("/warble/favorites/{id}/hd", get(favorites::hd))
        .route("/warble/favorites/{id}/edits", get(favorites::edits))
        .route("/mcp", post(mcp::post).get(mcp::get))
        .layer(DefaultBodyLimit::disable())
        .layer(CorsLayer::permissive())
        .with_state(service)
}

fn reject_remote(ip: IpAddr) -> Result<(), HttpError> {
    if is_private(&ip) {
        Ok(())
    } else {
        Err((StatusCode::FORBIDDEN, "Same-network access only".into()))
    }
}

fn authenticate(
    service: &SyncService,
    headers: &HeaderMap,
) -> Result<(String, String, Option<String>), HttpError> {
    let token = headers
        .get("authorization")
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "))
        .ok_or((StatusCode::UNAUTHORIZED, "Missing device token".into()))?;
    service
        .store
        .authenticate(token)
        .map_err(|error| (StatusCode::UNAUTHORIZED, error))
}

fn bad_request(error: impl Into<String>) -> HttpError {
    (StatusCode::BAD_REQUEST, error.into())
}

fn internal(error: impl std::fmt::Display) -> HttpError {
    (StatusCode::INTERNAL_SERVER_ERROR, error.to_string())
}

type HttpError = (StatusCode, String);
