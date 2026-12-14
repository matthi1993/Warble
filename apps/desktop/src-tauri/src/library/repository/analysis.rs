//! SQLite index of photo analysis results: one `photo_analysis` row per photo
//! plus queryable `photo_tags`. The Warble sidecar is the portable source.

use std::collections::HashMap;

use rusqlite::{params, Connection, Transaction};

use super::{people, LibraryRepository};
use crate::analysis::types::{Features, PhotoAnalysis, PhotoTags, ANALYSIS_VERSION, KIND_OBJECT};

pub(super) fn migrate_to_v15(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS photo_analysis (
            path TEXT PRIMARY KEY,
            version INTEGER NOT NULL,
            analyzed_at INTEGER NOT NULL,
            models TEXT NOT NULL,
            embedding BLOB
        );
        CREATE TABLE IF NOT EXISTS photo_tags (
            path TEXT NOT NULL,
            kind TEXT NOT NULL,
            tag TEXT NOT NULL,
            score REAL NOT NULL,
            PRIMARY KEY (path, kind, tag)
        );
        CREATE INDEX IF NOT EXISTS photo_tags_tag ON photo_tags (kind, tag);
        INSERT OR IGNORE INTO schema_version (version) VALUES (15);",
    )
    .map_err(|e| e.to_string())
}

pub(super) fn migrate_to_v16(conn: &Connection) -> Result<(), String> {
    let has_column: bool = conn
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM pragma_table_info('photo_analysis') WHERE name = 'faces_version')",
            [],
            |row| row.get(0),
        )
        .map_err(|e| e.to_string())?;
    if !has_column {
        conn.execute_batch("ALTER TABLE photo_analysis ADD COLUMN faces_version INTEGER;")
            .map_err(|e| e.to_string())?;
    }
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS people (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT,
            created_at INTEGER NOT NULL,
            -- Sum of the embeddings of the person's faces, so a named person
            -- is still recognised after their photos were removed.
            centroid BLOB NOT NULL,
            face_count INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS photo_faces (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            path TEXT NOT NULL,
            x REAL NOT NULL,
            y REAL NOT NULL,
            w REAL NOT NULL,
            h REAL NOT NULL,
            score REAL NOT NULL,
            embedding BLOB NOT NULL,
            person_id INTEGER
        );
        CREATE INDEX IF NOT EXISTS photo_faces_path ON photo_faces (path);
        CREATE INDEX IF NOT EXISTS photo_faces_person ON photo_faces (person_id);
        INSERT OR IGNORE INTO schema_version (version) VALUES (16);",
    )
    .map_err(|e| e.to_string())
}

pub(super) fn migrate_to_v17(conn: &Connection) -> Result<(), String> {
    for column in ["eye_distance", "sharpness", "yaw"] {
        let has_column: bool = conn
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM pragma_table_info('photo_faces') WHERE name = ?1)",
                params![column],
                |row| row.get(0),
            )
            .map_err(|e| e.to_string())?;
        if !has_column {
            conn.execute_batch(&format!("ALTER TABLE photo_faces ADD COLUMN {column} REAL;"))
                .map_err(|e| e.to_string())?;
        }
    }
    conn.execute_batch("INSERT OR IGNORE INTO schema_version (version) VALUES (17);")
        .map_err(|e| e.to_string())
}

/// Queryable image metrics next to the analysis row: `quality` ranks good
/// photos, `dhash` and `layout` find similar-looking ones.
pub(super) fn migrate_to_v18(conn: &Connection) -> Result<(), String> {
    for (column, kind) in [
        ("quality", "REAL"),
        ("sharpness", "REAL"),
        ("brightness", "REAL"),
        ("contrast", "REAL"),
        ("colorfulness", "REAL"),
        ("dhash", "INTEGER"),
        ("layout", "BLOB"),
    ] {
        let has_column: bool = conn
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM pragma_table_info('photo_analysis') WHERE name = ?1)",
                params![column],
                |row| row.get(0),
            )
            .map_err(|e| e.to_string())?;
        if !has_column {
            conn.execute_batch(&format!("ALTER TABLE photo_analysis ADD COLUMN {column} {kind};"))
                .map_err(|e| e.to_string())?;
        }
    }
    conn.execute_batch(
        "CREATE INDEX IF NOT EXISTS photo_analysis_quality ON photo_analysis (quality);
         INSERT OR IGNORE INTO schema_version (version) VALUES (18);",
    )
    .map_err(|e| e.to_string())
}

impl LibraryRepository {
    pub fn set_photo_analysis(&self, path: &str, analysis: &PhotoAnalysis) -> Result<(), String> {
        self.with_transaction(|tx| Self::set_photo_analysis_tx(tx, path, analysis))
    }

    pub(crate) fn set_photo_analysis_tx(
        tx: &Transaction<'_>,
        path: &str,
        analysis: &PhotoAnalysis,
    ) -> Result<(), String> {
        let metrics = analysis.metrics.as_ref();
        tx.execute(
            "INSERT INTO photo_analysis (path, version, analyzed_at, models, embedding, faces_version,
                                         quality, sharpness, brightness, contrast, colorfulness, dhash, layout)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
             ON CONFLICT(path) DO UPDATE SET
                version = excluded.version,
                analyzed_at = excluded.analyzed_at,
                models = excluded.models,
                embedding = excluded.embedding,
                faces_version = excluded.faces_version,
                quality = excluded.quality,
                sharpness = excluded.sharpness,
                brightness = excluded.brightness,
                contrast = excluded.contrast,
                colorfulness = excluded.colorfulness,
                dhash = excluded.dhash,
                layout = excluded.layout",
            params![
                path,
                analysis.version,
                analysis.analyzed_at,
                analysis.models.join(","),
                analysis.embedding_bytes(),
                analysis.faces.as_ref().map(|faces| faces.version),
                metrics.map(|m| m.quality()),
                metrics.map(|m| m.sharpness),
                metrics.map(|m| m.brightness),
                metrics.map(|m| m.contrast),
                metrics.map(|m| m.colorfulness),
                // SQLite integers are signed; the bits are kept as they are.
                metrics.and_then(|m| m.dhash_bits()).map(|bits| bits as i64),
                metrics.and_then(|m| m.layout_bytes()),
            ],
        )
        .map_err(|e| e.to_string())?;
        people::replace_faces_tx(tx, path, analysis.faces.as_ref())?;
        tx.execute("DELETE FROM photo_tags WHERE path = ?1", params![path])
            .map_err(|e| e.to_string())?;
        for (kind, tag, score) in analysis.tag_rows() {
            tx.execute(
                "INSERT INTO photo_tags (path, kind, tag, score) VALUES (?1, ?2, ?3, ?4)",
                params![path, kind, tag, score],
            )
            .map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    pub(crate) fn delete_photo_analysis_tx(tx: &Transaction<'_>, path: &str) -> Result<(), String> {
        for table in ["photo_analysis", "photo_tags", "photo_faces"] {
            tx.execute(&format!("DELETE FROM {table} WHERE path = ?1"), params![path])
                .map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    /// Tags of every photo analysed with the current pipeline, including
    /// photos without any tag so the frontend knows they are done.
    pub fn photo_tag_index(&self) -> Result<Vec<PhotoTags>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut photos: HashMap<String, PhotoTags> = HashMap::new();
        let mut analysed = conn
            .prepare("SELECT path, models, faces_version FROM photo_analysis WHERE version = ?1")
            .map_err(|e| e.to_string())?;
        let rows = analysed
            .query_map(params![ANALYSIS_VERSION], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?, row.get::<_, Option<u32>>(2)?))
            })
            .map_err(|e| e.to_string())?;
        for row in rows {
            let (path, models, faces_version) = row.map_err(|e| e.to_string())?;
            let done = Features::completed(models.split(','), faces_version);
            photos.insert(
                path.clone(),
                PhotoTags {
                    path,
                    objects: Vec::new(),
                    scenes: Vec::new(),
                    missing_stages: Features::ALL.without(done).names(),
                },
            );
        }
        let mut tags = conn
            .prepare("SELECT path, kind, tag FROM photo_tags ORDER BY path, score DESC")
            .map_err(|e| e.to_string())?;
        let rows = tags
            .query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?, row.get::<_, String>(2)?)))
            .map_err(|e| e.to_string())?;
        for row in rows {
            let (path, kind, tag) = row.map_err(|e| e.to_string())?;
            if let Some(photo) = photos.get_mut(&path) {
                if kind == KIND_OBJECT {
                    photo.objects.push(tag);
                } else {
                    photo.scenes.push(tag);
                }
            }
        }
        Ok(photos.into_values().collect())
    }
}

#[cfg(test)]
mod tests {
    use crate::analysis::types::{DetectedObject, ImageMetrics, PhotoAnalysis, SceneTag};
    use crate::library::LibraryRepository;

    #[test]
    fn indexes_current_analysis_and_replaces_tags() {
        let dir = std::env::temp_dir().join(format!("warble-analysis-{}", uuid::Uuid::new_v4()));
        let repo = LibraryRepository::open(&dir.join("library.db")).unwrap();
        let root = repo.add_media_root("root", "Root").unwrap();
        let path = format!("{}/a.jpg", root.id);
        let mut analysis = PhotoAnalysis {
            objects: vec![DetectedObject { label: "dog".into(), score: 0.9, bbox: [0.0; 4] }],
            scenes: vec![SceneTag { label: "beach".into(), score: 0.7 }],
            ..PhotoAnalysis::default()
        };
        analysis.set_embedding(&[1.0, 0.0]);
        repo.set_photo_analysis(&path, &analysis).unwrap();
        let index = repo.photo_tag_index().unwrap();
        assert_eq!(index.len(), 1);
        assert_eq!((index[0].objects.as_slice(), index[0].scenes.as_slice()), (&["dog".to_string()][..], &["beach".to_string()][..]));
        // No model ran for this analysis, so every stage is still to do.
        assert_eq!(index[0].missing_stages, ["objects", "scenes", "faces", "metrics"]);

        let mut measured = PhotoAnalysis::default();
        measured.metrics = Some(ImageMetrics { sharpness: 120.0, dhash: "ff00000000000001".into(), ..ImageMetrics::default() });
        repo.set_photo_analysis(&path, &measured).unwrap();
        let (quality, hash): (f32, i64) = repo
            .conn
            .lock()
            .unwrap()
            .query_row("SELECT quality, dhash FROM photo_analysis WHERE path = ?1", [&path], |row| Ok((row.get(0)?, row.get(1)?)))
            .unwrap();
        assert!(quality > 0.0);
        assert_eq!(hash as u64, 0xff00_0000_0000_0001);

        repo.set_photo_analysis(&path, &PhotoAnalysis::default()).unwrap();
        let index = repo.photo_tag_index().unwrap();
        assert!(index[0].objects.is_empty() && index[0].scenes.is_empty());
        let _ = std::fs::remove_dir_all(dir);
    }
}
