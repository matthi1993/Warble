import { Emitter, type FinishedTaskStatus, type TaskTracker, type Unsubscribe } from "@warble/core";
import { VIDEO_EXTENSIONS } from "../photo/media-type";
import type { Photo } from "../photo/photo";
import type { AnalysisBackend } from "../ports/analysis-backend";
import type { BackendRequests } from "../ports/backend-requests";
import type { AnalysisFeatures, PhotoTagIndex } from "./photo-tags";

const BATCH_SIZE = 16;
const MB = 1024 * 1024;

/**
 * Tags library photos with objects, scenes and faces in the background. Results are
 * persisted by the backend, so each photo is analysed once per model version;
 * the first run downloads the models.
 */
export class PhotoAnalysisPipeline {
  private isEnabled = false;
  private features: AnalysisFeatures = { objects: true, scenes: true, faces: true };
  private photos: readonly Photo[] = [];
  /** Photos tried this session that produced no result (unreadable, unsupported). */
  private readonly attempted = new Set<string>();
  private generation = 0;
  private running = false;
  private requestId: number | null = null;
  private indexLoad: Promise<void> | null = null;
  private indexLoaded = false;
  private supported = true;
  private readonly changes = new Emitter<void>();
  private revisionCounter = 0;

  constructor(
    private readonly backend: AnalysisBackend,
    private readonly requests: BackendRequests,
    private readonly tasks: Pick<TaskTracker, "begin">,
    readonly tags: PhotoTagIndex,
  ) {
    tags.subscribe(() => this.changed());
  }

  get enabled(): boolean {
    return this.isEnabled;
  }

  /** Changes whenever what `isPending` reports may have changed. */
  get revision(): number {
    return this.revisionCounter;
  }

  subscribe(listener: () => void): Unsubscribe {
    return this.changes.subscribe(listener);
  }

  /**
   * Whether analysis is on and still has to look at this photo. Failed photos
   * remain pending, but are retried only on the next library sync.
   * Videos and devices without model support never count as pending.
   */
  isPending(path: string): boolean {
    return (
      this.isEnabled &&
      this.supported &&
      this.indexLoaded &&
      this.needsAnalysis(path) &&
      !isVideo(path)
    );
  }

  /** Not analysed yet, or missing a stage that is switched on. */
  private needsAnalysis(path: string): boolean {
    const tags = this.tags.get(path);
    return !tags || (tags.missingStages ?? []).some((stage) => stage === "metrics" || this.features[stage]);
  }

  private changed(): void {
    this.revisionCounter += 1;
    this.changes.emit();
  }

  /** Restores tags from earlier sessions; this works even while analysis is off. */
  loadIndex(): Promise<void> {
    this.indexLoad ??= this.backend.getPhotoTagIndex().then(
      (entries) => {
        this.indexLoaded = true;
        this.tags.update(entries);
        this.changed();
      },
      (error) => {
        this.indexLoad = null;
        console.warn("Failed to load photo tags", error);
      },
    );
    return this.indexLoad;
  }

  /** Picks up tags a folder sync restored from sidecars. */
  reloadIndex(): Promise<void> {
    this.indexLoad = null;
    return this.loadIndex().then(() => {
      if (this.isEnabled) this.schedule();
    });
  }

  setEnabled(enabled: boolean): void {
    if (enabled === this.isEnabled) return;
    this.isEnabled = enabled;
    if (enabled) this.attempted.clear();
    this.changed();
    if (enabled) this.schedule();
    else this.stop();
  }

  /** Chooses the stages to run. Photos missing a newly enabled stage are analysed again. */
  setFeatures(features: AnalysisFeatures): void {
    const same = (["objects", "scenes", "faces"] as const).every((stage) => features[stage] === this.features[stage]);
    if (same) return;
    this.features = { ...features };
    this.changed();
    if (!this.isEnabled) return;
    // The models of a newly enabled stage still have to be downloaded, so restart the run.
    this.stop();
    this.schedule();
  }

  /** The library's photos; analysis covers all of them, not only the visible ones. */
  sync(photos: readonly Photo[]): void {
    this.attempted.clear();
    this.photos = photos;
    void this.loadIndex();
    if (this.isEnabled) this.schedule();
  }

  /** Photos whose image changed are analysed again. */
  invalidate(paths: readonly string[]): void {
    for (const path of paths) this.attempted.delete(path);
    this.tags.remove(paths);
    this.changed();
    if (this.isEnabled) this.schedule();
  }

  private schedule(): void {
    // A running loop re-reads the pending photos after every batch.
    if (this.running) return;
    this.running = true;
    void this.run(this.generation);
  }

  private stop(): void {
    this.generation++;
    if (this.requestId !== null) {
      this.requests.cancelRequest(this.requestId);
      this.requestId = null;
    }
  }

  private async run(generation: number): Promise<void> {
    try {
      await this.loadIndex();
      if (generation !== this.generation || this.pendingPaths().length === 0) return;
      if (!(await this.ensureModels(generation))) return;
      await this.analyzePending(generation);
    } finally {
      this.running = false;
      // Re-enabled while the previous run was still winding down.
      if (this.isEnabled && generation !== this.generation) this.schedule();
    }
  }

  private pendingPaths(): string[] {
    return this.photos
      .filter(({ path }) => this.needsAnalysis(path) && !this.attempted.has(path) && !isVideo(path))
      .map(({ path }) => path);
  }

  private async ensureModels(generation: number): Promise<boolean> {
    const status = await this.backend.getPhotoAnalysisStatus();
    if (!status.supported) {
      if (this.supported) console.warn("Photo analysis is not supported on this device");
      this.supported = false;
      this.changed();
      return false;
    }
    if (status.ready) return true;
    const task = this.tasks.begin({
      kind: "analysis-download",
      label: "Downloading analysis models (MB)",
      priority: "deferred",
      target: "Photo analysis",
      completed: 0,
      total: Math.ceil(status.downloadBytes / MB),
    });
    const requestId = this.requests.nextRequestId();
    this.requestId = requestId;
    try {
      const result = await this.backend.preparePhotoAnalysis(requestId, (downloaded, total) =>
        task.update({ completed: Math.floor(downloaded / MB), total: Math.ceil(total / MB) }),
      );
      const current = generation === this.generation;
      task.finish(!current ? "cancelled" : result.ready ? "completed" : "failed");
      return current && result.ready;
    } catch (error) {
      const current = generation === this.generation;
      task.finish(current ? "failed" : "cancelled");
      if (current) console.warn("Failed to download photo analysis models", error);
      return false;
    } finally {
      if (this.requestId === requestId) this.requestId = null;
    }
  }

  private async analyzePending(generation: number): Promise<void> {
    let pending = this.pendingPaths();
    const task = this.tasks.begin({
      kind: "analysis",
      label: "Analyzing photos",
      priority: "deferred",
      status: "queued",
      workers: 0,
      target: "Photo library",
      ...this.progress(),
    });
    let status: FinishedTaskStatus = "completed";
    while (pending.length > 0) {
      if (generation !== this.generation) {
        status = "cancelled";
        break;
      }
      const batch = pending.slice(0, BATCH_SIZE);
      const requestId = this.requests.nextRequestId();
      this.requestId = requestId;
      let workers = 0;
      try {
        const results = await this.backend.analyzePhotos(batch, requestId, (delta) => {
          workers = Math.max(0, workers + delta);
          task.update({ workers, status: workers > 0 ? "running" : "queued" });
        });
        if (generation !== this.generation) continue;
        for (const path of batch) this.attempted.add(path);
        if (results.length < batch.length) status = "failed";
        // Failed photos remain unanalysed; avoid retrying them in a tight loop.
        if (results.length > 0) this.tags.update(results);
        else this.changed();
      } catch (error) {
        if (generation !== this.generation) continue;
        // A batch only fails as a whole when the models cannot run; retry on the next sync.
        console.warn("Photo analysis stopped", error);
        status = "failed";
        break;
      } finally {
        if (this.requestId === requestId) this.requestId = null;
      }
      pending = this.pendingPaths();
      task.update(this.progress());
    }
    task.finish(status);
  }

  private progress(): { completed: number; total: number } {
    const photos = this.photos.filter(({ path }) => !isVideo(path));
    return { completed: photos.filter(({ path }) => !this.needsAnalysis(path)).length, total: photos.length };
  }
}

function isVideo(path: string): boolean {
  const extension = path.split(".").pop()?.toLowerCase() ?? "";
  return VIDEO_EXTENSIONS.some((video) => video === extension);
}
