import { isCancellation, type FinishedTaskStatus, type TaskTracker } from "@warble/core";
import type { ImageBackend } from "../ports/image-backend";
import type { ImageRequests } from "../requests/image-requests";
import { VideoSources } from "../video/video-sources";

const BATCH_SIZE = 16;
const JOBS_PER_WORKER = 8;

/**
 * Fills the configured on-disk thumbnail cache in the background. The backend
 * checks cache occupancy before decoding each missing thumbnail.
 */
export class ThumbnailWarmupPipeline {
  private enabled = true;
  private maxEntries = 0;
  private paths: readonly string[] = [];
  private readonly attempted = new Set<string>();
  private readonly failed = new Set<string>();
  private generation = 0;
  private running = false;
  private workerCount = 1;
  private requestId: number | null = null;
  private limitReached = false;

  constructor(
    private readonly backend: Pick<ImageBackend, "warmThumbnails" | "cachedThumbnailPaths">,
    private readonly requests: ImageRequests,
    private readonly tasks: Pick<TaskTracker, "begin">,
  ) {}

  setMaxEntries(maxEntries: number): void {
    if (maxEntries === this.maxEntries) return;
    this.maxEntries = Math.max(0, maxEntries);
    this.restart();
  }

  setEnabled(enabled: boolean): void {
    if (enabled === this.enabled) return;
    this.enabled = enabled;
    if (enabled) this.restart();
    else this.stop();
  }

  setWorkerCount(workerCount: number): void {
    this.workerCount = Math.max(1, workerCount > 1 ? workerCount - 1 : workerCount);
  }

  /** Retry changed paths, or the whole library after the cache is cleared. */
  invalidate(paths?: readonly string[]): void {
    if (!paths) {
      this.restart();
      return;
    }
    for (const path of paths) {
      this.attempted.delete(path);
      this.failed.delete(path);
    }
    this.schedule();
  }

  sync(paths: readonly string[]): void {
    for (const path of this.failed) this.attempted.delete(path);
    this.failed.clear();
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
    this.failed.clear();
    this.limitReached = false;
    this.schedule();
  }

  private schedule(): void {
    if (!this.enabled || this.maxEntries === 0 || this.running || this.limitReached) return;
    this.running = true;
    void this.run(this.generation);
  }

  private pending(): string[] {
    return this.paths.filter((path) => !this.attempted.has(path));
  }

  private progress(): { completed: number; total: number } {
    return {
      completed: this.paths.filter((path) => this.attempted.has(path) && !this.failed.has(path)).length,
      total: this.paths.length,
    };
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
      status: "queued",
      target: "Photo library",
      workers: 0,
      ...this.progress(),
    });
    let status: FinishedTaskStatus = "completed";
    try {
      const requestId = this.requests.nextRequestId();
      this.requestId = requestId;
      let workers = 0;
      const updateWorkers = (delta: number): void => {
        workers = Math.max(0, Math.min(this.workerCount, workers + delta));
        task.update({ workers, status: workers > 0 ? "running" : "queued" });
      };
      const cached = await this.backend.cachedThumbnailPaths(pending, requestId, updateWorkers);
      if (generation !== this.generation) {
        status = "cancelled";
        return;
      }
      this.requestId = null;
      for (const path of cached) this.attempted.add(path);
      task.update(this.progress());
      pending = this.pending();
      while (pending.length > 0) {
        if (generation !== this.generation) {
          status = "cancelled";
          break;
        }
        const batch = pending.slice(0, Math.max(BATCH_SIZE, this.workerCount * JOBS_PER_WORKER));
        const requestId = this.requests.nextRequestId();
        this.requestId = requestId;
        try {
          const result = await this.backend.warmThumbnails(batch, requestId, updateWorkers);
          if (generation !== this.generation) continue;
          for (const path of result.processedPaths) {
            this.attempted.add(path);
          }
          for (const path of result.failedPaths) this.failed.add(path);
          if (result.failedPaths.length > 0) status = "failed";
          task.update(this.progress());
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
    } catch (error) {
      status = generation !== this.generation || isCancellation(error) ? "cancelled" : "failed";
      if (status === "failed") console.warn("Thumbnail cache lookup failed", error);
    } finally {
      this.requestId = null;
      task.finish(status);
      this.running = false;
      if (this.maxEntries > 0 && !this.limitReached && generation !== this.generation) this.schedule();
    }
  }
}
