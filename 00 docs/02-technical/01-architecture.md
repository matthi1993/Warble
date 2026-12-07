# Architecture

Warble has two Tauri applications: a desktop/iPad app and the Warble Lark phone companion (Android and iOS). Shared, reusable TypeScript packages sit below both apps.

## Packages

Each package has one public entry file and knows nothing about Tauri or the app. Only `@warble/ui` uses Lit.

| Package | Owns | Start at |
|---|---|---|
| `@warble/core` | Events, observable values, caches, debouncing, task tracking | [the entry file](../../packages/core/src/index.ts) |
| `@warble/render` | The image rendering pipeline: effects, GPU stages, geometry, view, export | [the render pipeline](../../packages/render/src/pipeline/render-pipeline.ts) |
| `@warble/editing` | Base edit state, global/custom Style, custom Frame state, presets, toggles, and tools | [the editing context](../../packages/editing/src/editing-context.ts) |
| `@warble/media` | Decoding, thumbnail and preview caches, request priorities | [the HD cache](../../packages/media/src/previews/hd-image-cache.ts) |
| `@warble/library` | Photos, folders, albums, ratings, EXIF, filtering | [the entry file](../../packages/library/src/index.ts) |
| `@warble/sync` | Pairing codes, the wire protocol, and the phone's `SyncEngine` | [the sync engine](../../packages/sync/src/sync-engine.ts) |
| `@warble/viewer` | The photo viewer without UI framework: loading, gestures, zoom, crop, edit state, and shared frame/view options | [the image viewer](../../packages/viewer/src/image-viewer.ts) |
| `@warble/ui` | Design tokens, icons, and shared Lit controls used by both apps, including `pf-image-canvas` | [the entry file](../../packages/ui/src/index.ts) |

`editing` builds on `render` and `core`. `viewer` builds on `editing` and `render`, and `ui` uses `viewer` for the image canvas. Each app sets `PfImageCanvas.dependencies` to say where images and edits come from. `media`, `library`, and `sync` build on `core`. `render` and `core` depend on nothing.

A package reaches the outside world only through interfaces it declares, such as [the image backend](../../packages/media/src/ports/image-backend.ts) or [the edit repository](../../packages/editing/src/ports/edit-repository.ts). The app supplies the implementations.

## App

[The desktop app](../../apps/desktop/src/) is the main Lit surface. Start at [the entry file](../../apps/desktop/src/main.ts). [Warble Lark](../../apps/phone/src/lark-app.ts), the phone app, is a separate, intentionally small build. See [device sync](07-device-sync.md).

- [Composition](../../apps/desktop/src/composition/app-context.ts) creates every shared object once. Views read their dependencies from it.
- [Platform](../../apps/desktop/src/platform/platform.ts) lists everything the app needs from its host. [The Tauri platform](../../apps/desktop/src/platform/tauri-platform.ts) is its native implementation.
- [Shell](../../apps/desktop/src/shell/shell.ts) holds the sidebar, footer, menus, device controller, and library navigation. [The app element](../../apps/desktop/src/shell/warble-app.ts) renders them.
- [Views](../../apps/desktop/src/views/) contain the grid, detail panel, full view, and settings.
- [Editor](../../apps/desktop/src/editor/tool-cards.ts) draws the editing tools and presets.
- [Viewer](../../apps/desktop/src/viewer/) supplies the desktop's image loading and edits to the shared [`@warble/viewer`](../../packages/viewer/src/) and holds the video view.
- [State](../../apps/desktop/src/state/) holds app-only settings.
- Reusable visual controls come from [`@warble/ui`](../../packages/ui/src/).

Lit elements stay thin: they declare properties, render a template, and delegate. Behaviour lives in plain classes named `*-controller.ts` that do not import Lit, so the UI framework can be replaced without rewriting the logic.

[The desktop native backend](../../apps/desktop/src-tauri/src/lib.rs) owns file access, the library, metadata, image work, and the same-network device server. The phone native shell is at [the phone backend](../../apps/phone/src-tauri/src/lib.rs).

## Rules

[The structure check](../../scripts/check-structure.mjs) runs with `pnpm check` and fails when a rule is broken.

- No file is longer than 300 lines.
- Packages do not import Tauri. Only `packages/ui` imports Lit.
- Tauri is imported only in the platform folder.
- State, platform, composition, and controller files do not import Lit.

Tests sit in each package's `tests` folder and in [the desktop tests](../../apps/desktop/tests/). Run them with `pnpm test`.

## Where to look next

Use the feature pages for visible behaviour and the technical pages for data flow.

- [Library and sync](02-library-and-sync.md) covers folder scans, SQLite, and sidecars.
- [Images and background work](03-images-and-background-work.md) covers previews, caches, and task queues.
- [Image editing](04-image-editing.md) covers the rendering pipeline and how to extend it.
- [Frontend module structure](../refactor/01-frontend-modules.md) explains why the code is split this way.
