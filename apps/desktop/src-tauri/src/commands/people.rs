//! Tauri commands for people: groups of similar faces that can be named.

use std::collections::HashSet;

use tauri::{AppHandle, Emitter, State};

use super::albums::library_photos_with_paths;
use crate::app_state::AppState;
use crate::library::{LibraryRepository, PersonSummary, Photo};

fn grouped(repo: &LibraryRepository) -> Result<(), String> {
    if repo.has_unassigned_faces()? {
        repo.assign_people()?;
    }
    Ok(())
}

#[tauri::command]
pub async fn get_people(include_hidden: bool, state: State<'_, AppState>) -> Result<Vec<PersonSummary>, String> {
    let repo = state.repository()?;
    tauri::async_runtime::spawn_blocking(move || {
        grouped(&repo)?;
        repo.people(include_hidden)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Name a person (empty clears the name). A name that another person already
/// has merges the two; the id of the remaining person is returned.
#[tauri::command]
pub async fn rename_person(
    app: AppHandle,
    id: i64,
    name: String,
    state: State<'_, AppState>,
) -> Result<i64, String> {
    let repo = state.repository()?;
    let remaining = tauri::async_runtime::spawn_blocking(move || repo.rename_person(id, &name))
        .await
        .map_err(|e| e.to_string())??;
    let _ = app.emit("people-changed", ());
    Ok(remaining)
}

#[tauri::command]
pub fn get_person_photos(id: i64, state: State<'_, AppState>) -> Result<Vec<Photo>, String> {
    let paths: HashSet<String> = state.repository()?.person_photo_paths(id)?.into_iter().collect();
    library_photos_with_paths(&state, &paths)
}
