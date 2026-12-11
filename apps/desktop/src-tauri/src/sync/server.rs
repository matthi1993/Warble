use std::net::SocketAddr;
use std::path::Path;
use std::sync::Arc;

use axum::Router;
use tauri::Manager;
use tokio::net::TcpListener;

use super::network::{lan_endpoints, SYNC_PORT};
use super::store::SyncStore;
use super::types::{Pairing, SyncDevice};

pub struct SyncService {
    pub store: Arc<SyncStore>,
    /// Serialises upload commits so parallel requests cannot claim the same file name.
    pub(crate) commit_lock: std::sync::Mutex<()>,
    pub(crate) app: tauri::AppHandle,
}

impl SyncService {
    pub fn create_pairing(&self) -> Result<Pairing, String> {
        let secret = uuid::Uuid::new_v4().to_string();
        let pairing_id = self.store.create_pairing(&secret)?;
        Ok(Pairing {
            version: 2,
            endpoints: lan_endpoints(),
            pairing_id,
            secret,
        })
    }

    pub fn devices(&self) -> Result<Vec<SyncDevice>, String> {
        self.store.devices()
    }

    pub fn approve(&self, id: &str, destination: &Path) -> Result<String, String> {
        let destination = destination
            .canonicalize()
            .map_err(|error| error.to_string())?;
        if !destination.is_dir() {
            return Err("The sync destination is not a folder".into());
        }
        let destination = destination.to_string_lossy().into_owned();
        self.store.approve(id, &destination)?;
        Ok(destination)
    }
}

pub fn start(app: &tauri::App) -> Result<(), String> {
    let mut db_path = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?;
    db_path.push("device-sync.sqlite");
    let service = Arc::new(SyncService {
        store: Arc::new(SyncStore::open(&db_path)?),
        commit_lock: std::sync::Mutex::new(()),
        app: app.handle().clone(),
    });
    let state = app.state::<crate::app_state::AppState>();
    *state.sync.lock().map_err(|error| error.to_string())? = Some(Arc::clone(&service));

    tauri::async_runtime::spawn(run_server(service));
    Ok(())
}

async fn run_server(service: Arc<SyncService>) {
    let listener = match TcpListener::bind(("0.0.0.0", SYNC_PORT)).await {
        Ok(listener) => listener,
        Err(error) => {
            eprintln!("device sync server could not bind to port {SYNC_PORT}: {error}");
            return;
        }
    };
    let router: Router = crate::api::router(service);
    if let Err(error) = axum::serve(
        listener,
        router.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .await
    {
        eprintln!("device sync server stopped: {error}");
    }
}
