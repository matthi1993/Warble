//! Native photo library access for Warble Lark. All commands are implemented
//! in Kotlin (Android) and Swift (iOS) and invoked directly from the webview.
use tauri::{
    plugin::{Builder, TauriPlugin},
    Runtime,
};

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_media_library);

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("media-library")
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            _api.register_android_plugin("app.warble.lark.media", "MediaLibraryPlugin")?;
            #[cfg(target_os = "ios")]
            _api.register_ios_plugin(init_plugin_media_library)?;
            Ok(())
        })
        .build()
}
