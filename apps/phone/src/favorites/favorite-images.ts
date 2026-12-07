import type { ImageLoadingPort, ThumbnailRequest } from "@warble/viewer";
import type { FavoritePhoto } from "./favorite-photo";

const CACHE_SIZE = 4;

class Cancelled extends Error {
  constructor() {
    super("Image request was cancelled");
    this.name = "AbortError";
  }
}

/**
 * Decodes the synced HD JPEGs for the viewer. The phone only has the HD
 * version, so "full" resolution is the HD image too. A few decoded images
 * stay cached for quick back-and-forth swiping.
 */
export class FavoriteImages implements ImageLoadingPort {
  private photos = new Map<string, FavoritePhoto>();
  private readonly cache = new Map<string, { key: string; bitmap: ImageBitmap }>();
  private readonly pending = new Map<string, Promise<ImageBitmap>>();

  constructor(private readonly fileUrl: (file: string) => string) {}

  setPhotos(photos: readonly FavoritePhoto[]): void {
    this.photos = new Map(photos.map((photo) => [photo.id, photo]));
    for (const [id, entry] of this.cache) {
      const photo = this.photos.get(id);
      if (!photo || photo.version !== entry.key) this.cache.delete(id);
    }
  }

  loadThumbnail(path: string): ThumbnailRequest {
    let cancelled = false;
    const photo = this.photos.get(path);
    if (!photo) {
      return {
        promise: Promise.reject(new Error("This photo is no longer on the phone")),
        cancel: () => { cancelled = true; },
      };
    }
    const promise = this.decode(photo)
      .then((bitmap) => {
        if (!cancelled) return bitmap;
        bitmap.close();
        throw new Cancelled();
      });
    return { promise, cancel: () => { cancelled = true; } };
  }

  isCancellation(error: unknown): boolean {
    return error instanceof Cancelled || (error instanceof Error && error.name === "AbortError");
  }

  cachedHd(path: string): ImageBitmap | null {
    const entry = this.cache.get(path);
    if (!entry || entry.key !== this.photos.get(path)?.version) return null;
    this.cache.delete(path);
    this.cache.set(path, entry);
    return entry.bitmap;
  }

  async loadHd(path: string, signal?: AbortSignal): Promise<ImageBitmap> {
    const bitmap = await this.load(path);
    if (signal?.aborted) throw new Cancelled();
    return bitmap;
  }

  cachedFull(path: string): ImageBitmap | null {
    return this.cachedHd(path);
  }

  loadFull(path: string, signal?: AbortSignal): Promise<ImageBitmap> {
    return this.loadHd(path, signal);
  }

  /** Warms the cache, for example for the next photo. */
  preload(path: string): void {
    void this.load(path).catch(() => undefined);
  }

  /** Decodes without caching; the caller owns and closes the bitmap. */
  async decode(photo: FavoritePhoto): Promise<ImageBitmap> {
    const response = await fetch(`${this.fileUrl(photo.file)}?v=${encodeURIComponent(photo.version)}`);
    if (!response.ok) throw new Error(`Could not read ${photo.name} (${response.status})`);
    return createImageBitmap(await response.blob());
  }

  private load(path: string): Promise<ImageBitmap> {
    const cached = this.cachedHd(path);
    if (cached) return Promise.resolve(cached);
    const photo = this.photos.get(path);
    if (!photo) return Promise.reject(new Error("This photo is no longer on the phone"));
    const pendingKey = `${path}|${photo.version}`;
    let promise = this.pending.get(pendingKey);
    if (!promise) {
      promise = this.decode(photo)
        .then((bitmap) => {
          this.remember(path, photo.version, bitmap);
          return bitmap;
        })
        .finally(() => this.pending.delete(pendingKey));
      this.pending.set(pendingKey, promise);
    }
    return promise;
  }

  private remember(path: string, key: string, bitmap: ImageBitmap): void {
    this.cache.delete(path);
    this.cache.set(path, { key, bitmap });
    while (this.cache.size > CACHE_SIZE) {
      const [oldest] = this.cache.entries().next().value!;
      this.cache.delete(oldest);
    }
  }
}
