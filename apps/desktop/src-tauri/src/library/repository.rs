//! SQLite-backed persistence for the device-local library catalog.
//!
//! The database stores only metadata — image files themselves stay on disk
//! and are referenced by `<media-root UUID>/<relative path>` keys.

use std::collections::HashSet;
use std::path::Path;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::{params, Connection};

use crate::imaging::filter_metadata::PhotoFilterMetadata;

mod analysis;
mod people;

pub use people::{PersonSummary, PhotoFace};

#[derive(Debug, Clone)]
pub struct MediaRoot {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PhotoSourceState {
    pub image_mtime_ns: i64,
    pub image_size: i64,
    pub xmp_mtime_ns: Option<i64>,
    pub xmp_size: Option<i64>,
    pub warble_mtime_ns: Option<i64>,
    pub warble_size: Option<i64>,
}

pub struct LibraryRepository {
    conn: Mutex<Connection>,
}

impl LibraryRepository {
    pub fn open(path: &Path) -> Result<Self, String> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let conn = Connection::open(path).map_err(|e| e.to_string())?;
        let repo = Self {
            conn: Mutex::new(conn),
        };
        repo.migrate()?;
        Ok(repo)
    }

    /// Execute several related catalog updates in one SQLite transaction.
    /// This is used when hydrating many sidecars after a filesystem scan.
    pub fn with_transaction<T>(
        &self,
        operation: impl FnOnce(&rusqlite::Transaction<'_>) -> Result<T, String>,
    ) -> Result<T, String> {
        let mut conn = self.conn.lock().map_err(|e| e.to_string())?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        let result = operation(&tx)?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(result)
    }

    fn migrate(&self) -> Result<(), String> {
        let mut conn = self.conn.lock().map_err(|e| e.to_string())?;

        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS schema_version (
                version INTEGER PRIMARY KEY
            );",
        )
        .map_err(|e| e.to_string())?;

        let current: i64 = conn
            .query_row(
                "SELECT COALESCE(MAX(version), 0) FROM schema_version",
                [],
                |row| row.get(0),
            )
            .map_err(|e| e.to_string())?;

        if current < 1 {
            conn.execute_batch(
                "CREATE TABLE imported_folders (
                    path        TEXT PRIMARY KEY,
                    imported_at INTEGER NOT NULL
                );
                INSERT INTO schema_version (version) VALUES (1);",
            )
            .map_err(|e| e.to_string())?;
        }

        if current < 2 {
            conn.execute_batch(
                "CREATE TABLE app_settings (
                    key   TEXT PRIMARY KEY,
                    value TEXT NOT NULL
                );
                INSERT INTO schema_version (version) VALUES (2);",
            )
            .map_err(|e| e.to_string())?;
        }

        if current < 3 {
            conn.execute_batch(
                "CREATE TABLE photo_variants (
                    path    TEXT PRIMARY KEY,
                    format  TEXT NOT NULL,
                    variant TEXT NOT NULL
                );
                INSERT INTO schema_version (version) VALUES (3);",
            )
            .map_err(|e| e.to_string())?;
        }

        if current < 4 {
            // Per-photo non-destructive edits, stored as opaque JSON
            // (currently a `CropEdit` payload). Keyed by the photo's
            // primary file path, so a JPEG with both a `base` and
            // `(1)` variant share an edit row only if the user
            // explicitly addresses each — but for now the UI only
            // edits the path being viewed.
            conn.execute_batch(
                "CREATE TABLE photo_edits (
                    path  TEXT PRIMARY KEY,
                    edits TEXT NOT NULL
                );
                INSERT INTO schema_version (version) VALUES (4);",
            )
            .map_err(|e| e.to_string())?;
        }

        if current < 5 {
            // Cached EXIF metadata so we don't reopen + re-parse the
            // source file on every detail-panel display or HD/full
            // image render. Invalidated by `(file_mtime, file_size)`
            // changing — same coarse check the on-disk image caches
            // use.
            conn.execute_batch(
                "CREATE TABLE photo_exif (
                    path        TEXT PRIMARY KEY,
                    file_mtime  INTEGER NOT NULL,
                    file_size   INTEGER NOT NULL,
                    orientation INTEGER NOT NULL DEFAULT 1,
                    metadata    TEXT NOT NULL
                );
                INSERT INTO schema_version (version) VALUES (5);",
            )
            .map_err(|e| e.to_string())?;
        }

        if current < 6 {
            // Per-photo star rating (0..=5) and color label
            // (`green`/`blue`/`yellow`/`orange`/`red` or empty).
            // Keyed by primary file path. A `rating = 0` and empty
            // `label` row is equivalent to "no rating row" — the
            // command layer deletes such rows.
            conn.execute_batch(
                "CREATE TABLE photo_ratings (
                    path   TEXT PRIMARY KEY,
                    rating INTEGER NOT NULL DEFAULT 0,
                    label  TEXT NOT NULL DEFAULT ''
                );
                INSERT INTO schema_version (version) VALUES (6);",
            )
            .map_err(|e| e.to_string())?;
        }

        if current < 7 {
            // Track when the user last rated/labelled a photo.
            // Stored as Unix epoch seconds; 0 for legacy rows that
            // pre-date this column.
            conn.execute_batch(
                "ALTER TABLE photo_ratings
                    ADD COLUMN rated_at INTEGER NOT NULL DEFAULT 0;
                INSERT INTO schema_version (version) VALUES (7);",
            )
            .map_err(|e| e.to_string())?;
        }

        if current < 8 {
            migrate_to_v8(&mut conn)?;
        }

        if current < 9 {
            conn.execute_batch(
                "CREATE TABLE photo_source_state (
                    path TEXT PRIMARY KEY,
                    image_mtime_ns INTEGER NOT NULL,
                    image_size INTEGER NOT NULL,
                    xmp_mtime_ns INTEGER,
                    xmp_size INTEGER,
                    warble_mtime_ns INTEGER,
                    warble_size INTEGER
                );
                INSERT INTO schema_version (version) VALUES (9);",
            )
            .map_err(|e| e.to_string())?;
        }

        if current < 10 {
            conn.execute_batch(
                "CREATE TABLE albums (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    description TEXT NOT NULL DEFAULT ''
                );
                CREATE TABLE album_photos (
                    album_id TEXT NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
                    photo_path TEXT NOT NULL,
                    PRIMARY KEY (album_id, photo_path)
                );
                INSERT INTO schema_version (version) VALUES (10);",
            )
            .map_err(|e| e.to_string())?;
        }

        if current < 11 {
            conn.execute_batch(
                "CREATE TABLE catalog_roots (
                    root_id TEXT PRIMARY KEY,
                    snapshot TEXT NOT NULL
                );
                INSERT INTO schema_version (version) VALUES (11);",
            )
            .map_err(|e| e.to_string())?;
        }

        if current < 12 {
            migrate_to_v12(&mut conn)?;
        }

        let has_v13 = conn
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM schema_version WHERE version = 13)",
                [],
                |row| row.get::<_, bool>(0),
            )
            .map_err(|e| e.to_string())?;
        if !has_v13 {
            migrate_to_v13(&mut conn)?;
        }

        if current < 14 {
            conn.execute_batch(
                "CREATE TABLE IF NOT EXISTS hidden_items (
                    item_type TEXT NOT NULL,
                    item_id TEXT NOT NULL,
                    PRIMARY KEY (item_type, item_id)
                );
                INSERT OR IGNORE INTO schema_version (version) VALUES (14);",
            )
            .map_err(|e| e.to_string())?;
        }

        if current < 15 {
            analysis::migrate_to_v15(&conn)?;
        }

        if current < 16 {
            analysis::migrate_to_v16(&conn)?;
        }

        if current < 17 {
            analysis::migrate_to_v17(&conn)?;
        }

        if current < 18 {
            analysis::migrate_to_v18(&conn)?;
        }

        Ok(())
    }

    pub fn hidden_items(&self, item_type: &str) -> Result<HashSet<String>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare("SELECT item_id FROM hidden_items WHERE item_type = ?1")
            .map_err(|e| e.to_string())?;
        let values = stmt
            .query_map(params![item_type], |row| row.get::<_, String>(0))
            .map_err(|e| e.to_string())?
            .collect::<Result<HashSet<_>, _>>()
            .map_err(|e| e.to_string())?;
        Ok(values)
    }

    pub fn set_hidden(&self, item_type: &str, item_id: &str, hidden: bool) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let result = if hidden {
            conn.execute(
                "INSERT OR IGNORE INTO hidden_items (item_type, item_id) VALUES (?1, ?2)",
                params![item_type, item_id],
            )
        } else {
            conn.execute(
                "DELETE FROM hidden_items WHERE item_type = ?1 AND item_id = ?2",
                params![item_type, item_id],
            )
        };
        result.map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn photo_hidden_by(
        path: &str,
        hidden_photos: &HashSet<String>,
        hidden_folders: &HashSet<String>,
    ) -> bool {
        if hidden_photos.contains(path) || hidden_folders.contains(path) {
            return true;
        }
        // A photo below a hidden folder has that folder as one of its path prefixes.
        let mut end = path.len();
        while let Some(slash) = path[..end].rfind('/') {
            if hidden_folders.contains(&path[..slash]) {
                return true;
            }
            end = slash;
        }
        false
    }

    pub fn catalog_roots(&self) -> Result<Vec<super::LibraryCatalog>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut statement = conn
            .prepare(
                "SELECT snapshot FROM catalog_roots WHERE root_id IN (SELECT id FROM media_roots)",
            )
            .map_err(|e| e.to_string())?;
        let rows = statement
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(|e| e.to_string())?;
        rows.map(|row| {
            serde_json::from_str(&row.map_err(|e| e.to_string())?).map_err(|e| e.to_string())
        })
        .collect()
    }

    pub fn save_catalog_root(
        &self,
        root_id: &str,
        catalog: &super::LibraryCatalog,
    ) -> Result<(), String> {
        let snapshot =
            serde_json::to_string(&catalog.root_snapshot(root_id)).map_err(|e| e.to_string())?;
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO catalog_roots (root_id, snapshot)
             SELECT ?1, ?2 WHERE EXISTS (SELECT 1 FROM media_roots WHERE id = ?1)
             ON CONFLICT(root_id) DO UPDATE SET snapshot = excluded.snapshot",
            params![root_id, snapshot],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn albums(&self) -> Result<Vec<(String, String, String, i64)>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT a.id, a.name, a.description,
                    COUNT(CASE WHEN p.photo_path IS NOT NULL AND NOT EXISTS (
                        SELECT 1 FROM hidden_items h
                        WHERE (h.item_type = 'photo' AND h.item_id = p.photo_path)
                           OR (h.item_type = 'folder'
                               AND (p.photo_path = h.item_id
                                    OR p.photo_path LIKE h.item_id || '/%'))
                    ) THEN 1 END)
             FROM albums a LEFT JOIN album_photos p ON p.album_id = a.id
             GROUP BY a.id ORDER BY a.name COLLATE NOCASE, a.id",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
            })
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        Ok(rows)
    }

    pub fn create_album(&self, name: &str, description: &str) -> Result<String, String> {
        let id = uuid::Uuid::new_v4().to_string();
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO albums (id, name, description) VALUES (?1, ?2, ?3)",
            params![id, name, description],
        )
        .map_err(|e| e.to_string())?;
        Ok(id)
    }

    pub fn update_album(&self, id: &str, name: &str, description: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        if conn
            .execute(
                "UPDATE albums SET name = ?2, description = ?3 WHERE id = ?1",
                params![id, name, description],
            )
            .map_err(|e| e.to_string())?
            == 0
        {
            return Err("Album not found".into());
        }
        Ok(())
    }

    pub fn delete_album(&self, id: &str) -> Result<(), String> {
        self.with_transaction(|tx| {
            tx.execute("DELETE FROM album_photos WHERE album_id = ?1", params![id])
                .map_err(|e| e.to_string())?;
            tx.execute("DELETE FROM albums WHERE id = ?1", params![id])
                .map_err(|e| e.to_string())?;
            Ok(())
        })
    }

    pub fn album_photo_paths(&self, id: &str) -> Result<Vec<String>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare("SELECT photo_path FROM album_photos WHERE album_id = ?1")
            .map_err(|e| e.to_string())?;
        let paths = stmt
            .query_map(params![id], |row| row.get(0))
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        Ok(paths)
    }

    pub fn add_photos_to_album(&self, id: &str, paths: &[String]) -> Result<(), String> {
        self.with_transaction(|tx| {
            let exists: bool = tx
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM albums WHERE id = ?1)",
                    params![id],
                    |row| row.get(0),
                )
                .map_err(|e| e.to_string())?;
            if !exists {
                return Err("Album not found".into());
            }
            for path in paths {
                tx.execute(
                    "INSERT OR IGNORE INTO album_photos (album_id, photo_path) VALUES (?1, ?2)",
                    params![id, path],
                )
                .map_err(|e| e.to_string())?;
            }
            Ok(())
        })
    }

    /// Return every persisted (path, rating, label, rated_at) row.
    pub fn all_photo_ratings(&self) -> Result<Vec<(String, i64, String, i64)>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare("SELECT path, rating, label, rated_at FROM photo_ratings")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, i64>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, i64>(3)?,
                ))
            })
            .map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r.map_err(|e| e.to_string())?);
        }
        Ok(out)
    }

    pub fn set_photo_rating_row(
        &self,
        path: &str,
        rating: i64,
        label: &str,
        rated_at: i64,
    ) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO photo_ratings (path, rating, label, rated_at)
                 VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(path) DO UPDATE SET
                 rating   = excluded.rating,
                 label    = excluded.label,
                 rated_at = excluded.rated_at",
            params![path, rating, label, rated_at],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn delete_photo_rating(&self, path: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM photo_ratings WHERE path = ?1", params![path])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    /// Read a cached EXIF row (if any) along with the file fingerprint
    /// it was captured for.
    pub fn get_photo_exif(&self, path: &str) -> Result<Option<(i64, i64, u32, String)>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let row = conn
            .query_row(
                "SELECT file_mtime, file_size, orientation, metadata
                   FROM photo_exif WHERE path = ?1",
                params![path],
                |row| {
                    Ok((
                        row.get::<_, i64>(0)?,
                        row.get::<_, i64>(1)?,
                        row.get::<_, i64>(2)? as u32,
                        row.get::<_, String>(3)?,
                    ))
                },
            )
            .map(Some)
            .or_else(|e| match e {
                rusqlite::Error::QueryReturnedNoRows => Ok(None),
                other => Err(other.to_string()),
            })?;
        Ok(row)
    }

    /// Last locally indexed source identity, used only to look up offline previews.
    pub fn photo_cache_fingerprint(&self, path: &str) -> Result<Option<(u64, u128)>, String> {
        use rusqlite::OptionalExtension;
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.query_row(
            "SELECT file_size, file_mtime FROM photo_exif WHERE path = ?1
             UNION ALL
             SELECT image_size, image_mtime_ns FROM photo_source_state WHERE path = ?1
             LIMIT 1",
            params![path],
            |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?)),
        )
        .optional()
        .map_err(|e| e.to_string())?
        .map(|(size, mtime)| {
            Ok((
                u64::try_from(size).map_err(|e| e.to_string())?,
                u128::try_from(mtime).map_err(|e| e.to_string())?,
            ))
        })
        .transpose()
    }

    /// Upsert the EXIF cache row for `path`. `metadata_json` is the
    /// serialized [`crate::imaging::exif::ExifMetadata`].
    pub fn set_photo_exif(
        &self,
        path: &str,
        file_mtime: i64,
        file_size: i64,
        orientation: u32,
        metadata_json: &str,
    ) -> Result<(), String> {
        let metadata = serde_json::from_str(metadata_json).map_err(|e| e.to_string())?;
        let filter = PhotoFilterMetadata::from_exif(path.to_string(), &metadata);
        let mut conn = self.conn.lock().map_err(|e| e.to_string())?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        set_photo_exif_tx(
            &tx,
            path,
            file_mtime,
            file_size,
            orientation,
            metadata_json,
        )?;
        upsert_photo_filter_metadata_tx(&tx, &filter)?;
        tx.commit().map_err(|e| e.to_string())
    }

    pub fn all_indexed_photo_filter_metadata(&self) -> Result<Vec<PhotoFilterMetadata>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT path, camera, lens, focal_length_mm, date_taken, capture_time
                 FROM photo_metadata_index",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                Ok(PhotoFilterMetadata {
                    path: row.get(0)?,
                    camera: row.get(1)?,
                    lens: row.get(2)?,
                    focal_length_mm: row.get(3)?,
                    date_taken: row.get(4)?,
                    capture_time: row.get(5)?,
                })
            })
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())
    }

    pub(crate) fn set_photo_exif_tx(
        tx: &rusqlite::Transaction<'_>,
        path: &str,
        file_mtime: i64,
        file_size: i64,
        orientation: u32,
        metadata_json: &str,
    ) -> Result<(), String> {
        let metadata = serde_json::from_str(metadata_json).map_err(|e| e.to_string())?;
        set_photo_exif_tx(tx, path, file_mtime, file_size, orientation, metadata_json)?;
        upsert_photo_filter_metadata_tx(
            tx,
            &PhotoFilterMetadata::from_exif(path.to_string(), &metadata),
        )
    }

}

fn set_photo_exif_tx(
    tx: &rusqlite::Transaction<'_>,
    path: &str,
    file_mtime: i64,
    file_size: i64,
    orientation: u32,
    metadata_json: &str,
) -> Result<(), String> {
    tx.execute(
            "INSERT INTO photo_exif (path, file_mtime, file_size, orientation, metadata)
                 VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(path) DO UPDATE SET
                 file_mtime  = excluded.file_mtime,
                 file_size   = excluded.file_size,
                 orientation = excluded.orientation,
                 metadata    = excluded.metadata",
            params![
                path,
                file_mtime,
                file_size,
                orientation as i64,
                metadata_json
            ],
        )
        .map_err(|e| e.to_string())?;
    Ok(())
}

fn upsert_photo_filter_metadata_tx(
    tx: &rusqlite::Transaction<'_>,
    metadata: &PhotoFilterMetadata,
) -> Result<(), String> {
    tx.execute(
        "INSERT INTO photo_metadata_index
            (path, camera, lens, focal_length_mm, date_taken, capture_time)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(path) DO UPDATE SET
            camera = excluded.camera,
            lens = excluded.lens,
            focal_length_mm = excluded.focal_length_mm,
            date_taken = excluded.date_taken,
            capture_time = excluded.capture_time",
        params![
            metadata.path,
            metadata.camera,
            metadata.lens,
            metadata.focal_length_mm,
            metadata.date_taken,
            metadata.capture_time,
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

impl LibraryRepository {
    /// Return every persisted (path → edits-json) row.
    pub fn all_photo_edits(&self) -> Result<Vec<(String, String)>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare("SELECT path, edits FROM photo_edits")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })
            .map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r.map_err(|e| e.to_string())?);
        }
        Ok(out)
    }

    pub fn was_warble_sidecar_indexed(&self, path: &str) -> Result<bool, String> {
        let conn = self.conn.lock().map_err(|error| error.to_string())?;
        conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM photo_source_state
                           WHERE path = ?1 AND warble_mtime_ns IS NOT NULL)",
            params![path],
            |row| row.get(0),
        )
        .map_err(|error| error.to_string())
    }

    pub fn set_photo_edit(&self, path: &str, edits_json: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO photo_edits (path, edits) VALUES (?1, ?2)
             ON CONFLICT(path) DO UPDATE SET edits = excluded.edits",
            params![path, edits_json],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn delete_photo_edit(&self, path: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM photo_edits WHERE path = ?1", params![path])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    /// Return every persisted (path → format, variant) override.
    pub fn all_photo_variants(&self) -> Result<Vec<(String, String, String)>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare("SELECT path, format, variant FROM photo_variants")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                ))
            })
            .map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r.map_err(|e| e.to_string())?);
        }
        Ok(out)
    }

    pub fn prune_missing_photos(
        &self,
        folder_key: &str,
        recursive: bool,
        discovered: &HashSet<String>,
    ) -> Result<bool, String> {
        self.with_transaction(|tx| {
            let keys = {
                let mut stmt = tx
                    .prepare(
                        "SELECT path FROM photo_source_state
                         UNION SELECT path FROM photo_exif
                         UNION SELECT path FROM photo_metadata_index
                         UNION SELECT path FROM photo_edits
                         UNION SELECT path FROM photo_analysis
                         UNION SELECT path FROM photo_faces
                         UNION SELECT path FROM photo_ratings
                         UNION SELECT path FROM photo_variants
                         UNION SELECT photo_path FROM album_photos",
                    )
                    .map_err(|error| error.to_string())?;
                let rows = stmt
                    .query_map([], |row| row.get::<_, String>(0))
                    .map_err(|error| error.to_string())?;
                rows.collect::<Result<Vec<_>, _>>()
                    .map_err(|error| error.to_string())?
            };
            let mut removed = false;
            for key in keys {
                let parent = Path::new(&key).parent();
                let folder = Path::new(folder_key);
                let in_scope = parent.is_some_and(|parent| {
                    parent == folder || (recursive && parent.starts_with(folder))
                });
                if !in_scope || discovered.contains(&key) {
                    continue;
                }
                for table in [
                    "photo_source_state",
                    "photo_exif",
                    "photo_metadata_index",
                    "photo_edits",
                    "photo_analysis",
                    "photo_tags",
                    "photo_faces",
                    "photo_ratings",
                    "photo_variants",
                ] {
                    tx.execute(
                        &format!("DELETE FROM {table} WHERE path = ?1"),
                        params![key],
                    )
                    .map_err(|error| error.to_string())?;
                }
                tx.execute(
                    "DELETE FROM album_photos WHERE photo_path = ?1",
                    params![key],
                )
                .map_err(|error| error.to_string())?;
                tx.execute(
                    "DELETE FROM hidden_items WHERE item_type = 'photo' AND item_id = ?1",
                    params![key],
                )
                .map_err(|error| error.to_string())?;
                removed = true;
            }
            Ok(removed)
        })
    }

    pub fn delete_photo_paths(&self, paths: &[String]) -> Result<(), String> {
        self.with_transaction(|tx| {
            let mut effects = read_setting(tx, "photo_effects_v1")?
                .map(|raw| serde_json::from_str::<serde_json::Map<String, serde_json::Value>>(&raw))
                .transpose()
                .map_err(|error| error.to_string())?;
            for path in paths {
                for table in [
                    "photo_source_state",
                    "photo_exif",
                    "photo_metadata_index",
                    "photo_edits",
                    "photo_analysis",
                    "photo_tags",
                    "photo_faces",
                    "photo_ratings",
                    "photo_variants",
                ] {
                    tx.execute(
                        &format!("DELETE FROM {table} WHERE path = ?1"),
                        params![path],
                    )
                    .map_err(|error| error.to_string())?;
                }
                tx.execute(
                    "DELETE FROM album_photos WHERE photo_path = ?1",
                    params![path],
                )
                .map_err(|error| error.to_string())?;
                if let Some(effects) = effects.as_mut() {
                    effects.remove(path);
                }
            }
            if let Some(effects) = effects {
                tx.execute(
                    "UPDATE app_settings SET value = ?1 WHERE key = 'photo_effects_v1'",
                    params![serde_json::to_string(&effects).map_err(|error| error.to_string())?],
                )
                .map_err(|error| error.to_string())?;
            }
            Ok(())
        })
    }

    /// Upsert the chosen (format, variant) for a photo (keyed by its
    /// primary file path).
    pub fn set_photo_variant(&self, path: &str, format: &str, variant: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO photo_variants (path, format, variant) VALUES (?1, ?2, ?3)
             ON CONFLICT(path) DO UPDATE SET format = excluded.format, variant = excluded.variant",
            params![path, format, variant],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn add_media_root(&self, id: &str, name: &str) -> Result<MediaRoot, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);
        conn.execute(
            "INSERT INTO media_roots (id, name, added_at) VALUES (?1, ?2, ?3)",
            params![id, name, now],
        )
        .map_err(|e| e.to_string())?;
        Ok(MediaRoot {
            id: id.to_string(),
            name: name.to_string(),
        })
    }

    pub fn media_roots(&self) -> Result<Vec<MediaRoot>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare("SELECT id, name FROM media_roots ORDER BY added_at ASC, id ASC")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                Ok(MediaRoot {
                    id: row.get(0)?,
                    name: row.get(1)?,
                })
            })
            .map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r.map_err(|e| e.to_string())?);
        }
        Ok(out)
    }

    /// Forget an imported media root and metadata keyed beneath it. Image
    /// files are deliberately untouched; this only changes the library DB.
    pub fn remove_media_root(&self, root_id: &str) -> Result<(), String> {
        let mut conn = self.conn.lock().map_err(|e| e.to_string())?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        let prefix = format!("{root_id}/%");
        for table in [
            "photo_variants",
            "photo_edits",
            "photo_exif",
            "photo_metadata_index",
            "photo_ratings",
            "photo_source_state",
            "photo_effects",
            "photo_analysis",
            "photo_tags",
            "photo_faces",
        ] {
            // Some older libraries may not have every optional table yet.
            let sql = format!("DELETE FROM {table} WHERE path = ?1 OR path LIKE ?2");
            if let Err(error) = tx.execute(&sql, params![root_id, prefix]) {
                if !matches!(
                    error,
                    rusqlite::Error::SqliteFailure(_, Some(ref msg))
                        if msg.contains("no such table")
                ) {
                    return Err(error.to_string());
                }
            }
            tx.execute(
                "DELETE FROM hidden_items WHERE item_id = ?1 OR item_id LIKE ?2",
                params![root_id, prefix],
            )
            .map_err(|e| e.to_string())?;
        }
        tx.execute(
            "DELETE FROM album_photos WHERE photo_path = ?1 OR photo_path LIKE ?2",
            params![root_id, prefix],
        )
        .map_err(|e| e.to_string())?;
        tx.execute(
            "DELETE FROM catalog_roots WHERE root_id = ?1",
            params![root_id],
        )
        .map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM media_roots WHERE id = ?1", params![root_id])
            .map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())
    }

    /// Replace separately imported child roots with one parent root while
    /// preserving every piece of photo metadata under its new portable key.
    /// Each rewrite is `(old_root_id, path_from_new_parent_to_old_root)`.
    pub fn consolidate_media_roots(
        &self,
        new_root_id: &str,
        new_name: &str,
        rewrites: &[(String, String)],
    ) -> Result<(), String> {
        let mut conn = self.conn.lock().map_err(|e| e.to_string())?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);

        for table in [
            "photo_variants",
            "photo_edits",
            "photo_exif",
            "photo_metadata_index",
            "photo_ratings",
            "photo_source_state",
            "photo_analysis",
            "photo_tags",
            "photo_faces",
        ] {
            rewrite_root_paths(&tx, table, new_root_id, rewrites)?;
        }
        rewrite_hidden_paths(&tx, new_root_id, rewrites)?;
        for (old_root_id, relative_prefix) in rewrites {
            let like = format!("{old_root_id}/%");
            let memberships: Vec<(String, String)> = {
                let mut stmt = tx.prepare(
                    "SELECT album_id, photo_path FROM album_photos WHERE photo_path = ?1 OR photo_path LIKE ?2"
                ).map_err(|e| e.to_string())?;
                let rows = stmt
                    .query_map(params![old_root_id, like], |row| {
                        Ok((row.get(0)?, row.get(1)?))
                    })
                    .map_err(|e| e.to_string())?
                    .collect::<Result<Vec<_>, _>>()
                    .map_err(|e| e.to_string())?;
                rows
            };
            for (album_id, old_path) in memberships {
                let new_path =
                    remap_root_path(&old_path, old_root_id, new_root_id, relative_prefix)?;
                tx.execute(
                    "INSERT OR IGNORE INTO album_photos (album_id, photo_path) VALUES (?1, ?2)",
                    params![album_id, new_path],
                )
                .map_err(|e| e.to_string())?;
                tx.execute(
                    "DELETE FROM album_photos WHERE album_id = ?1 AND photo_path = ?2",
                    params![album_id, old_path],
                )
                .map_err(|e| e.to_string())?;
            }
        }
        rewrite_root_settings(&tx, new_root_id, rewrites)?;

        for (old_root_id, _) in rewrites {
            tx.execute(
                "DELETE FROM catalog_roots WHERE root_id = ?1",
                params![old_root_id],
            )
            .map_err(|e| e.to_string())?;
            tx.execute(
                "DELETE FROM media_roots WHERE id = ?1",
                params![old_root_id],
            )
            .map_err(|e| e.to_string())?;
        }
        tx.execute(
            "INSERT INTO media_roots (id, name, added_at) VALUES (?1, ?2, ?3)",
            params![new_root_id, new_name, now],
        )
        .map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())
    }

    pub fn library_id(&self) -> Result<String, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.query_row("SELECT id FROM library_info LIMIT 1", [], |row| row.get(0))
            .map_err(|e| e.to_string())
    }

    /// Forget this workspace without touching image files or their sidecars.
    /// Keeping the schema intact lets existing connections continue to work.
    pub fn reset_workspace(&self) -> Result<String, String> {
        let new_id = uuid::Uuid::new_v4().to_string();
        self.with_transaction(|tx| {
            for table in [
                "album_photos",
                "albums",
                "hidden_items",
                "media_roots",
                "photo_variants",
                "photo_edits",
                "photo_exif",
                "photo_metadata_index",
                "photo_ratings",
                "photo_source_state",
                "photo_analysis",
                "photo_tags",
                "photo_faces",
                "people",
                "app_settings",
                "migration_legacy_bindings",
                "catalog_roots",
            ] {
                tx.execute(&format!("DELETE FROM {table}"), [])
                    .map_err(|e| e.to_string())?;
            }
            for table in [
                "photo_variants",
                "photo_edits",
                "photo_exif",
                "photo_metadata_index",
                "photo_ratings",
                "photo_source_state",
            ] {
                tx.execute_batch(&format!(
                    "CREATE TRIGGER IF NOT EXISTS {table}_valid_root
                     BEFORE INSERT ON {table}
                     WHEN NOT EXISTS (
                         SELECT 1 FROM media_roots
                         WHERE id = substr(NEW.path, 1, instr(NEW.path, '/') - 1)
                     )
                     BEGIN SELECT RAISE(IGNORE); END;"
                ))
                .map_err(|e| e.to_string())?;
            }
            tx.execute("DELETE FROM library_info", [])
                .map_err(|e| e.to_string())?;
            tx.execute(
                "INSERT INTO library_info (id, revision) VALUES (?1, 1)",
                params![new_id],
            )
            .map_err(|e| e.to_string())?;
            Ok(())
        })?;
        Ok(new_id)
    }

    /// Legacy absolute paths exist only in this local migration hand-off
    /// table. The loader persists them in device storage and then clears it,
    /// ensuring snapshots never expose host paths.
    pub fn legacy_root_bindings(&self) -> Result<Vec<(String, String)>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare("SELECT root_id, absolute_path FROM migration_legacy_bindings")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
            .map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row.map_err(|e| e.to_string())?);
        }
        Ok(out)
    }

    pub fn clear_legacy_root_bindings(&self) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM migration_legacy_bindings", [])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    /// Read a single key from the `app_settings` table. Returns `None`
    /// if the row is absent.
    pub fn get_setting(&self, key: &str) -> Result<Option<String>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let value: Option<String> = conn
            .query_row(
                "SELECT value FROM app_settings WHERE key = ?1",
                params![key],
                |row| row.get(0),
            )
            .map(Some)
            .or_else(|e| match e {
                rusqlite::Error::QueryReturnedNoRows => Ok(None),
                other => Err(other.to_string()),
            })?;
        Ok(value)
    }

    /// Upsert a key/value setting. Stored values are opaque to the DB —
    /// callers typically serialize structured data as JSON.
    pub fn set_setting(&self, key: &str, value: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO app_settings (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![key, value],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn delete_setting(&self, key: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM app_settings WHERE key = ?1", params![key])
            .map_err(|e| e.to_string())?;
        Ok(())
    }
}

fn rewrite_hidden_paths(
    tx: &rusqlite::Transaction<'_>,
    new_root_id: &str,
    rewrites: &[(String, String)],
) -> Result<(), String> {
    for (old_root_id, relative_prefix) in rewrites {
        let like = format!("{old_root_id}/%");
        let rows: Vec<(String, String)> = {
            let mut stmt = tx
                .prepare(
                    "SELECT item_type, item_id FROM hidden_items
                 WHERE item_type IN ('photo', 'folder') AND (item_id = ?1 OR item_id LIKE ?2)",
                )
                .map_err(|e| e.to_string())?;
            let matches = stmt
                .query_map(params![old_root_id, like], |row| {
                    Ok((row.get(0)?, row.get(1)?))
                })
                .map_err(|e| e.to_string())?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|e| e.to_string())?;
            matches
        };
        for (item_type, old_id) in rows {
            let new_id = remap_root_path(&old_id, old_root_id, new_root_id, relative_prefix)?;
            tx.execute(
                "INSERT OR IGNORE INTO hidden_items (item_type, item_id) VALUES (?1, ?2)",
                params![item_type, new_id],
            )
            .map_err(|e| e.to_string())?;
            tx.execute(
                "DELETE FROM hidden_items WHERE item_type = ?1 AND item_id = ?2",
                params![item_type, old_id],
            )
            .map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

fn rewrite_root_paths(
    tx: &rusqlite::Transaction<'_>,
    table: &str,
    new_root_id: &str,
    rewrites: &[(String, String)],
) -> Result<(), String> {
    for (old_root_id, relative_prefix) in rewrites {
        let like = format!("{old_root_id}/%");
        let paths: Vec<String> = {
            let mut stmt = tx
                .prepare(&format!(
                    "SELECT path FROM {table} WHERE path = ?1 OR path LIKE ?2"
                ))
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map(params![old_root_id, like], |row| row.get(0))
                .map_err(|e| e.to_string())?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|e| e.to_string())?
        };
        for old_path in paths {
            let new_path = remap_root_path(&old_path, old_root_id, new_root_id, relative_prefix)?;
            tx.execute(
                &format!("UPDATE {table} SET path = ?1 WHERE path = ?2"),
                params![new_path, old_path],
            )
            .map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

fn migrate_to_v12(conn: &mut Connection) -> Result<(), String> {
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    tx.execute_batch(
        "CREATE TABLE photo_metadata_index (
            path TEXT PRIMARY KEY,
            camera TEXT,
            lens TEXT,
            focal_length_mm REAL,
            date_taken TEXT,
            capture_time TEXT
        );
        CREATE INDEX IF NOT EXISTS photo_metadata_index_date
            ON photo_metadata_index (date_taken);
        INSERT INTO schema_version (version) VALUES (12);",
    )
    .map_err(|e| e.to_string())?;

    let cached = {
        let mut stmt = tx
            .prepare("SELECT path, metadata FROM photo_exif")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?
    };
    for (path, raw) in cached {
        let metadata = match serde_json::from_str(&raw) {
            Ok(metadata) => metadata,
            Err(error) => {
                eprintln!("skipping invalid cached metadata for {path}: {error}");
                continue;
            }
        };
        upsert_photo_filter_metadata_tx(
            &tx,
            &PhotoFilterMetadata::from_exif(path, &metadata),
        )?;
    }
    tx.commit().map_err(|e| e.to_string())
}

/// Photos indexed before file-name dates existed get their day from the name.
fn migrate_to_v13(conn: &mut Connection) -> Result<(), String> {
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    let undated = {
        let mut stmt = tx
            .prepare("SELECT path FROM photo_metadata_index WHERE date_taken IS NULL")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?
    };
    for path in undated {
        if let Some(day) = crate::imaging::filter_metadata::date_from_filename(&path) {
            tx.execute(
                "UPDATE photo_metadata_index SET date_taken = ?1 WHERE path = ?2",
                params![day, path],
            )
            .map_err(|e| e.to_string())?;
        }
    }
    tx.execute("INSERT INTO schema_version (version) VALUES (13)", [])
        .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())
}

fn rewrite_root_settings(
    tx: &rusqlite::Transaction<'_>,
    new_root_id: &str,
    rewrites: &[(String, String)],
) -> Result<(), String> {
    if let Some(path) = read_setting(tx, "last_folder")? {
        if let Some(mapped) = remap_from_any_root(&path, new_root_id, rewrites)? {
            write_setting(tx, "last_folder", &mapped)?;
        }
    }
    if let Some(raw) = read_setting(tx, "app_view")? {
        let mut value: serde_json::Value = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
        if let Some(path) = value.get("path").and_then(|entry| entry.as_str()) {
            if let Some(mapped) = remap_from_any_root(path, new_root_id, rewrites)? {
                value["path"] = serde_json::Value::String(mapped);
                write_setting(
                    tx,
                    "app_view",
                    &serde_json::to_string(&value).map_err(|e| e.to_string())?,
                )?;
            }
        }
    }
    if let Some(raw) = read_setting(tx, "photo_effects_v1")? {
        let value: serde_json::Value = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
        let object = value
            .as_object()
            .ok_or_else(|| "photo_effects_v1 is not a JSON object".to_string())?;
        let mut migrated = serde_json::Map::new();
        for (path, effects) in object {
            let mapped =
                remap_from_any_root(path, new_root_id, rewrites)?.unwrap_or_else(|| path.clone());
            migrated.insert(mapped, effects.clone());
        }
        write_setting(
            tx,
            "photo_effects_v1",
            &serde_json::to_string(&migrated).map_err(|e| e.to_string())?,
        )?;
    }
    Ok(())
}

fn remap_from_any_root(
    path: &str,
    new_root_id: &str,
    rewrites: &[(String, String)],
) -> Result<Option<String>, String> {
    for (old_root_id, relative_prefix) in rewrites {
        if path == old_root_id || path.starts_with(&format!("{old_root_id}/")) {
            return remap_root_path(path, old_root_id, new_root_id, relative_prefix).map(Some);
        }
    }
    Ok(None)
}

fn remap_root_path(
    path: &str,
    old_root_id: &str,
    new_root_id: &str,
    relative_prefix: &str,
) -> Result<String, String> {
    let suffix = path
        .strip_prefix(old_root_id)
        .and_then(|value| value.strip_prefix('/').or(Some(value)))
        .ok_or_else(|| format!("path {path} is not under media root {old_root_id}"))?;
    Ok([new_root_id, relative_prefix, suffix]
        .into_iter()
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join("/"))
}

#[derive(Clone)]
struct LegacyRoot {
    id: String,
    path: std::path::PathBuf,
}

fn migrate_to_v8(conn: &mut Connection) -> Result<(), String> {
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    tx.execute_batch(
        "CREATE TABLE library_info (
            id       TEXT PRIMARY KEY,
            revision INTEGER NOT NULL DEFAULT 1
        );
        CREATE TABLE media_roots (
            id       TEXT PRIMARY KEY,
            name     TEXT NOT NULL,
            added_at INTEGER NOT NULL
        );
        CREATE TABLE migration_legacy_bindings (
            root_id       TEXT PRIMARY KEY,
            absolute_path TEXT NOT NULL
        );",
    )
    .map_err(|e| e.to_string())?;

    let library_id = uuid::Uuid::new_v4().to_string();
    tx.execute(
        "INSERT INTO library_info (id, revision) VALUES (?1, 1)",
        params![library_id],
    )
    .map_err(|e| e.to_string())?;

    let legacy_rows: Vec<(String, i64)> = {
        let mut stmt = tx
            .prepare("SELECT path, imported_at FROM imported_folders ORDER BY imported_at ASC")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?
    };

    let mut roots = Vec::new();
    for (absolute, added_at) in legacy_rows {
        let path = std::path::PathBuf::from(&absolute);
        let id = uuid::Uuid::new_v4().to_string();
        let name = path
            .file_name()
            .and_then(|value| value.to_str())
            .filter(|value| !value.is_empty())
            .unwrap_or("Photos");
        tx.execute(
            "INSERT INTO media_roots (id, name, added_at) VALUES (?1, ?2, ?3)",
            params![id, name, added_at],
        )
        .map_err(|e| e.to_string())?;
        tx.execute(
            "INSERT INTO migration_legacy_bindings (root_id, absolute_path) VALUES (?1, ?2)",
            params![id, absolute],
        )
        .map_err(|e| e.to_string())?;
        roots.push(LegacyRoot { id, path });
    }
    // Longest match wins if an old library contains overlapping roots.
    roots.sort_by(|a, b| {
        b.path
            .components()
            .count()
            .cmp(&a.path.components().count())
    });

    for table in ["photo_variants", "photo_edits", "photo_ratings"] {
        rewrite_path_column(&tx, table, &roots)?;
    }
    // EXIF is a disposable cache and its file fingerprints are device-specific.
    tx.execute("DELETE FROM photo_exif", [])
        .map_err(|e| e.to_string())?;

    if let Some(path) = read_setting(&tx, "last_folder")? {
        let portable = legacy_path_to_key(&path, &roots)?;
        write_setting(&tx, "last_folder", &portable)?;
    }
    if let Some(raw) = read_setting(&tx, "app_view")? {
        let mut value: serde_json::Value = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
        if let Some(path) = value.get("path").and_then(|value| value.as_str()) {
            let portable = legacy_path_to_key(path, &roots)?;
            value["path"] = serde_json::Value::String(portable);
        }
        write_setting(
            &tx,
            "app_view",
            &serde_json::to_string(&value).map_err(|e| e.to_string())?,
        )?;
    }
    if let Some(raw) = read_setting(&tx, "photo_effects_v1")? {
        let value: serde_json::Value = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
        let object = value
            .as_object()
            .ok_or_else(|| "photo_effects_v1 is not a JSON object".to_string())?;
        let mut migrated = serde_json::Map::new();
        for (path, effects) in object {
            migrated.insert(legacy_path_to_key(path, &roots)?, effects.clone());
        }
        write_setting(
            &tx,
            "photo_effects_v1",
            &serde_json::to_string(&migrated).map_err(|e| e.to_string())?,
        )?;
    }

    tx.execute("DROP TABLE imported_folders", [])
        .map_err(|e| e.to_string())?;
    tx.execute("INSERT INTO schema_version (version) VALUES (8)", [])
        .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())
}

fn rewrite_path_column(
    tx: &rusqlite::Transaction<'_>,
    table: &str,
    roots: &[LegacyRoot],
) -> Result<(), String> {
    let paths: Vec<String> = {
        let mut stmt = tx
            .prepare(&format!("SELECT path FROM {table}"))
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| row.get(0))
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?
    };
    for old in paths {
        let new = legacy_path_to_key(&old, roots)?;
        tx.execute(
            &format!("UPDATE {table} SET path = ?1 WHERE path = ?2"),
            params![new, old],
        )
        .map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn legacy_path_to_key(path: &str, roots: &[LegacyRoot]) -> Result<String, String> {
    let path = std::path::Path::new(path);
    for root in roots {
        if let Ok(relative) = path.strip_prefix(&root.path) {
            return super::portable_path::make_portable_key(&root.id, relative);
        }
    }
    Err(format!(
        "cannot migrate path outside all imported roots: {}",
        path.display()
    ))
}

fn read_setting(tx: &rusqlite::Transaction<'_>, key: &str) -> Result<Option<String>, String> {
    tx.query_row(
        "SELECT value FROM app_settings WHERE key = ?1",
        params![key],
        |row| row.get(0),
    )
    .map(Some)
    .or_else(|e| match e {
        rusqlite::Error::QueryReturnedNoRows => Ok(None),
        other => Err(other.to_string()),
    })
}

fn write_setting(tx: &rusqlite::Transaction<'_>, key: &str, value: &str) -> Result<(), String> {
    tx.execute(
        "UPDATE app_settings SET value = ?1 WHERE key = ?2",
        params![value, key],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hidden_items_persist_and_cover_photos_below_hidden_folders() {
        let dir = std::env::temp_dir().join(format!("warble-hidden-{}", uuid::Uuid::new_v4()));
        let repo = LibraryRepository::open(&dir.join("library.warble")).unwrap();
        repo.set_hidden("photo", "root/direct.jpg", true).unwrap();
        repo.set_hidden("folder", "root/private", true).unwrap();

        let photos = repo.hidden_items("photo").unwrap();
        let folders = repo.hidden_items("folder").unwrap();
        assert!(LibraryRepository::photo_hidden_by(
            "root/direct.jpg",
            &photos,
            &folders
        ));
        assert!(LibraryRepository::photo_hidden_by(
            "root/private/nested/photo.jpg",
            &photos,
            &folders,
        ));
        assert!(!LibraryRepository::photo_hidden_by(
            "root/public/photo.jpg",
            &photos,
            &folders,
        ));
        assert_eq!(
            repo.hidden_items("folder").unwrap(),
            HashSet::from(["root/private".into()])
        );

        repo.set_hidden("photo", "root/direct.jpg", false).unwrap();
        assert!(!LibraryRepository::photo_hidden_by(
            "root/direct.jpg",
            &repo.hidden_items("photo").unwrap(),
            &folders,
        ));
        drop(repo);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn indexes_filter_metadata_with_full_exif_cache() {
        let dir = std::env::temp_dir().join(format!("warble-metadata-{}", uuid::Uuid::new_v4()));
        let repo = LibraryRepository::open(&dir.join("library.warble")).unwrap();
        repo.set_photo_exif(
            "root/photo.CR3",
            10,
            20,
            1,
            r#"{"cameraModel":"X-T5","lensModel":"23mm","focalLengthMm":23.0,"dateTaken":"2025:04:06 12:30:45"}"#,
        )
        .unwrap();

        let rows = repo.all_indexed_photo_filter_metadata().unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].path, "root/photo.CR3");
        assert_eq!(rows[0].camera.as_deref(), Some("X-T5"));
        assert_eq!(rows[0].lens.as_deref(), Some("23mm"));
        assert_eq!(rows[0].focal_length_mm, Some(23.0));
        assert_eq!(rows[0].date_taken.as_deref(), Some("2025-04-06"));
        assert_eq!(
            rows[0].capture_time.as_deref(),
            Some("2025-04-06 12:30:45")
        );
        drop(repo);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn migration_builds_filter_index_from_existing_exif() {
        let dir =
            std::env::temp_dir().join(format!("warble-index-migration-{}", uuid::Uuid::new_v4()));
        let path = dir.join("library.warble");
        let repo = LibraryRepository::open(&path).unwrap();
        repo.set_photo_exif(
            "root/photo.jpg",
            10,
            20,
            1,
            r#"{"dateTaken":"2024-07-09 10:11:12"}"#,
        )
        .unwrap();
        drop(repo);

        let conn = Connection::open(&path).unwrap();
        conn.execute("DROP TABLE photo_metadata_index", [])
            .unwrap();
        conn.execute("DELETE FROM schema_version WHERE version >= 12", [])
            .unwrap();
        drop(conn);

        let repo = LibraryRepository::open(&path).unwrap();
        let indexed = repo.all_indexed_photo_filter_metadata().unwrap();
        assert_eq!(indexed.len(), 1);
        assert_eq!(indexed[0].date_taken.as_deref(), Some("2024-07-09"));
        assert_eq!(
            indexed[0].capture_time.as_deref(),
            Some("2024-07-09 10:11:12")
        );
        drop(repo);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn migration_dates_undated_photos_from_their_file_names() {
        let dir =
            std::env::temp_dir().join(format!("warble-name-dates-{}", uuid::Uuid::new_v4()));
        let path = dir.join("library.warble");
        let repo = LibraryRepository::open(&path).unwrap();
        repo.set_photo_exif("root/IMG-20220816-WA0000.jpg", 10, 20, 1, "{}").unwrap();
        repo.set_photo_exif("root/IMG-20220817-WA0001.jpg", 10, 20, 1, r#"{"dateTaken":"2021:01:02 03:04:05"}"#)
            .unwrap();
        drop(repo);

        let conn = Connection::open(&path).unwrap();
        conn.execute("UPDATE photo_metadata_index SET date_taken = NULL WHERE path LIKE '%WA0000%'", [])
            .unwrap();
        conn.execute("DELETE FROM schema_version WHERE version = 13", []).unwrap();
        drop(conn);

        let repo = LibraryRepository::open(&path).unwrap();
        let mut indexed = repo.all_indexed_photo_filter_metadata().unwrap();
        indexed.sort_by(|a, b| a.path.cmp(&b.path));
        let days: Vec<_> = indexed.iter().map(|row| row.date_taken.as_deref()).collect();
        assert_eq!(days, [Some("2022-08-16"), Some("2021-01-02")]);
        drop(repo);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn albums_persist_memberships_and_keep_photos_on_album_deletion() {
        let dir = std::env::temp_dir().join(format!("warble-albums-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("library.warble");
        let repo = LibraryRepository::open(&path).unwrap();
        let id = repo.create_album("Holiday", "Summer trip").unwrap();
        repo.add_photos_to_album(&id, &["root/photo.jpg".into(), "root/photo.jpg".into()])
            .unwrap();
        assert_eq!(
            repo.albums().unwrap(),
            vec![(id.clone(), "Holiday".into(), "Summer trip".into(), 1)]
        );
        repo.update_album(&id, "Vacation", "At the beach").unwrap();
        drop(repo);

        let repo = LibraryRepository::open(&path).unwrap();
        assert_eq!(repo.album_photo_paths(&id).unwrap(), vec!["root/photo.jpg"]);
        assert_eq!(repo.albums().unwrap()[0].1, "Vacation");
        repo.delete_album(&id).unwrap();
        assert!(repo.albums().unwrap().is_empty());
        assert!(repo.album_photo_paths(&id).unwrap().is_empty());
        drop(repo);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn deleting_photo_keys_clears_all_indexes_without_touching_siblings() {
        let dir = std::env::temp_dir().join(format!("warble-delete-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let repo = LibraryRepository::open(&dir.join("library.warble")).unwrap();
        for key in ["root/photo.CR3", "root/photo.jpg"] {
            repo.set_photo_rating_row(key, 5, "", 1).unwrap();
            repo.set_photo_edit(key, "{}").unwrap();
            repo.set_photo_variant(key, "jpg", "base").unwrap();
            repo.set_photo_exif(key, 1, 1, 1, "{}").unwrap();
            repo.with_transaction(|tx| {
                tx.execute(
                    "INSERT INTO photo_source_state
                        (path, image_mtime_ns, image_size) VALUES (?1, 1, 1)",
                    params![key],
                )
                .map_err(|error| error.to_string())?;
                Ok(())
            })
            .unwrap();
        }
        repo.set_setting(
            "photo_effects_v1",
            r#"{"root/photo.CR3":{"grain":1},"root/photo.jpg":{"grain":2}}"#,
        )
        .unwrap();

        repo.delete_photo_paths(&["root/photo.CR3".to_string()])
            .unwrap();
        for table in [
            "photo_source_state",
            "photo_exif",
            "photo_metadata_index",
            "photo_edits",
            "photo_ratings",
            "photo_variants",
        ] {
            repo.with_transaction(|tx| {
                let deleted: i64 = tx
                    .query_row(
                        &format!("SELECT COUNT(*) FROM {table} WHERE path = 'root/photo.CR3'"),
                        [],
                        |row| row.get(0),
                    )
                    .map_err(|error| error.to_string())?;
                let kept: i64 = tx
                    .query_row(
                        &format!("SELECT COUNT(*) FROM {table} WHERE path = 'root/photo.jpg'"),
                        [],
                        |row| row.get(0),
                    )
                    .map_err(|error| error.to_string())?;
                assert_eq!((deleted, kept), (0, 1), "{table}");
                Ok(())
            })
            .unwrap();
        }
        let effects = repo.get_setting("photo_effects_v1").unwrap().unwrap();
        assert!(!effects.contains("photo.CR3"));
        assert!(effects.contains("photo.jpg"));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn restores_complete_catalog_from_sqlite_without_the_drive() {
        let dir = std::env::temp_dir().join(format!("warble-catalog-{}", uuid::Uuid::new_v4()));
        let media = dir.join("media");
        std::fs::create_dir_all(media.join("Empty/Nested")).unwrap();
        std::fs::write(media.join("photo.jpg"), []).unwrap();
        let database = dir.join("library.warble");
        let root_id = uuid::Uuid::new_v4().to_string();
        let repo = LibraryRepository::open(&database).unwrap();
        repo.add_media_root(&root_id, "Photos").unwrap();
        let mut catalog = super::super::LibraryCatalog::default();
        catalog.add_pending_root(&root_id, "Photos");
        catalog.check_root(&root_id, &media, &|_| Ok(())).unwrap();
        repo.save_catalog_root(&root_id, &catalog).unwrap();
        drop(repo);
        std::fs::remove_dir_all(&media).unwrap();
        let repo = LibraryRepository::open(&database).unwrap();
        let snapshots = repo.catalog_roots().unwrap();
        assert_eq!(snapshots.len(), 1);
        assert_eq!(snapshots[0].roots[0].children[0].children[0].name, "Nested");
        assert_eq!(snapshots[0].all_photos().len(), 1);
        assert!(snapshots[0].folder_images_indexed(&root_id, true));
        repo.remove_media_root(&root_id).unwrap();
        assert!(repo.catalog_roots().unwrap().is_empty());
        repo.save_catalog_root(&root_id, &catalog).unwrap();
        assert!(repo.catalog_roots().unwrap().is_empty());
        drop(repo);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn prune_missing_photos_only_affects_selected_folder() {
        let dir = std::env::temp_dir().join(format!("warble-prune-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let repo = LibraryRepository::open(&dir.join("library.warble")).unwrap();
        repo.add_media_root("root", "Photos").unwrap();
        repo.set_photo_rating_row("root/keep.jpg", 4, "", 1)
            .unwrap();
        repo.set_photo_rating_row("root/deleted.jpg", 5, "", 1)
            .unwrap();
        repo.set_photo_rating_row("root/other/untouched.jpg", 3, "", 1)
            .unwrap();

        let discovered = HashSet::from(["root/keep.jpg".to_string()]);
        assert!(repo
            .prune_missing_photos("root", false, &discovered)
            .unwrap());
        let ratings = repo.all_photo_ratings().unwrap();
        assert_eq!(ratings.len(), 2);
        assert!(ratings.iter().any(|row| row.0 == "root/keep.jpg"));
        assert!(ratings
            .iter()
            .any(|row| row.0 == "root/other/untouched.jpg"));

        drop(repo);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn reset_workspace_forgets_sqlite_data_without_touching_photos() {
        let dir = std::env::temp_dir().join(format!("warble-reset-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let photo = dir.join("original.jpg");
        std::fs::write(&photo, b"original photo bytes").unwrap();
        let repo = LibraryRepository::open(&dir.join("library.warble")).unwrap();
        let old_id = repo.library_id().unwrap();
        repo.add_media_root("root", "Photos").unwrap();
        repo.set_photo_rating_row("root/original.jpg", 5, "red", 1)
            .unwrap();
        repo.set_photo_edit("root/original.jpg", "{}").unwrap();
        repo.set_photo_variant("root/original.jpg", "jpg", "base")
            .unwrap();
        repo.set_photo_exif("root/original.jpg", 1, 20, 1, "{}")
            .unwrap();
        repo.set_setting("last_folder", "root").unwrap();

        let new_id = repo.reset_workspace().unwrap();
        assert_ne!(old_id, new_id);
        assert_eq!(repo.library_id().unwrap(), new_id);
        assert!(repo.media_roots().unwrap().is_empty());
        assert!(repo.all_photo_ratings().unwrap().is_empty());
        assert!(repo.all_photo_edits().unwrap().is_empty());
        assert!(repo.all_photo_variants().unwrap().is_empty());
        assert!(repo.get_photo_exif("root/original.jpg").unwrap().is_none());
        assert!(repo.get_setting("last_folder").unwrap().is_none());
        repo.set_photo_rating_row("root/original.jpg", 5, "red", 1)
            .unwrap();
        repo.set_photo_exif("root/original.jpg", 1, 20, 1, "{}")
            .unwrap();
        assert!(repo.all_photo_ratings().unwrap().is_empty());
        assert!(repo.get_photo_exif("root/original.jpg").unwrap().is_none());
        assert_eq!(std::fs::read(&photo).unwrap(), b"original photo bytes");

        drop(repo);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn migrates_legacy_absolute_paths_to_portable_keys() {
        let dir = std::env::temp_dir().join(format!("warble-migration-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let db = dir.join("legacy.warble");
        let root = dir.join("Photos");
        let photo = root.join("Trip").join("image.jpg");
        let conn = Connection::open(&db).unwrap();
        conn.execute_batch(
            "CREATE TABLE schema_version (version INTEGER PRIMARY KEY);
             INSERT INTO schema_version VALUES (7);
             CREATE TABLE imported_folders (path TEXT PRIMARY KEY, imported_at INTEGER NOT NULL);
             CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
             CREATE TABLE photo_variants (path TEXT PRIMARY KEY, format TEXT NOT NULL, variant TEXT NOT NULL);
             CREATE TABLE photo_edits (path TEXT PRIMARY KEY, edits TEXT NOT NULL);
             CREATE TABLE photo_exif (path TEXT PRIMARY KEY, file_mtime INTEGER NOT NULL, file_size INTEGER NOT NULL, orientation INTEGER NOT NULL DEFAULT 1, metadata TEXT NOT NULL);
             CREATE TABLE photo_ratings (path TEXT PRIMARY KEY, rating INTEGER NOT NULL DEFAULT 0, label TEXT NOT NULL DEFAULT '', rated_at INTEGER NOT NULL DEFAULT 0);",
        )
        .unwrap();
        conn.execute(
            "INSERT INTO imported_folders VALUES (?1, 1)",
            params![root.to_string_lossy()],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO photo_ratings VALUES (?1, 5, 'green', 2)",
            params![photo.to_string_lossy()],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO app_settings VALUES ('last_folder', ?1)",
            params![root.join("Trip").to_string_lossy()],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO app_settings VALUES ('photo_effects_v1', ?1)",
            params![format!(
                "{{\"{}\":{{\"grain\":null}}}}",
                photo.to_string_lossy()
            )],
        )
        .unwrap();
        drop(conn);

        let repo = LibraryRepository::open(&db).unwrap();
        let root_id = repo.media_roots().unwrap()[0].id.clone();
        let key = format!("{root_id}/Trip/image.jpg");
        assert_eq!(repo.all_photo_ratings().unwrap()[0].0, key);
        assert_eq!(
            repo.get_setting("last_folder").unwrap().unwrap(),
            format!("{root_id}/Trip")
        );
        assert!(repo
            .get_setting("photo_effects_v1")
            .unwrap()
            .unwrap()
            .contains(&key));
        assert_eq!(
            repo.legacy_root_bindings().unwrap()[0].1,
            root.to_string_lossy()
        );
        assert_eq!(repo.get_photo_exif(&key).unwrap(), None);

        drop(repo);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn consolidates_child_roots_without_losing_metadata() {
        let dir = std::env::temp_dir().join(format!("warble-consolidate-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let db = dir.join("library.warble");
        let repo = LibraryRepository::open(&db).unwrap();
        repo.add_media_root("child-a", "A").unwrap();
        repo.add_media_root("child-b", "B").unwrap();
        repo.set_photo_variant("child-a/trip.jpg", "jpg", "base")
            .unwrap();
        repo.set_photo_rating_row("child-b/portrait.jpg", 5, "green", 2)
            .unwrap();
        repo.set_setting("last_folder", "child-a").unwrap();
        repo.set_setting(
            "app_view",
            r#"{"path":"child-b/portrait.jpg","view":"full"}"#,
        )
        .unwrap();
        repo.set_setting("photo_effects_v1", r#"{"child-a/trip.jpg":{"grain":null}}"#)
            .unwrap();

        repo.consolidate_media_roots(
            "parent",
            "Pictures",
            &[
                ("child-a".to_string(), "A".to_string()),
                ("child-b".to_string(), "B".to_string()),
            ],
        )
        .unwrap();

        let roots = repo.media_roots().unwrap();
        assert_eq!(roots.len(), 1);
        assert_eq!(roots[0].id, "parent");
        assert_eq!(repo.all_photo_variants().unwrap()[0].0, "parent/A/trip.jpg");
        assert_eq!(
            repo.all_photo_ratings().unwrap()[0].0,
            "parent/B/portrait.jpg"
        );
        assert_eq!(
            repo.get_setting("last_folder").unwrap().unwrap(),
            "parent/A"
        );
        assert!(repo
            .get_setting("app_view")
            .unwrap()
            .unwrap()
            .contains("parent/B/portrait.jpg"));
        assert!(repo
            .get_setting("photo_effects_v1")
            .unwrap()
            .unwrap()
            .contains("parent/A/trip.jpg"));

        drop(repo);
        let _ = std::fs::remove_dir_all(dir);
    }
}
