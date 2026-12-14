import { Emitter, type Unsubscribe } from "@warble/core";
import type { Photo } from "../photo/photo";

/** The independent analysis stages that can be switched on and off. */
export type AnalysisStage = "objects" | "scenes" | "faces";

/** A stage a photo can still be missing; the model-free metrics always run with analysis. */
export type PendingStage = AnalysisStage | "metrics";

/** Which analysis stages are switched on. */
export type AnalysisFeatures = Readonly<Record<AnalysisStage, boolean>>;

/** Filterable analysis tags of one photo. */
export interface PhotoTags {
  /** Detected object classes such as "person" or "dog". */
  readonly objects: readonly string[];
  /** Scene and photo-type tags such as "beach" or "portrait". */
  readonly scenes: readonly string[];
  /** Stages this photo has not been through yet; absent when it is complete. */
  readonly missingStages?: readonly PendingStage[];
}

export interface PhotoTagEntry extends PhotoTags {
  path: string;
}

export interface PhotoTagLookup {
  get(path: string): PhotoTags | undefined;
}

export interface TagOption {
  tag: string;
  count: number;
}

export interface TagOptions {
  objects: TagOption[];
  scenes: TagOption[];
}

/** Analysis tags of every analysed photo; photos missing here have not been analysed yet. */
export class PhotoTagIndex implements PhotoTagLookup {
  private readonly tags = new Map<string, PhotoTags>();
  private readonly changes = new Emitter<void>();
  private revisionCounter = 0;

  /** Changes whenever tags are added or removed, for cheap memoisation. */
  get revision(): number {
    return this.revisionCounter;
  }

  get(path: string): PhotoTags | undefined {
    return this.tags.get(path);
  }

  has(path: string): boolean {
    return this.tags.has(path);
  }

  update(entries: readonly PhotoTagEntry[]): void {
    if (entries.length === 0) return;
    for (const { path, objects, scenes, missingStages } of entries) {
      this.tags.set(path, { objects, scenes, missingStages: missingStages ?? [] });
    }
    this.changed();
  }

  remove(paths: readonly string[]): void {
    let removed = false;
    for (const path of paths) removed = this.tags.delete(path) || removed;
    if (removed) this.changed();
  }

  subscribe(listener: () => void): Unsubscribe {
    return this.changes.subscribe(listener);
  }

  /** Tags present among `photos`, most frequent first. */
  options(photos: readonly Photo[]): TagOptions {
    const objects = new Map<string, number>();
    const scenes = new Map<string, number>();
    for (const photo of photos) {
      const tags = this.tags.get(photo.path);
      if (!tags) continue;
      for (const tag of tags.objects) objects.set(tag, (objects.get(tag) ?? 0) + 1);
      for (const tag of tags.scenes) scenes.set(tag, (scenes.get(tag) ?? 0) + 1);
    }
    return { objects: sortedOptions(objects), scenes: sortedOptions(scenes) };
  }

  private changed(): void {
    this.revisionCounter += 1;
    this.changes.emit();
  }
}

function sortedOptions(counts: Map<string, number>): TagOption[] {
  return [...counts]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}
