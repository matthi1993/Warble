//! Object detection with Ultralytics YOLO26 (COCO classes).
//!
//! The exported model is end-to-end: it returns 300 candidate boxes with
//! per-class logits, so no non-maximum suppression is needed.

use fast_image_resize::FilterType;
use image::RgbImage;
use ort::session::Session;
use ort::value::Tensor;

use super::preprocess::{resize, to_chw};
use super::types::DetectedObject;

const INPUT_SIZE: u32 = 640;
/// Detections below this score are discarded entirely.
const MIN_SCORE: f32 = 0.35;

pub fn detect(session: &mut Session, rgb: &RgbImage) -> Result<Vec<DetectedObject>, String> {
    // The model was exported without letterboxing: a plain stretch keeps
    // boxes relative to the original frame.
    let input = resize(rgb, INPUT_SIZE, INPUT_SIZE, FilterType::Bilinear)?;
    let data = to_chw(&input, [0.0; 3], [1.0; 3]);
    let size = INPUT_SIZE as usize;
    let tensor = Tensor::from_array(([1usize, 3, size, size], data)).map_err(|e| e.to_string())?;
    let outputs = session.run(ort::inputs!["pixel_values" => tensor]).map_err(|e| e.to_string())?;
    let (logit_shape, logits) = outputs["logits"].try_extract_tensor::<f32>().map_err(|e| e.to_string())?;
    let (_, boxes) = outputs["pred_boxes"].try_extract_tensor::<f32>().map_err(|e| e.to_string())?;
    let classes = *logit_shape.last().ok_or("unexpected detector output")? as usize;
    Ok(decode(logits, boxes, classes))
}

fn decode(logits: &[f32], boxes: &[f32], classes: usize) -> Vec<DetectedObject> {
    let mut objects: Vec<DetectedObject> = logits
        .chunks_exact(classes)
        .zip(boxes.chunks_exact(4))
        .filter_map(|(class_logits, bbox)| {
            let (class, logit) = class_logits
                .iter()
                .enumerate()
                .max_by(|a, b| a.1.total_cmp(b.1))?;
            let score = sigmoid(*logit);
            let label = COCO_LABELS.get(class)?;
            (score >= MIN_SCORE).then(|| {
                let [cx, cy, w, h] = [bbox[0], bbox[1], bbox[2], bbox[3]];
                let x = (cx - w / 2.0).clamp(0.0, 1.0);
                let y = (cy - h / 2.0).clamp(0.0, 1.0);
                DetectedObject {
                    label: (*label).to_string(),
                    score: round3(score),
                    bbox: [round3(x), round3(y), round3(w.min(1.0 - x)), round3(h.min(1.0 - y))],
                }
            })
        })
        .collect();
    objects.sort_by(|a, b| b.score.total_cmp(&a.score));
    objects
}

fn sigmoid(value: f32) -> f32 {
    1.0 / (1.0 + (-value).exp())
}

fn round3(value: f32) -> f32 {
    (value * 1000.0).round() / 1000.0
}

pub const COCO_LABELS: [&str; 80] = [
    "person", "bicycle", "car", "motorcycle", "airplane", "bus", "train", "truck", "boat",
    "traffic light", "fire hydrant", "stop sign", "parking meter", "bench", "bird", "cat", "dog",
    "horse", "sheep", "cow", "elephant", "bear", "zebra", "giraffe", "backpack", "umbrella",
    "handbag", "tie", "suitcase", "frisbee", "skis", "snowboard", "sports ball", "kite",
    "baseball bat", "baseball glove", "skateboard", "surfboard", "tennis racket", "bottle",
    "wine glass", "cup", "fork", "knife", "spoon", "bowl", "banana", "apple", "sandwich", "orange",
    "broccoli", "carrot", "hot dog", "pizza", "donut", "cake", "chair", "couch", "potted plant",
    "bed", "dining table", "toilet", "tv", "laptop", "mouse", "remote", "keyboard", "cell phone",
    "microwave", "oven", "toaster", "sink", "refrigerator", "book", "clock", "vase", "scissors",
    "teddy bear", "hair drier", "toothbrush",
];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_confident_boxes_as_top_left_rectangles() {
        let mut logits = vec![-10.0; 2 * 80];
        logits[16] = 3.0; // dog in the first query
        logits[80] = -1.0; // weak person in the second query
        let boxes = [0.5, 0.5, 0.4, 0.2, 0.1, 0.1, 0.1, 0.1];
        let objects = decode(&logits, &boxes, 80);
        assert_eq!(objects.len(), 1);
        assert_eq!(objects[0].label, "dog");
        assert_eq!(objects[0].bbox, [0.3, 0.4, 0.4, 0.2]);
    }
}
