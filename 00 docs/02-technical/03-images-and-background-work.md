# Images and background work

Warble loads small images for browsing and larger ones only when needed.

## Image path

Image preparation and display are separate.

Native image code makes thumbnails and larger previews. The frontend displays decoded images and applies edits in the viewer. RAW photos use embedded previews when available instead of developing sensor data.

Start in [native imaging](../../apps/desktop/src-tauri/src/imaging/) for image preparation and [the image view](../../packages/render/src/view/image-view.ts) for display. See [Image editing](04-image-editing.md) for visual tools.

## How work is ordered

Three coordinators keep browsing responsive. There is no single queue for all work.

- [Folder scans](../../apps/desktop/src-tauri/src/library/scanner.rs) run serially. Required tree checks run before photo scans, and newer requests can replace stale work.
- [Image requests](../../apps/desktop/src-tauri/src/tasks/mod.rs) use a worker pool. Priorities are urgent for the open photo, high for visible thumbnails, then normal and background work.
- [Photo processing](../../packages/library/src/processing/photo-processing-pipeline.ts) fills only missing metadata, then warms a limited set of thumbnails. Startup metadata is restored from SQLite first.

Priority changes which *waiting* request runs next; it does not interrupt work already running. Switching folders or photos cancels work that is no longer useful, and late results are ignored. See [Background work](../01-features/04-background-work.md) for the visible behavior.

After the open photo is ready, [the HD preloader](../../packages/media/src/previews/hd-image-preloader.ts) prepares the next three photos. Videos are skipped. Opening a preloading photo promotes its request.

## Caches and progress

Caches avoid repeating work, while the task list reports its progress.

SQLite stores a normalized metadata index for Days, filters, and sorting. The full EXIF JSON cache remains for detailed metadata. Changed sources invalidate only affected rows.

Memory and disk caches reuse previews. [The task tracker](../../packages/core/src/task-tracker.ts) reports active and recent work but does not schedule it.

Offline preview lookups rebuild the existing disk-cache key using the bound path and the last locally indexed source size and modification time. Source reads still require canonical path validation; online cache lookups always use the current fingerprint.

Thumbnail warmup and photo analysis count only successful photos as completed. Failed photos leave the task incomplete with a failed status, without an immediate retry loop. They are retried on the next library sync; failed analysis remains marked as not analyzed.

Both progress counters use all non-video photos in the library as their total, including photos completed earlier, rather than only the current pending batch. Thumbnail warmup first checks existing disk entries without reading JPEG payloads, so earlier cached thumbnails count even when the cache is full. Reaching the thumbnail cache limit does not shrink that total. The viewer checks original-file availability separately from preview loading, so disk- and memory-cached previews can carry a missing-original warning even when full-resolution loading is disabled.
