//! Offline photo analysis: object detection (YOLO) and scene tags plus image
//! embeddings (CLIP), run through ONNX Runtime.
//!
//! Models and the runtime library are downloaded once into the app's local
//! data directory (see [`assets`]); inference itself never touches the
//! network. Sessions are created lazily on first use and kept until analysis
//! is disabled.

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
mod faces;
#[cfg(desktop)]
mod preprocess;
#[cfg(desktop)]
mod scenes;

#[cfg(desktop)]
pub use engine::{add_faces, analyze_image, ensure_loaded, init, is_enabled, prepare, set_enabled, status};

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
    use super::types::PhotoAnalysis;
    use super::AnalysisStatus;
    use crate::tasks::CancelToken;

    pub fn init<R: tauri::Runtime>(_app: &tauri::App<R>) {}

    pub fn status() -> AnalysisStatus {
        AnalysisStatus { supported: false, ready: false, download_bytes: 0 }
    }

    pub fn prepare(_cancel: &CancelToken, _progress: &dyn Fn(u64, u64)) -> Result<(), String> {
        Err("photo analysis is not available on this device".into())
    }

    pub type FullResolution<'a> = &'a mut dyn FnMut() -> Result<Option<image::RgbImage>, String>;

    pub fn analyze_image(_rgb: &image::RgbImage, _full: FullResolution) -> Result<PhotoAnalysis, String> {
        Err("photo analysis is not available on this device".into())
    }

    pub fn add_faces(_analysis: &mut PhotoAnalysis, _rgb: &image::RgbImage, _full: FullResolution) -> Result<(), String> {
        Err("photo analysis is not available on this device".into())
    }

    pub fn ensure_loaded() -> Result<(), String> {
        Err("photo analysis is not available on this device".into())
    }

    pub fn set_enabled(_enabled: bool) {}

    pub fn is_enabled() -> bool {
        false
    }
}
#[cfg(not(desktop))]
pub use unsupported::{add_faces, analyze_image, ensure_loaded, init, is_enabled, prepare, set_enabled, status};
