//! Zero-shot scene and photo-type tags from CLIP embeddings.
//!
//! Each group is a softmax over its labels plus a few generic distractor
//! prompts, so a photo that matches nothing well gets no tag instead of the
//! least-bad label.

use super::types::SceneTag;

/// CLIP's learned logit scale.
const LOGIT_SCALE: f32 = 100.0;
const DISTRACTORS: &[&str] = &["a photo", "a photo of an object", "a photo of something"];

pub struct Group {
    pub labels: &'static [(&'static str, &'static [&'static str])],
    pub min_probability: f32,
    pub max_tags: usize,
}

pub const GROUPS: &[Group] = &[
    Group {
        min_probability: 0.25,
        max_tags: 2,
        labels: &[
            ("beach", &["a photo of a beach"]),
            ("mountains", &["a photo of mountains"]),
            ("forest", &["a photo of a forest"]),
            ("lake", &["a photo of a lake"]),
            ("river", &["a photo of a river"]),
            ("sea", &["a photo of the sea"]),
            ("waterfall", &["a photo of a waterfall"]),
            ("desert", &["a photo of a desert"]),
            ("snow", &["a photo of a snowy landscape"]),
            ("field", &["a photo of a field or meadow"]),
            ("garden", &["a photo of a garden"]),
            ("park", &["a photo of a park"]),
            ("city", &["a photo of a city"]),
            ("street", &["a photo of a street"]),
            ("road", &["a photo of a road"]),
            ("building", &["a photo of a building"]),
            ("countryside", &["a photo of the countryside"]),
            ("harbor", &["a photo of a harbor"]),
            ("home", &["a photo of a living room", "a photo of a room in a house"]),
            ("kitchen", &["a photo of a kitchen"]),
            ("bedroom", &["a photo of a bedroom"]),
            ("bathroom", &["a photo of a bathroom"]),
            ("office", &["a photo of an office"]),
            ("restaurant", &["a photo of a restaurant"]),
            ("bar", &["a photo of a bar or pub"]),
            ("church", &["a photo of a church"]),
            ("museum", &["a photo of a museum"]),
            ("shop", &["a photo of a shop"]),
            ("stadium", &["a photo of a stadium"]),
            ("sports field", &["a photo of a sports field"]),
            ("concert", &["a photo of a concert"]),
            ("pool", &["a photo of a swimming pool"]),
            ("playground", &["a photo of a playground"]),
            ("airport", &["a photo of an airport"]),
            ("train station", &["a photo of a train station"]),
            ("car interior", &["a photo of the inside of a car"]),
            ("underwater", &["an underwater photo"]),
            ("sky", &["a photo of the sky"]),
        ],
    },
    Group {
        min_probability: 0.3,
        max_tags: 2,
        labels: &[
            ("portrait", &["a portrait photo of a person"]),
            ("selfie", &["a selfie"]),
            ("group photo", &["a group photo of people"]),
            ("landscape", &["a landscape photo"]),
            ("cityscape", &["a cityscape photo"]),
            ("food", &["a photo of food"]),
            ("pet", &["a photo of a pet"]),
            ("wildlife", &["a photo of a wild animal"]),
            ("close-up", &["a macro close-up photo"]),
            ("night", &["a photo taken at night"]),
            ("sunset", &["a photo of a sunset"]),
            ("sports", &["a photo of people playing sports"]),
            ("party", &["a photo of a party"]),
            ("wedding", &["a photo of a wedding"]),
            ("document", &["a photo of a document"]),
            ("screenshot", &["a screenshot"]),
            ("vehicle", &["a photo of a vehicle"]),
            ("art", &["a photo of a painting or artwork"]),
        ],
    },
];

/// Text embeddings for one group: one row per label, then the distractors.
pub struct GroupEmbeddings {
    labels: Vec<&'static str>,
    rows: Vec<Vec<f32>>,
    min_probability: f32,
    max_tags: usize,
}

/// All prompts of `group` in the order expected by [`GroupEmbeddings::new`].
pub fn prompts(group: &Group) -> Vec<&'static str> {
    group
        .labels
        .iter()
        .flat_map(|(_, prompts)| prompts.iter().copied())
        .chain(DISTRACTORS.iter().copied())
        .collect()
}

impl GroupEmbeddings {
    /// `prompt_embeddings` are normalised embeddings of [`prompts`]; prompts of a
    /// label are averaged into one row.
    pub fn new(group: &Group, prompt_embeddings: &[Vec<f32>]) -> Self {
        let mut rows = Vec::new();
        let mut labels = Vec::new();
        let mut next = 0;
        let entries = group.labels.iter().map(|(label, prompts)| (*label, prompts.len()));
        for (label, count) in entries.chain(DISTRACTORS.iter().map(|_| ("", 1))) {
            let slice = &prompt_embeddings[next..next + count];
            next += count;
            let mut mean = vec![0f32; slice[0].len()];
            for embedding in slice {
                mean.iter_mut().zip(embedding).for_each(|(m, v)| *m += v);
            }
            super::preprocess::l2_normalize(&mut mean);
            rows.push(mean);
            labels.push(label);
        }
        Self { labels, rows, min_probability: group.min_probability, max_tags: group.max_tags }
    }

    pub fn classify(&self, image: &[f32]) -> Vec<SceneTag> {
        let logits: Vec<f32> = self
            .rows
            .iter()
            .map(|row| LOGIT_SCALE * row.iter().zip(image).map(|(a, b)| a * b).sum::<f32>())
            .collect();
        let max = logits.iter().copied().fold(f32::MIN, f32::max);
        let exp: Vec<f32> = logits.iter().map(|l| (l - max).exp()).collect();
        let sum: f32 = exp.iter().sum();
        let mut ranked: Vec<(usize, f32)> = exp.iter().map(|e| e / sum).enumerate().collect();
        ranked.sort_by(|a, b| b.1.total_cmp(&a.1));
        ranked
            .into_iter()
            .take(self.max_tags)
            .filter(|(index, p)| *p >= self.min_probability && !self.labels[*index].is_empty())
            .map(|(index, p)| SceneTag { label: self.labels[index].to_string(), score: (p * 1000.0).round() / 1000.0 })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const GROUP: Group = Group {
        min_probability: 0.3,
        max_tags: 2,
        labels: &[("beach", &["a beach", "the coast"]), ("forest", &["a forest"])],
    };

    fn unit(index: usize) -> Vec<f32> {
        let mut v = vec![0.0; 4];
        v[index] = 1.0;
        v
    }

    #[test]
    fn averages_prompts_and_ignores_distractors() {
        let prompt_rows = vec![unit(0), unit(0), unit(1), unit(3), unit(3), unit(3)];
        assert_eq!(prompts(&GROUP).len(), prompt_rows.len());
        let bank = GroupEmbeddings::new(&GROUP, &prompt_rows);
        let tags = bank.classify(&unit(0));
        assert_eq!(tags.len(), 1);
        assert_eq!(tags[0].label, "beach");
        assert!(bank.classify(&unit(3)).is_empty());
    }
}
