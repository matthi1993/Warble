import { describe, expect, it, vi } from "vitest";
import { VideoFrames, type VideoFrameInfo } from "../src";
import { nextMacrotask } from "./support/fakes";

function videoFrames(capacity = 8) {
  const probes: { url: string; resolve: (info: VideoFrameInfo) => void }[] = [];
  const probe = (url: string) => new Promise<VideoFrameInfo>((resolve) => probes.push({ url, resolve }));
  const frames = new VideoFrames({ sourceFor: async (path) => `asset://${path}` }, probe, capacity);
  const deliver = (index: number) =>
    probes[index].resolve({ width: 1080, height: 1920, posterUrl: `blob:${probes[index].url}` });
  return { frames, probes, deliver };
}

describe("VideoFrames", () => {
  it("prepares preloaded videos one at a time and serves them synchronously afterwards", async () => {
    const { frames, probes, deliver } = videoFrames();
    frames.preload(["a.mov", "b.mov", "a.mov"]);
    await nextMacrotask();
    expect(probes.map((probe) => probe.url)).toEqual(["asset://a.mov"]);
    expect(frames.peek("a.mov")).toBeNull();

    deliver(0);
    await nextMacrotask();
    expect(frames.peek("a.mov")).toMatchObject({ sourceUrl: "asset://a.mov", width: 1080, height: 1920 });
    expect(probes.map((probe) => probe.url)).toEqual(["asset://a.mov", "asset://b.mov"]);
  });

  it("revokes the poster of the least recently used video when over capacity", async () => {
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    const { frames, deliver } = videoFrames(2);
    for (const [index, path] of ["a.mov", "b.mov", "c.mov"].entries()) {
      const loaded = frames.load(path);
      await nextMacrotask();
      deliver(index);
      await loaded;
      if (path === "b.mov") frames.peek("a.mov");
    }
    expect(frames.peek("b.mov")).toBeNull();
    expect(frames.peek("a.mov")).not.toBeNull();
    expect(revoke).toHaveBeenCalledWith("blob:asset://b.mov");
    revoke.mockRestore();
  });
});
