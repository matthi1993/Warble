import { TaskTracker, type TaskRecord } from "@warble/core";
import { describe, expect, it } from "vitest";
import {
  ImageRequests,
  ThumbnailWarmupPipeline,
  type ThumbnailWarmupResult,
} from "../src";
import { FakeImageBackend } from "./support/fakes";

const nextMacrotask = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("ThumbnailWarmupPipeline", () => {
  it("counts existing disk thumbnails before stopping at a full cache without shrinking the library total", async () => {
    const backend = new FakeImageBackend();
    backend.cachedThumbnailPaths = async () => ["cached.jpg"];
    backend.warmThumbnails = async () => ({
      processed: 0, processedPaths: [], generated: 0, limitReached: true, failedPaths: [],
    });
    const tasks = new TaskTracker();
    let recent: readonly TaskRecord[] = [];
    tasks.subscribe((_, next) => { recent = next; });
    const pipeline = new ThumbnailWarmupPipeline(backend, new ImageRequests(backend), tasks);
    pipeline.sync(["cached.jpg", "uncached.jpg", "clip.mov"]);
    pipeline.setMaxEntries(1);
    await nextMacrotask();
    expect(recent[0]).toMatchObject({ status: "completed", completed: 1, total: 2 });
  });

  it.each(["sync", "invalidate"] as const)("retains whole-library progress when retrying failed paths through %s", async (retry) => {
    const backend = new FakeImageBackend();
    const batches: string[][] = [];
    backend.warmThumbnails = async (paths) => {
      batches.push([...paths]);
      return {
        processed: paths.length,
        processedPaths: [...paths],
        generated: paths.length - (batches.length === 1 ? 1 : 0),
        limitReached: false,
        failedPaths: batches.length === 1 ? ["offline.jpg"] : [],
      };
    };
    const tasks = new TaskTracker();
    let recent: readonly TaskRecord[] = [];
    const snapshots: TaskRecord[] = [];
    tasks.subscribe((_, next) => {
      recent = next;
      if (next[0]) snapshots.push(next[0]);
    });
    const pipeline = new ThumbnailWarmupPipeline(backend, new ImageRequests(backend), tasks);
    pipeline.sync(["online.jpg", "offline.jpg", "clip.mov"]);
    pipeline.setMaxEntries(100);
    await nextMacrotask();
    expect(batches).toEqual([["online.jpg", "offline.jpg"]]);
    expect(recent[0]).toMatchObject({ status: "failed", completed: 1, total: 2 });

    if (retry === "sync") pipeline.sync(["online.jpg", "offline.jpg"]);
    else pipeline.invalidate(["offline.jpg"]);
    await nextMacrotask();
    expect(batches[1]).toEqual(["offline.jpg"]);
    expect(snapshots).toContainEqual(expect.objectContaining({ status: "running", completed: 1, total: 2 }));
    expect(recent[0]).toMatchObject({ status: "completed", completed: 2, total: 2 });
  });

  it("warms library photos in batches only while a cache limit is enabled", async () => {
    const backend = new FakeImageBackend();
    const batches: readonly string[][] = [];
    backend.warmThumbnails = async (paths) => {
      (batches as string[][]).push([...paths]);
      return {
        processed: paths.length,
        processedPaths: [...paths],
        generated: paths.length,
        limitReached: false,
        failedPaths: [],
      };
    };
    const pipeline = new ThumbnailWarmupPipeline(backend, new ImageRequests(backend), new TaskTracker());
    pipeline.sync(Array.from({ length: 20 }, (_, index) => `${index}.jpg`));
    await nextMacrotask();
    expect(batches).toEqual([]);

    pipeline.setMaxEntries(50_000);
    await nextMacrotask();
    expect(batches).toHaveLength(2);
    expect(batches[0]).toHaveLength(16);
    expect(batches[1]).toEqual(["16.jpg", "17.jpg", "18.jpg", "19.jpg"]);
  });

  it("generates nothing while background thumbnails are disabled and resumes when re-enabled", async () => {
    const backend = new FakeImageBackend();
    const warmed: string[] = [];
    backend.warmThumbnails = async (paths) => {
      warmed.push(...paths);
      return { processed: paths.length, processedPaths: [...paths], generated: paths.length, limitReached: false, failedPaths: [] };
    };
    const pipeline = new ThumbnailWarmupPipeline(backend, new ImageRequests(backend), new TaskTracker());
    pipeline.setEnabled(false);
    pipeline.setMaxEntries(50_000);
    pipeline.sync(["a.jpg", "b.jpg"]);
    pipeline.invalidate(["a.jpg"]);
    await nextMacrotask();
    expect(warmed).toEqual([]);

    pipeline.setEnabled(true);
    await nextMacrotask();
    expect(warmed).toEqual(["a.jpg", "b.jpg"]);
  });

  it("stops at the backend limit and restarts after capacity or cache changes", async () => {
    const backend = new FakeImageBackend();
    const paths = Array.from({ length: 8 }, (_, index) => `${index}.jpg`);
    const results: ThumbnailWarmupResult[] = [
      {
        processed: 4,
        processedPaths: paths.slice(0, 4),
        generated: 2,
        limitReached: true,
        failedPaths: [],
      },
      {
        processed: 8,
        processedPaths: paths,
        generated: 8,
        limitReached: false,
        failedPaths: [],
      },
      {
        processed: 8,
        processedPaths: paths,
        generated: 8,
        limitReached: false,
        failedPaths: [],
      },
    ];
    backend.warmThumbnails = async () => results.shift()!;
    const tasks = new TaskTracker();
    let recent: readonly TaskRecord[] = [];
    tasks.subscribe((_, next) => {
      recent = next;
    });
    const pipeline = new ThumbnailWarmupPipeline(backend, new ImageRequests(backend), tasks);
    pipeline.sync(paths);
    pipeline.setMaxEntries(50_000);
    await nextMacrotask();
    expect(recent[0]).toMatchObject({
      kind: "thumbnail-warmup",
      status: "completed",
      completed: 4,
      total: 8,
    });

    pipeline.setMaxEntries(100_000);
    await nextMacrotask();
    expect(results).toHaveLength(1);
    expect(recent[0]).toMatchObject({ completed: 8, total: 8 });

    pipeline.invalidate();
    await nextMacrotask();
    expect(results).toEqual([]);
    expect(recent[0]).toMatchObject({ completed: 8, total: 8 });
  });
});
