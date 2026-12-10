import type { TaskPriority, Unsubscribe } from "@warble/core";

export type ClearedCache = "thumbnail_disk" | "hd_image_disk" | "full_image_memory";

export interface ThumbnailWarmupResult {
  processed: number;
  generated: number;
  limitReached: boolean;
  failedPaths: string[];
}

export interface ImageBackend {
  thumbnailBytes(path: string, requestId: number, priority: TaskPriority): Promise<ArrayBuffer>;
  warmThumbnails(paths: readonly string[], requestId: number): Promise<ThumbnailWarmupResult>;
  cachedThumbnailPaths(paths: readonly string[], requestId: number): Promise<string[]>;
  hdImageBytes(path: string, requestId: number, priority: TaskPriority): Promise<ArrayBuffer>;
  fullImageBytes(path: string, requestId: number): Promise<ArrayBuffer>;
  cancelRequest(requestId: number): Promise<void>;
  setRequestPriority(requestId: number, priority: TaskPriority): Promise<void>;
  videoSource(path: string): Promise<string>;
  sourceAvailable(path: string): Promise<boolean>;
  onCacheCleared(listener: (cache: ClearedCache) => void): Unsubscribe;
}
