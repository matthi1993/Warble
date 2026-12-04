# Device sync

Warble Lark, the phone app, sends photos and videos to the desktop app over the local network. The desktop runs a token-authenticated HTTP server on port `49152`. The phone pairs with it by scanning a short-lived QR code.

## Pieces

| Piece | Where | Job |
|---|---|---|
| Pairing codes and wire protocol | [`@warble/sync`](../../packages/sync/src/protocol.ts) | Paths, headers, and payloads shared by both apps |
| Sync engine | [the sync engine](../../packages/sync/src/sync-engine.ts) | Phone-side state machine. Has no UI and is unit-tested with a fake server |
| Native media and HTTP | [the media-library plugin](../../apps/phone/src-tauri/plugins/media-library/) | Lists MediaStore/PhotoKit items, fingerprints them, and streams uploads |
| Phone UI | [the app element](../../apps/phone/src/lark-app.ts) and [the controller](../../apps/phone/src/lark-controller.ts) | Scanning, permissions, and status. Uses `@warble/ui` |
| Desktop server | [the server](../../apps/desktop/src-tauri/src/sync/server.rs) and [the store](../../apps/desktop/src-tauri/src/sync/store.rs) | Pairing, approval, deduplication, and writing files |

All phone HTTP goes through the native plugin, not `fetch`. This avoids webview rules about secure contexts, CORS, and mixed content. It also streams large videos without loading them into JavaScript.

## Pairing

1. The desktop creates a one-use pairing row that expires after five minutes. The QR code (`warble-sync:` + base64 JSON, version 2) lists **every** private LAN address of the computer, read when the code is created.
2. The phone opens the camera with the barcode scanner in windowed mode. The camera draws behind the webview, so the page turns transparent while scanning (the `lark-scanning` class) and shows a viewfinder with **Cancel**.
3. The phone calls `/warble/health` on each address and pairs with the first one that answers, sending its random device ID and its device name.
4. The desktop asks for approval and a destination folder, then adds that folder to the library.

Pairing again with the same device ID rotates the token but keeps the approval and destination. Removing the device on the desktop makes later requests return `401`. The phone then forgets the pairing and asks for a new scan.

## Folders

After pairing, the phone lists its folders with item counts. **Camera Roll** is one entry. On Android it covers everything under `DCIM/`; on iOS it covers every asset. Other entries are MediaStore buckets (Screenshots, WhatsApp Images, …) or iOS albums. Only Camera Roll is selected at first. The choice is saved on the phone, and changing it starts a full sync. Files go to `<destination>/<folder name>/<file name>` on the computer.

## Sync cycle

The engine runs one cycle at a time. It works newest first in batches of 50: fingerprint the batch, ask the computer which items are missing, then upload those. The first photos arrive within seconds, even for large libraries.

- **Full check:** this runs at app start, when the app returns to the foreground, after pairing, after reconnecting, after any interrupted cycle, after a folder change, and on **Sync all again**. It asks the computer about *every* item in the selected folders.
- **Routine check:** this runs every 20 s while idle. It only asks about items the phone has not seen confirmed, such as new photos.
- Network errors and 5xx responses are retried up to three times. An item the server rejects is skipped until the next full check, and the status shows the reason.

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

## Platform notes

- **Android:** cleartext HTTP is allowed in `gen/android/app/build.gradle.kts` because sync uses plain HTTP to a private LAN address. On Android 14 and later, choosing *Select photos* gives limited access: only the picked photos are visible, so folders can't be listed or synced completely. **Allow all photos** calls `request_access` with `full: true`, which asks the system again (Android shows its dialog, iOS opens the limited-library picker). App settings is the fallback.
- **iOS:** [the iOS Info.plist](../../apps/phone/src-tauri/Info.ios.plist) declares camera, photo, and local-network usage, plus `NSAllowsLocalNetworking`.
- Transfers run while the app is open. There is no background service yet.
