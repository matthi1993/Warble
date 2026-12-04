# Warble
 
![App Icon](app-icon.png)

#This is a work in progress. The App was build using AI.#

Warble is a photo viewer with small editing and presentation features. It also includes Warble Lark, a small Android/iOS phone companion that sends photos and videos to the desktop app over the local network.

## Documentation

See the [documentation index](<00 docs/README.md>) for feature guides and technical overviews.

## Getting Started

To start the app in development mode:

```sh
pnpm install
pnpm tauri:desktop dev
```

## Structure

- `apps/desktop/` — the Lit/Tauri desktop and iPad application.
- `apps/phone/` — Warble Lark, the small Android/iOS sync companion.
- `packages/` — reusable TypeScript modules: `core`, `render`, `editing`, `media`, `library`.
- `packages/sync/` — pairing, the sync protocol, and the phone's sync engine.
- `packages/ui/` — design tokens and Lit controls shared by both apps.

## Checks

```sh
pnpm check   # types for every package and the app, plus the structure rules
pnpm test    # unit tests
```

## Build

To build the Tauri desktop app:

```sh
pnpm tauri:desktop build
pnpm tauri:desktop ios build
```

### Running the App on macOS

After building, the macOS app is in `apps/desktop/src-tauri/target/release/bundle/macos/`.

### Phone app (Warble Lark)

The generated Android project is committed in `apps/phone/src-tauri/gen/android`, so no init step is needed.

```sh
pnpm android:phone:dev     # run on a connected phone with hot reload
pnpm android:phone:build   # small arm64 release APK
```

The APK is written to `apps/phone/src-tauri/gen/android/app/build/outputs/apk/universal/release/`. Without a `gen/android/keystore.properties` (`storeFile`, `storePassword`, `keyAlias`, `keyPassword`) it is signed with the debug key, which is fine for installing on your own phone.

Java 21, Rust (with the `aarch64-linux-android` target), the Android SDK, and the NDK are required.

For iOS (needs Xcode): run `pnpm tauri:phone ios init` once, commit `gen/apple`, then use `pnpm ios:phone:dev` or `pnpm tauri:phone ios build`.
