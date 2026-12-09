//! Face detection (YuNet) and recognition embeddings (SFace).
//!
//! YuNet only accepts 640×640 input, so a photo is searched twice: once as a
//! whole (large faces) and once in native-resolution tiles (small faces in
//! group shots). Each face is then aligned to the ArcFace landmark template
//! and embedded; faces too small in the preview are cropped from the
//! full-resolution image instead.

use fast_image_resize::FilterType;
use image::RgbImage;
use ort::session::Session;
use ort::value::Tensor;

use super::preprocess::{l2_normalize, resize};
use super::types::{DetectedFace, FaceAnalysis};

const DETECTOR_SIZE: u32 = 640;
const TILE_STRIDE: u32 = 480;
const STRIDES: [u32; 3] = [8, 16, 32];
const DETECT_SCORE: f32 = 0.6;
const NMS_IOU: f32 = 0.3;
/// Final confidence for a face to be kept and embedded.
const MIN_SCORE: f32 = 0.7;
/// Faces smaller than this in the pixels used for recognition are too blurry to tell apart.
const MIN_FACE_PX: f32 = 128.0;
/// Faces smaller than this in the preview are recognised from the full-resolution image.
const REFINE_BELOW_PX: f32 = 112.0;
const ALIGNED_SIZE: u32 = 112;
/// ArcFace landmark template: eyes, nose, mouth corners (image-left first).
const TEMPLATE: [[f32; 2]; 5] = [
    [38.2946, 51.6963],
    [73.5318, 51.5014],
    [56.0252, 71.7366],
    [41.5493, 92.3655],
    [70.7299, 92.2041],
];

#[derive(Debug, Clone, PartialEq)]
pub struct Face {
    /// `[x, y, width, height]` in pixels.
    pub bbox: [f32; 4],
    pub score: f32,
    pub landmarks: [[f32; 2]; 5],
}

/// Detect and embed every recognisable face. `full_resolution` is only called
/// when a face is small in `preview`; it returns the oriented original if that
/// is larger than the preview, and an error when it could not be loaded.
pub fn analyze(
    detector: &mut Session,
    recognizer: &mut Session,
    preview: &RgbImage,
    full_resolution: &mut dyn FnMut() -> Result<Option<RgbImage>, String>,
) -> Result<FaceAnalysis, String> {
    let (width, height) = (preview.width() as f32, preview.height() as f32);
    let mut original: Option<Option<RgbImage>> = None;
    let mut faces = Vec::new();
    for face in detect(detector, preview)?.into_iter().filter(|f| f.score >= MIN_SCORE) {
        let size = (face.bbox[2] * face.bbox[3]).sqrt();
        let full = if size < REFINE_BELOW_PX {
            if original.is_none() {
                original = Some(full_resolution()?);
            }
            original.as_ref().and_then(Option::as_ref)
        } else {
            None
        };
        let (image, scale) = match full {
            Some(full) => (full, full.width() as f32 / width),
            None => (preview, 1.0),
        };
        if size * scale < MIN_FACE_PX {
            continue;
        }
        let landmarks = face.landmarks.map(|[x, y]| [x * scale, y * scale]);
        let embedding = embed(recognizer, &align(image, &landmarks))?;
        let [x, y, w, h] = face.bbox;
        let (x, y) = (x.clamp(0.0, width), y.clamp(0.0, height));
        let bbox = [x / width, y / height, w.min(width - x) / width, h.min(height - y) / height];
        faces.push(DetectedFace::new(bbox.map(round4), round4(face.score), &embedding));
    }
    faces.sort_by(|a, b| a.bbox[0].total_cmp(&b.bbox[0]));
    Ok(FaceAnalysis { faces, ..FaceAnalysis::default() })
}

fn round4(value: f32) -> f32 {
    (value * 10_000.0).round() / 10_000.0
}

/// Faces of the whole image and of native-resolution tiles, merged.
pub fn detect(session: &mut Session, rgb: &RgbImage) -> Result<Vec<Face>, String> {
    let mut faces = detect_window(session, rgb)?;
    let (width, height) = rgb.dimensions();
    if width > DETECTOR_SIZE || height > DETECTOR_SIZE {
        let tile_w = width.min(DETECTOR_SIZE);
        let tile_h = height.min(DETECTOR_SIZE);
        for y in tile_origins(height, tile_h) {
            for x in tile_origins(width, tile_w) {
                let tile = image::imageops::crop_imm(rgb, x, y, tile_w, tile_h).to_image();
                for mut face in detect_window(session, &tile)? {
                    face.bbox[0] += x as f32;
                    face.bbox[1] += y as f32;
                    for point in &mut face.landmarks {
                        point[0] += x as f32;
                        point[1] += y as f32;
                    }
                    faces.push(face);
                }
            }
        }
    }
    Ok(non_max_suppression(faces))
}

/// Tile start offsets covering `length` with overlapping tiles of `tile` pixels.
fn tile_origins(length: u32, tile: u32) -> Vec<u32> {
    let last = length.saturating_sub(tile);
    let mut origins: Vec<u32> = (0..=last).step_by(TILE_STRIDE as usize).collect();
    if origins.last() != Some(&last) {
        origins.push(last);
    }
    origins
}

/// Run YuNet on one window, letterboxed into the 640×640 input.
fn detect_window(session: &mut Session, window: &RgbImage) -> Result<Vec<Face>, String> {
    let scale = DETECTOR_SIZE as f32 / window.width().max(window.height()) as f32;
    let scaled_w = ((window.width() as f32 * scale).round() as u32).clamp(1, DETECTOR_SIZE);
    let scaled_h = ((window.height() as f32 * scale).round() as u32).clamp(1, DETECTOR_SIZE);
    let scaled = resize(window, scaled_w, scaled_h, FilterType::Bilinear)?;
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

/// Least-squares similarity transform `p ↦ M·p + t` from `from` onto `to`,
/// as `[zr, zi, tx, ty]` with `M = [[zr, -zi], [zi, zr]]`. In 2D a rotation
/// plus uniform scale is a complex multiplication, which has a closed form.
fn similarity(from: &[[f32; 2]; 5], to: &[[f32; 2]; 5]) -> [f32; 4] {
    let mean = |points: &[[f32; 2]; 5]| {
        let sum = points.iter().fold([0.0, 0.0], |acc, p| [acc[0] + p[0], acc[1] + p[1]]);
        [sum[0] / 5.0, sum[1] / 5.0]
    };
    let (mean_from, mean_to) = (mean(from), mean(to));
    let (mut real, mut imaginary, mut energy) = (0.0, 0.0, 0.0);
    for (a, b) in from.iter().zip(to) {
        let (ax, ay) = (a[0] - mean_from[0], a[1] - mean_from[1]);
        let (bx, by) = (b[0] - mean_to[0], b[1] - mean_to[1]);
        real += ax * bx + ay * by;
        imaginary += ax * by - ay * bx;
        energy += ax * ax + ay * ay;
    }
    let (zr, zi) = (real / energy, imaginary / energy);
    [
        zr,
        zi,
        mean_to[0] - (zr * mean_from[0] - zi * mean_from[1]),
        mean_to[1] - (zi * mean_from[0] + zr * mean_from[1]),
    ]
}

/// The face upright and scaled onto the ArcFace template, 112×112. Large
/// faces are supersampled so shrinking them does not alias.
pub fn align(rgb: &RgbImage, landmarks: &[[f32; 2]; 5]) -> RgbImage {
    let [zr, zi, tx, ty] = similarity(landmarks, &TEMPLATE);
    let squared = zr * zr + zi * zi;
    let samples = (1.0 / squared.sqrt()).ceil().clamp(1.0, 4.0) as u32;
    let mut out = RgbImage::new(ALIGNED_SIZE, ALIGNED_SIZE);
    for v in 0..ALIGNED_SIZE {
        for u in 0..ALIGNED_SIZE {
            let mut sum = [0f32; 3];
            for j in 0..samples {
                for i in 0..samples {
                    let du = u as f32 + (i as f32 + 0.5) / samples as f32 - 0.5 - tx;
                    let dv = v as f32 + (j as f32 + 0.5) / samples as f32 - 0.5 - ty;
                    let (x, y) = ((zr * du + zi * dv) / squared, (zr * dv - zi * du) / squared);
                    let pixel = sample(rgb, x, y);
                    (0..3).for_each(|c| sum[c] += pixel[c]);
                }
            }
            let count = (samples * samples) as f32;
            out.put_pixel(u, v, image::Rgb(sum.map(|s| (s / count).round().clamp(0.0, 255.0) as u8)));
        }
    }
    out
}

/// Bilinear sample at pixel-index coordinates; outside the image is black.
fn sample(rgb: &RgbImage, x: f32, y: f32) -> [f32; 3] {
    let (x0, y0) = (x.floor(), y.floor());
    let (fx, fy) = (x - x0, y - y0);
    let at = |px: f32, py: f32| -> [f32; 3] {
        if px < 0.0 || py < 0.0 || px >= rgb.width() as f32 || py >= rgb.height() as f32 {
            return [0.0; 3];
        }
        let p = rgb.get_pixel(px as u32, py as u32);
        [p[0] as f32, p[1] as f32, p[2] as f32]
    };
    let (a, b, c, d) = (at(x0, y0), at(x0 + 1.0, y0), at(x0, y0 + 1.0), at(x0 + 1.0, y0 + 1.0));
    let mut out = [0.0; 3];
    for k in 0..3 {
        let top = a[k] + (b[k] - a[k]) * fx;
        let bottom = c[k] + (d[k] - c[k]) * fx;
        out[k] = top + (bottom - top) * fy;
    }
    out
}

/// L2-normalised SFace embedding of an aligned face (RGB, raw 0–255 values).
pub fn embed(session: &mut Session, aligned: &RgbImage) -> Result<Vec<f32>, String> {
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

    fn rotated_scaled(scale: f32, angle: f32, shift: [f32; 2]) -> [[f32; 2]; 5] {
        let (sin, cos) = angle.sin_cos();
        TEMPLATE.map(|[x, y]| [scale * (cos * x - sin * y) + shift[0], scale * (sin * x + cos * y) + shift[1]])
    }

    #[test]
    fn similarity_recovers_rotation_scale_and_shift() {
        let landmarks = rotated_scaled(2.5, 0.4, [300.0, -40.0]);
        let [zr, zi, tx, ty] = similarity(&landmarks, &TEMPLATE);
        for ([lx, ly], [ex, ey]) in landmarks.iter().zip(TEMPLATE) {
            let (mx, my) = (zr * lx - zi * ly + tx, zi * lx + zr * ly + ty);
            assert!((mx - ex).abs() < 1e-2 && (my - ey).abs() < 1e-2);
        }
    }

    #[test]
    fn alignment_straightens_a_rotated_face() {
        // A bright disc at the nose location in a rotated, scaled and shifted image.
        let landmarks = rotated_scaled(1.0 / 1.5, 0.3, [90.0, 40.0]);
        let mut image = RgbImage::new(400, 300);
        let nose = landmarks[2];
        for y in 0..300u32 {
            for x in 0..400u32 {
                let (dx, dy) = (x as f32 - nose[0], y as f32 - nose[1]);
                if dx * dx + dy * dy < 36.0 {
                    image.put_pixel(x, y, image::Rgb([255, 255, 255]));
                }
            }
        }
        let aligned = align(&image, &landmarks);
        assert_eq!(aligned.dimensions(), (112, 112));
        assert!(aligned.get_pixel(56, 72)[0] > 200);
        assert!(aligned.get_pixel(20, 20)[0] < 30);
    }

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

    #[test]
    fn tiles_cover_the_image_with_the_last_tile_at_the_edge() {
        assert_eq!(tile_origins(1920, 640), [0, 480, 960, 1280]);
        assert_eq!(tile_origins(1000, 640), [0, 360]);
        assert_eq!(tile_origins(500, 500), [0]);
    }
}
