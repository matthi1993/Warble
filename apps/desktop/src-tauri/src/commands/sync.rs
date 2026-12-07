use std::path::Path;

use tauri::{AppHandle, State};
#[cfg(desktop)]
use tauri_plugin_dialog::DialogExt;

use crate::app_state::AppState;
use crate::sync::{Pairing, SyncDevice};

fn service(state: &AppState) -> Result<std::sync::Arc<crate::sync::SyncService>, String> {
    state.sync.lock().map_err(|error| error.to_string())?
        .clone().ok_or_else(|| "Device sync server is not available".into())
}

#[tauri::command]
pub fn sync_create_pairing(state: State<'_, AppState>) -> Result<Pairing, String> {
    service(&state)?.create_pairing()
}

#[tauri::command]
pub fn sync_devices(state: State<'_, AppState>) -> Result<Vec<SyncDevice>, String> {
    let mut devices = service(&state)?.devices()?;
    let library_id = state.active_library_id()?;
    let bindings = state.device_storage.bindings_for(&library_id);
    for device in &mut devices {
        device.destination_folder_id = device.destination.as_deref()
            .and_then(|destination| destination_folder_id(destination, &bindings));
    }
    Ok(devices)
}

fn destination_folder_id(
    destination: &str,
    bindings: &std::collections::HashMap<String, std::path::PathBuf>,
) -> Option<String> {
    let destination = std::fs::canonicalize(Path::new(destination)).ok()?;
    bindings.iter().find_map(|(root_id, root)| {
        let root = std::fs::canonicalize(root).ok()?;
        let relative = destination.strip_prefix(root).ok()?;
        crate::library::make_portable_key(root_id, relative).ok()
    })
}

#[tauri::command]
#[cfg(desktop)]
pub async fn sync_approve_device(
    app: AppHandle,
    state: State<'_, AppState>,
    device_id: String,
) -> Result<String, String> {
    let picker = app.clone();
    let destination = tauri::async_runtime::spawn_blocking(move || {
        picker.dialog().file().set_title("Choose where to save synced photos and videos")
            .blocking_pick_folder()
    }).await.map_err(|error| error.to_string())?
      .ok_or_else(|| "No destination selected".to_string())?;
    let path = destination.into_path().map_err(|error| error.to_string())?;
    service(&state)?.approve(&device_id, &path)
}

#[tauri::command]
#[cfg(not(desktop))]
pub async fn sync_approve_device(
    _app: AppHandle,
    _state: State<'_, AppState>,
    _device_id: String,
) -> Result<String, String> {
    Err("Device approval is only available in the desktop app".into())
}

#[tauri::command]
pub fn sync_remove_device(state: State<'_, AppState>, device_id: String) -> Result<(), String> {
    service(&state)?.store.remove(&device_id)
}
