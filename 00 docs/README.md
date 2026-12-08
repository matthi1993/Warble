# Warble documentation

## Features

Start here to understand the app's main workflows.

1. [Library and browsing](01-features/01-library-and-browsing.md) — folders, grid, filters, ratings, and variants.
2. [Viewing photos](01-features/02-viewing-photos.md) — detail and full view, navigation, and previews.
3. [Editing photos](01-features/03-editing-photos.md) — base edits, global/custom style and frame, presets, and saving variants.
4. [Background work](01-features/04-background-work.md) — what loads first and what happens when you move on.

## Technical

Start with the architecture page, then follow the area you need.

1. [Architecture](02-technical/01-architecture.md) — packages, the app, and the rules that keep them apart.
2. [Library and sync](02-technical/02-library-and-sync.md) — discovery and portable photo state.
3. [Images and background work](02-technical/03-images-and-background-work.md) — loading, caches, and task priorities.
4. [Image editing](02-technical/04-image-editing.md) — the rendering pipeline, edit state, and adding an effect or tool.
5. [SQL data model](02-technical/05-sql-data-model.md) — tables, column types, JSON payloads, and relationships.
6. [Image sidecars](02-technical/06-image-sidecars.md) — the XMP and Warble JSON files saved beside images.
7. [Device sync](02-technical/07-device-sync.md) — pairing, private-LAN transfer, and sync history.
8. [Photo analysis](02-technical/08-photo-analysis.md) — offline object and scene tags, face detection, and people.

## Design records

Why the code is structured the way it is.

1. [Frontend module structure](refactor/01-frontend-modules.md) — goals, decisions, conventions, and how the refactor was verified.

For setup and packaging, see the [project README](../README.md).