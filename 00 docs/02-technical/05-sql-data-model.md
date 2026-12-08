# SQL data model

Warble stores its local index and app state in `library.warble`. Original image bytes remain outside SQLite.

The database is currently schema version `16`.

## Paths and keys

Photo paths are portable keys. A key uses the form `<root-id>/<relative-path>`, for example `6f.../Trips/photo.jpg`.

The database does not use absolute media-root paths. Device-specific folder bindings are stored outside the catalog model.

## Tables

| Table | Important columns and SQLite types | Purpose |
| --- | --- | --- |
| `schema_version` | `version INTEGER PRIMARY KEY` | Records applied schema versions. |
| `library_info` | `id TEXT`, `revision INTEGER` | Identifies the local library and its revision. |
| `media_roots` | `id TEXT`, `name TEXT`, `added_at INTEGER` | Stores imported root IDs, names, and Unix timestamps. |
| `catalog_roots` | `root_id TEXT`, `snapshot TEXT` | Stores one JSON catalog snapshot per media root. |
| `photo_source_state` | `path TEXT`, `image_mtime_ns INTEGER`, `image_size INTEGER`, `xmp_mtime_ns INTEGER?`, `xmp_size INTEGER?`, `warble_mtime_ns INTEGER?`, `warble_size INTEGER?` | Tracks file fingerprints used to detect image and sidecar changes. |
| `photo_exif` | `path TEXT`, `file_mtime INTEGER`, `file_size INTEGER`, `orientation INTEGER`, `metadata TEXT` | Caches EXIF as JSON. It is disposable and is rebuilt from source or sidecar data. |
| `photo_metadata_index` | `path TEXT`, `camera TEXT?`, `lens TEXT?`, `focal_length_mm REAL?`, `date_taken TEXT?`, `capture_time TEXT?` | Supports the Days view, filters, and sorting. |
| `photo_ratings` | `path TEXT`, `rating INTEGER`, `label TEXT`, `rated_at INTEGER` | Stores the rating (`0`-`5`), color label, and Unix timestamp. |
| `photo_edits` | `path TEXT`, `edits TEXT` | Stores the non-destructive edit recipe as JSON. |
| `photo_variants` | `path TEXT`, `format TEXT`, `variant TEXT` | Stores the selected file format and variant for a photo group. |
| `photo_analysis` | `path TEXT`, `version INTEGER`, `analyzed_at INTEGER`, `models TEXT`, `embedding BLOB?`, `faces_version INTEGER?` | One row per analysed photo: pipeline version, comma-separated model IDs, the CLIP image embedding (little-endian `f32`s), and the face stage version (`NULL` until it ran). |
| `photo_faces` | `id INTEGER`, `path TEXT`, `x REAL`, `y REAL`, `w REAL`, `h REAL`, `score REAL`, `embedding BLOB`, `person_id INTEGER?` | One row per recognisable face; the box is relative to the oriented image. `person_id` is `NULL` until the face is grouped. |
| `people` | `id INTEGER`, `name TEXT?`, `created_at INTEGER`, `centroid BLOB`, `face_count INTEGER` | A group of similar faces. `centroid` is the sum of the member embeddings. Unnamed people without faces are removed. |
| `photo_tags` | `path TEXT`, `kind TEXT`, `tag TEXT`, `score REAL` | Filterable analysis tags. `kind` is `object` or `scene`; indexed by `(kind, tag)`. |
| `app_settings` | `key TEXT`, `value TEXT` | Stores UI preferences and larger JSON documents as key/value strings. |
| `albums` | `id TEXT`, `name TEXT`, `description TEXT` | Stores album details. |
| `album_photos` | `album_id TEXT`, `photo_path TEXT` | Connects albums to photos. The primary key is both columns. |
| `migration_legacy_bindings` | `root_id TEXT`, `absolute_path TEXT` | Temporarily stores old absolute paths during migration. It is cleared after bindings move to device storage. |

Columns marked with `?` may be `NULL`.

## JSON stored in `TEXT`

`photo_edits.edits` stores crop, tone, curve, and color edit values.

`photo_exif.metadata` stores the full EXIF JSON document.

`photo_metadata_index` stores the normalized fields needed by the UI. Startup reads this table directly without opening images.

`catalog_roots.snapshot` stores folder trees, photo/file lists, indexed-folder keys, and directory fingerprints.

`app_settings.value` commonly stores these JSON documents:

- `photo_effects_v1`: photo path to sharpening, grain, clarity, and analog settings.
- `post_process_presets_v1`: reusable Style presets used by both Global and Custom mode.
- `view_state`: full-view background, framing, sizing, rotation, and smoothing state.
- `app_view`: the last photo, view, and panel/sidebar state.

`last_folder` is also stored in `app_settings`, but its value is a plain portable path string.

## Relationships

Photo metadata tables are keyed by `path`. They are not linked with foreign keys.

`album_photos.album_id` references `albums.id`. Deleting an album does not delete the photo or its files.

`catalog_roots.root_id` matches `media_roots.id`. One catalog snapshot belongs to one imported media root.

## Source of truth

Ratings and labels are mirrored to XMP. Edits, effects, metadata overrides, cached EXIF, and photo analysis results are mirrored to Warble JSON.

SQLite is the local query index. Sync reconciles changed files and sidecars.
