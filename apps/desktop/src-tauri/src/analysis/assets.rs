//! Pinned downloads for the analysis runtime and models.
//!
//! Every file is fetched once from a fixed revision, verified by SHA-256 and
//! then used fully offline. Nothing is downloaded unless the user enables
//! photo analysis.

use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};

use super::types::Features;
use crate::tasks::CancelToken;

pub struct Asset {
    /// File name inside the models directory.
    pub file: &'static str,
    pub url: &'static str,
    pub sha256: &'static str,
    /// Download size in bytes, used for progress before the server answers.
    pub size: u64,
    /// For archives: file name of the member to extract as `file`.
    pub archive_member: Option<&'static str>,
}

macro_rules! yolo_url {
    ($path:literal) => {
        concat!("https://huggingface.co/onnx-community/yolo26n-ONNX/resolve/a8dc7e14743e1cea8ccd493bd99b4c2827de1acf", $path)
    };
}
macro_rules! clip_url {
    ($path:literal) => {
        concat!("https://huggingface.co/Xenova/clip-vit-base-patch32/resolve/6b7c523703ae26e39be4b03774966f8571c7f523", $path)
    };
}
macro_rules! zoo_url {
    ($path:literal) => {
        concat!("https://github.com/opencv/opencv_zoo/raw/48b10fa505aeb51fbd127fc60a5c660040e823b7/models/", $path)
    };
}
macro_rules! ort_url {
    ($archive:literal) => {
        concat!("https://github.com/microsoft/onnxruntime/releases/download/v1.23.2/", $archive)
    };
}

pub const DETECTOR_MODEL_ID: &str = "yolo26n@a8dc7e1";
pub const CLIP_MODEL_ID: &str = "clip-vit-b32-q8@6b7c523";
pub const FACE_DETECTOR_MODEL_ID: &str = "yunet-2023mar@48b10fa";
pub const FACE_RECOGNIZER_MODEL_ID: &str = "sface-2021dec@48b10fa";

pub const DETECTOR: Asset = Asset {
    file: "yolo26n.onnx",
    url: yolo_url!("/onnx/model.onnx"),
    sha256: "cda08d9440217e243e075ee839f40383c59b3f973e493f9f6c7452922a69436e",
    size: 9_890_454,
    archive_member: None,
};

pub const CLIP_VISION: Asset = Asset {
    file: "clip-vision-q8.onnx",
    url: clip_url!("/onnx/vision_model_quantized.onnx"),
    sha256: "583fd1110a514667812fee7d684952aaf82a99b959760c8d7dca7e0ab9839299",
    size: 89_117_001,
    archive_member: None,
};

pub const CLIP_TEXT: Asset = Asset {
    file: "clip-text-q8.onnx",
    url: clip_url!("/onnx/text_model_quantized.onnx"),
    sha256: "73baab855d406190da9faa498cfedf65f15cf309f4cc7385b7b032e6d08e5c3a",
    size: 64_504_507,
    archive_member: None,
};

pub const CLIP_TOKENIZER: Asset = Asset {
    file: "clip-tokenizer.json",
    url: clip_url!("/tokenizer.json"),
    sha256: "f7f3b7af117d467b58374797691a6438d3e6b9e9cef800dfd5dced7f697a90cd",
    size: 2_224_119,
    archive_member: None,
};

/// YuNet (MIT) finds faces and their five landmarks.
pub const FACE_DETECTOR: Asset = Asset {
    file: "yunet-2023mar.onnx",
    url: zoo_url!("face_detection_yunet/face_detection_yunet_2023mar.onnx"),
    sha256: "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4",
    size: 232_589,
    archive_member: None,
};

/// SFace (Apache-2.0) turns an aligned 112×112 face into a 128-d embedding.
pub const FACE_RECOGNIZER: Asset = Asset {
    file: "sface-2021dec.onnx",
    url: zoo_url!("face_recognition_sface/face_recognition_sface_2021dec.onnx"),
    sha256: "0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79",
    size: 38_696_353,
    archive_member: None,
};

#[cfg(all(target_os = "macos", target_arch = "x86_64"))]
pub const RUNTIME: Option<Asset> = Some(Asset {
    file: "libonnxruntime.dylib",
    url: ort_url!("onnxruntime-osx-x86_64-1.23.2.tgz"),
    sha256: "d10359e16347b57d9959f7e80a225a5b4a66ed7d7e007274a15cae86836485a6",
    size: 11_676_322,
    archive_member: Some("libonnxruntime.1.23.2.dylib"),
});
#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
pub const RUNTIME: Option<Asset> = Some(Asset {
    file: "libonnxruntime.dylib",
    url: ort_url!("onnxruntime-osx-arm64-1.23.2.tgz"),
    sha256: "b4d513ab2b26f088c66891dbbc1408166708773d7cc4163de7bdca0e9bbb7856",
    size: 9_999_931,
    archive_member: Some("libonnxruntime.1.23.2.dylib"),
});
#[cfg(all(target_os = "linux", target_arch = "x86_64"))]
pub const RUNTIME: Option<Asset> = Some(Asset {
    file: "libonnxruntime.so",
    url: ort_url!("onnxruntime-linux-x64-1.23.2.tgz"),
    sha256: "1fa4dcaef22f6f7d5cd81b28c2800414350c10116f5fdd46a2160082551c5f9b",
    size: 8_309_231,
    archive_member: Some("libonnxruntime.so.1.23.2"),
});
#[cfg(all(target_os = "linux", target_arch = "aarch64"))]
pub const RUNTIME: Option<Asset> = Some(Asset {
    file: "libonnxruntime.so",
    url: ort_url!("onnxruntime-linux-aarch64-1.23.2.tgz"),
    sha256: "7c63c73560ed76b1fac6cff8204ffe34fe180e70d6582b5332ec094810241e5c",
    size: 7_254_068,
    archive_member: Some("libonnxruntime.so.1.23.2"),
});
// Windows releases ship as zip archives; not wired up in this first stage.
#[cfg(not(any(
    all(target_os = "macos", any(target_arch = "x86_64", target_arch = "aarch64")),
    all(target_os = "linux", any(target_arch = "x86_64", target_arch = "aarch64")),
)))]
pub const RUNTIME: Option<Asset> = None;

/// The runtime plus the models of the enabled stages.
pub fn required_assets(features: Features) -> Vec<&'static Asset> {
    let mut assets: Vec<&'static Asset> = Vec::new();
    if !features.any_model() {
        return assets;
    }
    assets.extend(RUNTIME.as_ref());
    if features.objects {
        assets.push(&DETECTOR);
    }
    if features.scenes {
        assets.extend([&CLIP_VISION, &CLIP_TEXT, &CLIP_TOKENIZER]);
    }
    if features.faces {
        assets.extend([&FACE_DETECTOR, &FACE_RECOGNIZER]);
    }
    assets
}

pub fn missing_assets(dir: &Path, features: Features) -> Vec<&'static Asset> {
    required_assets(features).into_iter().filter(|asset| !is_installed(dir, asset)).collect()
}

/// Downloads are installed atomically after their checksum matched, so a file
/// of the wrong size means it was truncated or replaced afterwards. Extracted
/// archive members have no pinned size.
fn is_installed(dir: &Path, asset: &Asset) -> bool {
    match fs::metadata(dir.join(asset.file)) {
        Ok(metadata) => metadata.is_file() && (asset.archive_member.is_some() || metadata.len() == asset.size),
        Err(_) => false,
    }
}

/// Download every missing asset into `dir`. `progress(done, total)` reports bytes.
pub fn download_missing(
    dir: &Path,
    features: Features,
    cancel: &CancelToken,
    progress: &dyn Fn(u64, u64),
) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| format!("failed to create {}: {e}", dir.display()))?;
    let missing = missing_assets(dir, features);
    let total: u64 = missing.iter().map(|asset| asset.size).sum();
    let mut done = 0;
    progress(done, total);
    for asset in missing {
        let part = dir.join(format!("{}.part", asset.file));
        let result = download_verified(asset, &part, cancel, &|bytes| progress(done + bytes, total))
            .and_then(|()| install(asset, &part, &dir.join(asset.file)));
        let _ = fs::remove_file(&part);
        result?;
        done += asset.size;
        progress(done, total);
    }
    Ok(())
}

fn download_verified(
    asset: &Asset,
    target: &Path,
    cancel: &CancelToken,
    progress: &dyn Fn(u64),
) -> Result<(), String> {
    let mut response = ureq::get(asset.url)
        .call()
        .map_err(|e| format!("failed to download {}: {e}", asset.file))?;
    let mut reader = response.body_mut().with_config().limit(asset.size + 1).reader();
    let mut file = File::create(target).map_err(|e| e.to_string())?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0u8; 256 * 1024];
    let mut received = 0u64;
    let mut reported = 0u64;
    loop {
        cancel.check()?;
        let read = reader.read(&mut buffer).map_err(|e| format!("download of {} failed: {e}", asset.file))?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
        file.write_all(&buffer[..read]).map_err(|e| e.to_string())?;
        received += read as u64;
        if received - reported >= 1 << 20 {
            reported = received;
            progress(received);
        }
    }
    file.sync_all().map_err(|e| e.to_string())?;
    let digest = hex(&hasher.finalize());
    if digest != asset.sha256 {
        return Err(format!("checksum mismatch for {}", asset.file));
    }
    Ok(())
}

fn install(asset: &Asset, downloaded: &Path, target: &Path) -> Result<(), String> {
    let Some(member) = asset.archive_member else {
        return fs::rename(downloaded, target).map_err(|e| e.to_string());
    };
    let staging = target.with_extension("extracting");
    let archive = flate2::read::GzDecoder::new(File::open(downloaded).map_err(|e| e.to_string())?);
    let mut archive = tar::Archive::new(archive);
    for entry in archive.entries().map_err(|e| e.to_string())? {
        let mut entry = entry.map_err(|e| e.to_string())?;
        let is_member = entry.header().entry_type().is_file()
            && entry.path().ok().and_then(|p| p.file_name().map(|n| n == member)).unwrap_or(false);
        if is_member {
            entry.unpack(&staging).map_err(|e| e.to_string())?;
            return fs::rename(&staging, target).map_err(|e| e.to_string());
        }
    }
    Err(format!("{member} not found in {}", asset.file))
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

pub fn path_of(dir: &Path, asset: &Asset) -> PathBuf {
    dir.join(asset.file)
}
