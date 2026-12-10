//! Face alignment onto the ArcFace landmark template, and quality measures
//! taken from the landmarks and the aligned crop.

use image::RgbImage;

pub const ALIGNED_SIZE: u32 = 112;
/// ArcFace landmark template: eyes, nose, mouth corners (image-left first).
const TEMPLATE: [[f32; 2]; 5] = [
    [38.2946, 51.6963],
    [73.5318, 51.5014],
    [56.0252, 71.7366],
    [41.5493, 92.3655],
    [70.7299, 92.2041],
];

pub type Landmarks = [[f32; 2]; 5];

/// Pixels between the eyes.
pub fn eye_distance(landmarks: &Landmarks) -> f32 {
    let [left, right] = [landmarks[0], landmarks[1]];
    ((right[0] - left[0]).powi(2) + (right[1] - left[1]).powi(2)).sqrt()
}

/// Horizontal nose offset from the eye midpoint along the eye axis, in eye
/// distances: near 0 for a frontal face, growing towards ±1 for a profile.
pub fn yaw(landmarks: &Landmarks) -> f32 {
    let [left, right, nose] = [landmarks[0], landmarks[1], landmarks[2]];
    let distance = eye_distance(landmarks);
    if distance <= 0.0 {
        return 0.0;
    }
    let axis = [(right[0] - left[0]) / distance, (right[1] - left[1]) / distance];
    let middle = [(left[0] + right[0]) / 2.0, (left[1] + right[1]) / 2.0];
    ((nose[0] - middle[0]) * axis[0] + (nose[1] - middle[1]) * axis[1]) / distance
}

/// Variance of the Laplacian of the grey aligned face: low for blurry faces.
pub fn sharpness(aligned: &RgbImage) -> f32 {
    let size = aligned.width() as usize;
    let grey: Vec<f32> = aligned
        .pixels()
        .map(|p| 0.299 * p[0] as f32 + 0.587 * p[1] as f32 + 0.114 * p[2] as f32)
        .collect();
    let mut sum = 0.0f64;
    let mut sum_squares = 0.0f64;
    let mut count = 0.0f64;
    for y in 1..size - 1 {
        for x in 1..size - 1 {
            let at = y * size + x;
            let laplacian = grey[at - 1] + grey[at + 1] + grey[at - size] + grey[at + size] - 4.0 * grey[at];
            sum += laplacian as f64;
            sum_squares += (laplacian * laplacian) as f64;
            count += 1.0;
        }
    }
    let mean = sum / count;
    (sum_squares / count - mean * mean) as f32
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
pub fn align(rgb: &RgbImage, landmarks: &Landmarks) -> RgbImage {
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
    fn frontal_faces_have_no_yaw_and_profiles_do() {
        assert!(yaw(&TEMPLATE).abs() < 0.05);
        let mut profile = TEMPLATE;
        profile[2][0] = TEMPLATE[1][0] + 5.0;
        assert!(yaw(&profile) > 0.6);
        assert!((eye_distance(&TEMPLATE) - 35.2).abs() < 0.1);
    }

    #[test]
    fn flat_faces_are_less_sharp_than_detailed_ones() {
        let flat = RgbImage::from_pixel(112, 112, image::Rgb([120, 120, 120]));
        let mut detailed = flat.clone();
        for (x, y, pixel) in detailed.enumerate_pixels_mut() {
            *pixel = image::Rgb([if (x + y) % 2 == 0 { 40 } else { 200 }; 3]);
        }
        assert_eq!(sharpness(&flat), 0.0);
        assert!(sharpness(&detailed) > 1000.0);
    }
}
