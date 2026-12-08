import { Emitter } from "@warble/core";
import { EditingContext, RecipeBuilder } from "@warble/editing";
import { EditingEditState, type ViewerDependencies } from "@warble/viewer";
import { nativeFavorites, type FavoritesNative, type FavoritesProgress } from "../platform/favorites";
import { FavoriteEditRepository } from "./favorite-edit-repository";
import { FavoriteImages } from "./favorite-images";
import { renderKey, sortFavorites, type FavoritePhoto } from "./favorite-photo";
import { ThumbnailRenderer } from "./thumbnail-renderer";
import { ThumbnailStore } from "./thumbnail-store";

export interface FavoritesView {
  photos: FavoritePhoto[];
  /** Favorite id → object URL of its edited thumbnail, once rendered. */
  thumbnails: Record<string, string>;
  loaded: boolean;
  syncing: boolean;
  checked: boolean;
  syncError: string | null;
  /** Favorites on the phone out of those on the computer; null until a sync has counted them. */
  progress: FavoritesProgress | null;
  /** ISO time of the last finished favorites sync. */
  lastSyncedAt: string | null;
}

const STORAGE_KEY = "warble-lark-favorites-v1";

export interface SyncTarget {
  endpoint: string;
  token: string;
}

/**
 * The phone's copy of the computer's favorites: asks the native plugin to
 * mirror them, reads the result, and renders edited grid thumbnails.
 */
export class FavoritesController {
  readonly changes = new Emitter<FavoritesView>();
  readonly images: FavoriteImages;
  readonly editing: EditingContext;
  readonly recipes: RecipeBuilder;
  readonly viewer: ViewerDependencies;
  private readonly repository = new FavoriteEditRepository();
  private readonly store = new ThumbnailStore();
  private readonly renderer: ThumbnailRenderer;
  /** id → render key the stored thumbnail belongs to. */
  private readonly thumbnailKeys = new Map<string, string>();
  private current: FavoritesView = {
    photos: [], thumbnails: {}, loaded: false, syncing: false, checked: false, syncError: null,
    progress: null, lastSyncedAt: null,
  };
  private rendering = false;
  private syncing = false;

  constructor(
    private readonly native: FavoritesNative = nativeFavorites,
    private readonly storage: Pick<Storage, "getItem" | "setItem"> | null = globalThis.localStorage ?? null,
  ) {
    this.current = { ...this.current, ...this.loadStatus() };
    this.images = new FavoriteImages((file) => native.fileUrl(file));
    this.editing = EditingContext.create(this.repository, null);
    this.recipes = new RecipeBuilder(this.editing);
    this.viewer = { images: this.images, edits: new EditingEditState(this.editing, this.recipes) };
    this.renderer = new ThumbnailRenderer(this.recipes, (photo) => this.images.decode(photo));
  }

  get view(): FavoritesView { return this.current; }

  async start(): Promise<void> {
    for (const stored of await this.store.all().catch(() => [])) {
      this.thumbnailKeys.set(stored.id, stored.key);
      this.current.thumbnails[stored.id] = URL.createObjectURL(stored.blob);
    }
    await this.reload();
  }

  /** Asks the computer for changed favorites; overlapping calls are dropped. */
  async sync(target: SyncTarget): Promise<void> {
    if (this.syncing) return;
    this.syncing = true;
    this.update({ syncing: true, syncError: null });
    try {
      const result = await this.native.sync(target.endpoint, target.token, (progress) => this.update({ progress }));
      if (!result.unauthorized) {
        const progress = result.total === undefined ? this.current.progress
          : { synced: result.synced ?? 0, total: result.total };
        this.update({ checked: true, progress, lastSyncedAt: new Date().toISOString() });
        this.saveStatus();
      }
      if (result.changed || !this.current.loaded) await this.reload();
    } catch (error) {
      console.warn("Favorites sync stopped", error);
      this.update({ syncError: "Favorites could not be checked. Warble Lark will try again automatically." });
    } finally {
      this.syncing = false;
      this.update({ syncing: false });
    }
  }

  async reload(): Promise<void> {
    try {
      const photos = sortFavorites(await this.native.list());
      this.repository.setPhotos(photos);
      this.images.setPhotos(photos);
      await this.editing.photoEdits.reload();
      this.update({ photos, loaded: true, thumbnails: this.pruneThumbnails(photos) });
      void this.renderMissing();
    } catch (error) {
      console.warn("Could not read favorites", error);
      this.update({ loaded: true });
    }
  }

  frameFor(id: string) {
    const edits = this.editing.photoEdits;
    return edits.frameMode(id) === "custom" ? edits.frame(id) : null;
  }

  private pruneThumbnails(photos: FavoritePhoto[]): Record<string, string> {
    const live = new Set(photos.map((photo) => photo.id));
    const thumbnails = { ...this.current.thumbnails };
    for (const id of Object.keys(thumbnails)) {
      if (live.has(id)) continue;
      URL.revokeObjectURL(thumbnails[id]);
      delete thumbnails[id];
      this.thumbnailKeys.delete(id);
      void this.store.delete(id).catch(() => undefined);
    }
    return thumbnails;
  }

  /** Renders one thumbnail at a time, newest photo first, so the grid fills from the top. */
  private async renderMissing(): Promise<void> {
    if (this.rendering) return;
    this.rendering = true;
    try {
      for (;;) {
        const photo = this.current.photos.find((candidate) => this.thumbnailKeys.get(candidate.id) !== renderKey(candidate));
        if (!photo) return;
        const key = renderKey(photo);
        this.thumbnailKeys.set(photo.id, key);
        try {
          const blob = await this.renderer.render(photo);
          await this.store.put({ id: photo.id, key, blob }).catch(() => undefined);
          const thumbnails = { ...this.current.thumbnails };
          if (thumbnails[photo.id]) URL.revokeObjectURL(thumbnails[photo.id]);
          thumbnails[photo.id] = URL.createObjectURL(blob);
          this.update({ thumbnails });
        } catch (error) {
          console.warn(`Could not render a thumbnail for ${photo.name}`, error);
        }
      }
    } finally {
      this.rendering = false;
    }
  }

  private loadStatus(): Pick<FavoritesView, "progress" | "lastSyncedAt"> {
    try {
      const stored = JSON.parse(this.storage?.getItem(STORAGE_KEY) ?? "{}") ?? {};
      const progress = stored.progress;
      return {
        progress: typeof progress?.synced === "number" && typeof progress?.total === "number"
          ? { synced: progress.synced, total: progress.total } : null,
        lastSyncedAt: typeof stored.lastSyncedAt === "string" ? stored.lastSyncedAt : null,
      };
    } catch {
      return { progress: null, lastSyncedAt: null };
    }
  }

  private saveStatus(): void {
    const { progress, lastSyncedAt } = this.current;
    try {
      this.storage?.setItem(STORAGE_KEY, JSON.stringify({ progress, lastSyncedAt }));
    } catch (error) {
      console.warn("Could not save the favorites sync status", error);
    }
  }

  private update(partial: Partial<FavoritesView>): void {
    this.current = { ...this.current, ...partial };
    this.changes.emit(this.current);
  }
}
