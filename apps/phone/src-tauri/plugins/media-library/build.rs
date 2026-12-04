const COMMANDS: &[&str] = &[
    "request_access",
    "list_albums",
    "list_media",
    "fingerprint",
    "request",
    "upload",
    "device_name",
];

fn main() {
    tauri_plugin::Builder::new(COMMANDS)
        .android_path("android")
        .ios_path("ios")
        .build();
}
