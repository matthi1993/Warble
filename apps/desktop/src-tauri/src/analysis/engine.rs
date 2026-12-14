use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU8, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

use image::RgbImage;
use ort::environment::Environment;
use ort::session::builder::GraphOptimizationLevel;
use ort::session::Session;
use tauri::Manager;
use tokenizers::Tokenizer;

use super::assets::{self, Asset, RUNTIME};
use super::faces::{self, FaceStage};
use super::scenes::{self, GroupEmbeddings};
use super::timing::Timings;
use super::types::{
    Features, PhotoAnalysis, SceneTag, METRICS_MODEL_ID, OBJECT_MODEL_PREFIX, SCENE_MODEL_PREFIX,
};
use super::{clip, detector, label_cache, metrics, AnalysisStatus};
use crate::tasks::CancelToken;

static MODELS_DIR: OnceLock<PathBuf> = OnceLock::new();
// ONNX Runtime allows one environment per process; a failed load is kept so
// it is reported instead of retried on every photo.
static ENVIRONMENT: OnceLock<Result<Environment, String>> = OnceLock::new();
static ENGINE: Mutex<Engine> = Mutex::new(Engine { objects: None, scenes: None, faces: None });
/// Mirror the user settings so in-flight work cannot reload models after disabling.
static ENABLED: AtomicBool = AtomicBool::new(false);
/// Enabled stages as bits: objects 1, scenes 2, faces 4, metrics 8.
static FEATURES: AtomicU8 = AtomicU8::new(0);

/// Sessions of the enabled stages; a stage that is switched off is unloaded.
struct Engine {
    objects: Option<Session>,
    scenes: Option<SceneStage>,
    faces: Option<FaceStage>,
}

struct SceneStage {
    vision: Session,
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
    let missing = assets::missing_assets(dir, active_features());
    AnalysisStatus {
        supported: true,
        ready: missing.is_empty(),
        download_bytes: missing.iter().map(|asset| asset.size).sum(),
    }
}

/// Download whatever the enabled stages are missing. Safe to call when everything is present.
pub fn prepare(cancel: &CancelToken, progress: &dyn Fn(u64, u64)) -> Result<(), String> {
    assets::download_missing(models_dir()?, active_features(), cancel, progress)
}

/// The stages that run: none while analysis is disabled.
pub fn active_features() -> Features {
    if !ENABLED.load(Ordering::Acquire) {
        return Features::NONE;
    }
    let bits = FEATURES.load(Ordering::Acquire);
    Features { objects: bits & 1 != 0, scenes: bits & 2 != 0, faces: bits & 4 != 0, metrics: bits & 8 != 0 }
}

/// Follow the user settings. Stages that are switched off free their model
/// sessions (up to several hundred MB) on a helper thread, since a running
/// inference holds the lock.
pub fn configure(enabled: bool, features: Features) {
    let bits = u8::from(features.objects)
        | u8::from(features.scenes) << 1
        | u8::from(features.faces) << 2
        | u8::from(features.metrics) << 3;
    FEATURES.store(bits, Ordering::Release);
    ENABLED.store(enabled, Ordering::Release);
    std::thread::spawn(|| {
        if let Ok(mut engine) = ENGINE.lock() {
            let active = active_features();
            if !active.objects {
                engine.objects = None;
            }
            if !active.scenes {
                engine.scenes = None;
            }
            if !active.faces {
                engine.faces = None;
            }
        }
    });
}

pub fn is_enabled() -> bool {
    ENABLED.load(Ordering::Acquire)
}

/// Load the models now so a broken setup fails once instead of per photo.
pub fn ensure_loaded() -> Result<(), String> {
    if !is_enabled() {
        return Err("photo analysis is disabled".into());
    }
    let mut engine = ENGINE.lock().map_err(|e| e.to_string())?;
    load_missing(&mut engine, active_features())
}

/// Run the `wanted` stages on `rgb` and merge them into `existing`.
pub fn analyze(
    existing: Option<PhotoAnalysis>,
    rgb: &RgbImage,
    wanted: Features,
    timings: &mut Timings,
) -> Result<PhotoAnalysis, String> {
    let mut analysis = existing.unwrap_or_default();
    let active = active_features();
    // The metrics need no model, so they are measured before waiting for the
    // engine: another photo can use the models in the meantime.
    if wanted.metrics && active.metrics {
        analysis.metrics = Some(timings.measure("metrics", || metrics::compute(rgb))?);
        record_model(&mut analysis, METRICS_MODEL_ID, "metrics");
    }
    // Stages switched off since the caller looked are skipped, not an error.
    let wanted = Features {
        objects: wanted.objects && active.objects,
        scenes: wanted.scenes && active.scenes,
        faces: wanted.faces && active.faces,
        metrics: false,
    };
    if wanted.any() {
        let mut engine = ENGINE.lock().map_err(|e| e.to_string())?;
        load_missing(&mut engine, wanted)?;
        run_models(&mut engine, rgb, wanted, &mut analysis, timings)?;
    }
    analysis.analyzed_at = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0);
    Ok(analysis)
}

type Job<'scope, T> = Option<std::thread::ScopedJoinHandle<'scope, (Result<T, String>, Timings)>>;

fn collect<T>(job: Job<'_, T>, timings: &mut Timings) -> Result<Option<T>, String> {
    let Some(job) = job else { return Ok(None) };
    let (result, own) = job.join().map_err(|_| "photo analysis panicked".to_string())?;
    timings.extend(own);
    result.map(Some)
}

/// Run the model stages next to each other: they are independent, and each
/// session only uses its share of the cores.
fn run_models(
    engine: &mut Engine,
    rgb: &RgbImage,
    wanted: Features,
    analysis: &mut PhotoAnalysis,
    timings: &mut Timings,
) -> Result<(), String> {
    let Engine { objects, scenes, faces } = engine;
    let (found, scene, face_run) = std::thread::scope(|scope| {
        let object_job = objects.as_mut().filter(|_| wanted.objects).map(|session| {
            scope.spawn(move || {
                let mut own = Timings::default();
                (own.measure("yolo", || detector::detect(session, rgb)), own)
            })
        });
        let scene_job = scenes.as_mut().filter(|_| wanted.scenes).map(|stage| {
            scope.spawn(move || {
                let mut own = Timings::default();
                let result = own.measure("clip", || -> Result<_, String> {
                    let embedding = clip::image_embedding(&mut stage.vision, rgb)?;
                    let tags: Vec<SceneTag> = stage.groups.iter().flat_map(|g| g.classify(&embedding)).collect();
                    Ok((embedding, tags))
                });
                (result, own)
            })
        });
        let face_job = faces.as_mut().filter(|_| wanted.faces).map(|stage| {
            scope.spawn(move || {
                let mut own = Timings::default();
                let result = faces::analyze(stage, rgb, &mut own);
                (result, own)
            })
        });
        (collect(object_job, timings), collect(scene_job, timings), collect(face_job, timings))
    });

    if let Some(objects) = found? {
        analysis.objects = objects;
        record_model(analysis, assets::DETECTOR_MODEL_ID, OBJECT_MODEL_PREFIX);
    }
    if let Some((embedding, tags)) = scene? {
        analysis.scenes = tags;
        analysis.set_embedding(&embedding);
        record_model(analysis, assets::CLIP_MODEL_ID, SCENE_MODEL_PREFIX);
    }
    if let Some(result) = face_run? {
        analysis.faces = Some(result);
        record_model(analysis, assets::FACE_DETECTOR_MODEL_ID, "yunet");
        record_model(analysis, assets::FACE_RECOGNIZER_MODEL_ID, "sface");
    }
    Ok(())
}

/// Record `model`, replacing an earlier model of the same family.
fn record_model(analysis: &mut PhotoAnalysis, model: &str, family: &str) {
    analysis.models.retain(|m| !m.starts_with(family));
    analysis.models.push(model.into());
}

fn load_missing(engine: &mut Engine, wanted: Features) -> Result<(), String> {
    if !wanted.any_model() {
        return Ok(());
    }
    let dir = models_dir()?;
    if !assets::missing_assets(dir, wanted).is_empty() {
        return Err("photo analysis models are not downloaded".into());
    }
    let environment = environment(dir)?;
    // The stages run side by side, and ONNX Runtime splits work evenly over its
    // threads, so more threads than fast cores make every stage slower.
    let budget = std::thread::available_parallelism().map(|n| (n.get() / 2).clamp(2, 8)).unwrap_or(4);
    let heavy = (budget / 2).max(1);
    if wanted.objects && engine.objects.is_none() {
        engine.objects = Some(session(environment, dir, &assets::DETECTOR, heavy)?);
    }
    if wanted.scenes && engine.scenes.is_none() {
        engine.scenes = Some(load_scenes(environment, dir, heavy)?);
    }
    if wanted.faces && engine.faces.is_none() {
        engine.faces = Some(FaceStage {
            detector: session(environment, dir, &assets::FACE_DETECTOR, (budget / 4).max(1))?,
            recognizer: session(environment, dir, &assets::FACE_RECOGNIZER, 1)?,
        });
    }
    Ok(())
}

fn load_scenes(environment: &Environment, dir: &Path, threads: usize) -> Result<SceneStage, String> {
    let prompts: Vec<Vec<&str>> = scenes::GROUPS.iter().map(scenes::prompts).collect();
    let cache = dir.join("scene-labels.json");
    let key = label_cache::key(assets::CLIP_MODEL_ID, &prompts);
    // Label embeddings only need the text encoder once per label set.
    let embeddings = match label_cache::read(&cache, &key, &prompts) {
        Some(embeddings) => embeddings,
        None => {
            let mut clip_text = session(environment, dir, &assets::CLIP_TEXT, threads)?;
            let tokenizer = Tokenizer::from_file(assets::path_of(dir, &assets::CLIP_TOKENIZER))
                .map_err(|e| format!("failed to load CLIP tokenizer: {e}"))?;
            let embeddings = prompts
                .iter()
                .map(|group| clip::text_embeddings(&mut clip_text, &tokenizer, group))
                .collect::<Result<Vec<_>, _>>()?;
            label_cache::write(&cache, &key, &embeddings);
            embeddings
        }
    };
    let groups = scenes::GROUPS.iter().zip(&embeddings).map(|(group, rows)| GroupEmbeddings::new(group, rows)).collect();
    Ok(SceneStage { vision: session(environment, dir, &assets::CLIP_VISION, threads)?, groups })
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

fn session(environment: &Environment, dir: &Path, asset: &Asset, threads: usize) -> Result<Session, String> {
    Session::builder(environment)
        .map_err(|e| e.to_string())?
        .with_optimization_level(GraphOptimizationLevel::Level3)
        .map_err(|e| e.to_string())?
        .with_intra_threads(threads)
        .map_err(|e| e.to_string())?
        .commit_from_file(assets::path_of(dir, asset))
        .map_err(|e| format!("failed to load {}: {e}", asset.file))
}
