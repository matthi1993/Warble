const COMMANDS: &[&str] = &[
    "request_access",
    "list_albums",
    "list_media",
    "fingerprint",
    "request",
    "upload",
    "device_name",
    "configure_background",
    "sync_favorites",
    "list_favorites",
    "set_status_bar_hidden",
];

fn main() {
    tauri_plugin::Builder::new(COMMANDS)
        .android_path("android")
        .ios_path("ios")
        .build();
}
