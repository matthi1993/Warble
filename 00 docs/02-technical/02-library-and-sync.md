# Library and sync

Warble discovers files in the background and keeps portable photo changes beside the originals.

## Discovery

Startup restores the folder tree, photo list, and indexed filter metadata from SQLite. It does not need to open every image.

Background checks compare directory fingerprints. Only changed folders need image and sidecar reconciliation. Adding a root starts a recursive scan; manual Sync checks the selected area.

Start in [the scan coordinator](../../apps/desktop/src-tauri/src/library/scanner.rs) for discovery and [the folder selection controller](../../apps/desktop/src/shell/folder-selection-controller.ts) for selection and Sync.

## Storage and reconciliation

SQLite holds the folder index, EXIF cache, and normalized metadata used by Days, filters, and sorting. Unavailable roots keep their saved catalog.

XMP sidecars carry ratings and labels. Warble JSON sidecars carry edits, effects, metadata overrides, and cached metadata. Sync updates SQLite from changed sidecars. Original pixels are not rewritten.

See [SQL data model](05-sql-data-model.md) and [Image sidecars](06-image-sidecars.md).

## Changes and caches

A changed image invalidates only its metadata rows and previews. Missing metadata is read in the background and saved to both EXIF storage and the normalized index. Pending edits are saved before manual Sync.

See [Images and background work](03-images-and-background-work.md) for queue priorities.