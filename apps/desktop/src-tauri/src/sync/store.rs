use std::collections::HashMap;
use std::path::Path;

use rusqlite::{params, Connection, OptionalExtension};
use std::sync::Mutex;

use super::types::SyncDevice;

pub struct SyncStore {
    conn: Mutex<Connection>,
}

impl SyncStore {
    pub fn open(path: &Path) -> Result<Self, String> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        }
        let conn = Connection::open(path).map_err(|error| error.to_string())?;
        conn.execute_batch(
            "PRAGMA foreign_keys = ON;
             CREATE TABLE IF NOT EXISTS pairings (
               id TEXT PRIMARY KEY, secret TEXT NOT NULL, expires_at INTEGER NOT NULL
             );
             CREATE TABLE IF NOT EXISTS devices (
               id TEXT PRIMARY KEY, name TEXT NOT NULL, token TEXT NOT NULL,
               state TEXT NOT NULL, destination TEXT, last_seen_at INTEGER
             );
             CREATE TABLE IF NOT EXISTS synced_media (
               device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
               source_id TEXT NOT NULL, relative_path TEXT NOT NULL, size INTEGER NOT NULL,
               synced_at INTEGER NOT NULL, PRIMARY KEY(device_id, source_id)
             );",
        )
        .map_err(|error| error.to_string())?;
        Ok(Self { conn: Mutex::new(conn) })
    }

    pub fn create_pairing(&self, secret: &str) -> Result<String, String> {
        let id = uuid::Uuid::new_v4().to_string();
        self.conn.lock().map_err(|error| error.to_string())?.execute(
            "INSERT INTO pairings(id, secret, expires_at) VALUES (?1, ?2, ?3)",
            params![id, secret, now() + 300],
        ).map_err(|error| error.to_string())?;
        Ok(id)
    }

    /// Exchanges a one-use pairing secret for a device token. Re-pairing a
    /// known device rotates its token but keeps its approval and destination.
    pub fn pair(&self, id: &str, secret: &str, device_id: &str, name: &str) -> Result<(String, String), String> {
        let token = uuid::Uuid::new_v4().to_string();
        let mut conn = self.conn.lock().map_err(|error| error.to_string())?;
        let tx = conn.transaction().map_err(|error| error.to_string())?;
        let valid = tx.query_row(
            "SELECT 1 FROM pairings WHERE id = ?1 AND secret = ?2 AND expires_at >= ?3",
            params![id, secret, now()],
            |_| Ok(()),
        ).optional().map_err(|error| error.to_string())?.is_some();
        if !valid { return Err("Pairing code expired or is invalid".into()); }
        tx.execute(
            "INSERT INTO devices(id, name, token, state, last_seen_at)
             VALUES (?1, ?2, ?3, 'pending', ?4)
             ON CONFLICT(id) DO UPDATE SET name=excluded.name, token=excluded.token,
             last_seen_at=excluded.last_seen_at",
            params![device_id, name.trim(), token, now()],
        ).map_err(|error| error.to_string())?;
        let state: String = tx.query_row(
            "SELECT state FROM devices WHERE id = ?1", params![device_id], |row| row.get(0),
        ).map_err(|error| error.to_string())?;
        tx.execute("DELETE FROM pairings WHERE id = ?1", params![id])
            .map_err(|error| error.to_string())?;
        tx.commit().map_err(|error| error.to_string())?;
        Ok((token, state))
    }

    pub fn devices(&self) -> Result<Vec<SyncDevice>, String> {
        let conn = self.conn.lock().map_err(|error| error.to_string())?;
        let mut statement = conn.prepare(
            "SELECT d.id, d.name, d.state, d.destination,
                    COUNT(m.source_id), d.last_seen_at
             FROM devices d LEFT JOIN synced_media m ON m.device_id=d.id
             GROUP BY d.id ORDER BY d.last_seen_at DESC",
        ).map_err(|error| error.to_string())?;
        let rows = statement.query_map([], |row| Ok(SyncDevice {
            id: row.get(0)?, name: row.get(1)?, state: row.get(2)?,
            destination: row.get(3)?, destination_folder_id: None,
            synced_count: row.get(4)?, last_seen_at: row.get(5)?,
        })).map_err(|error| error.to_string())?;
        rows.collect::<Result<Vec<_>, _>>().map_err(|error| error.to_string())
    }

    pub fn approve(&self, id: &str, destination: &str) -> Result<(), String> {
        self.conn.lock().map_err(|error| error.to_string())?.execute(
            "UPDATE devices SET state='connected', destination=?2 WHERE id=?1",
            params![id, destination],
        ).map_err(|error| error.to_string())?;
        Ok(())
    }

    pub fn remove(&self, id: &str) -> Result<(), String> {
        self.conn.lock().map_err(|error| error.to_string())?
            .execute("DELETE FROM devices WHERE id=?1", params![id])
            .map_err(|error| error.to_string())?;
        Ok(())
    }

    pub fn authenticate(&self, token: &str) -> Result<(String, String, Option<String>), String> {
        let conn = self.conn.lock().map_err(|error| error.to_string())?;
        let result = conn.query_row(
            "SELECT id, state, destination FROM devices WHERE token=?1",
            params![token],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        ).map_err(|_| "Device is not paired")?;
        conn.execute("UPDATE devices SET last_seen_at=?2 WHERE id=?1", params![result.0, now()])
            .map_err(|error| error.to_string())?;
        Ok(result)
    }

    pub fn missing(&self, device_id: &str, ids: &[String]) -> Result<Vec<String>, String> {
        let conn = self.conn.lock().map_err(|error| error.to_string())?;
        let mut missing = Vec::new();
        for id in ids {
            let exists = conn.query_row(
                "SELECT EXISTS(SELECT 1 FROM synced_media WHERE device_id=?1 AND source_id=?2)",
                params![device_id, id], |row| row.get::<_, i64>(0),
            ).map_err(|error| error.to_string())? != 0;
            if !exists { missing.push(id.clone()); }
        }
        Ok(missing)
    }

    /// Stored relative path per already-recorded source id.
    pub fn synced_paths(&self, device_id: &str, ids: &[String]) -> Result<HashMap<String, String>, String> {
        let conn = self.conn.lock().map_err(|error| error.to_string())?;
        let mut statement = conn.prepare(
            "SELECT relative_path FROM synced_media WHERE device_id=?1 AND source_id=?2",
        ).map_err(|error| error.to_string())?;
        let mut paths = HashMap::new();
        for id in ids {
            let path: Option<String> = statement.query_row(params![device_id, id], |row| row.get(0))
                .optional().map_err(|error| error.to_string())?;
            if let Some(path) = path { paths.insert(id.clone(), path); }
        }
        Ok(paths)
    }

    pub fn forget_synced(&self, device_id: &str, source_id: &str) -> Result<(), String> {
        self.conn.lock().map_err(|error| error.to_string())?.execute(
            "DELETE FROM synced_media WHERE device_id=?1 AND source_id=?2", params![device_id, source_id],
        ).map_err(|error| error.to_string())?;
        Ok(())
    }

    pub fn mark_synced(&self, device_id: &str, source_id: &str, path: &str, size: i64) -> Result<(), String> {
        self.conn.lock().map_err(|error| error.to_string())?.execute(
            "INSERT INTO synced_media(device_id, source_id, relative_path, size, synced_at)
             VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(device_id, source_id) DO UPDATE SET relative_path=excluded.relative_path,
             size=excluded.size, synced_at=excluded.synced_at",
            params![device_id, source_id, path, size, now()],
        ).map_err(|error| error.to_string())?;
        Ok(())
    }
}

fn now() -> i64 {
    chrono::Utc::now().timestamp()
}

#[cfg(test)]
mod tests {
    use super::SyncStore;

    #[test]
    fn records_media_per_device_after_approval() {
        let directory = std::env::temp_dir().join(format!("warble-sync-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&directory).unwrap();
        let store = SyncStore::open(&directory.join("sync.sqlite")).unwrap();
        let pairing = store.create_pairing("secret").unwrap();
        let (token, state) = store.pair(&pairing, "secret", "phone-1", "Phone").unwrap();
        assert_eq!(state, "pending");
        assert_eq!(store.authenticate(&token).unwrap().1, "pending");
        assert!(store.pair(&pairing, "secret", "phone-1", "Phone").is_err(), "pairing codes are one-use");

        store.approve("phone-1", "/tmp/Warble").unwrap();
        assert_eq!(store.authenticate(&token).unwrap().1, "connected");
        assert_eq!(store.missing("phone-1", &["photo-1".into()]).unwrap(), ["photo-1"]);
        store.mark_synced("phone-1", "photo-1", "Camera Roll/photo.jpg", 42).unwrap();
        assert!(store.missing("phone-1", &["photo-1".into()]).unwrap().is_empty());
        assert_eq!(store.devices().unwrap()[0].synced_count, 1);

        let second = store.create_pairing("again").unwrap();
        let (new_token, state) = store.pair(&second, "again", "phone-1", "Phone").unwrap();
        assert_eq!(state, "connected", "re-pairing keeps approval");
        assert!(store.authenticate(&token).is_err(), "old token is revoked");
        assert_eq!(store.authenticate(&new_token).unwrap().2.as_deref(), Some("/tmp/Warble"));
        assert!(store.missing("phone-1", &["photo-1".into()]).unwrap().is_empty());
    }
}
