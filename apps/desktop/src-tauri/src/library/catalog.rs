//! In-memory library catalog: imported folder roots and a flat map of every
//! photo discovered under them.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::io;
use std::path::Path;
use std::time::Duration;

use super::folder::Folder;
use super::photo::{is_photo_extension, parse_variant, viewable_rank, Photo, PhotoFile};
use super::portable_path::{make_portable_key, split_portable_key};

#[derive(Default, Clone, serde::Serialize, serde::Deserialize)]
#[serde(default)]
pub struct LibraryCatalog {
    pub roots: Vec<Folder>,
    pub photos: HashMap<String, Photo>,
    indexed_folders: HashSet<String>,
    fingerprints: HashMap<String, String>,
}

impl LibraryCatalog {
    pub fn root_snapshot(&self, root_id: &str) -> Self {
        let under_root = |key: &str| key == root_id || key.starts_with(&format!("{root_id}/"));
        let mut roots: Vec<_> = self
            .roots
            .iter()
            .filter(|root| root.id == root_id)
            .cloned()
            .collect();
        fn clear_scanning(folder: &mut Folder) {
            folder.scanning = false;
            for child in &mut folder.children {
                clear_scanning(child);
            }
        }
        for root in &mut roots {
            clear_scanning(root);
        }
        Self {
            roots,
            photos: self
                .photos
                .iter()
                .filter(|(key, _)| under_root(key))
                .map(|(key, photo)| (key.clone(), photo.clone()))
                .collect(),
            indexed_folders: self
                .indexed_folders
                .iter()
                .filter(|key| under_root(key))
                .cloned()
                .collect(),
            fingerprints: self
                .fingerprints
                .iter()
                .filter(|(key, _)| under_root(key))
                .map(|(key, value)| (key.clone(), value.clone()))
                .collect(),
        }
    }

    pub fn restore(&mut self, snapshot: Self) {
        self.roots.extend(snapshot.roots);
        self.photos.extend(snapshot.photos);
        self.indexed_folders.extend(snapshot.indexed_folders);
        self.fingerprints.extend(snapshot.fingerprints);
    }

    pub fn set_folder_available(&mut self, folder_key: &str, available: bool) {
        fn update(folders: &mut [Folder], key: &str, available: bool) {
            for folder in folders {
                if folder.id == key {
                    set_available(folder, available);
                } else {
                    update(&mut folder.children, key, available);
                }
            }
        }
        update(&mut self.roots, folder_key, available);
    }

    pub fn update_fingerprints(&mut self, snapshot: Self) {
        self.fingerprints.extend(snapshot.fingerprints);
    }

    pub fn record_fingerprints(&mut self, folder_key: &str, root: &Path, recursive: bool) {
        let mut keys = vec![folder_key.to_string()];
        if recursive {
            keys.clear();
            collect_keys_from_match(&self.roots, folder_key, &mut keys);
        }
        for key in keys {
            if let Ok((_, _, fingerprint)) = inspect_directory(&key, root) {
                self.fingerprints.insert(key, fingerprint);
            }
        }
    }

    pub fn check_root(
        &mut self,
        root_id: &str,
        root: &Path,
        prepare: &impl Fn(&str) -> Result<(), String>,
    ) -> Result<Vec<(String, Vec<String>, bool)>, String> {
        let existing = self
            .roots
            .iter()
            .find(|folder| folder.id == root_id)
            .cloned()
            .ok_or_else(|| "unknown media root".to_string())?;
        let mut changed = Vec::new();
        let folder = self.check_folder(existing, root, prepare, &mut changed);
        self.merge_root_tree(folder);
        Ok(changed)
    }

    fn check_folder(
        &mut self,
        mut folder: Folder,
        root: &Path,
        prepare: &impl Fn(&str) -> Result<(), String>,
        changed: &mut Vec<(String, Vec<String>, bool)>,
    ) -> Folder {
        let inspected = prepare(&folder.id).and_then(|_| inspect_directory(&folder.id, root));
        let Ok((children, photos, fingerprint)) = inspected else {
            set_available(&mut folder, false);
            return folder;
        };
        folder.available = true;
        folder.scanning = false;
        let updated = self.fingerprints.get(&folder.id) != Some(&fingerprint)
            || !self.indexed_folders.contains(&folder.id);
        let mut existing: HashMap<_, _> = folder
            .children
            .into_iter()
            .map(|child| (child.id.clone(), child))
            .collect();
        folder.children = children
            .into_iter()
            .map(|child| {
                let child = existing.remove(&child.id).unwrap_or(child);
                self.check_folder(child, root, prepare, changed)
            })
            .collect();
        for removed in existing.into_values() {
            changed.push((removed.id, Vec::new(), true));
        }
        if updated {
            changed.push((folder.id.clone(), photos.keys().cloned().collect(), false));
            self.merge_folder_images(&folder.id, photos, false);
            self.fingerprints.insert(folder.id.clone(), fingerprint);
        }
        folder
    }

    pub fn add_unavailable_root(&mut self, root_id: &str, name: &str) {
        self.roots.push(Folder {
            id: root_id.to_string(),
            path: root_id.to_string(),
            name: name.to_string(),
            children: Vec::new(),
            hidden: false,
            direct_hidden: false,
            available: false,
            scanning: false,
        });
    }

    /// Show a connected root immediately while its background scan runs.
    pub fn add_pending_root(&mut self, root_id: &str, name: &str) {
        if let Some(root) = self.roots.iter_mut().find(|root| root.id == root_id) {
            root.name = name.to_string();
            root.scanning = true;
            return;
        }
        self.remove_root(root_id);
        self.roots.push(Folder {
            id: root_id.to_string(),
            path: root_id.to_string(),
            name: name.to_string(),
            children: Vec::new(),
            hidden: false,
            direct_hidden: false,
            available: true,
            scanning: true,
        });
    }

    pub fn set_folder_scanning(&mut self, folder_key: &str, scanning: bool) {
        set_folder_scanning(&mut self.roots, folder_key, scanning);
    }

    pub fn remove_root(&mut self, root_id: &str) {
        remove_photos_under_root(&mut self.photos, root_id);
        remove_keys_under(&mut self.indexed_folders, root_id);
        self.fingerprints
            .retain(|key, _| key != root_id && !key.starts_with(&format!("{root_id}/")));
        self.roots.retain(|root| root.id != root_id);
    }

    /// Atomically replace one root's directory tree while preserving image
    /// indexes for folders that still exist.
    pub fn merge_root_tree(&mut self, folder: Folder) {
        let root_id = folder.id.clone();
        let folder_ids = collect_folder_ids(&folder);
        let prefix = format!("{root_id}/");
        self.indexed_folders
            .retain(|key| !key.starts_with(&prefix) || folder_ids.contains(key));
        self.fingerprints
            .retain(|key, _| !key.starts_with(&prefix) || folder_ids.contains(key));
        self.photos.retain(|path, _| {
            !path.starts_with(&format!("{root_id}/"))
                || Path::new(path)
                    .parent()
                    .and_then(Path::to_str)
                    .map(|parent| folder_ids.contains(parent))
                    .unwrap_or(false)
        });
        if let Some(existing) = self.roots.iter_mut().find(|root| root.id == folder.id) {
            *existing = folder;
        } else {
            self.roots.push(folder);
        }
    }

    /// Atomically replace a directory subtree without scanning its images.
    pub fn merge_subtree_tree(
        &mut self,
        folder_key: &str,
        replacement: Folder,
    ) -> Result<(), String> {
        let folder_ids = collect_folder_ids(&replacement);
        let mut replacement = Some(replacement);
        if !replace_folder(&mut self.roots, folder_key, &mut replacement) {
            return Err("folder disappeared while it was being refreshed".to_string());
        }
        let prefix = format!("{}/", folder_key.trim_end_matches('/'));
        self.indexed_folders
            .retain(|key| !key.starts_with(&prefix) || folder_ids.contains(key));
        self.fingerprints
            .retain(|key, _| !key.starts_with(&prefix) || folder_ids.contains(key));
        self.photos.retain(|path, _| {
            if !path.starts_with(&prefix) {
                return true;
            }
            Path::new(path)
                .parent()
                .and_then(Path::to_str)
                .map(|parent| folder_ids.contains(parent))
                .unwrap_or(false)
        });
        Ok(())
    }

    /// Replace images for one folder, optionally including its subtree.
    pub fn merge_folder_images(
        &mut self,
        folder_key: &str,
        photos: HashMap<String, Photo>,
        recursive: bool,
    ) {
        let folder_path = Path::new(folder_key);
        self.photos.retain(|key, _| {
            let Some(parent) = Path::new(key).parent() else {
                return true;
            };
            if recursive {
                parent != folder_path && !parent.starts_with(folder_path)
            } else {
                parent != folder_path
            }
        });
        self.photos.extend(photos);
        if recursive {
            let mut folder_ids = Vec::new();
            collect_keys_from_match(&self.roots, folder_key, &mut folder_ids);
            self.indexed_folders.extend(folder_ids);
        } else {
            self.indexed_folders.insert(folder_key.to_string());
        }
    }

    pub fn folder_available(&self, folder_key: &str) -> bool {
        fn find(folders: &[Folder], key: &str) -> Option<bool> {
            folders.iter().find_map(|folder| {
                if folder.id == key {
                    Some(folder.available)
                } else {
                    find(&folder.children, key)
                }
            })
        }
        find(&self.roots, folder_key).unwrap_or(false)
    }

    pub fn folder_images_indexed(&self, folder_key: &str, recursive: bool) -> bool {
        if !recursive {
            return self.indexed_folders.contains(folder_key);
        }
        let mut folder_ids = Vec::new();
        collect_keys_from_match(&self.roots, folder_key, &mut folder_ids);
        !folder_ids.is_empty()
            && folder_ids
                .iter()
                .all(|id| self.indexed_folders.contains(id))
    }

    pub fn roots(&self) -> Vec<Folder> {
        self.roots.clone()
    }

    pub fn folder_photo_counts(&self) -> HashMap<String, usize> {
        fn collect_indexed(
            folder: &Folder,
            indexed: &HashSet<String>,
            ready: &mut HashSet<String>,
        ) -> bool {
            let children_ready = folder.children.iter().fold(true, |complete, child| {
                collect_indexed(child, indexed, ready) && complete
            });
            let complete = indexed.contains(&folder.id) && children_ready;
            if complete {
                ready.insert(folder.id.clone());
            }
            complete
        }

        let mut ready = HashSet::new();
        for root in &self.roots {
            collect_indexed(root, &self.indexed_folders, &mut ready);
        }

        let mut counts = ready
            .iter()
            .map(|id| (id.clone(), 0))
            .collect::<HashMap<_, _>>();
        let mut seen = HashSet::new();
        for photo in self.photos.values() {
            let path = Path::new(&photo.path);
            let Some(parent) = path.parent() else {
                continue;
            };
            let stem = path
                .file_stem()
                .and_then(|value| value.to_str())
                .unwrap_or("");
            let (base_stem, _) = parse_variant(stem);
            let group = if base_stem.is_empty() {
                photo.filename.to_ascii_lowercase()
            } else {
                base_stem.to_ascii_lowercase()
            };
            if !seen.insert((parent.to_path_buf(), group)) {
                continue;
            }
            for ancestor in parent.ancestors() {
                if let Some(count) = ancestor.to_str().and_then(|id| counts.get_mut(id)) {
                    *count += 1;
                }
            }
        }
        counts
    }

    /// True once at least one library is imported and every folder is reachable and fully scanned.
    pub fn fully_loaded(&self) -> bool {
        fn settled(folders: &[Folder]) -> bool {
            folders.iter().all(|folder| folder.available && !folder.scanning && settled(&folder.children))
        }
        !self.roots.is_empty() && settled(&self.roots)
    }

    pub fn all_photos(&self) -> Vec<Photo> {
        self.roots
            .iter()
            .flat_map(|root| self.photos_in_folder_filtered(Path::new(&root.path), true))
            .collect()
    }

    /// Re-scan only the files beside one photo. Saving or deleting a variant
    /// cannot change the folder tree, so walking every nested directory is
    /// unnecessary and can take seconds on large or remote libraries.
    pub fn refresh_photo_parent(&mut self, photo_key: &str, root: &Path) -> Result<(), String> {
        let (root_id, relative) = split_portable_key(photo_key)?;
        let relative_parent = relative.parent().unwrap_or_else(|| Path::new(""));
        let parent_key = make_portable_key(root_id, relative_parent)?;
        let physical_parent = root.join(relative_parent);
        let entries = read_directory_with_retry(&physical_parent)?;
        let mut refreshed_photos = HashMap::new();

        for entry in entries {
            let entry_path = entry.path();
            let is_hidden = entry
                .file_name()
                .to_str()
                .map(|name| name.starts_with('.'))
                .unwrap_or(false);
            if is_hidden {
                continue;
            }
            let is_photo = entry_path
                .extension()
                .and_then(|value| value.to_str())
                .map(|value| is_photo_extension(&value.to_ascii_lowercase()))
                .unwrap_or(false);
            if !is_photo {
                continue;
            }
            let metadata = retry_io(
                || fs::metadata(&entry_path),
                || format!("could not read metadata for {}", entry_path.display()),
            )?;
            if metadata.is_file() {
                if let Some(photo) = photo_from_path(&entry_path, root, root_id) {
                    refreshed_photos.insert(photo.path.clone(), photo);
                }
            }
        }

        let parent_path = Path::new(&parent_key);
        self.photos
            .retain(|key, _| Path::new(key).parent() != Some(parent_path));
        self.photos.extend(refreshed_photos);
        self.indexed_folders.insert(parent_key);
        Ok(())
    }

    /// Like `photos_in_folder` but also includes photos in any nested
    /// subfolder when `recursive` is true.
    pub fn photos_in_folder_filtered(&self, folder: &Path, recursive: bool) -> Vec<Photo> {
        let mut groups: HashMap<String, Vec<&Photo>> = HashMap::new();
        for photo in self.photos.values() {
            let entry_path = Path::new(&photo.path);
            let parent = match entry_path.parent() {
                Some(p) => p,
                None => continue,
            };
            let in_scope = if recursive {
                parent == folder || parent.starts_with(folder)
            } else {
                parent == folder
            };
            if !in_scope {
                continue;
            }
            let stem = entry_path
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("");
            let (base_stem, _variant) = parse_variant(stem);
            let stem_key = if base_stem.is_empty() {
                photo.filename.to_ascii_lowercase()
            } else {
                base_stem.to_ascii_lowercase()
            };
            // Scope the sidecar group key by parent path so identically-named
            // files in different subfolders don't collapse into one entry.
            let key = format!("{}|{}", parent.to_string_lossy(), stem_key);
            groups.entry(key).or_default().push(photo);
        }

        let mut result: Vec<Photo> = groups.into_values().map(merge_sidecar_group).collect();
        result.sort_by(|a, b| a.filename.cmp(&b.filename));
        result
    }
}

fn set_available(folder: &mut Folder, available: bool) {
    folder.available = available;
    folder.scanning = false;
    for child in &mut folder.children {
        set_available(child, available);
    }
}

fn inspect_directory(
    folder_key: &str,
    root: &Path,
) -> Result<(Vec<Folder>, HashMap<String, Photo>, String), String> {
    use std::hash::{Hash, Hasher};
    use std::time::UNIX_EPOCH;
    let (root_id, relative) = split_portable_key(folder_key)?;
    let entries = fs::read_dir(root.join(relative)).map_err(|e| e.to_string())?;
    let mut children = Vec::new();
    let mut photos = HashMap::new();
    let mut states = Vec::new();
    for entry in entries {
        let entry = entry.map_err(|e| e.to_string())?;
        let name = entry.file_name().to_string_lossy().into_owned();
        let warble_sidecar = name.ends_with(".warble.json");
        if name.starts_with('.') && !warble_sidecar {
            continue;
        }
        let kind = entry.file_type().map_err(|e| e.to_string())?;
        let path = entry.path();
        let photo = photo_from_path(&path, root, root_id);
        let sidecar = warble_sidecar
            || path
                .extension()
                .and_then(|extension| extension.to_str())
                .is_some_and(|extension| extension.eq_ignore_ascii_case("xmp"));
        if !kind.is_dir() && photo.is_none() && !sidecar {
            continue;
        }
        let metadata = fs::metadata(&path).map_err(|e| e.to_string())?;
        let modified = metadata
            .modified()
            .map_err(|e| e.to_string())?
            .duration_since(UNIX_EPOCH)
            .map(|value| value.as_nanos())
            .unwrap_or(0);
        // Child contents are checked independently; they must not dirty the parent.
        states.push((
            name.clone(),
            kind.is_dir(),
            if kind.is_dir() { 0 } else { modified },
            if kind.is_dir() { 0 } else { metadata.len() },
        ));
        if kind.is_dir() {
            let id = format!("{folder_key}/{name}");
            children.push(Folder {
                path: id.clone(),
                id,
                name,
                children: Vec::new(),
                hidden: false,
                direct_hidden: false,
                available: true,
                scanning: false,
            });
        } else if let Some(photo) = photo {
            if metadata.is_file() {
                photos.insert(photo.path.clone(), photo);
            }
        }
    }
    children.sort_by(|a, b| a.name.cmp(&b.name));
    states.sort();
    let mut hash = std::collections::hash_map::DefaultHasher::new();
    states.hash(&mut hash);
    Ok((children, photos, format!("{:x}", hash.finish())))
}

pub fn scan_root_tree(root_id: &str, name: &str, root: &Path) -> Result<Folder, String> {
    let mut folder = scan_directory_tree(root, root, root_id)?;
    folder.name = name.to_string();
    Ok(folder)
}

pub fn scan_subtree_tree(folder_key: &str, root: &Path) -> Result<Folder, String> {
    let (root_id, relative) = split_portable_key(folder_key)?;
    let physical_folder = root.join(relative);
    scan_directory_tree(&physical_folder, root, root_id)
}

pub fn scan_folder_images(
    folder_key: &str,
    root: &Path,
    recursive: bool,
) -> Result<HashMap<String, Photo>, String> {
    let (root_id, relative) = split_portable_key(folder_key)?;
    let physical_folder = root.join(relative);
    let mut photos = HashMap::new();
    scan_image_files(&physical_folder, root, root_id, recursive, &mut photos)?;
    Ok(photos)
}

#[cfg(target_os = "ios")]
pub fn scan_coordinated_tree(
    folder_key: &str,
    name: &str,
    entries: &[tauri_plugin_folder_access::FolderEntry],
) -> Result<Folder, String> {
    let (_root_id, relative) = split_portable_key(folder_key)?;
    let mut folder = Folder {
        id: folder_key.to_string(),
        path: folder_key.to_string(),
        name: name.to_string(),
        children: Vec::new(),
        available: true,
        scanning: false,
    };
    for entry in entries.iter().filter(|entry| entry.is_directory) {
        let path = Path::new(&entry.relative_path);
        if !safe_relative_path(path) {
            continue;
        }
        let Ok(descendant) = path.strip_prefix(&relative) else {
            continue;
        };
        if descendant.as_os_str().is_empty() {
            continue;
        }
        let mut parent = &mut folder;
        for component in descendant.components() {
            let component = component.as_os_str().to_string_lossy();
            let child_id = format!("{}/{}", parent.id, component);
            let index = match parent
                .children
                .iter()
                .position(|child| child.id == child_id)
            {
                Some(index) => index,
                None => {
                    parent.children.push(Folder {
                        id: child_id.clone(),
                        path: child_id,
                        name: component.into_owned(),
                        children: Vec::new(),
                        available: true,
                        scanning: false,
                    });
                    parent.children.len() - 1
                }
            };
            parent = &mut parent.children[index];
        }
    }
    sort_folder_children(&mut folder);
    Ok(folder)
}

#[cfg(target_os = "ios")]
fn sort_folder_children(folder: &mut Folder) {
    folder.children.sort_by(|a, b| a.name.cmp(&b.name));
    for child in &mut folder.children {
        sort_folder_children(child);
    }
}

#[cfg(target_os = "ios")]
fn safe_relative_path(path: &Path) -> bool {
    path.components()
        .all(|component| matches!(component, std::path::Component::Normal(_)))
}

#[cfg(target_os = "ios")]
pub fn scan_coordinated_images(
    folder_key: &str,
    root: &Path,
    entries: &[tauri_plugin_folder_access::FolderEntry],
) -> Result<HashMap<String, Photo>, String> {
    let (root_id, relative) = split_portable_key(folder_key)?;
    let mut photos = HashMap::new();
    for entry in entries.iter().filter(|entry| entry.is_file) {
        let path = Path::new(&entry.relative_path);
        if !safe_relative_path(path) || !path.starts_with(&relative) {
            continue;
        }
        if let Some(photo) = photo_from_path(&root.join(path), root, root_id) {
            photos.insert(photo.path.clone(), photo);
        }
    }
    Ok(photos)
}

fn scan_image_files(
    folder: &Path,
    root: &Path,
    root_id: &str,
    recursive: bool,
    photos: &mut HashMap<String, Photo>,
) -> Result<(), String> {
    let entries = read_directory_with_retry(folder)?;
    for entry in entries {
        let entry_path = entry.path();
        let is_hidden = entry
            .file_name()
            .to_str()
            .map(|name| name.starts_with('.'))
            .unwrap_or(false);
        if is_hidden {
            continue;
        }
        if recursive {
            let file_type = retry_io(
                || entry.file_type(),
                || format!("could not read file type for {}", entry_path.display()),
            )?;
            if file_type.is_dir() {
                scan_image_files(&entry_path, root, root_id, true, photos)?;
                continue;
            }
        }
        if photo_from_path(&entry_path, root, root_id).is_none() {
            continue;
        }
        let metadata = retry_io(
            || fs::metadata(&entry_path),
            || format!("could not read metadata for {}", entry_path.display()),
        )?;
        if metadata.is_file() {
            if let Some(photo) = photo_from_path(&entry_path, root, root_id) {
                photos.insert(photo.path.clone(), photo);
            }
        }
    }
    Ok(())
}

fn remove_photos_under_root(photos: &mut HashMap<String, Photo>, root_id: &str) {
    let prefix = format!("{root_id}/");
    photos.retain(|path, _| path != root_id && !path.starts_with(&prefix));
}

fn remove_keys_under(keys: &mut HashSet<String>, folder_key: &str) {
    let prefix = format!("{}/", folder_key.trim_end_matches('/'));
    keys.retain(|key| key != folder_key && !key.starts_with(&prefix));
}

fn replace_folder(folders: &mut [Folder], id: &str, replacement: &mut Option<Folder>) -> bool {
    for folder in folders {
        if folder.id == id {
            *folder = replacement
                .take()
                .expect("replacement is consumed only once");
            return true;
        }
        if replace_folder(&mut folder.children, id, replacement) {
            return true;
        }
    }
    false
}

fn set_folder_scanning(folders: &mut [Folder], id: &str, scanning: bool) -> bool {
    for folder in folders {
        if folder.id == id {
            folder.scanning = scanning;
            return true;
        }
        if set_folder_scanning(&mut folder.children, id, scanning) {
            return true;
        }
    }
    false
}

fn collect_folder_ids(folder: &Folder) -> std::collections::HashSet<String> {
    let mut ids = std::collections::HashSet::new();
    collect_folder_ids_into(folder, &mut ids);
    ids
}

fn collect_folder_ids_into(folder: &Folder, ids: &mut std::collections::HashSet<String>) {
    ids.insert(folder.id.clone());
    for child in &folder.children {
        collect_folder_ids_into(child, ids);
    }
}

fn collect_keys_from_match(folders: &[Folder], id: &str, keys: &mut Vec<String>) -> bool {
    for folder in folders {
        if folder.id == id {
            collect_folder_keys(folder, keys);
            return true;
        }
        if collect_keys_from_match(&folder.children, id, keys) {
            return true;
        }
    }
    false
}

fn collect_folder_keys(folder: &Folder, keys: &mut Vec<String>) {
    keys.push(folder.id.clone());
    for child in &folder.children {
        collect_folder_keys(child, keys);
    }
}

/// Pick the primary file from a sidecar/variant group (preferring base
/// variant + viewable formats) and collect every member into the
/// returned `Photo`.
fn merge_sidecar_group(members: Vec<&Photo>) -> Photo {
    let mut files: Vec<PhotoFile> = members
        .iter()
        .map(|p| {
            let path = p.path.clone();
            let ext = lowercase_extension(&path);
            let stem = Path::new(&path)
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("");
            let (_base, variant) = parse_variant(stem);
            PhotoFile {
                path,
                extension: ext,
                variant,
            }
        })
        .collect();

    // Sort: base variant first; within a variant viewable formats first.
    files.sort_by(|a, b| {
        let av = if a.variant == "base" { 0 } else { 1 };
        let bv = if b.variant == "base" { 0 } else { 1 };
        av.cmp(&bv)
            .then_with(|| viewable_rank(&a.extension).cmp(&viewable_rank(&b.extension)))
            .then_with(|| a.variant.cmp(&b.variant))
            .then_with(|| a.extension.cmp(&b.extension))
    });

    let primary_path = files[0].path.clone();
    let primary_filename = Path::new(&primary_path)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or_default()
        .to_string();

    let mut extensions: Vec<String> = files
        .iter()
        .map(|f| f.extension.clone())
        .filter(|e| !e.is_empty())
        .collect();
    // Keep first-seen order (already viewable-first), drop duplicates.
    let mut seen = std::collections::HashSet::new();
    extensions.retain(|e| seen.insert(e.clone()));

    Photo {
        path: primary_path,
        filename: primary_filename,
        hidden: false,
        direct_hidden: false,
        extensions,
        files,
    }
}

fn lowercase_extension(path: &str) -> String {
    Path::new(path)
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default()
}

fn scan_directory_tree(path: &Path, root: &Path, root_id: &str) -> Result<Folder, String> {
    // iOS file providers (including SMB shares exposed through Files) may
    // briefly return EIO/ESTALE-like failures while they materialise a remote
    // directory. Reading and collecting the whole directory in one retryable
    // operation prevents a transient iterator error from producing a
    // permanently incomplete tree.
    let entries = read_directory_with_retry(path)?;
    let mut children = Vec::new();

    for entry in entries {
        let entry_path = entry.path();
        // Skip dotfiles / hidden directories (e.g. `.DS_Store`, `.thumbs`).
        let is_hidden = entry
            .file_name()
            .to_str()
            .map(|n| n.starts_with('.'))
            .unwrap_or(false);
        if is_hidden {
            continue;
        }
        // `file_type` avoids fetching full metadata for every image while the
        // app only needs the directory structure.
        let file_type = retry_io(
            || entry.file_type(),
            || format!("could not read file type for {}", entry_path.display()),
        )?;
        if file_type.is_dir() {
            let child = scan_directory_tree(&entry_path, root, root_id)
                .map_err(|error| format!("could not scan {}: {error}", entry_path.display()))?;
            children.push(child);
        }
    }

    children.sort_by(|a, b| a.name.cmp(&b.name));

    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or_else(|| path.to_str().unwrap_or_default())
        .to_string();
    let relative = path.strip_prefix(root).map_err(|e| e.to_string())?;
    let id = make_portable_key(root_id, relative)?;

    Ok(Folder {
        path: id.clone(),
        id,
        name,
        children,
        hidden: false,
        direct_hidden: false,
        available: true,
        scanning: false,
    })
}

const IO_RETRY_DELAYS: [Duration; 4] = [
    Duration::from_millis(100),
    Duration::from_millis(250),
    Duration::from_millis(500),
    Duration::from_millis(1_000),
];

/// Retry filesystem operations that can fail transiently while an iOS file
/// provider fetches SMB directory metadata. The first attempt is immediate;
/// delays are only paid after a failure.
fn retry_io<T>(
    mut operation: impl FnMut() -> io::Result<T>,
    context: impl Fn() -> String,
) -> Result<T, String> {
    let mut last_error = None;
    for attempt in 0..=IO_RETRY_DELAYS.len() {
        match operation() {
            Ok(value) => return Ok(value),
            Err(error) => last_error = Some(error),
        }
        if let Some(delay) = IO_RETRY_DELAYS.get(attempt) {
            std::thread::sleep(*delay);
        }
    }
    let error = last_error.expect("retry loop always performs at least one operation");
    Err(format!("{}: {error}", context()))
}

fn read_directory_with_retry(path: &Path) -> Result<Vec<fs::DirEntry>, String> {
    retry_io(
        || fs::read_dir(path)?.collect::<io::Result<Vec<_>>>(),
        || format!("could not read directory {}", path.display()),
    )
}

fn photo_from_path(entry_path: &Path, root: &Path, root_id: &str) -> Option<Photo> {
    let ext = entry_path
        .extension()
        .and_then(|e| e.to_str())?
        .to_ascii_lowercase();
    if !is_photo_extension(&ext) {
        return None;
    }
    let filename = entry_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or_default()
        .to_string();
    let relative = entry_path.strip_prefix(root).ok()?;
    let path = make_portable_key(root_id, relative).ok()?;
    Some(Photo {
        path,
        filename,
        hidden: false,
        direct_hidden: false,
        extensions: vec![ext],
        files: Vec::new(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn is_fully_loaded_only_when_every_folder_is_reachable_and_scanned() {
        let mut catalog = LibraryCatalog::default();
        assert!(!catalog.fully_loaded());
        catalog.add_pending_root("a", "A");
        assert!(!catalog.fully_loaded());
        catalog.set_folder_scanning("a", false);
        assert!(catalog.fully_loaded());
        catalog.add_unavailable_root("b", "B");
        assert!(!catalog.fully_loaded());
    }

    #[test]
    fn checks_only_changed_directories_and_preserves_disconnected_roots() {
        let root_id = uuid::Uuid::new_v4().to_string();
        let root = std::env::temp_dir().join(format!("warble-incremental-{root_id}"));
        for folder in ["First", "Second", "Empty"] {
            fs::create_dir_all(root.join(folder)).unwrap();
        }
        fs::write(root.join("First/photo.jpg"), b"first").unwrap();
        fs::write(root.join("Second/photo.jpg"), b"second").unwrap();
        let mut catalog = LibraryCatalog::default();
        catalog.add_pending_root(&root_id, "Photos");
        let prepare = |_: &str| Ok(());
        assert_eq!(
            catalog.check_root(&root_id, &root, &prepare).unwrap().len(),
            4
        );
        assert!(catalog.folder_images_indexed(&root_id, true));
        assert!(catalog
            .check_root(&root_id, &root, &prepare)
            .unwrap()
            .is_empty());
        fs::write(root.join("First/photo.jpg"), b"changed image").unwrap();
        let changed = catalog.check_root(&root_id, &root, &prepare).unwrap();
        assert_eq!(changed.len(), 1);
        assert_eq!(changed[0].0, format!("{root_id}/First"));
        fs::write(
            root.join("Second/.photo.jpg.warble.json"),
            b"changed sidecar",
        )
        .unwrap();
        let changed = catalog.check_root(&root_id, &root, &prepare).unwrap();
        assert_eq!(changed.len(), 1);
        assert_eq!(changed[0].0, format!("{root_id}/Second"));
        let disconnected = root.with_extension("disconnected");
        fs::rename(&root, &disconnected).unwrap();
        assert!(catalog
            .check_root(&root_id, &root, &prepare)
            .unwrap()
            .is_empty());
        assert!(!catalog.roots[0].available);
        assert_eq!(catalog.roots[0].children.len(), 3);
        assert_eq!(catalog.all_photos().len(), 2);
        assert_eq!(catalog.folder_photo_counts()[&root_id], 2);
        fs::rename(&disconnected, &root).unwrap();
        assert!(catalog
            .check_root(&root_id, &root, &prepare)
            .unwrap()
            .is_empty());
        assert!(catalog.roots[0].available);
        fs::remove_dir_all(root.join("First")).unwrap();
        let changed = catalog.check_root(&root_id, &root, &prepare).unwrap();
        assert!(changed.iter().any(
            |(key, photos, recursive)| key == &format!("{root_id}/First")
                && photos.is_empty()
                && *recursive
        ));
        assert_eq!(catalog.roots[0].children.len(), 2);
        assert_eq!(catalog.all_photos().len(), 1);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn unreadable_child_keeps_its_cached_tree_and_photos() {
        let root_id = uuid::Uuid::new_v4().to_string();
        let root = std::env::temp_dir().join(format!("warble-unavailable-{root_id}"));
        fs::create_dir_all(root.join("Remote/Nested")).unwrap();
        fs::write(root.join("Remote/Nested/photo.jpg"), []).unwrap();
        let mut catalog = LibraryCatalog::default();
        catalog.add_pending_root(&root_id, "Photos");
        catalog.check_root(&root_id, &root, &|_| Ok(())).unwrap();
        let changed = catalog
            .check_root(&root_id, &root, &|key| {
                if key.ends_with("/Remote") {
                    Err("provider unavailable".to_string())
                } else {
                    Ok(())
                }
            })
            .unwrap();
        assert!(changed.is_empty());
        assert!(!catalog.roots[0].children[0].available);
        assert_eq!(catalog.roots[0].children[0].children.len(), 1);
        assert_eq!(catalog.all_photos().len(), 1);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn groups_live_photo_motion_with_its_still() {
        let root_id = uuid::Uuid::new_v4().to_string();
        let root = std::env::temp_dir().join(format!("warble-live-photo-{root_id}"));
        fs::create_dir_all(&root).unwrap();
        let still = if cfg!(any(target_os = "ios", target_os = "macos")) {
            "IMG_0001.HEIC"
        } else {
            "IMG_0001.jpg"
        };
        for name in [still, "IMG_0001.MOV", "clip.mp4"] {
            fs::write(root.join(name), []).unwrap();
        }

        let photos = scan_folder_images(&root_id, &root, false).unwrap();
        let mut catalog = LibraryCatalog::default();
        catalog.merge_folder_images(&root_id, photos, false);
        let grouped = catalog.photos_in_folder_filtered(Path::new(&root_id), false);
        assert_eq!(grouped.len(), 2);
        let live = grouped
            .iter()
            .find(|photo| photo.filename == still)
            .unwrap();
        assert_eq!(live.files.len(), 2);
        assert!(live.files.iter().any(|file| file.extension == "mov"));
        assert!(grouped.iter().any(|photo| photo.filename == "clip.mp4"));

        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn discovers_movies_on_import_and_folder_sync() {
        let root_id = uuid::Uuid::new_v4().to_string();
        let root = std::env::temp_dir().join(format!("warble-video-scan-{root_id}"));
        let nested = root.join("nested");
        fs::create_dir_all(&nested).unwrap();
        fs::write(root.join("first.MOV"), []).unwrap();

        let mut catalog = LibraryCatalog::default();
        catalog.merge_root_tree(scan_root_tree(&root_id, "Media", &root).unwrap());
        catalog.merge_folder_images(
            &root_id,
            scan_folder_images(&root_id, &root, true).unwrap(),
            true,
        );
        assert!(catalog
            .all_photos()
            .iter()
            .any(|photo| photo.filename == "first.MOV"));

        fs::write(nested.join("later.mp4"), []).unwrap();
        catalog.merge_folder_images(
            &root_id,
            scan_folder_images(&root_id, &root, true).unwrap(),
            true,
        );
        let photos = catalog.all_photos();
        assert_eq!(photos.len(), 2);
        assert!(photos.iter().any(|photo| photo.filename == "later.mp4"));

        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn refreshes_only_the_requested_folder_subtree() {
        let root_id = uuid::Uuid::new_v4().to_string();
        let root = std::env::temp_dir().join(format!("warble-refresh-{root_id}"));
        let first = root.join("First");
        let second = root.join("Second");
        fs::create_dir_all(&first).unwrap();
        fs::create_dir_all(&second).unwrap();
        fs::write(first.join("old.jpg"), []).unwrap();
        fs::write(second.join("untouched.jpg"), []).unwrap();

        let scanned = scan_root_tree(&root_id, "Photos", &root).unwrap();
        let mut catalog = LibraryCatalog::default();
        catalog.merge_root_tree(scanned);
        for key in [format!("{root_id}/First"), format!("{root_id}/Second")] {
            let photos = scan_folder_images(&key, &root, false).unwrap();
            catalog.merge_folder_images(&key, photos, false);
        }

        fs::remove_file(first.join("old.jpg")).unwrap();
        fs::write(first.join("new.jpg"), []).unwrap();
        let folder_key = format!("{root_id}/First");
        let photos = scan_folder_images(&folder_key, &root, false).unwrap();
        catalog.merge_folder_images(&folder_key, photos, false);

        assert!(!catalog
            .photos
            .contains_key(&format!("{root_id}/First/old.jpg")));
        assert!(catalog
            .photos
            .contains_key(&format!("{root_id}/First/new.jpg")));
        assert!(catalog
            .photos
            .contains_key(&format!("{root_id}/Second/untouched.jpg")));

        fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn does_not_silently_accept_a_partial_directory_scan() {
        use std::os::unix::fs::symlink;

        let root_id = uuid::Uuid::new_v4().to_string();
        let root = std::env::temp_dir().join(format!("warble-partial-scan-{root_id}"));
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("visible.jpg"), []).unwrap();
        symlink(
            root.join("missing.jpg"),
            root.join("remote-placeholder.jpg"),
        )
        .unwrap();

        let error = match scan_folder_images(&root_id, &root, false) {
            Ok(_) => panic!("broken image entry should fail its folder scan"),
            Err(error) => error,
        };
        assert!(error.contains("remote-placeholder.jpg"));

        fs::remove_dir_all(root).unwrap();
    }
}
