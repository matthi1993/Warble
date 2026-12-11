use axum::http::StatusCode;
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use serde::Deserialize;
use serde_json::{json, Value};

use super::json_rpc_error;
use crate::api::favorites;
use crate::sync::favorites::FavoriteFilter;
use crate::sync::SyncService;

const DEFAULT_METADATA_COUNT: usize = 25;
const MAX_METADATA_COUNT: usize = 100;
const MAX_THUMBNAIL_COUNT: usize = 20;

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct FavoriteMetadataArguments {
    min_rating: Option<i64>,
    labels: Vec<String>,
    count: Option<usize>,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct FavoriteIdsArguments {
    ids: Vec<String>,
}

pub(super) fn list(id: Value) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "result": {
            "tools": [
                {
                    "name": "favorite_metadata",
                    "title": "Find favorite photo metadata",
                    "description": "Return newest favorite photo metadata matching a rating or color-label filter. No image bytes are returned. Rating and labels use OR semantics.",
                    "inputSchema": {
                        "type": "object",
                        "properties": {
                            "count": {
                                "type": "integer",
                                "description": "Maximum number of matching photos",
                                "minimum": 1,
                                "maximum": MAX_METADATA_COUNT,
                                "default": DEFAULT_METADATA_COUNT
                            },
                            "minRating": {
                                "type": "integer",
                                "description": "Minimum star rating; 0 disables the rating filter",
                                "minimum": 0,
                                "maximum": 5,
                                "default": 2
                            },
                            "labels": {
                                "type": "array",
                                "description": "Color labels that also match",
                                "items": { "type": "string", "enum": ["green", "blue", "yellow", "red"] }
                            }
                        },
                        "additionalProperties": false
                    },
                    "annotations": read_only_annotations()
                },
                {
                    "name": "favorite_thumbnails",
                    "title": "Load favorite thumbnails",
                    "description": "Return 320px JPEG thumbnails for up to 20 photo IDs obtained from favorite_metadata.",
                    "inputSchema": {
                        "type": "object",
                        "properties": {
                            "ids": {
                                "type": "array",
                                "description": "Stable favorite photo IDs",
                                "minItems": 1,
                                "maxItems": MAX_THUMBNAIL_COUNT,
                                "items": { "type": "string" }
                            }
                        },
                        "required": ["ids"],
                        "additionalProperties": false
                    },
                    "annotations": read_only_annotations()
                }
            ]
        }
    })
}

pub(super) async fn call(id: Value, params: Value, service: &SyncService) -> Value {
    let name = params.get("name").and_then(Value::as_str);
    let arguments = params
        .get("arguments")
        .cloned()
        .unwrap_or_else(|| json!({}));
    match name {
        Some("favorite_metadata") => call_favorite_metadata(id, arguments, service).await,
        Some("favorite_thumbnails") => call_favorite_thumbnails(id, arguments, service).await,
        _ => json_rpc_error(id, -32602, "Unknown tool"),
    }
}

async fn call_favorite_metadata(id: Value, arguments: Value, service: &SyncService) -> Value {
    let arguments = match serde_json::from_value::<FavoriteMetadataArguments>(arguments) {
        Ok(arguments) => arguments,
        Err(error) => return json_rpc_error(id, -32602, format!("Invalid arguments: {error}")),
    };
    let count = arguments.count.unwrap_or(DEFAULT_METADATA_COUNT);
    if count == 0 || count > MAX_METADATA_COUNT {
        return json_rpc_error(
            id,
            -32602,
            format!("count must be between 1 and {MAX_METADATA_COUNT}"),
        );
    }
    eprintln!(
        "mcp favorite_metadata arguments: count={count} minRating={} labels={:?}",
        arguments.min_rating.unwrap_or(2),
        arguments.labels
    );
    let filter = FavoriteFilter::new(arguments.min_rating.unwrap_or(2), arguments.labels);
    match favorites::favorite_metadata(service, filter, count).await {
        Ok((items, complete)) => {
            let serialized =
                serde_json::to_string(&items).expect("FavoriteItem list must serialize as JSON");
            json!({
                "jsonrpc": "2.0",
                "id": id,
                "result": {
                    "content": [{ "type": "text", "text": serialized }],
                    "structuredContent": { "complete": complete, "items": items },
                    "isError": false
                }
            })
        }
        Err((status, message)) => tool_error(id, status, message),
    }
}

async fn call_favorite_thumbnails(id: Value, arguments: Value, service: &SyncService) -> Value {
    let arguments = match serde_json::from_value::<FavoriteIdsArguments>(arguments) {
        Ok(arguments) => arguments,
        Err(error) => return json_rpc_error(id, -32602, format!("Invalid arguments: {error}")),
    };
    if arguments.ids.is_empty() || arguments.ids.len() > MAX_THUMBNAIL_COUNT {
        return json_rpc_error(
            id,
            -32602,
            format!("ids must contain between 1 and {MAX_THUMBNAIL_COUNT} entries"),
        );
    }
    match favorites::favorite_thumbnails(service, arguments.ids).await {
        Ok(images) => image_result(id, images),
        Err((status, message)) => tool_error(id, status, message),
    }
}

fn image_result(id: Value, images: Vec<favorites::FavoriteImage>) -> Value {
    let mut content = Vec::with_capacity(images.len() * 2);
    let mut metadata = Vec::with_capacity(images.len());
    for image in images {
        metadata.push(serde_json::to_value(&image.item).expect("FavoriteItem must serialize"));
        content.push(json!({
            "type": "text",
            "text": format!("Favorite: {} ({})", image.item.name, image.item.id)
        }));
        content.push(json!({
            "type": "image",
            "data": BASE64.encode(image.jpeg),
            "mimeType": "image/jpeg"
        }));
    }
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "result": {
            "content": content,
            "structuredContent": { "items": metadata },
            "isError": false
        }
    })
}

fn tool_error(id: Value, status: StatusCode, message: String) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "result": {
            "content": [{ "type": "text", "text": format!("Could not load data ({status}): {message}") }],
            "isError": true
        }
    })
}

fn read_only_annotations() -> Value {
    json!({
        "readOnlyHint": true,
        "destructiveHint": false,
        "idempotentHint": true,
        "openWorldHint": false
    })
}

#[cfg(test)]
mod tests {
    use super::{list, MAX_METADATA_COUNT, MAX_THUMBNAIL_COUNT};
    use serde_json::json;

    #[test]
    fn publishes_all_favorite_tools() {
        let tools = list(json!(1))["result"]["tools"].clone();
        let tools = tools.as_array().unwrap();
        assert_eq!(
            tools
                .iter()
                .map(|tool| tool["name"].as_str().unwrap())
                .collect::<Vec<_>>(),
            ["favorite_metadata", "favorite_thumbnails"]
        );
        assert_eq!(
            tools[0]["inputSchema"]["properties"]["count"]["maximum"],
            MAX_METADATA_COUNT
        );
        assert_eq!(
            tools[1]["inputSchema"]["properties"]["ids"]["maxItems"],
            MAX_THUMBNAIL_COUNT
        );
    }
}
