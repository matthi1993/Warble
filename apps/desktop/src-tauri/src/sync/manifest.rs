use std::path::Path;

use super::store::SyncStore;
use super::types::ManifestItem;

/// Decides which items the phone still has to send. The destination folder
/// is the source of truth: a recorded item whose file was deleted is sent
/// again, and an unrecorded item whose file already exists with the same
/// size (for example copied by hand) is adopted instead of duplicated.
pub fn missing_items(
    store: &SyncStore,
    device_id: &str,
    destination: Option<&Path>,
    items: &[ManifestItem],
) -> Result<Vec<String>, String> {
    let ids = items.iter().map(|item| item.source_id.clone()).collect::<Vec<_>>();
    let recorded = store.synced_paths(device_id, &ids)?;
    let mut missing = Vec::new();
    for item in items {
        if let Some(path) = recorded.get(&item.source_id) {
            match destination {
                Some(root) if !root.join(path).is_file() => store.forget_synced(device_id, &item.source_id)?,
                _ => continue,
            }
        }
        if let (Some(root), Some(path), Some(size)) = (destination, item.relative_path.as_deref(), item.size) {
            if let Some(relative) = safe_relative(path) {
                let existing = root.join(&relative);
                if std::fs::metadata(&existing).map(|meta| meta.is_file() && meta.len() as i64 == size).unwrap_or(false) {
                    store.mark_synced(device_id, &item.source_id, &relative.to_string_lossy(), size)?;
                    continue;
                }
            }
        }
        missing.push(item.source_id.clone());
    }
    Ok(missing)
}

fn safe_relative(value: &str) -> Option<std::path::PathBuf> {
    let path = Path::new(value);
    path.components()
        .all(|component| matches!(component, std::path::Component::Normal(_)))
        .then(|| path.to_path_buf())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item(id: &str, path: &str, size: i64) -> ManifestItem {
        ManifestItem { source_id: id.into(), relative_path: Some(path.into()), size: Some(size) }
    }

    #[test]
    fn uses_the_destination_folder_as_source_of_truth() {
        let root = std::env::temp_dir().join(format!("warble-manifest-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(root.join("Camera Roll")).unwrap();
        let store = SyncStore::open(&root.join("sync.sqlite")).unwrap();
        let pairing = store.create_pairing("s").unwrap();
        store.pair(&pairing, "s", "phone", "Phone").unwrap();
        store.approve("phone", root.to_str().unwrap()).unwrap();

        std::fs::write(root.join("Camera Roll/copied.jpg"), [1, 2, 3]).unwrap();
        std::fs::write(root.join("Camera Roll/kept.jpg"), [1]).unwrap();
        store.mark_synced("phone", "kept", "Camera Roll/kept.jpg", 1).unwrap();
        store.mark_synced("phone", "deleted", "Camera Roll/deleted.jpg", 1).unwrap();

        let missing = missing_items(&store, "phone", Some(&root), &[
            item("copied", "Camera Roll/copied.jpg", 3),
            item("kept", "Camera Roll/kept.jpg", 1),
            item("deleted", "Camera Roll/deleted.jpg", 1),
            item("new", "Camera Roll/new.jpg", 5),
            item("other-size", "Camera Roll/copied.jpg", 4),
            item("escape", "../outside.jpg", 1),
        ]).unwrap();
        assert_eq!(missing, ["deleted", "new", "other-size", "escape"]);
        assert!(store.missing("phone", &["copied".into()]).unwrap().is_empty(), "existing file is adopted");
        assert_eq!(store.missing("phone", &["deleted".into()]).unwrap(), ["deleted"]);
    }
}
