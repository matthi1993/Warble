# Library and browsing

Warble browses photos in their existing folders without copying originals into a new library.

## Folders and Sync

Add a folder to see its tree, then select a folder to see its photos. You can include subfolders. The saved folder tree and photo list appear on startup, including folders on disconnected drives. Background checks sync only directories whose contents changed. Use Sync to check for changes while the app is running; it does not watch folders continuously. Unavailable folders show a red ! and retain their structure. After connecting a drive, restart or use Sync; Reconnect lets you choose a new location or renew permission.

Start in [the folders controller](../../apps/desktop/src/shell/folders-controller.ts) for folder selection and Sync, or [the library scanner](../../apps/desktop/src-tauri/src/library/scanner.rs) for discovery.

## Grid and photo choices

The grid groups photos by date in oldest-first order and sorts photos within each day by capture time. Photos without a capture time follow those with one, using filename as a fallback. It lets you filter by rating, colour label, camera, lens, focal length, date, or analysis tags (scenes such as beach or portrait, and objects such as person or dog; a photo must carry every selected tag). Analysis tags appear once photo analysis is enabled in Settings → Performance. With it on, photos that show a person also have their faces grouped into people: open People in the sidebar (below Albums), pick someone to see their photos, and name them with the pencil next to them. Photos and folders that analysis has not looked at yet carry a small orange dot. You can rate a photo with stars, give it a colour label, and choose between available files and variants. JPEG, PNG, TIFF, WebP, BMP, GIF, ICO, TGA, PNM, and common camera RAW files are recognised. Some RAW files use an embedded preview rather than a developed image. HEIC/HEIF stills use Apple's ImageIO on macOS/iOS. MOV, MP4, and M4V clips appear in the library; a video with the same filename stem as a still is grouped as a Live Photo.

Start in [the photo grid](../../apps/desktop/src/views/grid/pf-photo-grid.ts) for browsing and [photo types and variants](../../packages/library/src/photo/) for grouping files.

## Keeping photo state

Original pixels are not changed by ratings or edits. Ratings and labels can be stored beside the photo in XMP files; edits use Warble sidecars. The local library helps Warble browse quickly. Reset workspace clears the local library, not the originals or their sidecars; adding the folders again can restore portable photo state.

See [Library and sync](../02-technical/02-library-and-sync.md) for the storage boundaries.