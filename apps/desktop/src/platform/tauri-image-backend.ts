import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { TaskPriority, Unsubscribe } from "@warble/core";
import type {
  ClearedCache,
  ImageBackend,
  ThumbnailWarmupResult,
  WorkerCountListener,
} from "@warble/media";

export class TauriImageBackend implements ImageBackend {
  async thumbnailBytes(
    path: string,
    requestId: number,
    priority: TaskPriority,
    onWorkers?: WorkerCountListener,
  ): Promise<ArrayBuffer> {
    const stop = await this.listenForWorkers(requestId, onWorkers);
    try {
      return await invoke<ArrayBuffer>("get_thumbnail", { photoPath: path, requestId, priority });
    } finally {
      stop();
    }
  }

  async warmThumbnails(
    photoPaths: readonly string[],
    requestId: number,
    onWorkers?: WorkerCountListener,
  ): Promise<ThumbnailWarmupResult> {
    const stop = await listen<{ requestId: number; delta: number }>(
      "background-task-workers",
      (event) => {
        if (event.payload.requestId === requestId) onWorkers?.(event.payload.delta);
      },
    );
    try {
      return await invoke<ThumbnailWarmupResult>("warm_thumbnails", { photoPaths, requestId });
    } finally {
      stop();
    }
  }

  async cachedThumbnailPaths(
    photoPaths: readonly string[],
    requestId: number,
    onWorkers?: WorkerCountListener,
  ): Promise<string[]> {
    const stop = await listen<{ requestId: number; delta: number }>(
      "background-task-workers",
      (event) => {
        if (event.payload.requestId === requestId) onWorkers?.(event.payload.delta);
      },
    );
    try {
      return await invoke<string[]>("get_cached_thumbnail_paths", { photoPaths, requestId });
    } finally {
      stop();
    }
  }

  async hdImageBytes(
    path: string,
    requestId: number,
    priority: TaskPriority,
    onWorkers?: WorkerCountListener,
  ): Promise<ArrayBuffer> {
    const stop = await this.listenForWorkers(requestId, onWorkers);
    try {
      return await invoke<ArrayBuffer>("get_hd_image_bytes", { photoPath: path, requestId, priority });
    } finally {
      stop();
    }
  }

  fullImageBytes(path: string, requestId: number): Promise<ArrayBuffer> {
    return invoke<ArrayBuffer>("get_full_image_bytes", { photoPath: path, requestId });
  }

  cancelRequest(requestId: number): Promise<void> {
    return invoke("cancel_image_request", { requestId });
  }

  setRequestPriority(requestId: number, priority: TaskPriority): Promise<void> {
    return invoke("set_image_request_priority", { requestId, priority });
  }

  async videoSource(path: string): Promise<string> {
    return convertFileSrc(await invoke<string>("get_video_source", { photoPath: path }));
  }

  sourceAvailable(path: string): Promise<boolean> {
    return invoke<boolean>("media_source_available", { photoPath: path });
  }

  onCacheCleared(listener: (cache: ClearedCache) => void): Unsubscribe {
    const listening = listen<ClearedCache>("cache-cleared", (event) => listener(event.payload));
    return () => void listening.then((unlisten) => unlisten());
  }

  private async listenForWorkers(
    requestId: number,
    listener?: WorkerCountListener,
  ): Promise<Unsubscribe> {
    if (!listener) return () => {};
    return listen<{ requestId: number; delta: number }>(
      "background-task-workers",
      (event) => {
        if (event.payload.requestId === requestId) listener(event.payload.delta);
      },
    );
  }
}
