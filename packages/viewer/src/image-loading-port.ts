export interface ThumbnailRequest {
  readonly promise: Promise<ImageBitmap>;
  cancel(): void;
}

export function isPhotoUnavailable(error: unknown): boolean {
  return String(error).includes("PHOTO_UNAVAILABLE:");
}

/** Cached bitmaps stay owned by their cache. */
export interface ImageLoadingPort {
  /** Apps with external originals can check availability even when previews are cached. */
  sourceAvailable?(path: string): Promise<boolean>;
  loadThumbnail(path: string): ThumbnailRequest;
  isCancellation(error: unknown): boolean;
  cachedHd(path: string): ImageBitmap | null;
  loadHd(path: string, signal: AbortSignal): Promise<ImageBitmap>;
  cachedFull(path: string): ImageBitmap | null;
  loadFull(path: string, signal?: AbortSignal): Promise<ImageBitmap>;
}
