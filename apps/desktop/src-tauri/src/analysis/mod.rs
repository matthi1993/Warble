//! Offline photo analysis: object detection (YOLO), scene tags plus image
//! embeddings (CLIP) and faces (YuNet, SFace), each stage switchable on its
//! own, run through ONNX Runtime. Cheap image metrics (sharpness, exposure,
//! colour, similarity hashes) need no model and run with every analysis.
//!
//! Models and the runtime library are downloaded once into the app's local
//! data directory (see [`assets`]); inference itself never touches the
//! network. Sessions are created lazily on first use and kept until analysis
//! is disabled.

mod image_metrics;
pub mod timing;
pub mod types;

#[cfg(desktop)]
mod assets;
#[cfg(desktop)]
mod clip;
#[cfg(desktop)]
mod detector;
#[cfg(desktop)]
mod engine;
#[cfg(desktop)]
mod face_align;
#[cfg(desktop)]
mod faces;
#[cfg(desktop)]
mod label_cache;
#[cfg(desktop)]
mod metrics;
#[cfg(desktop)]
mod preprocess;
#[cfg(desktop)]
mod scenes;

#[cfg(desktop)]
pub use engine::{active_features, analyze, configure, ensure_loaded, init, is_enabled, prepare, status};

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnalysisStatus {
    /// False when no runtime is available for this platform.
    pub supported: bool,
    /// True when every model file is present on this device.
    pub ready: bool,
    /// Bytes still to download before analysis can run.
    pub download_bytes: u64,
}

#[cfg(not(desktop))]
mod unsupported {
    use super::timing::Timings;
    use super::types::{Features, PhotoAnalysis};
    use super::AnalysisStatus;
    use crate::tasks::CancelToken;

    pub fn init<R: tauri::Runtime>(_app: &tauri::App<R>) {}

    pub fn status() -> AnalysisStatus {
        AnalysisStatus { supported: false, ready: false, download_bytes: 0 }
    }

    pub fn prepare(_cancel: &CancelToken, _progress: &dyn Fn(u64, u64)) -> Result<(), String> {
        Err("photo analysis is not available on this device".into())
    }

    pub fn analyze(
        _existing: Option<PhotoAnalysis>,
        _rgb: &image::RgbImage,
        _wanted: Features,
        _timings: &mut Timings,
    ) -> Result<PhotoAnalysis, String> {
        Err("photo analysis is not available on this device".into())
    }

    pub fn active_features() -> Features {
        Features::NONE
    }

    pub fn ensure_loaded() -> Result<(), String> {
        Err("photo analysis is not available on this device".into())
    }

    pub fn configure(_enabled: bool, _features: Features) {}

    pub fn is_enabled() -> bool {
        false
    }
}
#[cfg(not(desktop))]
pub use unsupported::{active_features, analyze, configure, ensure_loaded, init, is_enabled, prepare, status};
