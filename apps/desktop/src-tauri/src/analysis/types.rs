//! Analysis results as persisted in the Warble sidecar and the SQLite index.

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use serde::{Deserialize, Serialize};

pub use super::image_metrics::ImageMetrics;

/// Bump when models, vocabularies or thresholds change so photos are analysed again.
pub const ANALYSIS_VERSION: u32 = 1;

/// Bump when the face models or thresholds change so faces are found again.
pub const FACES_VERSION: u32 = 2;

/// Model ids start with these, so results survive a switch to another size of the same model.
pub const OBJECT_MODEL_PREFIX: &str = "yolo";
pub const SCENE_MODEL_PREFIX: &str = "clip";
/// Recorded in `models` once the image metrics ran. Bump the suffix when their
/// algorithm changes so photos get them again.
pub const METRICS_MODEL_ID: &str = "metrics-v1";

pub const KIND_OBJECT: &str = "object";
pub const KIND_SCENE: &str = "scene";

/// Minimum detection score for an object to become a filterable tag.
pub const OBJECT_TAG_SCORE: f32 = 0.7;

/// The independent analysis stages; also used as a set of stages. `metrics`
/// needs no model and always runs along with the others.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Features {
    pub objects: bool,
    pub scenes: bool,
    pub faces: bool,
    pub metrics: bool,
}

impl Features {
    pub const ALL: Self = Self { objects: true, scenes: true, faces: true, metrics: true };
    pub const NONE: Self = Self { objects: false, scenes: false, faces: false, metrics: false };

    pub fn any(self) -> bool {
        self.objects || self.scenes || self.faces || self.metrics
    }

    /// Whether a stage that needs ONNX models is included.
    pub fn any_model(self) -> bool {
        self.objects || self.scenes || self.faces
    }

    /// The stages of `self` that are not in `done`.
    pub fn without(self, done: Self) -> Self {
        Self {
            objects: self.objects && !done.objects,
            scenes: self.scenes && !done.scenes,
            faces: self.faces && !done.faces,
            metrics: self.metrics && !done.metrics,
        }
    }

    pub fn names(self) -> Vec<&'static str> {
        [(self.objects, "objects"), (self.scenes, "scenes"), (self.faces, "faces"), (self.metrics, "metrics")]
            .into_iter()
            .filter_map(|(on, name)| on.then_some(name))
            .collect()
    }

    /// Stages recorded by a stored analysis: its model ids and face stage version.
    pub fn completed<'a>(models: impl IntoIterator<Item = &'a str>, faces_version: Option<u32>) -> Self {
        let mut done = Self { faces: faces_version == Some(FACES_VERSION), ..Self::NONE };
        for model in models {
            done.objects |= model.starts_with(OBJECT_MODEL_PREFIX);
            done.scenes |= model.starts_with(SCENE_MODEL_PREFIX);
            done.metrics |= model == METRICS_MODEL_ID;
        }
        done
    }
}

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
    /// Cheap pixel statistics; `None` until the metrics stage ran.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub metrics: Option<ImageMetrics>,
    /// `None` until the face stage ran.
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
    /// Distance between the eyes in pixels of the analysed image.
    #[serde(default)]
    pub eye_distance: f32,
    /// Variance of the Laplacian of the aligned face; low means blurry.
    #[serde(default)]
    pub sharpness: f32,
    /// Nose offset from the eye midpoint in eye distances; 0 is frontal, ±1 a profile.
    #[serde(default)]
    pub yaw: f32,
}

impl DetectedFace {
    /// A face needs at least this many pixels between the eyes to be grouped into a person.
    pub const MIN_GROUP_EYE_DISTANCE: f32 = 40.0;
    pub const MIN_GROUP_SHARPNESS: f32 = 100.0;
    pub const MAX_GROUP_YAW: f32 = 0.45;

    pub fn new(bbox: [f32; 4], score: f32, embedding: &[f32]) -> Self {
        let bytes: Vec<u8> = embedding.iter().flat_map(|value| value.to_le_bytes()).collect();
        Self { bbox, score, embedding: BASE64.encode(bytes), eye_distance: 0.0, sharpness: 0.0, yaw: 0.0 }
    }

    pub fn with_quality(mut self, eye_distance: f32, sharpness: f32, yaw: f32) -> Self {
        self.eye_distance = eye_distance;
        self.sharpness = sharpness;
        self.yaw = yaw;
        self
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
            metrics: None,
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

    /// Stages this analysis already contains.
    pub fn completed(&self) -> Features {
        Features::completed(self.models.iter().map(String::as_str), self.faces.as_ref().map(|f| f.version))
    }

    /// The stages of `wanted` this analysis still lacks.
    pub fn missing(&self, wanted: Features) -> Features {
        wanted.without(self.completed())
    }

    pub fn tags(&self, path: String) -> PhotoTags {
        let mut tags = PhotoTags {
            missing_stages: Features::ALL.without(self.completed()).names(),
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
    /// Stages (`objects`, `scenes`, `faces`) this photo has not been through yet.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub missing_stages: Vec<&'static str>,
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
    fn stages_are_derived_from_stored_models_and_face_version() {
        let mut analysis = PhotoAnalysis { models: vec!["yolo26n@abc".into()], ..PhotoAnalysis::default() };
        assert_eq!(
            analysis.missing(Features::ALL),
            Features { objects: false, scenes: true, faces: true, metrics: true }
        );
        analysis.models.push("clip-vit-b32-q8@abc".into());
        analysis.faces = Some(FaceAnalysis::default());
        analysis.models.push(METRICS_MODEL_ID.into());
        assert!(!analysis.missing(Features::ALL).any());
        analysis.faces = Some(FaceAnalysis { version: FACES_VERSION - 1, ..FaceAnalysis::default() });
        assert_eq!(analysis.tags("a.jpg".into()).missing_stages, ["faces"]);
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
