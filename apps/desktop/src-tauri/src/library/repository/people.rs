//! People: faces found in photos, grouped by how alike their embeddings are.
//!
//! Faces come from the Warble sidecar (`analysis.faces`) and are stored in
//! `photo_faces`. Grouping is incremental: a new face joins the person whose
//! mean embedding it matches best, or starts a new person. Names are
//! device-local library data, like albums.

use std::collections::{HashMap, HashSet};
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::{params, Transaction};
use serde::Serialize;

use super::LibraryRepository;
use crate::analysis::types::{DetectedFace, FaceAnalysis};

/// Cosine similarity of a face to a person's mean embedding for it to join them.
/// On LFW this keeps every group pure while splitting fewer than 1% of faces away.
const MATCH_THRESHOLD: f32 = 0.45;
/// Faces that are too small, blurry or turned away are stored but not grouped:
/// their embeddings are unreliable and would split or merge people wrongly.
/// Rows analysed before these measures existed have none and stay ungrouped.
fn groupable() -> String {
    format!(
        "eye_distance >= {} AND sharpness >= {} AND ABS(yaw) <= {}",
        DetectedFace::MIN_GROUP_EYE_DISTANCE,
        DetectedFace::MIN_GROUP_SHARPNESS,
        DetectedFace::MAX_GROUP_YAW,
    )
}

/// Unnamed people seen in a single photo are mostly bystanders; they are listed
/// once a second photo shows them or when they are named.
const MIN_UNNAMED_PHOTOS: usize = 2;

/// Where one face is in its photo, relative to the oriented image.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FaceRef {
    pub path: String,
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PhotoFace {
    pub id: i64,
    pub path: String,
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
    pub person_id: Option<i64>,
    pub person_name: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PersonSummary {
    pub id: i64,
    pub name: Option<String>,
    pub photo_count: usize,
    pub face_count: usize,
    /// The clearest visible face, used as the person's picture.
    pub avatar: Option<FaceRef>,
}

/// Replace the stored faces of `path` unless they are unchanged, so people
/// assigned earlier survive rescans that re-read the same sidecar.
pub(super) fn replace_faces_tx(
    tx: &Transaction<'_>,
    path: &str,
    faces: Option<&FaceAnalysis>,
) -> Result<(), String> {
    let new: Vec<_> = faces
        .map(|analysis| {
            analysis
                .faces
                .iter()
                .filter_map(|face| face.embedding_bytes().map(|bytes| (face, bytes)))
                .collect()
        })
        .unwrap_or_default();
    type Stored = (Vec<u8>, Option<f32>, Option<f32>, Option<f32>);
    let existing: Vec<Stored> = {
        let mut statement = tx
            .prepare("SELECT embedding, eye_distance, sharpness, yaw FROM photo_faces WHERE path = ?1 ORDER BY id")
            .map_err(|e| e.to_string())?;
        let rows = statement
            .query_map(params![path], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)))
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<_, _>>().map_err(|e| e.to_string())?
    };
    let unchanged = existing.len() == new.len()
        && existing.iter().zip(&new).all(|(old, (face, bytes))| {
            old.0 == *bytes
                && old.1 == Some(face.eye_distance)
                && old.2 == Some(face.sharpness)
                && old.3 == Some(face.yaw)
        });
    if unchanged {
        return Ok(());
    }
    tx.execute("DELETE FROM photo_faces WHERE path = ?1", params![path])
        .map_err(|e| e.to_string())?;
    for (face, bytes) in new {
        let [x, y, w, h] = face.bbox;
        tx.execute(
            "INSERT INTO photo_faces (path, x, y, w, h, score, embedding, eye_distance, sharpness, yaw)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            params![path, x, y, w, h, face.score, bytes, face.eye_distance, face.sharpness, face.yaw],
        )
        .map_err(|e| e.to_string())?;
    }
    Ok(())
}

struct Centroid {
    id: i64,
    sum: Vec<f32>,
    unit: Vec<f32>,
    count: i64,
    touched: bool,
}

impl Centroid {
    fn new(id: i64, sum: Vec<f32>, count: i64) -> Self {
        let unit = normalized(&sum);
        Self { id, sum, unit, count, touched: false }
    }

    fn add(&mut self, embedding: &[f32]) {
        self.sum.iter_mut().zip(embedding).for_each(|(sum, value)| *sum += value);
        self.unit = normalized(&self.sum);
        self.count += 1;
        self.touched = true;
    }
}

fn normalized(values: &[f32]) -> Vec<f32> {
    let norm = values.iter().map(|v| v * v).sum::<f32>().sqrt();
    if norm == 0.0 {
        values.to_vec()
    } else {
        values.iter().map(|v| v / norm).collect()
    }
}

fn to_floats(bytes: &[u8]) -> Vec<f32> {
    bytes.chunks_exact(4).map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect()
}

fn to_bytes(values: &[f32]) -> Vec<u8> {
    values.iter().flat_map(|value| value.to_le_bytes()).collect()
}

fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

impl LibraryRepository {
    /// Give every face without a person to the best matching person, or to a new one.
    /// Returns whether anything changed.
    pub fn assign_people(&self) -> Result<bool, String> {
        self.with_transaction(|tx| {
            let unassigned: Vec<(i64, Vec<f32>)> = {
                let mut statement = tx
                    .prepare(&format!(
                        "SELECT id, embedding FROM photo_faces WHERE person_id IS NULL AND {} ORDER BY id",
                        groupable()
                    ))
                    .map_err(|e| e.to_string())?;
                let rows = statement
                    .query_map([], |row| Ok((row.get::<_, i64>(0)?, to_floats(&row.get::<_, Vec<u8>>(1)?))))
                    .map_err(|e| e.to_string())?;
                rows.collect::<Result<_, _>>().map_err(|e| e.to_string())?
            };
            if unassigned.is_empty() {
                return Ok(false);
            }
            let mut centroids: Vec<Centroid> = {
                let mut statement = tx
                    .prepare("SELECT id, centroid, face_count FROM people")
                    .map_err(|e| e.to_string())?;
                let rows = statement
                    .query_map([], |row| {
                        Ok(Centroid::new(row.get(0)?, to_floats(&row.get::<_, Vec<u8>>(1)?), row.get(2)?))
                    })
                    .map_err(|e| e.to_string())?;
                rows.collect::<Result<_, _>>().map_err(|e| e.to_string())?
            };
            for (face_id, embedding) in unassigned {
                let best = centroids
                    .iter()
                    .enumerate()
                    .filter(|(_, c)| c.unit.len() == embedding.len())
                    .map(|(index, c)| (index, c.unit.iter().zip(&embedding).map(|(a, b)| a * b).sum::<f32>()))
                    .max_by(|a, b| a.1.total_cmp(&b.1));
                let person = match best {
                    Some((index, similarity)) if similarity >= MATCH_THRESHOLD => {
                        centroids[index].add(&embedding);
                        centroids[index].id
                    }
                    _ => {
                        tx.execute(
                            "INSERT INTO people (name, created_at, centroid, face_count) VALUES (NULL, ?1, ?2, 1)",
                            params![now(), to_bytes(&embedding)],
                        )
                        .map_err(|e| e.to_string())?;
                        let id = tx.last_insert_rowid();
                        centroids.push(Centroid::new(id, embedding, 1));
                        id
                    }
                };
                tx.execute("UPDATE photo_faces SET person_id = ?1 WHERE id = ?2", params![person, face_id])
                    .map_err(|e| e.to_string())?;
            }
            for centroid in centroids.iter().filter(|c| c.touched) {
                tx.execute(
                    "UPDATE people SET centroid = ?1, face_count = ?2 WHERE id = ?3",
                    params![to_bytes(&centroid.sum), centroid.count, centroid.id],
                )
                .map_err(|e| e.to_string())?;
            }
            remove_unnamed_without_faces(tx)?;
            Ok(true)
        })
    }

    /// Whether faces are waiting to be grouped.
    pub fn has_unassigned_faces(&self) -> Result<bool, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.query_row(
            &format!("SELECT EXISTS(SELECT 1 FROM photo_faces WHERE person_id IS NULL AND {})", groupable()),
            [],
            |row| row.get(0),
        )
        .map_err(|e| e.to_string())
    }

    /// People worth listing, ordered by photo count. Hidden photos are left out unless asked for.
    pub fn people(&self, include_hidden: bool) -> Result<Vec<PersonSummary>, String> {
        let (hidden_photos, hidden_folders) = if include_hidden {
            (HashSet::new(), HashSet::new())
        } else {
            (self.hidden_items("photo")?, self.hidden_items("folder")?)
        };
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let names: HashMap<i64, Option<String>> = {
            let mut statement = conn.prepare("SELECT id, name FROM people").map_err(|e| e.to_string())?;
            let rows = statement
                .query_map([], |row| Ok((row.get::<_, i64>(0)?, row.get::<_, Option<String>>(1)?)))
                .map_err(|e| e.to_string())?;
            rows.collect::<Result<_, _>>().map_err(|e| e.to_string())?
        };
        struct Tally {
            paths: HashSet<String>,
            faces: usize,
            best: Option<(f32, FaceRef)>,
        }
        let mut tallies: HashMap<i64, Tally> = HashMap::new();
        let mut statement = conn
            .prepare("SELECT person_id, path, x, y, w, h, score FROM photo_faces WHERE person_id IS NOT NULL")
            .map_err(|e| e.to_string())?;
        let rows = statement
            .query_map([], |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    FaceRef { path: row.get(1)?, x: row.get(2)?, y: row.get(3)?, w: row.get(4)?, h: row.get(5)? },
                    row.get::<_, f32>(6)?,
                ))
            })
            .map_err(|e| e.to_string())?;
        for row in rows {
            let (person, face, score) = row.map_err(|e| e.to_string())?;
            if Self::photo_hidden_by(&face.path, &hidden_photos, &hidden_folders) {
                continue;
            }
            let tally = tallies.entry(person).or_insert_with(|| Tally { paths: HashSet::new(), faces: 0, best: None });
            tally.faces += 1;
            let quality = face.w * face.h * score;
            tally.paths.insert(face.path.clone());
            if tally.best.as_ref().map_or(true, |(best, _)| quality > *best) {
                tally.best = Some((quality, face));
            }
        }
        let mut people: Vec<PersonSummary> = tallies
            .into_iter()
            .filter_map(|(id, tally)| {
                let name = names.get(&id)?.clone();
                (name.is_some() || tally.paths.len() >= MIN_UNNAMED_PHOTOS).then(|| PersonSummary {
                    id,
                    name,
                    photo_count: tally.paths.len(),
                    face_count: tally.faces,
                    avatar: tally.best.map(|(_, face)| face),
                })
            })
            .collect();
        people.sort_by(|a, b| {
            match (&a.name, &b.name) {
                (Some(_), None) => std::cmp::Ordering::Less,
                (None, Some(_)) => std::cmp::Ordering::Greater,
                (Some(x), Some(y)) => b
                    .photo_count
                    .cmp(&a.photo_count)
                    .then_with(|| x.to_lowercase().cmp(&y.to_lowercase()))
                    .then(a.id.cmp(&b.id)),
                (None, None) => b.photo_count.cmp(&a.photo_count).then(a.id.cmp(&b.id)),
            }
        });
        Ok(people)
    }

    pub fn photo_faces(&self, path: &str) -> Result<Vec<PhotoFace>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut statement = conn
            .prepare(
                "SELECT f.id, f.path, f.x, f.y, f.w, f.h, f.person_id, p.name
                 FROM photo_faces f
                 LEFT JOIN people p ON p.id = f.person_id
                 WHERE f.path = ?1
                 ORDER BY f.y, f.x, f.id",
            )
            .map_err(|e| e.to_string())?;
        let rows = statement
            .query_map(params![path], |row| {
                Ok(PhotoFace {
                    id: row.get(0)?,
                    path: row.get(1)?,
                    x: row.get(2)?,
                    y: row.get(3)?,
                    w: row.get(4)?,
                    h: row.get(5)?,
                    person_id: row.get(6)?,
                    person_name: row.get(7)?,
                })
            })
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<_, _>>().map_err(|e| e.to_string())
    }

    pub fn photo_face(&self, id: i64) -> Result<PhotoFace, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.query_row(
            "SELECT f.id, f.path, f.x, f.y, f.w, f.h, f.person_id, p.name
             FROM photo_faces f
             LEFT JOIN people p ON p.id = f.person_id
             WHERE f.id = ?1",
            params![id],
            |row| {
                Ok(PhotoFace {
                    id: row.get(0)?,
                    path: row.get(1)?,
                    x: row.get(2)?,
                    y: row.get(3)?,
                    w: row.get(4)?,
                    h: row.get(5)?,
                    person_id: row.get(6)?,
                    person_name: row.get(7)?,
                })
            },
        )
        .map_err(|e| e.to_string())
    }

    pub fn delete_photo_face(&self, id: i64) -> Result<(), String> {
        self.with_transaction(|tx| {
            let person_id: Option<i64> = tx
                .query_row(
                    "SELECT person_id FROM photo_faces WHERE id = ?1",
                    params![id],
                    |row| row.get(0),
                )
                .map_err(|e| e.to_string())?;
            tx.execute("DELETE FROM photo_faces WHERE id = ?1", params![id])
                .map_err(|e| e.to_string())?;
            if let Some(person_id) = person_id {
                refresh_person_from_faces_tx(tx, person_id)?;
            }
            remove_unnamed_without_faces(tx)
        })
    }

    pub fn set_photo_face_person(&self, id: i64, person_id: Option<i64>) -> Result<(), String> {
        self.with_transaction(|tx| {
            let previous: Option<i64> = tx
                .query_row(
                    "SELECT person_id FROM photo_faces WHERE id = ?1",
                    params![id],
                    |row| row.get(0),
                )
                .map_err(|e| e.to_string())?;
            if let Some(target) = person_id {
                let exists: bool = tx
                    .query_row(
                        "SELECT EXISTS(SELECT 1 FROM people WHERE id = ?1)",
                        params![target],
                        |row| row.get(0),
                    )
                    .map_err(|e| e.to_string())?;
                if !exists {
                    return Err("person not found".into());
                }
            }
            tx.execute(
                "UPDATE photo_faces SET person_id = ?1 WHERE id = ?2",
                params![person_id, id],
            )
            .map_err(|e| e.to_string())?;
            if let Some(previous) = previous.filter(|previous| Some(*previous) != person_id) {
                refresh_person_from_faces_tx(tx, previous)?;
            }
            if let Some(person_id) = person_id.filter(|person_id| Some(*person_id) != previous) {
                refresh_person_from_faces_tx(tx, person_id)?;
            }
            remove_unnamed_without_faces(tx)
        })
    }

    pub fn person_photo_paths(&self, person_id: i64) -> Result<Vec<String>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut statement = conn
            .prepare("SELECT DISTINCT path FROM photo_faces WHERE person_id = ?1")
            .map_err(|e| e.to_string())?;
        let rows = statement
            .query_map(params![person_id], |row| row.get::<_, String>(0))
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<_, _>>().map_err(|e| e.to_string())
    }

    /// Name a person; an empty name clears it. Using the name of another person
    /// merges the two. Returns the id of the person that remains.
    pub fn rename_person(&self, person_id: i64, name: &str) -> Result<i64, String> {
        let name = name.trim();
        self.with_transaction(|tx| {
            if name.is_empty() {
                tx.execute("UPDATE people SET name = NULL WHERE id = ?1", params![person_id])
                    .map_err(|e| e.to_string())?;
                return Ok(person_id);
            }
            let same_name: Option<i64> = tx
                .query_row(
                    "SELECT id FROM people WHERE name = ?1 COLLATE NOCASE AND id != ?2 ORDER BY id LIMIT 1",
                    params![name, person_id],
                    |row| row.get(0),
                )
                .map(Some)
                .or_else(|error| match error {
                    rusqlite::Error::QueryReturnedNoRows => Ok(None),
                    other => Err(other),
                })
                .map_err(|e| e.to_string())?;
            let Some(target) = same_name else {
                tx.execute("UPDATE people SET name = ?1 WHERE id = ?2", params![name, person_id])
                    .map_err(|e| e.to_string())?;
                return Ok(person_id);
            };
            merge_people_tx(tx, person_id, target)?;
            Ok(target)
        })
    }
}

fn merge_people_tx(tx: &Transaction<'_>, from: i64, into: i64) -> Result<(), String> {
    let load = |id: i64| -> Result<(Vec<f32>, i64), String> {
        tx.query_row("SELECT centroid, face_count FROM people WHERE id = ?1", params![id], |row| {
            Ok((to_floats(&row.get::<_, Vec<u8>>(0)?), row.get::<_, i64>(1)?))
        })
        .map_err(|e| e.to_string())
    };
    let (from_sum, from_count) = load(from)?;
    let (mut sum, count) = load(into)?;
    if sum.len() == from_sum.len() {
        sum.iter_mut().zip(&from_sum).for_each(|(a, b)| *a += b);
    }
    tx.execute("UPDATE photo_faces SET person_id = ?1 WHERE person_id = ?2", params![into, from])
        .map_err(|e| e.to_string())?;
    tx.execute(
        "UPDATE people SET centroid = ?1, face_count = ?2 WHERE id = ?3",
        params![to_bytes(&sum), count + from_count, into],
    )
    .map_err(|e| e.to_string())?;
    tx.execute("DELETE FROM people WHERE id = ?1", params![from]).map_err(|e| e.to_string())?;
    Ok(())
}

fn remove_unnamed_without_faces(tx: &Transaction<'_>) -> Result<(), String> {
    tx.execute(
        "DELETE FROM people WHERE name IS NULL
         AND id NOT IN (SELECT DISTINCT person_id FROM photo_faces WHERE person_id IS NOT NULL)",
        [],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

fn refresh_person_from_faces_tx(tx: &Transaction<'_>, person_id: i64) -> Result<(), String> {
    let embeddings: Vec<Vec<f32>> = {
        let mut statement = tx
            .prepare("SELECT embedding FROM photo_faces WHERE person_id = ?1")
            .map_err(|e| e.to_string())?;
        let rows = statement
            .query_map(params![person_id], |row| Ok(to_floats(&row.get::<_, Vec<u8>>(0)?)))
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<_, _>>().map_err(|e| e.to_string())?
    };
    if embeddings.is_empty() {
        return Ok(());
    }
    let mut centroid = embeddings[0].clone();
    for embedding in &embeddings[1..] {
        if embedding.len() != centroid.len() {
            continue;
        }
        centroid.iter_mut().zip(embedding).for_each(|(sum, value)| *sum += value);
    }
    tx.execute(
        "UPDATE people SET centroid = ?1, face_count = ?2 WHERE id = ?3",
        params![to_bytes(&centroid), embeddings.len() as i64, person_id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use super::*;
    use crate::analysis::types::{DetectedFace, PhotoAnalysis};

    fn repository() -> (LibraryRepository, PathBuf) {
        let dir = std::env::temp_dir().join(format!("warble-people-{}", uuid::Uuid::new_v4()));
        let repo = LibraryRepository::open(&dir.join("library.db")).unwrap();
        repo.add_media_root("root", "Root").unwrap();
        (repo, dir)
    }

    /// A unit vector that is mostly along `axis`, tilted slightly by `tilt`.
    fn embedding(axis: usize, tilt: f32) -> Vec<f32> {
        let mut values = vec![0.0; 8];
        values[axis] = 1.0;
        values[(axis + 1) % 8] = tilt;
        normalized(&values)
    }

    fn photo_with_faces(repo: &LibraryRepository, path: &str, faces: &[Vec<f32>]) {
        let mut analysis = PhotoAnalysis::default();
        analysis.faces = Some(FaceAnalysis {
            faces: faces
                .iter()
                .enumerate()
                .map(|(i, e)| DetectedFace::new([0.1 * i as f32, 0.1, 0.2, 0.2], 0.9, e).with_quality(60.0, 200.0, 0.1))
                .collect(),
            ..FaceAnalysis::default()
        });
        repo.set_photo_analysis(path, &analysis).unwrap();
    }

    #[test]
    fn groups_similar_faces_and_lists_people_seen_twice() {
        let (repo, dir) = repository();
        photo_with_faces(&repo, "root/a.jpg", &[embedding(0, 0.1), embedding(3, 0.0)]);
        photo_with_faces(&repo, "root/b.jpg", &[embedding(0, 0.2)]);
        photo_with_faces(&repo, "root/c.jpg", &[embedding(3, 0.1)]);
        photo_with_faces(&repo, "root/d.jpg", &[embedding(5, 0.0)]);
        assert!(repo.has_unassigned_faces().unwrap());
        assert!(repo.assign_people().unwrap());
        assert!(!repo.assign_people().unwrap());

        let people = repo.people(false).unwrap();
        // The bystander in d.jpg is seen once and stays unlisted.
        assert_eq!(people.len(), 2);
        assert!(people.iter().all(|p| p.photo_count == 2 && p.name.is_none()));
        let first = repo.person_photo_paths(people[0].id).unwrap();
        assert_eq!(first.len(), 2);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn orders_named_people_before_unnamed_then_by_number_of_photos() {
        let (repo, dir) = repository();
        photo_with_faces(&repo, "root/a.jpg", &[embedding(0, 0.0)]);
        photo_with_faces(&repo, "root/b.jpg", &[embedding(0, 0.1)]);
        photo_with_faces(&repo, "root/c.jpg", &[embedding(0, 0.2)]);
        photo_with_faces(&repo, "root/d.jpg", &[embedding(4, 0.0)]);
        photo_with_faces(&repo, "root/e.jpg", &[embedding(4, 0.1)]);
        photo_with_faces(&repo, "root/f.jpg", &[embedding(4, 0.2)]);
        photo_with_faces(&repo, "root/g.jpg", &[embedding(6, 0.0)]);
        photo_with_faces(&repo, "root/h.jpg", &[embedding(6, 0.1)]);
        repo.assign_people().unwrap();
        let unnamed = repo.people(false).unwrap();
        let find_with_photo = |path: &str| {
            unnamed
                .iter()
                .find(|person| repo.person_photo_paths(person.id).unwrap().iter().any(|photo| photo == path))
                .unwrap()
                .id
        };
        let unnamed_person = find_with_photo("root/a.jpg");
        repo.rename_person(find_with_photo("root/g.jpg"), "Anna").unwrap();
        repo.rename_person(find_with_photo("root/d.jpg"), "Ben").unwrap();

        let people = repo.people(false).unwrap();
        assert_eq!(
            people
                .iter()
                .map(|person| (person.name.as_deref(), person.photo_count))
                .collect::<Vec<_>>(),
            [(Some("Ben"), 3), (Some("Anna"), 2), (None, 3)],
        );
        assert_eq!(people[2].id, unnamed_person);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn detected_faces_can_be_reassigned_and_deleted() {
        let (repo, dir) = repository();
        photo_with_faces(
            &repo,
            "root/a.jpg",
            &[embedding(0, 0.0), embedding(4, 0.0)],
        );
        photo_with_faces(&repo, "root/b.jpg", &[embedding(0, 0.1)]);
        photo_with_faces(&repo, "root/c.jpg", &[embedding(4, 0.1)]);
        repo.assign_people().unwrap();
        let faces = repo.photo_faces("root/a.jpg").unwrap();
        assert_eq!(faces.len(), 2);
        assert!(faces.iter().all(|face| face.person_id.is_some()));

        repo.set_photo_face_person(faces[0].id, faces[1].person_id).unwrap();
        let reassigned = repo.photo_faces("root/a.jpg").unwrap();
        assert_eq!(reassigned[0].person_id, reassigned[1].person_id);
        repo.delete_photo_face(reassigned[0].id).unwrap();
        assert_eq!(repo.photo_faces("root/a.jpg").unwrap().len(), 1);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn tiny_blurry_or_profile_faces_are_not_grouped() {
        let (repo, dir) = repository();
        for (path, quality) in [
            ("root/small.jpg", (20.0, 200.0, 0.0)),
            ("root/blurry.jpg", (60.0, 5.0, 0.0)),
            ("root/profile.jpg", (60.0, 200.0, 0.9)),
        ] {
            let mut analysis = PhotoAnalysis::default();
            analysis.faces = Some(FaceAnalysis {
                faces: vec![DetectedFace::new([0.1, 0.1, 0.2, 0.2], 0.9, &embedding(0, 0.0))
                    .with_quality(quality.0, quality.1, quality.2)],
                ..FaceAnalysis::default()
            });
            repo.set_photo_analysis(path, &analysis).unwrap();
        }
        assert!(!repo.has_unassigned_faces().unwrap());
        assert!(!repo.assign_people().unwrap());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn naming_keeps_people_across_rescans_and_the_same_name_merges() {
        let (repo, dir) = repository();
        photo_with_faces(&repo, "root/a.jpg", &[embedding(0, 0.0)]);
        photo_with_faces(&repo, "root/b.jpg", &[embedding(0, 0.1)]);
        photo_with_faces(&repo, "root/c.jpg", &[embedding(4, 0.0)]);
        photo_with_faces(&repo, "root/d.jpg", &[embedding(4, 0.1)]);
        repo.assign_people().unwrap();
        let people = repo.people(false).unwrap();
        let (anna, other) = (people[0].id, people[1].id);
        repo.rename_person(anna, "Anna").unwrap();

        // Reading the same sidecar again must not forget who is who.
        photo_with_faces(&repo, "root/a.jpg", &[embedding(0, 0.0)]);
        assert!(!repo.has_unassigned_faces().unwrap());
        assert_eq!(repo.people(false).unwrap()[0].name.as_deref(), Some("Anna"));

        // Naming the second person "anna" merges them into the first.
        assert_eq!(repo.rename_person(other, " anna ").unwrap(), anna);
        let merged = repo.people(false).unwrap();
        assert_eq!(merged.len(), 1);
        assert_eq!((merged[0].photo_count, merged[0].face_count), (4, 4));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn named_people_outlive_their_photos_and_unnamed_ones_do_not() {
        let (repo, dir) = repository();
        photo_with_faces(&repo, "root/a.jpg", &[embedding(0, 0.0)]);
        photo_with_faces(&repo, "root/b.jpg", &[embedding(0, 0.1)]);
        photo_with_faces(&repo, "root/c.jpg", &[embedding(2, 0.0)]);
        repo.assign_people().unwrap();
        let anna = repo.people(false).unwrap()[0].id;
        repo.rename_person(anna, "Anna").unwrap();

        repo.delete_photo_paths(&["root/a.jpg".into(), "root/b.jpg".into(), "root/c.jpg".into()]).unwrap();
        assert!(repo.people(false).unwrap().is_empty());
        // Her photos come back (folder added again): she is recognised and keeps her name.
        photo_with_faces(&repo, "root/a.jpg", &[embedding(0, 0.0)]);
        repo.assign_people().unwrap();
        let people = repo.people(false).unwrap();
        assert_eq!((people[0].id, people[0].name.as_deref()), (anna, Some("Anna")));
        let _ = std::fs::remove_dir_all(dir);
    }
}
