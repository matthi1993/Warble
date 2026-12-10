//! Face detection (YuNet) and recognition embeddings (SFace).
//!
//! Only large faces are recognisable, so the image is searched once as a
//! whole, letterboxed into YuNet's fixed 640×640 input. Each face is aligned
//! to the ArcFace landmark template and embedded, together with quality
//! measures that the people grouping filters on.

use fast_image_resize::FilterType;
use image::RgbImage;
use ort::session::Session;
use ort::value::Tensor;

use super::face_align::{self, Landmarks, ALIGNED_SIZE};
use super::preprocess::{l2_normalize, resize};
use super::timing::Timings;
use super::types::{DetectedFace, FaceAnalysis};

const DETECTOR_SIZE: u32 = 640;
const STRIDES: [u32; 3] = [8, 16, 32];
const DETECT_SCORE: f32 = 0.6;
const NMS_IOU: f32 = 0.3;
/// Final confidence for a face to be kept and embedded.
const MIN_SCORE: f32 = 0.7;
/// Faces with fewer pixels between the eyes are never kept; the people
/// grouping applies a stricter limit on what it stores here.
const MIN_EYE_DISTANCE: f32 = 24.0;

pub struct FaceStage {
    pub detector: Session,
    pub recognizer: Session,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Face {
    /// `[x, y, width, height]` in pixels.
    pub bbox: [f32; 4],
    pub score: f32,
    pub landmarks: Landmarks,
}

/// Detect and embed every face large enough to be told apart.
pub fn analyze(stage: &mut FaceStage, image: &RgbImage, timings: &mut Timings) -> Result<FaceAnalysis, String> {
    let (width, height) = (image.width() as f32, image.height() as f32);
    let candidates = timings.measure("yunet", || detect(&mut stage.detector, image))?;
    let mut faces = Vec::new();
    timings.measure("sface", || -> Result<(), String> {
        for face in candidates.into_iter().filter(|f| f.score >= MIN_SCORE) {
            let eye_distance = face_align::eye_distance(&face.landmarks);
            if eye_distance < MIN_EYE_DISTANCE {
                continue;
            }
            let aligned = face_align::align(image, &face.landmarks);
            let embedding = embed(&mut stage.recognizer, &aligned)?;
            let [x, y, w, h] = face.bbox;
            let (x, y) = (x.clamp(0.0, width), y.clamp(0.0, height));
            let bbox = [x / width, y / height, w.min(width - x) / width, h.min(height - y) / height];
            faces.push(
                DetectedFace::new(bbox.map(round4), round4(face.score), &embedding).with_quality(
                    round1(eye_distance),
                    round1(face_align::sharpness(&aligned)),
                    round2(face_align::yaw(&face.landmarks)),
                ),
            );
        }
        Ok(())
    })?;
    faces.sort_by(|a, b| a.bbox[0].total_cmp(&b.bbox[0]));
    Ok(FaceAnalysis { faces, ..FaceAnalysis::default() })
}

fn round4(value: f32) -> f32 {
    (value * 10_000.0).round() / 10_000.0
}

fn round2(value: f32) -> f32 {
    (value * 100.0).round() / 100.0
}

fn round1(value: f32) -> f32 {
    (value * 10.0).round() / 10.0
}

/// Run YuNet on the image, letterboxed into the 640×640 input.
fn detect(session: &mut Session, image: &RgbImage) -> Result<Vec<Face>, String> {
    let scale = DETECTOR_SIZE as f32 / image.width().max(image.height()) as f32;
    let scaled_w = ((image.width() as f32 * scale).round() as u32).clamp(1, DETECTOR_SIZE);
    let scaled_h = ((image.height() as f32 * scale).round() as u32).clamp(1, DETECTOR_SIZE);
    let scaled = resize(image, scaled_w, scaled_h, FilterType::Bilinear)?;
    let size = DETECTOR_SIZE as usize;
    let plane = size * size;
    // BGR order, raw 0–255 values, padded bottom/right with zeros.
    let mut data = vec![0f32; plane * 3];
    for (x, y, pixel) in scaled.enumerate_pixels() {
        let index = y as usize * size + x as usize;
        for channel in 0..3 {
            data[channel * plane + index] = pixel[2 - channel] as f32;
        }
    }
    let tensor = Tensor::from_array(([1usize, 3, size, size], data)).map_err(|e| e.to_string())?;
    let outputs = session.run(ort::inputs!["input" => tensor]).map_err(|e| e.to_string())?;
    let mut faces = Vec::new();
    for stride in STRIDES {
        let get = |name: &str| -> Result<&[f32], String> {
            let (_, values) = outputs[format!("{name}_{stride}").as_str()]
                .try_extract_tensor::<f32>()
                .map_err(|e| e.to_string())?;
            Ok(values)
        };
        let (cls, obj, bbox, kps) = (get("cls")?, get("obj")?, get("bbox")?, get("kps")?);
        faces.extend(decode_stride(cls, obj, bbox, kps, stride, DETECTOR_SIZE / stride));
    }
    for face in &mut faces {
        face.bbox = face.bbox.map(|v| v / scale);
        face.landmarks = face.landmarks.map(|[x, y]| [x / scale, y / scale]);
    }
    Ok(non_max_suppression(faces))
}

/// Decode one YuNet output level: `cols × cols` cells of `stride` pixels.
fn decode_stride(cls: &[f32], obj: &[f32], bbox: &[f32], kps: &[f32], stride: u32, cols: u32) -> Vec<Face> {
    let stride = stride as f32;
    let mut faces = Vec::new();
    for index in 0..cls.len() {
        let score = (cls[index].clamp(0.0, 1.0) * obj[index].clamp(0.0, 1.0)).sqrt();
        if score < DETECT_SCORE {
            continue;
        }
        let (row, col) = ((index as u32 / cols) as f32, (index as u32 % cols) as f32);
        let b = &bbox[index * 4..index * 4 + 4];
        let (cx, cy) = ((col + b[0]) * stride, (row + b[1]) * stride);
        let (w, h) = (b[2].exp() * stride, b[3].exp() * stride);
        let k = &kps[index * 10..index * 10 + 10];
        let mut landmarks = [[0f32; 2]; 5];
        for (n, point) in landmarks.iter_mut().enumerate() {
            *point = [(k[2 * n] + col) * stride, (k[2 * n + 1] + row) * stride];
        }
        faces.push(Face { bbox: [cx - w / 2.0, cy - h / 2.0, w, h], score, landmarks });
    }
    faces
}

fn non_max_suppression(mut faces: Vec<Face>) -> Vec<Face> {
    faces.sort_by(|a, b| b.score.total_cmp(&a.score));
    let mut kept: Vec<Face> = Vec::new();
    for face in faces {
        if kept.iter().all(|other| iou(&face.bbox, &other.bbox) <= NMS_IOU) {
            kept.push(face);
        }
    }
    kept
}

fn iou(a: &[f32; 4], b: &[f32; 4]) -> f32 {
    let overlap_w = (a[0] + a[2]).min(b[0] + b[2]) - a[0].max(b[0]);
    let overlap_h = (a[1] + a[3]).min(b[1] + b[3]) - a[1].max(b[1]);
    if overlap_w <= 0.0 || overlap_h <= 0.0 {
        return 0.0;
    }
    let intersection = overlap_w * overlap_h;
    intersection / (a[2] * a[3] + b[2] * b[3] - intersection)
}

/// L2-normalised SFace embedding of an aligned face (RGB, raw 0–255 values).
fn embed(session: &mut Session, aligned: &RgbImage) -> Result<Vec<f32>, String> {
    let size = ALIGNED_SIZE as usize;
    let plane = size * size;
    let mut data = vec![0f32; plane * 3];
    for (index, pixel) in aligned.pixels().enumerate() {
        for channel in 0..3 {
            data[channel * plane + index] = pixel[channel] as f32;
        }
    }
    let tensor = Tensor::from_array(([1usize, 3, size, size], data)).map_err(|e| e.to_string())?;
    let outputs = session.run(ort::inputs!["data" => tensor]).map_err(|e| e.to_string())?;
    let (_, values) = outputs["fc1"].try_extract_tensor::<f32>().map_err(|e| e.to_string())?;
    let mut embedding = values.to_vec();
    l2_normalize(&mut embedding);
    Ok(embedding)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_cells_to_boxes_and_landmarks() {
        let cols = 2;
        let mut cls = vec![0.0; 4];
        let mut obj = vec![0.0; 4];
        let mut bbox = vec![0.0; 16];
        let mut kps = vec![0.0; 40];
        cls[3] = 0.9;
        obj[3] = 0.9; // cell (row 1, col 1)
        bbox[12..16].copy_from_slice(&[0.5, 0.5, 0.0, 0.0]); // centre offset, w = h = stride
        kps[30..40].copy_from_slice(&[0.0, 0.0, 1.0, 0.0, 0.5, 0.5, 0.0, 1.0, 1.0, 1.0]);
        let faces = decode_stride(&cls, &obj, &bbox, &kps, 8, cols);
        assert_eq!(faces.len(), 1);
        assert!((faces[0].score - 0.9).abs() < 1e-6);
        assert_eq!(faces[0].bbox, [8.0 + 4.0 - 4.0, 8.0 + 4.0 - 4.0, 8.0, 8.0]);
        assert_eq!(faces[0].landmarks[0], [8.0, 8.0]);
        assert_eq!(faces[0].landmarks[1], [16.0, 8.0]);
    }

    #[test]
    fn suppression_keeps_the_best_of_overlapping_faces() {
        let face = |x: f32, score: f32| Face { bbox: [x, 0.0, 10.0, 10.0], score, landmarks: [[0.0; 2]; 5] };
        let kept = non_max_suppression(vec![face(0.0, 0.7), face(1.0, 0.9), face(50.0, 0.8)]);
        assert_eq!(kept.iter().map(|f| f.score).collect::<Vec<_>>(), [0.9, 0.8]);
    }
}
