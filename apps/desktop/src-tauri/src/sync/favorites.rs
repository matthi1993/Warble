//! Selection of photos that are sent to paired phones.

/// Which photos are sent to paired phones. Change this to adapt the selection
/// (e.g. by color label). `rating` is 0–5, `label` is the color label name.
pub fn is_favorite(rating: i64, _label: &str) -> bool {
    rating >= 2
}
