//! Selection of photos that are sent to paired phones. The phone chooses and
//! sends its choice as query parameters with every request.

use std::collections::HashMap;

const LABELS: [&str; 4] = ["green", "blue", "yellow", "red"];
const DEFAULT_MIN_RATING: i64 = 2;

/// A photo is sent when it has at least `min_rating` stars (0 turns the star
/// rule off) or carries one of the chosen color labels.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FavoriteFilter {
    min_rating: i64,
    labels: Vec<String>,
}

impl Default for FavoriteFilter {
    /// What phones got before they could choose: two stars or more.
    fn default() -> Self {
        Self {
            min_rating: DEFAULT_MIN_RATING,
            labels: Vec::new(),
        }
    }
}

impl FavoriteFilter {
    pub fn new(min_rating: i64, labels: impl IntoIterator<Item = String>) -> Self {
        Self {
            min_rating: min_rating.clamp(0, 5),
            labels: labels
                .into_iter()
                .filter(|label| LABELS.contains(&label.as_str()))
                .collect(),
        }
    }

    /// `minRating` is 0–5 and `labels` a comma separated list of label names.
    pub fn from_query(query: &HashMap<String, String>) -> Self {
        let min_rating = query
            .get("minRating")
            .and_then(|value| value.parse::<i64>().ok())
            .map_or(DEFAULT_MIN_RATING, |value| value.clamp(0, 5));
        let labels: Vec<String> = query
            .get("labels")
            .map(|value| {
                value
                    .split(',')
                    .filter(|label| LABELS.contains(label))
                    .map(str::to_owned)
                    .collect()
            })
            .unwrap_or_default();
        Self::new(min_rating, labels)
    }

    /// `rating` is 0–5, `label` the color label name or empty.
    pub fn matches(&self, rating: i64, label: &str) -> bool {
        (self.min_rating > 0 && rating >= self.min_rating)
            || (!label.is_empty() && self.labels.iter().any(|chosen| chosen == label))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn query(pairs: &[(&str, &str)]) -> HashMap<String, String> {
        pairs
            .iter()
            .map(|(key, value)| (key.to_string(), value.to_string()))
            .collect()
    }

    #[test]
    fn without_a_choice_two_stars_are_sent() {
        let filter = FavoriteFilter::from_query(&query(&[]));
        assert_eq!(filter, FavoriteFilter::default());
        assert!(filter.matches(2, ""));
        assert!(!filter.matches(1, "red"));
    }

    #[test]
    fn stars_and_labels_add_up() {
        let filter =
            FavoriteFilter::from_query(&query(&[("minRating", "4"), ("labels", "red,bogus,blue")]));
        assert!(filter.matches(5, ""));
        assert!(!filter.matches(3, ""));
        assert!(filter.matches(0, "blue"));
        assert!(!filter.matches(0, "green"));
        assert!(!filter.matches(0, "bogus"));
    }

    #[test]
    fn zero_stars_turns_the_star_rule_off() {
        let filter = FavoriteFilter::from_query(&query(&[("minRating", "0"), ("labels", "green")]));
        assert!(!filter.matches(5, ""));
        assert!(filter.matches(1, "green"));
    }
}
