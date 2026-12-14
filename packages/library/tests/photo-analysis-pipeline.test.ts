import { TaskTracker, type TaskRecord } from "@warble/core";
import { describe, expect, it } from "vitest";
import {
  type AnalysisBackend,
  type Photo,
  PhotoAnalysisPipeline,
  type PhotoAnalysisStatus,
  type PhotoTagEntry,
  PhotoTagIndex,
} from "../src";

interface Pending<T> {
  resolve(value: T): void;
  reject(error: unknown): void;
}

function fixture(status: PhotoAnalysisStatus, indexed: PhotoTagEntry[] = []) {
  const batches: { paths: readonly string[]; requestId: number; answer: Pending<PhotoTagEntry[]> }[] = [];
  const downloads: Pending<PhotoAnalysisStatus>[] = [];
  const cancelled: number[] = [];
  let nextId = 1;
  const backend: AnalysisBackend = {
    getPhotoAnalysisStatus: async () => status,
    preparePhotoAnalysis: (_requestId, onProgress) =>
      new Promise((resolve, reject) => {
        onProgress(0, status.downloadBytes);
        downloads.push({ resolve, reject });
      }),
    getPhotoTagIndex: async () => indexed,
    analyzePhotos: (paths, requestId) =>
      new Promise((resolve, reject) => batches.push({ paths, requestId, answer: { resolve, reject } })),
  };
  const tasks = new TaskTracker();
  let recent: readonly TaskRecord[] = [];
  tasks.subscribe((_, finished) => (recent = finished));
  const tags = new PhotoTagIndex();
  const pipeline = new PhotoAnalysisPipeline(
    backend,
    { nextRequestId: () => nextId++, cancelRequest: (id) => cancelled.push(id) },
    tasks,
    tags,
  );
  return { pipeline, tags, batches, downloads, cancelled, finished: () => recent };
}

const photos = (...paths: string[]): Photo[] => paths.map((path) => ({ path, filename: path }));
const settle = () => new Promise((resolve) => setTimeout(resolve, 10));
const tagged = (path: string, objects: string[] = []): PhotoTagEntry => ({ path, objects, scenes: [] });

describe("PhotoAnalysisPipeline", () => {
  it("restores saved tags without analysing while disabled", async () => {
    const { pipeline, tags, batches } = fixture({ supported: true, ready: true, downloadBytes: 0 }, [tagged("a.jpg", ["dog"])]);
    pipeline.sync(photos("a.jpg", "b.jpg"));
    await settle();
    expect(tags.get("a.jpg")?.objects).toEqual(["dog"]);
    expect(batches).toHaveLength(0);
  });

  it("keeps failed photos pending and retries them on the next sync", async () => {
    const { pipeline, batches, finished } = fixture({ supported: true, ready: true, downloadBytes: 0 }, [tagged("done.jpg")]);
    let notifications = 0;
    pipeline.subscribe(() => notifications++);
    pipeline.sync(photos("done.jpg", "new.jpg", "bad.jpg", "clip.mov"));
    expect(pipeline.isPending("new.jpg")).toBe(false);
    await settle();
    expect(pipeline.isPending("new.jpg")).toBe(false);

    pipeline.setEnabled(true);
    expect(pipeline.isPending("new.jpg")).toBe(true);
    expect(pipeline.isPending("done.jpg")).toBe(false);
    expect(pipeline.isPending("clip.mov")).toBe(false);
    await settle();
    batches[0].answer.resolve([tagged("new.jpg")]);
    await settle();
    expect(pipeline.isPending("new.jpg")).toBe(false);
    expect(pipeline.isPending("bad.jpg")).toBe(true);
    expect(finished()[0]).toMatchObject({ status: "failed", completed: 2, total: 3 });
    expect(batches).toHaveLength(1);
    expect(notifications).toBeGreaterThan(1);

    pipeline.sync(photos("done.jpg", "new.jpg", "bad.jpg", "clip.mov"));
    await settle();
    expect(batches[1].paths).toEqual(["bad.jpg"]);
    batches[1].answer.resolve([tagged("bad.jpg")]);
    await settle();
    expect(pipeline.isPending("bad.jpg")).toBe(false);
    expect(finished()[0]).toMatchObject({ status: "completed", completed: 3, total: 3 });
    pipeline.invalidate(["new.jpg"]);
    expect(pipeline.isPending("new.jpg")).toBe(true);
  });

  it("includes previously analyzed photos in progress before and during a resumed run", async () => {
    const { pipeline, batches, finished } = fixture(
      { supported: true, ready: true, downloadBytes: 0 },
      [tagged("done.jpg")],
    );
    pipeline.sync(photos("done.jpg", "new.jpg", "clip.mov"));
    pipeline.setEnabled(true);
    await settle();
    expect(finished()[0]).toMatchObject({ completed: 1, total: 2, status: "running" });
    batches[0].answer.resolve([tagged("new.jpg")]);
    await settle();
    expect(finished()[0]).toMatchObject({ completed: 2, total: 2, status: "completed" });
  });

  it("does not mark photos on devices that cannot run the models", async () => {
    const { pipeline } = fixture({ supported: false, ready: false, downloadBytes: 0 });
    pipeline.sync(photos("a.jpg"));
    pipeline.setEnabled(true);
    await settle();
    expect(pipeline.isPending("a.jpg")).toBe(false);
  });

  it("analyses photos again that miss a stage which is switched on", async () => {
    const { pipeline, batches, tags } = fixture({ supported: true, ready: true, downloadBytes: 0 }, [
      { path: "old.jpg", objects: ["person"], scenes: [], missingStages: ["faces"] },
      tagged("landscape.jpg"),
    ]);
    pipeline.sync(photos("old.jpg", "landscape.jpg"));
    pipeline.setEnabled(true);
    await settle();
    expect(pipeline.isPending("old.jpg")).toBe(true);
    expect(pipeline.isPending("landscape.jpg")).toBe(false);
    expect(batches[0].paths).toEqual(["old.jpg"]);
    batches[0].answer.resolve([{ path: "old.jpg", objects: ["person"], scenes: [] }]);
    await settle();
    expect(tags.get("old.jpg")?.missingStages).toEqual([]);
    expect(pipeline.isPending("old.jpg")).toBe(false);
    expect(batches).toHaveLength(1);
  });

  it("ignores missing stages that are switched off and picks them up when enabled", async () => {
    const { pipeline, batches, cancelled } = fixture({ supported: true, ready: true, downloadBytes: 0 }, [
      { path: "a.jpg", objects: [], scenes: [], missingStages: ["faces"] },
    ]);
    pipeline.sync(photos("a.jpg"));
    pipeline.setFeatures({ objects: true, scenes: true, faces: false });
    pipeline.setEnabled(true);
    await settle();
    expect(pipeline.isPending("a.jpg")).toBe(false);
    expect(batches).toHaveLength(0);

    pipeline.setFeatures({ objects: true, scenes: true, faces: true });
    await settle();
    expect(pipeline.isPending("a.jpg")).toBe(true);
    expect(batches[0].paths).toEqual(["a.jpg"]);
    expect(cancelled).toEqual([]);
  });

  it("reloads tags restored by a folder sync", async () => {
    const indexed: PhotoTagEntry[] = [];
    const { pipeline, tags } = fixture({ supported: true, ready: true, downloadBytes: 0 }, indexed);
    pipeline.sync(photos("a.jpg"));
    await settle();
    indexed.push(tagged("a.jpg", ["cat"]));
    await pipeline.reloadIndex();
    expect(tags.get("a.jpg")?.objects).toEqual(["cat"]);
  });

  it("downloads missing models first, then analyses unanalysed photos in batches skipping videos", async () => {
    const { pipeline, tags, batches, downloads, finished } = fixture(
      { supported: true, ready: false, downloadBytes: 5 * 1024 * 1024 },
      [tagged("done.jpg")],
    );
    const fresh = Array.from({ length: 17 }, (_, index) => `${index + 1}.jpg`);
    pipeline.sync(photos("done.jpg", "clip.mov", ...fresh));
    pipeline.setEnabled(true);
    await settle();
    expect(batches).toHaveLength(0);
    downloads[0].resolve({ supported: true, ready: true, downloadBytes: 0 });
    await settle();
    expect(batches[0].paths).toEqual(fresh.slice(0, 16));
    // A photo that fails is left out of the result and not retried this session.
    batches[0].answer.resolve([tagged("1.jpg", ["person"]), tagged("2.jpg"), tagged("3.jpg")]);
    await settle();
    expect(batches[1].paths).toEqual(["17.jpg"]);
    batches[1].answer.resolve([tagged("17.jpg")]);
    await settle();
    expect(tags.get("1.jpg")?.objects).toEqual(["person"]);
    expect(batches).toHaveLength(2);
    expect(finished().map((task) => [task.kind, task.status])).toEqual([
      ["analysis", "failed"],
      ["analysis-download", "completed"],
    ]);
  });

  it("cancels the running batch when disabled and resumes when enabled again", async () => {
    const { pipeline, batches, cancelled, finished } = fixture({ supported: true, ready: true, downloadBytes: 0 });
    pipeline.sync(photos("1.jpg", "2.jpg"));
    pipeline.setEnabled(true);
    await settle();
    pipeline.setEnabled(false);
    expect(cancelled).toEqual([batches[0].requestId]);
    batches[0].answer.reject("cancelled");
    await settle();
    expect(finished()[0].status).toBe("cancelled");

    pipeline.setEnabled(true);
    await settle();
    expect(batches[1].paths).toEqual(["1.jpg", "2.jpg"]);
  });
});
