use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

use image::RgbImage;
use ort::environment::Environment;
use ort::session::builder::GraphOptimizationLevel;
use ort::session::Session;
use tauri::Manager;
use tokenizers::Tokenizer;

use super::assets::{self, Asset, RUNTIME};
use super::scenes::{self, GroupEmbeddings};
use super::types::{FaceAnalysis, PhotoAnalysis};
use super::{clip, detector, faces, AnalysisStatus};
use crate::tasks::CancelToken;

static MODELS_DIR: OnceLock<PathBuf> = OnceLock::new();
// ONNX Runtime allows one environment per process; a failed load is kept so
// it is reported instead of retried on every photo.
static ENVIRONMENT: OnceLock<Result<Environment, String>> = OnceLock::new();
static ENGINE: Mutex<Option<Engine>> = Mutex::new(None);
/// Mirrors the user setting so in-flight work cannot reload models after disabling.
static ENABLED: AtomicBool = AtomicBool::new(false);

struct Engine {
    detector: Session,
    clip_vision: Session,
    face_detector: Session,
    face_recognizer: Session,
    groups: Vec<GroupEmbeddings>,
}

pub fn init<R: tauri::Runtime>(app: &tauri::App<R>) {
    match app.path().app_local_data_dir() {
        Ok(dir) => {
            let _ = MODELS_DIR.set(dir.join("analysis-models"));
        }
        Err(error) => eprintln!("photo analysis unavailable: {error}"),
    }
}

fn models_dir() -> Result<&'static Path, String> {
    if RUNTIME.is_none() {
        return Err("photo analysis is not supported on this platform yet".into());
    }
    MODELS_DIR
        .get()
        .map(PathBuf::as_path)
        .ok_or_else(|| "photo analysis models directory is unavailable".into())
}

pub fn status() -> AnalysisStatus {
    let Ok(dir) = models_dir() else {
        return AnalysisStatus { supported: false, ready: false, download_bytes: 0 };
    };
    let missing = assets::missing_assets(dir);
    AnalysisStatus {
        supported: true,
        ready: missing.is_empty(),
        download_bytes: missing.iter().map(|asset| asset.size).sum(),
    }
}

/// Download whatever is missing. Safe to call when everything is present.
pub fn prepare(cancel: &CancelToken, progress: &dyn Fn(u64, u64)) -> Result<(), String> {
    assets::download_missing(models_dir()?, cancel, progress)
}

/// Follow the user setting. Disabling frees the model sessions (several
/// hundred MB) on a helper thread, since a running inference holds the lock.
pub fn set_enabled(enabled: bool) {
    ENABLED.store(enabled, Ordering::Release);
    if !enabled {
        std::thread::spawn(|| {
            if let Ok(mut engine) = ENGINE.lock() {
                *engine = None;
            }
        });
    }
}

pub fn is_enabled() -> bool {
    ENABLED.load(Ordering::Acquire)
}

/// Load the models now so a broken setup fails once instead of per photo.
pub fn ensure_loaded() -> Result<(), String> {
    if !is_enabled() {
        return Err("photo analysis is disabled".into());
    }
    let mut guard = ENGINE.lock().map_err(|e| e.to_string())?;
    if guard.is_none() {
        *guard = Some(load_engine()?);
    }
    Ok(())
}

/// Returns the oriented original, but only when it is larger than the preview.
pub type FullResolution<'a> = &'a mut dyn FnMut() -> Result<Option<RgbImage>, String>;

pub fn analyze_image(rgb: &RgbImage, full_resolution: FullResolution) -> Result<PhotoAnalysis, String> {
    ensure_loaded()?;
    let mut guard = ENGINE.lock().map_err(|e| e.to_string())?;
    // `None` when analysis was disabled since `ensure_loaded`.
    let engine = guard.as_mut().ok_or("photo analysis is disabled")?;
    let objects = detector::detect(&mut engine.detector, rgb)?;
    let embedding = clip::image_embedding(&mut engine.clip_vision, rgb)?;
    let scenes = engine.groups.iter().flat_map(|group| group.classify(&embedding)).collect();
    let mut analysis = PhotoAnalysis {
        models: vec![assets::DETECTOR_MODEL_ID.into(), assets::CLIP_MODEL_ID.into()],
        analyzed_at: SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0),
        objects,
        scenes,
        ..PhotoAnalysis::default()
    };
    analysis.set_embedding(&embedding);
    if analysis.has_person() {
        analysis.faces = Some(find_faces(engine, rgb, full_resolution)?);
        analysis.models.extend([assets::FACE_DETECTOR_MODEL_ID.into(), assets::FACE_RECOGNIZER_MODEL_ID.into()]);
    }
    Ok(analysis)
}

/// Add the face stage to an analysis made before faces existed.
pub fn add_faces(analysis: &mut PhotoAnalysis, rgb: &RgbImage, full_resolution: FullResolution) -> Result<(), String> {
    ensure_loaded()?;
    let mut guard = ENGINE.lock().map_err(|e| e.to_string())?;
    let engine = guard.as_mut().ok_or("photo analysis is disabled")?;
    analysis.faces = Some(find_faces(engine, rgb, full_resolution)?);
    for model in [assets::FACE_DETECTOR_MODEL_ID, assets::FACE_RECOGNIZER_MODEL_ID] {
        if !analysis.models.iter().any(|m| m == model) {
            analysis.models.push(model.into());
        }
    }
    Ok(())
}

fn find_faces(engine: &mut Engine, rgb: &RgbImage, full_resolution: FullResolution) -> Result<FaceAnalysis, String> {
    faces::analyze(&mut engine.face_detector, &mut engine.face_recognizer, rgb, full_resolution)
}

fn load_engine() -> Result<Engine, String> {
    let dir = models_dir()?;
    if !assets::missing_assets(dir).is_empty() {
        return Err("photo analysis models are not downloaded".into());
    }
    let environment = environment(dir)?;
    let mut clip_text = session(environment, dir, &assets::CLIP_TEXT)?;
    let tokenizer = Tokenizer::from_file(assets::path_of(dir, &assets::CLIP_TOKENIZER))
        .map_err(|e| format!("failed to load CLIP tokenizer: {e}"))?;
    // Label embeddings only need the text encoder once; it is dropped afterwards.
    let mut groups = Vec::with_capacity(scenes::GROUPS.len());
    for group in scenes::GROUPS {
        let embeddings = clip::text_embeddings(&mut clip_text, &tokenizer, &scenes::prompts(group))?;
        groups.push(GroupEmbeddings::new(group, &embeddings));
    }
    Ok(Engine {
        detector: session(environment, dir, &assets::DETECTOR)?,
        clip_vision: session(environment, dir, &assets::CLIP_VISION)?,
        face_detector: session(environment, dir, &assets::FACE_DETECTOR)?,
        face_recognizer: session(environment, dir, &assets::FACE_RECOGNIZER)?,
        groups,
    })
}

fn environment(dir: &Path) -> Result<&'static Environment, String> {
    ENVIRONMENT
        .get_or_init(|| {
            let runtime = RUNTIME.as_ref().ok_or("no ONNX Runtime for this platform")?;
            ort::init_from(assets::path_of(dir, runtime))
                .map_err(|e| format!("failed to load ONNX Runtime: {e}"))?
                .with_name("warble-analysis")
                .build()
                .map_err(|e| format!("failed to start ONNX Runtime: {e}"))
        })
        .as_ref()
        .map_err(Clone::clone)
}

fn session(environment: &Environment, dir: &Path, asset: &Asset) -> Result<Session, String> {
    // Analysis runs in the background next to browsing; leave cores free.
    let threads = std::thread::available_parallelism()
        .map(|n| (n.get() / 2).clamp(1, 4))
        .unwrap_or(2);
    Session::builder(environment)
        .map_err(|e| e.to_string())?
        .with_optimization_level(GraphOptimizationLevel::Level3)
        .map_err(|e| e.to_string())?
        .with_intra_threads(threads)
        .map_err(|e| e.to_string())?
        .commit_from_file(assets::path_of(dir, asset))
        .map_err(|e| format!("failed to load {}: {e}", asset.file))
}
