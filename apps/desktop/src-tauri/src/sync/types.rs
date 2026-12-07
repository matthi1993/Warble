use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Pairing {
    pub version: u8,
    pub endpoints: Vec<String>,
    pub pairing_id: String,
    pub secret: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncDevice {
    pub id: String,
    pub name: String,
    pub state: String,
    pub destination: Option<String>,
    pub destination_folder_id: Option<String>,
    pub synced_count: i64,
    pub last_seen_at: Option<i64>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PairRequest {
    pub pairing_id: String,
    pub secret: String,
    pub device_id: String,
    pub name: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PairResponse {
    pub token: String,
    pub state: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManifestItem {
    pub source_id: String,
    #[serde(default)]
    pub relative_path: Option<String>,
    #[serde(default)]
    pub size: Option<i64>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ManifestResponse {
    pub missing: Vec<String>,
    pub state: String,
}
