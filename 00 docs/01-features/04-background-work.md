# Background work

Warble loads the saved catalog and metadata index first, then prepares missing data as needed.

## What appears first

The folder tree, photo list, Days view, and filters can appear from SQLite. The grid does not wait for every image to be opened.

If metadata is missing or stale, Warble reads it in the background. A photo opened by the user gets a larger preview immediately.

## What gets attention

The open photo comes first, then visible thumbnails. Missing metadata and thumbnail warmup run in the background. Obsolete work is cancelled when the selection changes.

The footer and Details show active tasks. See [Images and background work](../02-technical/03-images-and-background-work.md) for priorities.