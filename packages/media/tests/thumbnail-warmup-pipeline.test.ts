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
  it("warms library photos in batches only while a cache limit is enabled", async () => {
    const backend = new FakeImageBackend();
    const batches: readonly string[][] = [];
    backend.warmThumbnails = async (paths) => {
      (batches as string[][]).push([...paths]);
      return { processed: paths.length, generated: paths.length, limitReached: false };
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

  it("stops at the backend limit and restarts after capacity or cache changes", async () => {
    const backend = new FakeImageBackend();
    const results: ThumbnailWarmupResult[] = [
      { processed: 4, generated: 2, limitReached: true },
      { processed: 8, generated: 8, limitReached: false },
      { processed: 8, generated: 8, limitReached: false },
    ];
    backend.warmThumbnails = async () => results.shift()!;
    const tasks = new TaskTracker();
    let recent: readonly TaskRecord[] = [];
    tasks.subscribe((_, next) => {
      recent = next;
    });
    const pipeline = new ThumbnailWarmupPipeline(backend, new ImageRequests(backend), tasks);
    const paths = Array.from({ length: 8 }, (_, index) => `${index}.jpg`);
    pipeline.sync(paths);
    pipeline.setMaxEntries(50_000);
    await nextMacrotask();
    expect(recent[0]).toMatchObject({
      kind: "thumbnail-warmup",
      status: "completed",
      completed: 4,
      total: 4,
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
