# Device sync

Warble Lark, the phone app, sends photos and videos to the desktop app over the local network, and shows the computer's favorite photos with their edits. The desktop runs a token-authenticated HTTP server on port `49152`. The phone pairs with it by scanning a short-lived QR code.

## Pieces

| Piece | Where | Job |
|---|---|---|
| Pairing codes and wire protocol | [`@warble/sync`](../../packages/sync/src/protocol.ts) | Paths, headers, and payloads shared by both apps |
| Sync engine | [the sync engine](../../packages/sync/src/sync-engine.ts) | Phone-side state machine. Has no UI and is unit-tested with a fake server |
| Native media and HTTP | [the media-library plugin](../../apps/phone/src-tauri/plugins/media-library/) | Lists MediaStore/PhotoKit items, fingerprints them, and streams uploads |
| Phone UI | [the app element](../../apps/phone/src/lark-app.ts) and [the controller](../../apps/phone/src/lark-controller.ts) | Scanning, permissions, and status. Uses `@warble/ui` |
| Desktop server | [the server](../../apps/desktop/src-tauri/src/sync/server.rs) and [the store](../../apps/desktop/src-tauri/src/sync/store.rs) | Pairing, approval, deduplication, and writing files |
| Favorites (desktop) | [the filter](../../apps/desktop/src-tauri/src/sync/favorites.rs) and [the endpoints](../../apps/desktop/src-tauri/src/sync/favorites_server.rs) | Which photos count as favorites; list, HD image, and edits |
| Favorites (phone) | [the mirror](../../apps/phone/src-tauri/plugins/media-library/android/src/main/java/FavoritesStore.kt) and [the controller](../../apps/phone/src/favorites/favorites-controller.ts) | Downloads favorites; renders thumbnails and the viewer |

All phone HTTP goes through the native plugin, not `fetch`. This avoids webview rules about secure contexts, CORS, and mixed content. It also streams large videos without loading them into JavaScript.

## Pairing

1. The desktop creates a one-use pairing row that expires after five minutes. The QR code (`warble-sync:` + base64 JSON, version 2) lists **every** private LAN address of the computer, read when the code is created.
2. The phone opens the camera with the barcode scanner in windowed mode. The camera draws behind the webview, so the page turns transparent while scanning (the `lark-scanning` class) and shows a viewfinder with **Cancel**.
3. The phone calls `/warble/health` on each address and pairs with the first one that answers, sending its random device ID and its device name.
4. The desktop asks for approval and a destination folder, then adds that folder to the library.

Pairing again with the same device ID rotates the token but keeps the approval and destination. Removing the device on the desktop makes later requests return `401`. The phone then forgets the pairing and asks for a new scan.

## Folders

After pairing, the phone lists its folders with item counts. **Camera Roll** is one entry. On Android it covers only what the camera app saves: `DCIM/Camera/` and DCF folders such as `DCIM/100ANDRO/`. Other `DCIM/` folders, such as Samsung's `DCIM/Screenshots/` and `DCIM/Screen recordings/`, are listed as their own folders. On iOS, Camera Roll covers every asset, because PhotoKit has no camera-only folder. Other entries are MediaStore buckets (Screenshots, WhatsApp Images, …) or iOS albums. Only Camera Roll is selected at first. The choice is saved on the phone, and changing it starts a full sync. Files go to `<destination>/<folder name>/<file name>` on the computer.

Each selected folder shows how many of its items the computer has confirmed ("120 of 300 synced", or "All synced"). The counts come from the engine's latest listing (`SyncStatus.folders`), so they appear after the first check.

## Sync cycle

The engine runs one cycle at a time. It works newest first in batches of 50: fingerprint the batch, ask the computer which items are missing, then upload those, three at a time (`UPLOAD_CONCURRENCY`). The first photos arrive within seconds, even for large libraries.

- **Full check:** this runs at app start, when the app returns to the foreground, after pairing, after reconnecting, after any interrupted cycle, after a folder change, and on **Sync all again**. It asks the computer about *every* item in the selected folders. Confirmations are kept while it runs, and only items the computer reports missing lose theirs, so the folder counts don't drop to zero.
- **Routine check:** this runs every 20 s while idle. It only asks about items the phone has not seen confirmed, such as new photos.
- Network errors and 5xx responses are retried up to three times. An item the server rejects is skipped until the next full check, and the status shows the reason. The first failing upload stops new ones; uploads in flight finish first.
- While the app is hidden, the engine is stopped (a running cycle aborts after its in-flight uploads), and background sync takes over on Android.

## Background sync (Android)

The app hands its pairing (endpoints, token) and folder choice to the plugin (`configure_background`) whenever they change, or `null` to turn it off. [`SyncWorker`](../../apps/phone/src-tauri/plugins/media-library/android/src/main/java/SyncWorker.kt) is a WorkManager worker that runs the same protocol natively, so it works while the app is closed:

- When the activity stops (leaves the screen), a one-off run is queued right away. A periodic run every 15 minutes picks up new photos later. Both need a network connection.
- When the activity resumes, the one-off run is cancelled and any running worker stops between items, so the app's engine and the worker don't both upload.
- It works newest first in batches of 50 with three parallel uploads, like the engine. It keeps its own fingerprint cache and confirmed set in `files/warble-background-sync.json`, and only asks about unconfirmed items. The app's full check on opening covers anything removed on the computer.
- It does not retry. Going offline ends the run, and the next run continues. A `401` turns background sync off until the app pairs again.
- Android decides when runs start (Doze, battery saver, app standby buckets), so the timing is approximate.

The computer answers `/warble/manifest` by looking at its destination folder. It does not rely only on its records:

- A recorded item whose file was deleted is reported missing, so it is sent again.
- An unrecorded item where `<folder>/<file name>` already exists with the same size counts as already there. It is recorded and not duplicated.

## Fingerprints and deduplication

- On **Android**, the fingerprint is SHA-256 of the size, the first 256 KiB, and the last 256 KiB. On **iOS** it uses the size and the first 256 KiB, because reading the tail would mean downloading iCloud originals. Both keep 32 hex characters, and the phone caches them by id, size, and modified time.
- Fingerprints don't change when a file is renamed, when the app is reinstalled, or when the phone is paired again. The desktop records each fingerprint per device in `device-sync.sqlite`.
- On Android 10 and later, when the user grants media-location access, uploads include the original bytes with GPS data (`setRequireOriginal`).

## Upload safety

- Uploads are framed (chunked on Android, `Content-Length` on iOS), so an interrupted transfer fails as a body error. The server writes to a temporary file and deletes it on failure, so the item is never recorded. If the received size differs from `x-warble-size`, that only means the phone's size record was out of date: it is logged and the file is kept.
- Failed uploads are logged on the desktop (`device sync: …` on stderr).
- A retried upload whose first attempt already arrived is discarded on the server, so it doesn't create a duplicate.
- Incoming paths must be relative (`<album>/<file name>`). Name collisions get a suffix based on the fingerprint instead of overwriting.
- The server rejects source addresses outside private or link-local ranges.
- The phone sends several uploads at once. The duplicate check, choosing a free file name, the rename, and recording the item run under one lock, so parallel uploads never claim the same name.

## Favorites (computer → phone)

The phone keeps a copy of the computer's favorite photos and shows them on the **Photos** tab.

- **Which photos:** `is_favorite` in [the filter](../../apps/desktop/src-tauri/src/sync/favorites.rs) decides. It currently selects photos rated 3 stars or more. Change only this function to select by color label or something else. Videos are skipped, and so are photos whose folder is not connected.
- **Protocol:** `GET /warble/favorites` lists `{ id, name, takenAt, version, editsVersion }`, newest first. `id` is a hash of the library path. `version` changes with the source file, and `editsVersion` with the Warble sidecar. `GET /warble/favorites/{id}/hd` returns the 1920px HD JPEG, taken from the desktop HD cache or generated if missing. `GET /warble/favorites/{id}/edits` returns the sidecar's `edits` and `effects`. All three use the device token, like uploads.
- **Mirror:** the plugin keeps `files/favorites/<id>.jpg` and `index.json` in app-private storage, so the photos never appear in the gallery and are never uploaded back. Each run removes photos that are no longer favorites, downloads a photo again when `version` changes, and fetches the edits again when `editsVersion` changes. One lock covers the app and the background worker.
- **When:** while the app is open, after each sync cycle (every 20 s) and when the app returns to the foreground. On Android, the background worker also runs it before uploading. Unpairing deletes the mirror.
- **Display:** the webview reads the files through Tauri's asset protocol (scope `$APPDATA/files/favorites/**`). Edits go through the same `EditingContext` and [shared viewer](../../packages/viewer/src/image-viewer.ts) as on the desktop, including crop, base edits, effects, a photo's Custom style, and its Custom frame. The global Style is not synced, so photos that use the global Style show no style. Frame and view options set on the phone are used when a photo has no frame of its own. Grid thumbnails are rendered once on the phone with edits applied, and kept in IndexedDB until the photo or its edits change.

## Platform notes

- **Android:** cleartext HTTP is allowed in `gen/android/app/build.gradle.kts` because sync uses plain HTTP to a private LAN address. On Android 14 and later, choosing *Select photos* gives limited access: only the picked photos are visible, so folders can't be listed or synced completely. **Allow all photos** calls `request_access` with `full: true`, which asks the system again (Android shows its dialog, iOS opens the limited-library picker). App settings is the fallback.
- **iOS:** [the iOS Info.plist](../../apps/phone/src-tauri/Info.ios.plist) declares camera, photo, and local-network usage, plus `NSAllowsLocalNetworking`.
- **iOS** transfers run only while the app is open. Android continues in the background (see above). Favorites are not implemented on iOS yet; its plugin returns an empty list.
