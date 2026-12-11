mod tools;

use std::net::IpAddr;
use std::sync::Arc;
use std::time::Instant;

use axum::extract::{ConnectInfo, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};

use crate::sync::SyncService;

const DEFAULT_PROTOCOL_VERSION: &str = "2025-11-25";
const SUPPORTED_PROTOCOL_VERSIONS: [&str; 4] =
    ["2025-03-26", "2025-06-18", "2025-11-25", "2026-07-28"];

#[derive(Deserialize)]
pub(super) struct JsonRpcRequest {
    id: Option<Value>,
    method: Option<String>,
    #[serde(default)]
    params: Value,
}

pub(super) async fn get(
    ConnectInfo(address): ConnectInfo<std::net::SocketAddr>,
    headers: HeaderMap,
) -> StatusCode {
    if let Err(status) = authorize(&address.ip(), &headers) {
        return status;
    }
    StatusCode::METHOD_NOT_ALLOWED
}

pub(super) async fn post(
    State(service): State<Arc<SyncService>>,
    ConnectInfo(address): ConnectInfo<std::net::SocketAddr>,
    headers: HeaderMap,
    Json(request): Json<JsonRpcRequest>,
) -> Response {
    let started = Instant::now();
    if let Err(status) = authorize(&address.ip(), &headers) {
        eprintln!(
            "mcp request rejected: status={} address={} elapsed={} ms",
            status.as_u16(),
            address.ip(),
            started.elapsed().as_millis()
        );
        return status.into_response();
    }
    if request.id.is_none() {
        eprintln!(
            "mcp notification accepted: method={:?} elapsed={} ms",
            request.method,
            started.elapsed().as_millis()
        );
        return StatusCode::ACCEPTED.into_response();
    }
    let Some(id) = request.id else {
        return StatusCode::ACCEPTED.into_response();
    };
    let response = match request.method.as_deref() {
        Some("initialize") => initialize(id, request.params),
        Some("tools/list") => tools::list(id),
        Some("tools/call") => {
            eprintln!("mcp tools/call started: id={id}");
            let response = tools::call(id, request.params, &service).await;
            eprintln!(
                "mcp tools/call finished in {} ms: error={}",
                started.elapsed().as_millis(),
                response.get("error").is_some()
                    || response["result"]["isError"].as_bool().unwrap_or(false)
            );
            response
        }
        Some(method) => json_rpc_error(id, -32601, format!("Unknown method: {method}")),
        None => json_rpc_error(id, -32600, "Invalid JSON-RPC request"),
    };
    Json(response).into_response()
}

fn authorize(ip: &IpAddr, headers: &HeaderMap) -> Result<(), StatusCode> {
    if !allowed_mcp_address(*ip) {
        return Err(StatusCode::FORBIDDEN);
    }
    if let Some(origin) = headers.get(header::ORIGIN) {
        let origin = origin.to_str().map_err(|_| StatusCode::FORBIDDEN)?;
        if !allowed_origin(origin) {
            return Err(StatusCode::FORBIDDEN);
        }
    }
    if headers
        .get("mcp-protocol-version")
        .and_then(|value| value.to_str().ok())
        .is_some_and(|version| !SUPPORTED_PROTOCOL_VERSIONS.contains(&version))
    {
        return Err(StatusCode::BAD_REQUEST);
    }
    Ok(())
}

fn allowed_mcp_address(ip: IpAddr) -> bool {
    ip.is_loopback()
}

fn allowed_origin(origin: &str) -> bool {
    let authority = origin
        .strip_prefix("http://")
        .or_else(|| origin.strip_prefix("https://"))
        .and_then(|rest| rest.split('/').next())
        .unwrap_or("");
    if authority.contains('@') || authority.contains('?') || authority.contains('#') {
        return false;
    }
    matches!(authority, "localhost" | "127.0.0.1" | "[::1]")
        || authority
            .strip_prefix("localhost:")
            .or_else(|| authority.strip_prefix("127.0.0.1:"))
            .or_else(|| authority.strip_prefix("[::1]:"))
            .is_some_and(|port| !port.is_empty() && port.bytes().all(|byte| byte.is_ascii_digit()))
}

fn initialize(id: Value, params: Value) -> Value {
    let protocol_version = params
        .get("protocolVersion")
        .and_then(Value::as_str)
        .filter(|version| SUPPORTED_PROTOCOL_VERSIONS.contains(version))
        .unwrap_or(DEFAULT_PROTOCOL_VERSION);
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "result": {
            "protocolVersion": protocol_version,
            "capabilities": { "tools": { "listChanged": false } },
            "serverInfo": {
                "name": "warble",
                "title": "Warble Photo Library",
                "version": env!("CARGO_PKG_VERSION")
            },
            "instructions": "Read-only access to favorite photos in the user's Warble library."
        }
    })
}

pub(super) fn json_rpc_error(id: Value, code: i64, message: impl Into<String>) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "error": { "code": code, "message": message.into() }
    })
}

#[cfg(test)]
mod tests {
    use super::{allowed_origin, initialize, tools, DEFAULT_PROTOCOL_VERSION};
    use serde_json::json;

    #[test]
    fn accepts_only_loopback_origins() {
        assert!(allowed_origin("http://localhost:1420"));
        assert!(allowed_origin("http://127.0.0.1"));
        assert!(allowed_origin("https://[::1]:49152"));
        assert!(!allowed_origin("https://example.com"));
        assert!(!allowed_origin("http://localhost.evil.example"));
        assert!(!allowed_origin("null"));
    }

    #[test]
    fn publishes_tools_and_negotiates_protocol() {
        let tools = tools::list(json!(1))["result"]["tools"].clone();
        assert!(tools.as_array().is_some_and(|tools| tools.len() == 2));
        assert_eq!(
            initialize(json!(1), json!({}))["result"]["protocolVersion"],
            DEFAULT_PROTOCOL_VERSION
        );
        assert_eq!(
            initialize(json!(1), json!({ "protocolVersion": "2026-07-28" }))["result"]
                ["protocolVersion"],
            "2026-07-28"
        );
    }
}
