import { isCancellation, type FinishedTaskStatus, type TaskTracker } from "@warble/core";
import type { ImageBackend } from "../ports/image-backend";
import type { ImageRequests } from "../requests/image-requests";
import { VideoSources } from "../video/video-sources";

const BATCH_SIZE = 16;

/**
 * Fills the configured on-disk thumbnail cache in the background. The backend
 * checks cache occupancy before decoding each missing thumbnail.
 */
export class ThumbnailWarmupPipeline {
  private maxEntries = 0;
  private paths: readonly string[] = [];
  private readonly attempted = new Set<string>();
  private generation = 0;
  private running = false;
  private requestId: number | null = null;
  private limitReached = false;

  constructor(
    private readonly backend: Pick<ImageBackend, "warmThumbnails">,
    private readonly requests: ImageRequests,
    private readonly tasks: Pick<TaskTracker, "begin">,
  ) {}

  setMaxEntries(maxEntries: number): void {
    if (maxEntries === this.maxEntries) return;
    this.maxEntries = Math.max(0, maxEntries);
    this.restart();
  }

  /** Retry changed paths, or the whole library after the cache is cleared. */
  invalidate(paths?: readonly string[]): void {
    if (!paths) {
      this.restart();
      return;
    }
    for (const path of paths) this.attempted.delete(path);
    this.schedule();
  }

  sync(paths: readonly string[]): void {
    const next = paths.filter((path) => !VideoSources.isVideo(path));
    const current = new Set(next);
    for (const path of this.attempted) {
      if (!current.has(path)) this.attempted.delete(path);
    }
    this.paths = next;
    if (this.paths.some((path) => !this.attempted.has(path))) this.schedule();
  }

  stop(): void {
    this.generation++;
    if (this.requestId !== null) {
      this.requests.cancelRequest(this.requestId);
      this.requestId = null;
    }
  }

  private restart(): void {
    this.stop();
    this.attempted.clear();
    this.limitReached = false;
    if (this.maxEntries > 0) this.schedule();
  }

  private schedule(): void {
    if (this.maxEntries === 0 || this.running || this.limitReached) return;
    this.running = true;
    void this.run(this.generation);
  }

  private pending(): string[] {
    return this.paths.filter((path) => !this.attempted.has(path));
  }

  private async run(generation: number): Promise<void> {
    let pending = this.pending();
    if (pending.length === 0) {
      this.running = false;
      return;
    }
    const task = this.tasks.begin({
      kind: "thumbnail-warmup",
      label: "Generating thumbnails",
      priority: "background",
      target: "Photo library",
      completed: 0,
      total: pending.length,
    });
    let status: FinishedTaskStatus = "completed";
    let completed = 0;
    try {
      while (pending.length > 0) {
        if (generation !== this.generation) {
          status = "cancelled";
          break;
        }
        const batch = pending.slice(0, BATCH_SIZE);
        const requestId = this.requests.nextRequestId();
        this.requestId = requestId;
        try {
          const result = await this.backend.warmThumbnails(batch, requestId);
          if (generation !== this.generation) continue;
          for (const path of batch.slice(0, result.processed)) {
            this.attempted.add(path);
          }
          completed += result.processed;
          task.update({
            completed,
            total: result.limitReached ? completed : completed + Math.max(0, pending.length - batch.length),
          });
          if (result.limitReached) {
            this.limitReached = true;
            break;
          }
        } catch (error) {
          if (generation !== this.generation) continue;
          if (!isCancellation(error)) {
            console.warn("Thumbnail warmup stopped", error);
            status = "failed";
          } else {
            status = "cancelled";
          }
          break;
        } finally {
          if (this.requestId === requestId) this.requestId = null;
        }
        pending = this.pending();
      }
    } finally {
      task.finish(status);
      this.running = false;
      if (this.maxEntries > 0 && !this.limitReached && generation !== this.generation) this.schedule();
    }
  }
}
