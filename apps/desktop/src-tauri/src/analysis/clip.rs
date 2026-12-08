//! CLIP ViT-B/32 image and text encoders.

use fast_image_resize::FilterType;
use image::RgbImage;
use ort::session::Session;
use ort::value::Tensor;
use tokenizers::Tokenizer;

use super::preprocess::{l2_normalize, resize, to_chw};

const INPUT_SIZE: u32 = 224;
const MEAN: [f32; 3] = [0.481_454_66, 0.457_827_5, 0.408_210_73];
const STD: [f32; 3] = [0.268_629_54, 0.261_302_58, 0.275_777_11];
/// CLIP's end-of-text token; the text model pools at the first (highest) id.
const END_OF_TEXT: i64 = 49407;

/// L2-normalised image embedding of the centre square, as in CLIP's own preprocessing.
pub fn image_embedding(session: &mut Session, rgb: &RgbImage) -> Result<Vec<f32>, String> {
    let (width, height) = rgb.dimensions();
    let scale = INPUT_SIZE as f32 / width.min(height).max(1) as f32;
    let scaled_w = ((width as f32 * scale).round() as u32).max(INPUT_SIZE);
    let scaled_h = ((height as f32 * scale).round() as u32).max(INPUT_SIZE);
    let scaled = resize(rgb, scaled_w, scaled_h, FilterType::CatmullRom)?;
    let left = (scaled_w - INPUT_SIZE) / 2;
    let top = (scaled_h - INPUT_SIZE) / 2;
    let crop = image::imageops::crop_imm(&scaled, left, top, INPUT_SIZE, INPUT_SIZE).to_image();
    let size = INPUT_SIZE as usize;
    let tensor = Tensor::from_array(([1usize, 3, size, size], to_chw(&crop, MEAN, STD)))
        .map_err(|e| e.to_string())?;
    let outputs = session.run(ort::inputs!["pixel_values" => tensor]).map_err(|e| e.to_string())?;
    let (_, values) = outputs["image_embeds"].try_extract_tensor::<f32>().map_err(|e| e.to_string())?;
    let mut embedding = values.to_vec();
    l2_normalize(&mut embedding);
    Ok(embedding)
}

/// L2-normalised text embeddings, one per prompt.
pub fn text_embeddings(
    session: &mut Session,
    tokenizer: &Tokenizer,
    prompts: &[&str],
) -> Result<Vec<Vec<f32>>, String> {
    let encodings = tokenizer
        .encode_batch(prompts.to_vec(), true)
        .map_err(|e| e.to_string())?;
    let length = encodings.iter().map(|e| e.get_ids().len()).max().unwrap_or(0);
    let mut ids = Vec::with_capacity(prompts.len() * length);
    for encoding in &encodings {
        let tokens = encoding.get_ids();
        ids.extend(tokens.iter().map(|&id| id as i64));
        ids.extend(std::iter::repeat(END_OF_TEXT).take(length - tokens.len()));
    }
    let tensor = Tensor::from_array(([prompts.len(), length], ids)).map_err(|e| e.to_string())?;
    let outputs = session.run(ort::inputs!["input_ids" => tensor]).map_err(|e| e.to_string())?;
    let (shape, values) = outputs["text_embeds"].try_extract_tensor::<f32>().map_err(|e| e.to_string())?;
    let dims = *shape.last().ok_or("unexpected text output")? as usize;
    Ok(values
        .chunks_exact(dims)
        .map(|chunk| {
            let mut embedding = chunk.to_vec();
            l2_normalize(&mut embedding);
            embedding
        })
        .collect())
}
