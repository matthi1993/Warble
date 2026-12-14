use std::collections::{HashMap, VecDeque};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

#[cfg(target_os = "ios")]
use super::catalog::{scan_coordinated_images, scan_coordinated_tree};
use crate::app_state::AppState;
#[cfg(not(target_os = "ios"))]
use crate::library::{scan_folder_images, scan_root_tree, scan_subtree_tree};
use crate::library::{Folder, Photo};

#[derive(Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
enum ScanKind {
    FolderTree,
    FolderImages,
    FolderCheck,
}

impl ScanKind {
    fn lane(self) -> usize {
        usize::from(self == Self::FolderCheck)
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanProgress {
    phase: &'static str,
    kind: ScanKind,
    root_id: String,
    folder_key: String,
    job_id: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    message: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct FolderUpdate {
    folders: Vec<Folder>,
    root_id: String,
    folder_key: String,
    content_changed: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ImageUpdate {
    root_id: String,
    folder_key: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct PhotoIndexUpdate {
    folder_key: String,
    changed_images: Vec<String>,
    metadata_changed: bool,
}

#[derive(Default)]
struct ScanQueue {
    jobs: VecDeque<ScanJob>,
    // Interactive tree/image scans and startup change checks run independently.
    active: [Option<ScanJob>; 2],
    worker_running: [bool; 2],
    root_generations: HashMap<String, u64>,
    job_generations: HashMap<String, u64>,
    root_revisions: HashMap<String, u64>,
    next_job_id: u64,
}

impl ScanQueue {
    fn next_index(&self, lane: usize) -> Option<usize> {
        self.jobs.iter().position(|job| {
            job.kind.lane() == lane
                && (lane == 0
                    || (!self.active[0]
                        .as_ref()
                        .is_some_and(|active| active.root_id == job.root_id)
                        && !self.jobs.iter().any(|queued| {
                            queued.kind.lane() == 0 && queued.root_id == job.root_id
                        })))
        })
    }
}

#[derive(Clone)]
struct ScanJob {
    job_id: u64,
    kind: ScanKind,
    root_id: String,
    folder_key: String,
    name: String,
    root_path: PathBuf,
    root_generation: u64,
    job_generation: u64,
    root_revision: u64,
    recursive: bool,
    prune_missing: bool,
}

#[derive(Default)]
pub struct ScanCoordinator {
    queue: Mutex<ScanQueue>,
}

impl ScanCoordinator {
    pub fn enqueue_check(
        self: &Arc<Self>,
        app: &AppHandle,
        root_id: String,
        name: String,
        root_path: PathBuf,
    ) {
        self.enqueue_job(
            app,
            ScanKind::FolderCheck,
            root_id.clone(),
            root_id,
            name,
            root_path,
            false,
            false,
        );
    }

    pub fn enqueue_root(
        self: &Arc<Self>,
        app: &AppHandle,
        root_id: String,
        name: String,
        root_path: PathBuf,
    ) {
        let folder_key = root_id.clone();
        let (cancelled_jobs, job) = {
            let Ok(mut queue) = self.queue.lock() else {
                return;
            };
            let cancelled = remove_queued_root_jobs(&mut queue.jobs, &root_id);
            let root_generation = increment(&mut queue.root_generations, &root_id);
            increment(&mut queue.root_revisions, &root_id);
            let job_generation = next_job_generation(&mut queue, ScanKind::FolderTree, &folder_key);
            let job = new_job(
                &mut queue,
                ScanKind::FolderTree,
                root_id,
                folder_key,
                name,
                root_path,
                root_generation,
                job_generation,
                false,
                false,
            );
            queue.jobs.push_back(job.clone());
            (cancelled, job)
        };
        for cancelled_job in cancelled_jobs {
            emit_progress(app, progress(&cancelled_job, "cancelled", None));
            if cancelled_job.folder_key != job.folder_key {
                self.mark_folder_scanning(app, &cancelled_job.folder_key, false);
            }
        }
        self.start_worker(app, job);
    }

    pub fn enqueue_subtree(
        self: &Arc<Self>,
        app: &AppHandle,
        root_id: String,
        folder_key: String,
        name: String,
        root_path: PathBuf,
    ) {
        self.enqueue_job(
            app,
            ScanKind::FolderTree,
            root_id,
            folder_key,
            name,
            root_path,
            false,
            false,
        );
    }

    pub fn enqueue_images(
        self: &Arc<Self>,
        app: &AppHandle,
        root_id: String,
        folder_key: String,
        root_path: PathBuf,
        recursive: bool,
        prune_missing: bool,
    ) {
        let name = folder_key
            .rsplit('/')
            .next()
            .unwrap_or(&folder_key)
            .to_string();
        self.enqueue_job(
            app,
            ScanKind::FolderImages,
            root_id,
            folder_key,
            name,
            root_path,
            recursive,
            prune_missing,
        );
    }

    pub fn remove_root(&self, app: &AppHandle, root_id: &str) {
        let cancelled_jobs = {
            let Ok(mut queue) = self.queue.lock() else {
                return;
            };
            increment(&mut queue.root_generations, root_id);
            remove_queued_root_jobs(&mut queue.jobs, root_id)
        };
        for job in cancelled_jobs {
            emit_progress(app, progress(&job, "cancelled", None));
        }
    }

    fn enqueue_job(
        self: &Arc<Self>,
        app: &AppHandle,
        kind: ScanKind,
        root_id: String,
        folder_key: String,
        name: String,
        root_path: PathBuf,
        recursive: bool,
        prune_missing: bool,
    ) {
        let (cancelled_job, job) = {
            let Ok(mut queue) = self.queue.lock() else {
                return;
            };
            if kind == ScanKind::FolderImages && !prune_missing {
                let covers_request = |queued: &ScanJob| {
                    queued.kind == ScanKind::FolderImages
                        && queued.folder_key == folder_key
                        && (queued.recursive || !recursive)
                        && (queued.prune_missing || !recursive)
                };
                if queue.jobs.iter().any(|queued| covers_request(queued))
                    || queue.active.iter().flatten().any(covers_request)
                {
                    return;
                }
            }
            let cancelled = remove_queued_job(&mut queue.jobs, kind, &folder_key);
            let root_generation = *queue.root_generations.entry(root_id.clone()).or_default();
            let job_generation = next_job_generation(&mut queue, kind, &folder_key);
            if kind != ScanKind::FolderCheck {
                increment(&mut queue.root_revisions, &root_id);
            }
            let job = new_job(
                &mut queue,
                kind,
                root_id,
                folder_key,
                name,
                root_path,
                root_generation,
                job_generation,
                recursive,
                prune_missing,
            );
            queue.jobs.push_front(job.clone());
            if kind == ScanKind::FolderImages {
                if let Some(index) = queue.jobs.iter().position(|queued| {
                    queued.kind == ScanKind::FolderTree
                        && queued.root_id == job.root_id
                        && (queued.folder_key == job.folder_key
                            || job
                                .folder_key
                                .starts_with(&format!("{}/", queued.folder_key)))
                }) {
                    if let Some(tree_job) = queue.jobs.remove(index) {
                        queue.jobs.push_front(tree_job);
                    }
                }
            }
            (cancelled, job)
        };
        if let Some(job) = cancelled_job {
            emit_progress(app, progress(&job, "cancelled", None));
        }
        self.start_worker(app, job);
    }

    fn start_worker(self: &Arc<Self>, app: &AppHandle, job: ScanJob) {
        if job.kind != ScanKind::FolderCheck {
            self.mark_folder_scanning(app, &job.folder_key, true);
        }
        emit_progress(app, progress(&job, "queued", None));
        self.start_workers(app);
    }

    fn start_workers(self: &Arc<Self>, app: &AppHandle) {
        let mut queue = self.queue.lock().expect("scan queue lock poisoned");
        // Keep startup change checks off the interactive scan lane. Neither
        // lane uses the image pool, so scans and HD opens cannot queue behind
        // thumbnail decoding or each other.
        for lane in 0..2 {
            if !queue.worker_running[lane] && queue.next_index(lane).is_some() {
                queue.worker_running[lane] = true;
                let coordinator = Arc::clone(self);
                let app = app.clone();
                tauri::async_runtime::spawn_blocking(move || coordinator.run(app, lane));
            }
        }
    }

    fn run(self: Arc<Self>, app: AppHandle, lane: usize) {
        loop {
            let job = {
                let mut queue = match self.queue.lock() {
                    Ok(queue) => queue,
                    Err(_) => return,
                };
                match queue.next_index(lane) {
                    Some(index) => {
                        let mut job = queue.jobs.remove(index).unwrap();
                        job.root_revision = queue
                            .root_revisions
                            .get(&job.root_id)
                            .copied()
                            .unwrap_or(0);
                        queue.active[lane] = Some(job.clone());
                        job
                    }
                    None => {
                        queue.active[lane] = None;
                        queue.worker_running[lane] = false;
                        return;
                    }
                }
            };
            if self.is_current(&job) {
                emit_progress(&app, progress(&job, "scanning", None));
                match execute(&app, &self, &job) {
                    ScanOutcome::Done => emit_progress(&app, progress(&job, "done", None)),
                    ScanOutcome::Stale => emit_progress(&app, progress(&job, "cancelled", None)),
                    ScanOutcome::Error(message) => {
                        emit_progress(&app, progress(&job, "error", Some(message)))
                    }
                }
            } else {
                emit_progress(&app, progress(&job, "cancelled", None));
            }
            self.finish_job(&app, &job);
            let retry = {
                let mut queue = self.queue.lock().expect("scan queue lock poisoned");
                queue.active[lane] = None;
                // A check snapshots the whole root. If interactive work
                // overtook it, retry later instead of restoring stale data
                // over the newly scanned folders or images.
                if job.kind == ScanKind::FolderCheck
                    && is_current_generation(&queue, &job)
                    && !is_current_in_queue(&queue, &job)
                {
                    queue.next_job_id = queue.next_job_id.saturating_add(1);
                    let mut retry = job.clone();
                    retry.job_id = queue.next_job_id;
                    queue.jobs.push_back(retry.clone());
                    Some(retry)
                } else {
                    None
                }
            };
            if let Some(retry) = retry {
                emit_progress(&app, progress(&retry, "queued", None));
            }
            self.start_workers(&app);
        }
    }

    fn is_current(&self, job: &ScanJob) -> bool {
        self.queue
            .lock()
            .map(|queue| is_current_in_queue(&queue, job))
            .unwrap_or(false)
    }

    fn finish_job(&self, app: &AppHandle, job: &ScanJob) {
        if job.kind == ScanKind::FolderCheck {
            return;
        }
        let queue = match self.queue.lock() {
            Ok(queue) => queue,
            Err(_) => return,
        };
        if queue
            .jobs
            .iter()
            .any(|queued| queued.folder_key == job.folder_key)
        {
            return;
        }
        let state = app.state::<AppState>();
        let folders = state.catalog.lock().ok().map(|mut catalog| {
            catalog.set_folder_scanning(&job.folder_key, false);
            catalog.roots()
        });
        if let Some(folders) = folders {
            emit_folders(app, folders, job, false);
        }
    }

    fn mark_folder_scanning(&self, app: &AppHandle, folder_key: &str, scanning: bool) {
        let state = app.state::<AppState>();
        let folders = state.catalog.lock().ok().map(|mut catalog| {
            catalog.set_folder_scanning(folder_key, scanning);
            catalog.roots()
        });
        if let Some(folders) = folders {
            let root_id = folder_key.split('/').next().unwrap_or(folder_key);
            let _ = app.emit(
                "folders-updated",
                FolderUpdate {
                    folders,
                    root_id: root_id.to_string(),
                    folder_key: folder_key.to_string(),
                    content_changed: false,
                },
            );
        }
    }

    fn merge_tree(&self, app: &AppHandle, job: &ScanJob, folder: Folder) -> ScanOutcome {
        let queue = match self.queue.lock() {
            Ok(queue) => queue,
            Err(error) => return ScanOutcome::Error(error.to_string()),
        };
        if !is_current_in_queue(&queue, job) {
            return ScanOutcome::Stale;
        }
        let still_queued = queue
            .jobs
            .iter()
            .any(|queued| queued.folder_key == job.folder_key);
        let state = app.state::<AppState>();
        let mut catalog = match state.catalog.lock() {
            Ok(catalog) => catalog,
            Err(error) => return ScanOutcome::Error(error.to_string()),
        };
        let result = if job.folder_key == job.root_id {
            catalog.merge_root_tree(folder);
            Ok(())
        } else {
            catalog.merge_subtree_tree(&job.folder_key, folder)
        };
        if let Err(message) = result {
            return ScanOutcome::Error(message);
        }
        catalog.set_folder_scanning(&job.folder_key, still_queued);
        let snapshot = catalog.root_snapshot(&job.root_id);
        let folders = catalog.roots();
        drop(catalog);
        if let Ok(repo) = state.repository() {
            if let Err(error) = repo.save_catalog_root(&job.root_id, &snapshot) {
                return ScanOutcome::Error(error);
            }
        }
        emit_folders(app, folders, job, true);
        ScanOutcome::Done
    }

    fn merge_images(
        &self,
        app: &AppHandle,
        job: &ScanJob,
        photos: HashMap<String, Photo>,
    ) -> ScanOutcome {
        let state = app.state::<AppState>();
        let mut snapshot = match state.catalog.lock() {
            Ok(catalog) => catalog.root_snapshot(&job.root_id),
            Err(error) => return ScanOutcome::Error(error.to_string()),
        };
        snapshot.record_fingerprints(&job.folder_key, &job.root_path, job.recursive);
        let queue = match self.queue.lock() {
            Ok(queue) => queue,
            Err(error) => return ScanOutcome::Error(error.to_string()),
        };
        if !is_current_in_queue(&queue, job) {
            return ScanOutcome::Stale;
        }
        let state = app.state::<AppState>();
        let mut catalog = match state.catalog.lock() {
            Ok(catalog) => catalog,
            Err(error) => return ScanOutcome::Error(error.to_string()),
        };
        catalog.merge_folder_images(&job.folder_key, photos, job.recursive);
        catalog.set_folder_available(&job.folder_key, true);
        catalog.update_fingerprints(snapshot);
        let snapshot = catalog.root_snapshot(&job.root_id);
        let folders = catalog.roots();
        drop(catalog);
        if let Ok(repo) = state.repository() {
            if let Err(error) = repo.save_catalog_root(&job.root_id, &snapshot) {
                return ScanOutcome::Error(error);
            }
        }
        emit_folders(app, folders, job, false);
        let _ = app.emit(
            "folder-images-updated",
            ImageUpdate {
                root_id: job.root_id.clone(),
                folder_key: job.folder_key.clone(),
            },
        );
        ScanOutcome::Done
    }
}

enum ScanOutcome {
    Done,
    Stale,
    Error(String),
}

fn execute(app: &AppHandle, coordinator: &ScanCoordinator, job: &ScanJob) -> ScanOutcome {
    match job.kind {
        ScanKind::FolderCheck => {
            let state = app.state::<AppState>();
            let mut snapshot = match state.catalog.lock() {
                Ok(catalog) => catalog.root_snapshot(&job.root_id),
                Err(error) => return ScanOutcome::Error(error.to_string()),
            };
            #[cfg(target_os = "ios")]
            let prepare = |folder_key: &str| {
                let mut folder_job = job.clone();
                folder_job.folder_key = folder_key.to_string();
                coordinated_entries(app, &folder_job, false).map(|_| ())
            };
            #[cfg(not(target_os = "ios"))]
            let prepare = |_folder_key: &str| Ok(());
            let changed = match snapshot.check_root(&job.root_id, &job.root_path, &prepare) {
                Ok(changed) => changed,
                Err(error) => return ScanOutcome::Error(error),
            };
            let queue = match coordinator.queue.lock() {
                Ok(queue) => queue,
                Err(error) => return ScanOutcome::Error(error.to_string()),
            };
            if !is_current_in_queue(&queue, job) {
                return ScanOutcome::Stale;
            }
            let mut catalog = match state.catalog.lock() {
                Ok(catalog) => catalog,
                Err(error) => return ScanOutcome::Error(error.to_string()),
            };
            catalog.remove_root(&job.root_id);
            catalog.restore(snapshot);
            let snapshot = catalog.root_snapshot(&job.root_id);
            let folders = catalog.roots();
            drop(catalog);
            if let Ok(repo) = state.repository() {
                if let Err(error) = repo.save_catalog_root(&job.root_id, &snapshot) {
                    return ScanOutcome::Error(error);
                }
            }
            emit_folders(app, folders, job, !changed.is_empty());
            if !changed.is_empty() {
                let _ = app.emit(
                    "folder-images-updated",
                    ImageUpdate {
                        root_id: job.root_id.clone(),
                        folder_key: job.root_id.clone(),
                    },
                );
            }
            drop(queue);
            sync_image_batches(
                app,
                job,
                changed
                    .into_iter()
                    .map(|(key, photos, recursive)| (key, photos, recursive, true))
                    .collect(),
            );
            ScanOutcome::Done
        }
        ScanKind::FolderTree => {
            #[cfg(target_os = "ios")]
            let folder = coordinated_entries(app, job, true)
                .and_then(|entries| scan_coordinated_tree(&job.folder_key, &job.name, &entries));
            #[cfg(not(target_os = "ios"))]
            let folder = if job.folder_key == job.root_id {
                scan_root_tree(&job.root_id, &job.name, &job.root_path)
            } else {
                scan_subtree_tree(&job.folder_key, &job.root_path)
            };
            match folder {
                Ok(folder) => coordinator.merge_tree(app, job, folder),
                Err(message) => {
                    if let Ok(mut catalog) = app.state::<AppState>().catalog.lock() {
                        catalog.set_folder_available(&job.folder_key, false);
                        emit_folders(app, catalog.roots(), job, false);
                    }
                    ScanOutcome::Error(message)
                }
            }
        }
        ScanKind::FolderImages => {
            #[cfg(target_os = "ios")]
            let scanned = coordinated_entries(app, job, job.recursive).and_then(|entries| {
                scan_coordinated_images(&job.folder_key, &job.root_path, &entries)
            });
            #[cfg(not(target_os = "ios"))]
            let scanned = scan_folder_images(&job.folder_key, &job.root_path, job.recursive);
            let photos = match scanned {
                Ok(photos) => photos,
                Err(message) => {
                    if let Ok(mut catalog) = app.state::<AppState>().catalog.lock() {
                        catalog.set_folder_available(&job.folder_key, false);
                        emit_folders(app, catalog.roots(), job, false);
                    }
                    return ScanOutcome::Error(message);
                }
            };
            if !coordinator.is_current(job) {
                return ScanOutcome::Stale;
            }
            let keys = photos.keys().cloned().collect();
            match coordinator.merge_images(app, job, photos) {
                ScanOutcome::Done => {}
                outcome => return outcome,
            }

            sync_image_batches(
                app,
                job,
                vec![(
                    job.folder_key.clone(),
                    keys,
                    job.recursive,
                    job.prune_missing,
                )],
            );
            ScanOutcome::Done
        }
    }
}

fn sync_image_batches(
    app: &AppHandle,
    job: &ScanJob,
    batches: Vec<(String, Vec<String>, bool, bool)>,
) {
    if batches.is_empty() {
        return;
    }
    let app = app.clone();
    let root_path = job.root_path.clone();
    let folder_key = job.folder_key.clone();
    let library_id = app.state::<AppState>().active_library_id().ok();
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        if state.active_library_id().ok() != library_id {
            return;
        }
        if let Ok(repo) = state.repository() {
            let mut metadata_changed = false;
            let mut changed_images = Vec::new();
            for (key, photos, recursive, prune_missing) in batches {
                if state.active_library_id().ok() != library_id {
                    return;
                }
                if let Some(changes) = crate::library::sync_portable_photo_keys(
                    repo.as_ref(),
                    &state,
                    photos,
                    &key,
                    &root_path,
                    recursive,
                    prune_missing,
                ) {
                    metadata_changed |= changes.metadata_changed;
                    changed_images.extend(changes.changed_images);
                }
            }
            if metadata_changed || !changed_images.is_empty() {
                let _ = app.emit(
                    "photo-index-synced",
                    PhotoIndexUpdate {
                        folder_key,
                        changed_images,
                        metadata_changed,
                    },
                );
            }
        }
    });
}

#[cfg(target_os = "ios")]
fn coordinated_entries(
    app: &AppHandle,
    job: &ScanJob,
    recursive: bool,
) -> Result<Vec<tauri_plugin_folder_access::FolderEntry>, String> {
    let state = app.state::<AppState>();
    let library_id = state.repository()?.library_id()?;
    let bookmark = state
        .device_storage
        .bookmark_for(&library_id, &job.root_id, &job.root_path)
        .ok_or_else(|| format!("Folder {} needs reconnecting in Files", job.name))?;
    let (_, relative) = crate::library::split_portable_key(&job.folder_key)?;
    tauri_plugin_folder_access::scan_folder(app, &bookmark, &relative.to_string_lossy(), recursive)
}

fn new_job(
    queue: &mut ScanQueue,
    kind: ScanKind,
    root_id: String,
    folder_key: String,
    name: String,
    root_path: PathBuf,
    root_generation: u64,
    job_generation: u64,
    recursive: bool,
    prune_missing: bool,
) -> ScanJob {
    queue.next_job_id = queue.next_job_id.saturating_add(1);
    let root_revision = queue.root_revisions.get(&root_id).copied().unwrap_or(0);
    ScanJob {
        job_id: queue.next_job_id,
        kind,
        root_id,
        folder_key,
        name,
        root_path,
        root_generation,
        job_generation,
        root_revision,
        recursive,
        prune_missing,
    }
}

fn next_job_generation(queue: &mut ScanQueue, kind: ScanKind, folder_key: &str) -> u64 {
    increment(
        &mut queue.job_generations,
        &generation_key(kind, folder_key),
    )
}

fn generation_key(kind: ScanKind, folder_key: &str) -> String {
    let prefix = match kind {
        ScanKind::FolderTree => "tree",
        ScanKind::FolderImages => "images",
        ScanKind::FolderCheck => "check",
    };
    format!("{prefix}:{folder_key}")
}

fn is_current_in_queue(queue: &ScanQueue, job: &ScanJob) -> bool {
    is_current_generation(queue, job)
        && (job.kind != ScanKind::FolderCheck
            || queue.root_revisions.get(&job.root_id).copied().unwrap_or(0) == job.root_revision)
}

fn is_current_generation(queue: &ScanQueue, job: &ScanJob) -> bool {
    queue
        .root_generations
        .get(&job.root_id)
        .copied()
        .unwrap_or(0)
        == job.root_generation
        && queue
            .job_generations
            .get(&generation_key(job.kind, &job.folder_key))
            .copied()
            .unwrap_or(0)
            == job.job_generation
}

fn increment(generations: &mut HashMap<String, u64>, key: &str) -> u64 {
    let generation = generations.entry(key.to_string()).or_default();
    *generation = generation.saturating_add(1);
    *generation
}

fn remove_queued_root_jobs(jobs: &mut VecDeque<ScanJob>, root_id: &str) -> Vec<ScanJob> {
    let mut cancelled = Vec::new();
    jobs.retain(|job| {
        if job.root_id == root_id {
            cancelled.push(job.clone());
            false
        } else {
            true
        }
    });
    cancelled
}

fn remove_queued_job(
    jobs: &mut VecDeque<ScanJob>,
    kind: ScanKind,
    folder_key: &str,
) -> Option<ScanJob> {
    let index = jobs
        .iter()
        .position(|job| job.kind == kind && job.folder_key == folder_key)?;
    jobs.remove(index)
}

fn emit_progress(app: &AppHandle, progress: ScanProgress) {
    let _ = app.emit("folder-scan-progress", progress);
}

fn emit_folders(app: &AppHandle, folders: Vec<Folder>, job: &ScanJob, content_changed: bool) {
    let _ = app.emit(
        "folders-updated",
        FolderUpdate {
            folders,
            root_id: job.root_id.clone(),
            folder_key: job.folder_key.clone(),
            content_changed,
        },
    );
}

fn progress(job: &ScanJob, phase: &'static str, message: Option<String>) -> ScanProgress {
    ScanProgress {
        phase,
        kind: job.kind,
        root_id: job.root_id.clone(),
        folder_key: job.folder_key.clone(),
        job_id: job.job_id,
        message,
    }
}

#[cfg(test)]
mod tests;
