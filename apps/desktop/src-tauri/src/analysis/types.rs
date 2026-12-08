//! Analysis results as persisted in the Warble sidecar and the SQLite index.

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use serde::{Deserialize, Serialize};

/// Bump when models, vocabularies or thresholds change so photos are analysed again.
pub const ANALYSIS_VERSION: u32 = 1;

/// Bump when the face models or thresholds change so faces are found again.
pub const FACES_VERSION: u32 = 1;

pub const KIND_OBJECT: &str = "object";
pub const KIND_SCENE: &str = "scene";

/// Minimum detection score for an object to become a filterable tag.
pub const OBJECT_TAG_SCORE: f32 = 0.5;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct PhotoAnalysis {
    pub version: u32,
    /// Model identifiers including their pinned revision.
    pub models: Vec<String>,
    pub analyzed_at: i64,
    pub objects: Vec<DetectedObject>,
    pub scenes: Vec<SceneTag>,
    /// L2-normalised CLIP image embedding: base64 of little-endian `f32`s.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub embedding: Option<String>,
    /// `None` until the face stage ran; it only runs on photos with a person.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub faces: Option<FaceAnalysis>,
}

/// Faces found in one photo, each with an embedding for grouping them into people.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct FaceAnalysis {
    pub version: u32,
    pub faces: Vec<DetectedFace>,
}

impl Default for FaceAnalysis {
    fn default() -> Self {
        Self { version: FACES_VERSION, faces: Vec::new() }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DetectedFace {
    /// `[x, y, width, height]` relative to the EXIF-oriented image.
    pub bbox: [f32; 4],
    pub score: f32,
    /// L2-normalised face embedding: base64 of little-endian `f32`s.
    pub embedding: String,
}

impl DetectedFace {
    pub fn new(bbox: [f32; 4], score: f32, embedding: &[f32]) -> Self {
        let bytes: Vec<u8> = embedding.iter().flat_map(|value| value.to_le_bytes()).collect();
        Self { bbox, score, embedding: BASE64.encode(bytes) }
    }

    pub fn embedding_bytes(&self) -> Option<Vec<u8>> {
        let bytes = BASE64.decode(&self.embedding).ok()?;
        (!bytes.is_empty() && bytes.len() % 4 == 0).then_some(bytes)
    }
}

impl Default for PhotoAnalysis {
    fn default() -> Self {
        Self {
            version: ANALYSIS_VERSION,
            models: Vec::new(),
            analyzed_at: 0,
            objects: Vec::new(),
            scenes: Vec::new(),
            embedding: None,
            faces: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DetectedObject {
    pub label: String,
    pub score: f32,
    /// `[x, y, width, height]` relative to the EXIF-oriented image.
    pub bbox: [f32; 4],
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SceneTag {
    pub label: String,
    pub score: f32,
}

impl PhotoAnalysis {
    pub fn is_current(&self) -> bool {
        self.version == ANALYSIS_VERSION
    }

    /// `(kind, tag, score)` rows for the SQLite tag index, one per distinct tag.
    pub fn tag_rows(&self) -> Vec<(&'static str, String, f32)> {
        let mut rows: Vec<(&'static str, String, f32)> = Vec::new();
        for object in self.objects.iter().filter(|o| o.score >= OBJECT_TAG_SCORE) {
            match rows.iter_mut().find(|(kind, tag, _)| *kind == KIND_OBJECT && *tag == object.label) {
                Some(row) => row.2 = row.2.max(object.score),
                None => rows.push((KIND_OBJECT, object.label.clone(), object.score)),
            }
        }
        for scene in &self.scenes {
            if !rows.iter().any(|(kind, tag, _)| *kind == KIND_SCENE && *tag == scene.label) {
                rows.push((KIND_SCENE, scene.label.clone(), scene.score));
            }
        }
        rows
    }

    /// Whether YOLO found a person, which is what lets the face stage run.
    pub fn has_person(&self) -> bool {
        self.objects.iter().any(|o| o.label == "person" && o.score >= OBJECT_TAG_SCORE)
    }

    /// A person is in the photo but the current face stage has not looked at it yet.
    pub fn needs_faces(&self) -> bool {
        self.has_person() && self.faces.as_ref().map(|f| f.version) != Some(FACES_VERSION)
    }

    pub fn tags(&self, path: String) -> PhotoTags {
        let mut tags = PhotoTags {
            faces_pending: self.needs_faces(),
            path,
            objects: Vec::new(),
            scenes: Vec::new(),
        };
        for (kind, tag, _) in self.tag_rows() {
            if kind == KIND_OBJECT {
                tags.objects.push(tag);
            } else {
                tags.scenes.push(tag);
            }
        }
        tags
    }

    pub fn set_embedding(&mut self, values: &[f32]) {
        let bytes: Vec<u8> = values.iter().flat_map(|value| value.to_le_bytes()).collect();
        self.embedding = Some(BASE64.encode(bytes));
    }

    pub fn embedding_bytes(&self) -> Option<Vec<u8>> {
        let bytes = BASE64.decode(self.embedding.as_deref()?).ok()?;
        (bytes.len() % 4 == 0).then_some(bytes)
    }
}

/// Filterable tags of one photo as sent to the frontend.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PhotoTags {
    pub path: String,
    pub objects: Vec<String>,
    pub scenes: Vec<String>,
    /// Photos with a person whose faces have not been looked at yet.
    pub faces_pending: bool,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn object(label: &str, score: f32) -> DetectedObject {
        DetectedObject { label: label.into(), score, bbox: [0.0; 4] }
    }

    #[test]
    fn tags_keep_confident_distinct_objects_and_all_scenes() {
        let analysis = PhotoAnalysis {
            objects: vec![object("person", 0.9), object("person", 0.6), object("dog", 0.4), object("cat", 0.7)],
            scenes: vec![SceneTag { label: "beach".into(), score: 0.6 }],
            ..PhotoAnalysis::default()
        };
        let tags = analysis.tags("a/b.jpg".into());
        assert_eq!(tags.objects, ["person", "cat"]);
        assert_eq!(tags.scenes, ["beach"]);
        assert_eq!(analysis.tag_rows()[0].2, 0.9);
    }

    #[test]
    fn embedding_round_trips_through_base64() {
        let mut analysis = PhotoAnalysis::default();
        analysis.set_embedding(&[1.0, -0.5]);
        let bytes = analysis.embedding_bytes().unwrap();
        assert_eq!(bytes.len(), 8);
        assert_eq!(f32::from_le_bytes(bytes[4..8].try_into().unwrap()), -0.5);
    }
}
