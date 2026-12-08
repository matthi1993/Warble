# Image sidecars

Warble uses one standard XMP sidecar and one Warble JSON sidecar.

## XMP sidecar

The XMP file replaces the image extension with `.xmp`.

Example: `photo.CR3` uses `photo.xmp`.

Warble stores:

| Field | Type | Value |
| --- | --- | --- |
| `xmp:Rating` | Integer | `0` to `5`. |
| `xmp:Label` | String | `green`, `blue`, `yellow`, `red`, or empty. |

Other XMP data is preserved. Other photo applications can read these fields.

## Warble JSON sidecar

The filename keeps the original extension and is hidden.

Example: `photo.CR3` uses `.photo.CR3.warble.json`.

Main fields:

| Field | Type | Meaning |
| --- | --- | --- |
| `schema` | Integer | Sidecar format version. Currently `1`. |
| `source` | Object or null | Source fingerprint. |
| `orientation` | Integer | EXIF orientation value from `1` to `8`. |
| `metadataReady` | Boolean | Whether cached image metadata is valid. |
| `videoMetadataChecked` | Boolean | Whether video metadata was checked. |
| `metadata` | Object | Cached camera, lens, exposure, image, date, author, copyright, and GPS metadata. |
| `metadataOverrides` | Object | User overrides for date, artist, copyright, camera, and lens fields. |
| `edits` | Object | Base edit data plus optional custom style and frame data and their modes. |
| `effects` | JSON value or null | Opaque frontend-owned effect settings. Currently used for sharpen, grain, clarity, and analog. |
| `analysis` | Object, optional | Photo analysis results; see [Photo analysis](08-photo-analysis.md). |
| `updatedAt` | Integer | Unix timestamp in seconds. |

### Source fingerprint

The `source` object contains:

- `filename`: string.
- `size`: integer byte count.
- `modifiedAt`: integer Unix timestamp in seconds.
- `modifiedAtNs`: optional integer Unix timestamp in nanoseconds.

The fingerprint rejects metadata after the source image changes.

### Edit values

Crop values are numbers for `x`, `y`, `width`, `height`, and `rotation`.

Tone values are numbers for temperature, tint, exposure, contrast, saturation, whites, highlights, shadows, and blacks.

Curve and color data are frontend-owned JSON objects.

`styleMode` and `frameMode` select `global` or `custom`. Custom `style` contains the complete post-base effect recipe and disabled effect IDs. Custom `frame` contains `size`, `color`, and `radius`.

Preset hover previews are not written to the sidecar. Only the committed Custom style is persisted. When a JPEG variant is saved with Style or Frame baked into its pixels, the corresponding layer is initialized in that variant's sidecar as `custom` with neutral values.

## Cache behavior

Source image pixels are never stored in a sidecar.

If the image changes, cached EXIF and analysis results become stale. Edits and effects remain recoverable.

Sync copies sidecar data into SQLite, including the normalized metadata index.
