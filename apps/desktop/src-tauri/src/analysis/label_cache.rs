//! Disk cache for the CLIP text embeddings of the scene labels, so the text
//! model (60 MB) is only loaded when the labels or the model change.

use std::fs;
use std::path::Path;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

/// Embeddings per group, per prompt.
pub type Embeddings = Vec<Vec<Vec<f32>>>;

#[derive(Serialize, Deserialize)]
struct Stored {
    key: String,
    embeddings: Embeddings,
}

/// Identifies the model and every prompt of every group.
pub fn key(model: &str, groups: &[Vec<&str>]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(model.as_bytes());
    for prompts in groups {
        hasher.update([0xff]);
        for prompt in prompts {
            hasher.update(prompt.as_bytes());
            hasher.update([0]);
        }
    }
    hasher.finalize().iter().map(|byte| format!("{byte:02x}")).collect()
}

/// The stored embeddings when they match `key` and the shape of `groups`.
pub fn read(path: &Path, key: &str, groups: &[Vec<&str>]) -> Option<Embeddings> {
    let stored: Stored = serde_json::from_slice(&fs::read(path).ok()?).ok()?;
    let shaped = stored.embeddings.len() == groups.len()
        && stored.embeddings.iter().zip(groups).all(|(found, prompts)| found.len() == prompts.len());
    (stored.key == key && shaped).then_some(stored.embeddings)
}

/// Best effort: a failed write only means the text model loads again next time.
pub fn write(path: &Path, key: &str, embeddings: &Embeddings) {
    let stored = Stored { key: key.to_string(), embeddings: embeddings.clone() };
    let Ok(json) = serde_json::to_vec(&stored) else { return };
    let part = path.with_extension("part");
    if fs::write(&part, json).is_ok() && fs::rename(&part, path).is_err() {
        let _ = fs::remove_file(&part);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn embeddings_are_reused_only_for_the_same_labels() {
        let dir = std::env::temp_dir().join(format!("warble-labels-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("labels.json");
        let groups = vec![vec!["a photo of a dog", "a photo"]];
        let key = key("clip@1", &groups);
        write(&path, &key, &vec![vec![vec![1.0, 0.0], vec![0.0, 1.0]]]);
        assert!(read(&path, &key, &groups).is_some());
        assert!(read(&path, &super::key("clip@2", &groups), &groups).is_none());
        assert!(read(&path, &key, &[vec!["a photo of a dog"]]).is_none());
        let _ = fs::remove_dir_all(dir);
    }
}
