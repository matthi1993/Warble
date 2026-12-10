import { Emitter } from "@warble/core";
import { EditingContext, RecipeBuilder } from "@warble/editing";
import { EditingEditState, type ViewerDependencies } from "@warble/viewer";
import { nativeFavorites, type FavoritesNative, type FavoritesProgress } from "../platform/favorites";
import { FavoriteEditRepository } from "./favorite-edit-repository";
import { FavoriteImages } from "./favorite-images";
import { sortFavorites, type FavoritePhoto } from "./favorite-photo";
import { FavoritesFilterStore, sameFilter, type FavoritesFilter } from "./favorites-filter";
import { ThumbnailRenderer } from "./thumbnail-renderer";
import { EditSignatures, renderKey } from "./thumbnail-keys";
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
  /** Bytes the synced favorites take on the phone. */
  bytes: number;
  /** Number of desktop presets received; null means the catalog has not been synced. */
  presetCount: number | null;
}

const STORAGE_KEY = "warble-lark-favorites-v1";
const RERENDER_DELAY_MS = 500;

export interface SyncTarget {
  endpoint: string;
  token: string;
}

interface ThumbnailGenerator {
  render(photo: FavoritePhoto): Promise<Blob>;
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
  readonly filter: FavoritesFilterStore;
  private readonly repository: FavoriteEditRepository;
  private readonly signatures: EditSignatures;
  private readonly store = new ThumbnailStore();
  private readonly renderer: ThumbnailGenerator;
  /** id → render key the stored thumbnail belongs to. */
  private readonly thumbnailKeys = new Map<string, string>();
  private current: FavoritesView = {
    photos: [], thumbnails: {}, loaded: false, syncing: false, checked: false, syncError: null,
    progress: null, lastSyncedAt: null, bytes: 0, presetCount: null,
  };
  private rendering = false;
  private syncing = false;
  /** Set when a sync was asked for while another one ran with a different filter. */
  private rerun: SyncTarget | null = null;
  private running: FavoritesFilter | null = null;
  private paused = false;
  private renderTimer: ReturnType<typeof setTimeout> | undefined;
  private editingLoaded = false;

  constructor(
    private readonly native: FavoritesNative = nativeFavorites,
    private readonly storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null = globalThis.localStorage ?? null,
    filter: FavoritesFilterStore = new FavoritesFilterStore(),
    renderer?: ThumbnailGenerator,
  ) {
    this.filter = filter;
    this.current = { ...this.current, ...this.loadStatus() };
    this.images = new FavoriteImages((file) => native.fileUrl(file));
    this.repository = new FavoriteEditRepository();
    this.editing = EditingContext.create(this.repository, storage);
    this.recipes = new RecipeBuilder(this.editing);
    this.signatures = new EditSignatures(this.recipes);
    this.watchEdits();
    this.viewer = { images: this.images, edits: new EditingEditState(this.editing, this.recipes) };
    this.renderer = renderer ?? new ThumbnailRenderer(this.recipes, (photo) => this.images.decode(photo));
  }

  get view(): FavoritesView { return this.current; }

  async start(): Promise<void> {
    for (const stored of await this.store.all().catch(() => [])) {
      this.thumbnailKeys.set(stored.id, stored.key);
      this.current.thumbnails[stored.id] = URL.createObjectURL(stored.blob);
    }
    await this.reload();
  }

  /**
   * Asks the computer for the favorites matching the filter. A call that
   * overlaps a running sync is dropped, unless the filter changed meanwhile.
   */
  async sync(target: SyncTarget): Promise<void> {
    if (this.syncing) {
      if (!this.running || !sameFilter(this.running, this.filter.value)) this.rerun = target;
      return;
    }
    this.syncing = true;
    this.running = this.filter.value;
    this.update({ syncing: true, syncError: null });
    try {
      const result = await this.native.sync(
        target.endpoint, target.token, this.running, (progress) => this.update({ progress }),
      );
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
      this.running = null;
      this.update({ syncing: false });
    }
    const next = this.rerun;
    this.rerun = null;
    if (next) await this.sync(next);
  }

  async reload(): Promise<void> {
    try {
      const stored = await this.native.list();
      const photos = sortFavorites(stored.items);
      this.repository.setPhotos(photos);
      this.repository.setPresets(stored.presets ?? null);
      this.images.setPhotos(photos);
      if (this.editingLoaded) {
        await Promise.all([this.editing.photoEdits.reload(), this.editing.presets.reload()]);
      } else {
        await this.editing.load();
        this.editingLoaded = true;
      }
      this.update({
        photos,
        loaded: true,
        thumbnails: this.pruneThumbnails(photos),
        bytes: stored.bytes,
        presetCount: stored.presets == null ? null : this.editing.presets.presets.length,
      });
      void this.renderMissing();
    } catch (error) {
      console.warn("Could not read favorites", error);
      this.update({ loaded: true });
    }
  }

  /** The photo's own frame, if it has one. */
  frameFor(id: string) {
    const edits = this.editing.photoEdits;
    return edits.frameMode(id) === "custom" ? edits.frame(id) : null;
  }

  /** Thumbnails are not redrawn while the viewer is open, so editing stays smooth. */
  setRenderingPaused(paused: boolean): void {
    this.paused = paused;
    if (!paused) void this.renderMissing();
  }

  private watchEdits(): void {
    const { photoEdits, post, toggles } = this.editing;
    const changed = (id: string | null) => {
      this.signatures.invalidate(id);
      clearTimeout(this.renderTimer);
      this.renderTimer = setTimeout(() => void this.renderMissing(), RERENDER_DELAY_MS);
    };
    photoEdits.subscribe(({ path }) => changed(path));
    post.subscribe(() => changed(null));
    toggles.subscribe(({ scope, path }) => changed(scope === "post" ? null : path));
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
    if (this.rendering || this.paused) return;
    this.rendering = true;
    try {
      const failed = new Set<string>();
      while (!this.paused && this.editing.post.committed === this.editing.post.settings) {
        const stale = (candidate: FavoritePhoto) =>
          !failed.has(candidate.id)
          && this.thumbnailKeys.get(candidate.id) !== renderKey(candidate, this.signatures.of(candidate));
        const photo = this.current.photos.find(stale);
        if (!photo) return;
        const key = renderKey(photo, this.signatures.of(photo));
        try {
          const blob = await this.renderer.render(photo);
          this.thumbnailKeys.set(photo.id, key);
          await this.store.put({ id: photo.id, key, blob }).catch(() => undefined);
          const thumbnails = { ...this.current.thumbnails };
          if (thumbnails[photo.id]) URL.revokeObjectURL(thumbnails[photo.id]);
          thumbnails[photo.id] = URL.createObjectURL(blob);
          this.update({ thumbnails });
        } catch (error) {
          failed.add(photo.id);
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
