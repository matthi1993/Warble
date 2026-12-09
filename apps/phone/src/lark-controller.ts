import { Emitter } from "@warble/core";
import {
  LocalSyncStorage, SyncApi, SyncEngine, errorMessage, parsePairingPayload,
  type MediaAlbum, type SyncStatus,
} from "@warble/sync";
import {
  NativeMediaLibrary, NativeSyncHttp, configureBackgroundSync, deviceName, isNativeApp, requestMediaAccess,
} from "./platform/media-library";
import { FavoritesController } from "./favorites/favorites-controller";
import type { FavoritesFilterStore } from "./favorites/favorites-filter";
import {
  CameraPermissionError, cancelScan, onBack, openCameraSettings, scanQrCode,
} from "./platform/scanner";

const STORAGE_KEY = "warble-lark-sync-v2";

export type MediaAccessState = "unknown" | "granted" | "limited" | "denied";

export interface LarkView {
  status: SyncStatus;
  paired: boolean;
  scanning: boolean;
  access: MediaAccessState;
  /** One-off problem outside the sync status (camera, invalid code). */
  notice: string;
  cameraDenied: boolean;
  /** Folders on the phone; null until loaded. */
  albums: MediaAlbum[] | null;
  selectedAlbums: string[];
}

/** Owns the sync engine and the scan/permission flow for the phone UI. */
export class LarkController {
  readonly changes = new Emitter<LarkView>();
  readonly favorites = new FavoritesController();
  /** Android back for the open photo; returns false when there is nothing to close. */
  backHandler: (() => boolean) | null = null;
  private engine: SyncEngine | null = null;
  private view: LarkView = {
    status: {
      phase: "unpaired", message: "", completed: 0, total: 0, destination: null, lastSyncedAt: null, folders: {},
    },
    paired: false, scanning: false, access: "unknown", notice: "", cameraDenied: false,
    albums: null, selectedAlbums: [],
  };
  private readonly cleanups: Array<() => void> = [];
  private backgroundConfig: string | null = null;

  get filter(): FavoritesFilterStore { return this.favorites.filter; }

  get state(): LarkView { return this.view; }

  async start(): Promise<void> {
    if (!isNativeApp()) {
      this.update({ notice: "Open Warble Lark on your phone to sync photos." });
      return;
    }
    const engine = new SyncEngine({
      api: new SyncApi(new NativeSyncHttp()),
      media: new NativeMediaLibrary(),
      storage: new LocalSyncStorage(STORAGE_KEY),
      deviceName: await deviceName(),
    });
    this.engine = engine;
    this.cleanups.push(engine.changes.subscribe((status) => {
      this.update({ status, paired: engine.paired });
      this.shareWithBackground();
      // Each finished cycle (every 20 s while open) also asks for changed favorites.
      if (status.phase === "idle") this.syncFavoritesNow();
    }));
    void this.favorites.start();
    this.cleanups.push(this.filter.changes.subscribe(() => {
      this.shareWithBackground();
      this.syncFavoritesNow();
    }));
    this.update({ status: engine.status, paired: engine.paired, selectedAlbums: engine.albums });
    this.shareWithBackground();
    // While hidden, the native background worker (Android) takes over.
    const resume = () => {
      if (document.visibilityState !== "visible") {
        engine.stop();
        return;
      }
      // The background worker may have changed the favorites while the app was hidden.
      void this.favorites.reload();
      engine.syncNow();
      engine.start();
      if (engine.paired && this.view.access !== "granted") void this.ensureAccess();
      else void this.loadAlbums();
    };
    document.addEventListener("visibilitychange", resume);
    this.cleanups.push(() => document.removeEventListener("visibilitychange", resume));
    this.cleanups.push(await onBack(() => {
      if (this.view.scanning) void this.cancelScan();
      else this.backHandler?.();
    }));
    if (engine.paired) await this.ensureAccess();
    engine.start();
  }

  stop(): void {
    this.engine?.stop();
    this.cleanups.splice(0).forEach((cleanup) => cleanup());
  }

  async connect(): Promise<void> {
    if (!this.engine || this.view.scanning) return;
    this.update({ scanning: true, notice: "", cameraDenied: false });
    let scanned: string | null = null;
    try {
      scanned = await scanQrCode();
    } catch (error) {
      const denied = error instanceof CameraPermissionError;
      this.update({ notice: denied ? error.message : `The camera could not start. ${errorMessage(error)}`, cameraDenied: denied });
    } finally {
      this.update({ scanning: false });
    }
    if (!scanned) return;
    try {
      const payload = parsePairingPayload(scanned);
      await this.ensureAccess();
      await this.engine.pair(payload);
    } catch (error) {
      this.update({ notice: errorMessage(error) });
    }
  }

  async cancelScan(): Promise<void> {
    await cancelScan();
    this.update({ scanning: false });
  }

  /** `full` re-opens the system dialog so limited access can be widened. */
  async ensureAccess(full = false): Promise<void> {
    try {
      const access = await requestMediaAccess(full);
      this.update({ access: !access.granted ? "denied" : access.limited ? "limited" : "granted" });
      if (access.granted) {
        await this.loadAlbums();
        this.engine?.syncNow();
      } else {
        this.update({ albums: [] });
      }
    } catch (error) {
      this.update({ access: "denied", notice: errorMessage(error) });
    }
  }

  async loadAlbums(): Promise<void> {
    if (!this.engine) return;
    try {
      this.update({ albums: await this.engine.availableAlbums(), selectedAlbums: this.engine.albums });
    } catch (error) {
      this.update({ albums: [], notice: `Could not read your photo folders. ${errorMessage(error)}` });
    }
  }

  /** Adds or removes a folder; the engine immediately re-syncs the new selection. */
  toggleAlbum(id: string, selected: boolean): void {
    if (!this.engine) return;
    const current = this.engine.albums.filter((album) => album !== id);
    const next = selected ? [...current, id] : current;
    this.engine.setAlbums(next);
    this.update({ selectedAlbums: next });
    this.shareWithBackground();
  }

  openSettings(): void {
    void openCameraSettings();
  }

  syncNow(): void {
    this.update({ notice: "" });
    this.engine?.syncNow();
  }

  forget(): void {
    this.engine?.forget();
    this.update({ notice: "" });
  }

  dismissNotice(): void {
    this.update({ notice: "", cameraDenied: false });
  }

  private syncFavoritesNow(): void {
    const connection = this.engine?.connection;
    if (!connection) return;
    void this.favorites.sync({ endpoint: connection.activeEndpoint, token: connection.token });
  }

  /** Sends the pairing, folder and favorites choice to the background worker when they change. */
  private shareWithBackground(): void {
    const connection = this.engine?.connection;
    const config = connection && this.engine
      ? {
        endpoints: connection.endpoints, activeEndpoint: connection.activeEndpoint, token: connection.token,
        albums: this.engine.albums, ...this.filter.value,
      }
      : null;
    const serialized = JSON.stringify(config);
    if (serialized === this.backgroundConfig) return;
    this.backgroundConfig = serialized;
    // Unpairing keeps the synced favorites; they only go once a connected sync says they are no longer favorites.
    void configureBackgroundSync(config);
  }

  private update(partial: Partial<LarkView>): void {
    this.view = { ...this.view, ...partial };
    this.changes.emit(this.view);
  }
}
