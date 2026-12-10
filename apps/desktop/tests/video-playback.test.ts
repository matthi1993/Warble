import { describe, expect, it, vi } from "vitest";
import type { VideoFrame } from "@warble/media";
import { VideoPlaybackController } from "../src/viewer/video-playback-controller";
import { VideoViewEvents, type VideoEventSource } from "../src/viewer/video-view-events";

function setup(cached: VideoFrame | null = null, preloading: Promise<VideoFrame> | null = null) {
  const view: VideoEventSource & {
    presenting: boolean;
    autoplay: boolean;
    isConnected: boolean;
    requestUpdate: () => void;
  } = Object.assign(new EventTarget(), {
    path: "clip.mov",
    presenting: false,
    autoplay: true,
    isConnected: true,
    requestUpdate() {},
  });
  const video = {
    paused: true,
    muted: false,
    currentTime: 0,
    videoWidth: 1080,
    videoHeight: 1920,
    play: vi.fn().mockResolvedValue(undefined),
    pause: vi.fn(),
  } as unknown as HTMLVideoElement;
  const sources = {
    sourceFor: vi.fn(async () => "video:clip.mov"),
    isAvailable: vi.fn(async () => true),
  };
  const controller = new VideoPlaybackController(
    view,
    () => video,
    sources,
    { peek: (path) => (path === cached?.path ? cached : null), pending: () => preloading },
    new VideoViewEvents(view),
  );
  return { controller, video, view, sources };
}

describe("VideoPlaybackController", () => {
  it("shows a preloaded video at its size with its first frame right away", () => {
    const { controller, video } = setup({
      path: "clip.mov",
      sourceUrl: "video:clip.mov",
      width: 1080,
      height: 1920,
      posterUrl: "blob:first-frame",
    });

    controller.pathChanged();
    expect(controller).toMatchObject({ url: "video:clip.mov", posterUrl: "blob:first-frame", showing: true });
    expect(controller.size).toEqual({ width: 1080, height: 1920 });
    controller.rendered(false);
    expect(video.play).toHaveBeenCalledOnce();
  });

  it("keeps an uncached video hidden until its first frame is decoded", async () => {
    const { controller, video } = setup();

    controller.pathChanged();
    await Promise.resolve();
    expect(controller).toMatchObject({ url: "video:clip.mov", showing: false, size: null });
    controller.rendered(false);
    expect(video.play).toHaveBeenCalledOnce();

    controller.firstFrameLoaded(video);
    expect(controller.showing).toBe(true);
    expect(controller.size).toEqual({ width: 1080, height: 1920 });
  });

  it("shows a paused preview without autoplay", () => {
    const { controller, video, view } = setup({
      path: "clip.mov",
      sourceUrl: "video:clip.mov",
      width: 1080,
      height: 1920,
      posterUrl: "blob:first-frame",
    });
    view.autoplay = false;
    controller.pathChanged();
    controller.rendered(true);
    expect(video.play).not.toHaveBeenCalled();
    expect(video.pause).toHaveBeenCalledOnce();
  });

  it("retries autoplay muted when the webview blocks sound", async () => {
    const { controller, video } = setup();
    vi.mocked(video.play).mockRejectedValueOnce(new Error("blocked"));

    controller.pathChanged();
    await Promise.resolve();
    controller.rendered(false);
    await Promise.resolve();
    await Promise.resolve();

    expect(video.muted).toBe(true);
    expect(video.play).toHaveBeenCalledTimes(2);
  });

  it("ignores starts and errors interrupted by skipping to another video", async () => {
    const { controller, video } = setup();
    const aborted = Object.assign(new Error("interrupted"), { name: "AbortError" });
    vi.mocked(video.play).mockRejectedValueOnce(aborted);

    controller.pathChanged();
    await Promise.resolve();
    controller.rendered(false);
    await Promise.resolve();
    await Promise.resolve();
    expect(video.play).toHaveBeenCalledOnce();
    expect(video.muted).toBe(false);

    Object.assign(video, { error: { code: 1 } });
    controller.playbackFailed(video);
    controller.playbackFailed({ error: { code: 4 } } as unknown as HTMLVideoElement);
    expect(controller.error).toBeNull();

    Object.assign(video, { error: { code: 4 } });
    controller.playbackFailed(video);
    await Promise.resolve();
    expect(controller.error).toBe("This device cannot play the video's codec.");
  });

  it("reports missing video sources instead of a raw source error", async () => {
    const { controller, sources } = setup();
    sources.sourceFor.mockRejectedValueOnce("PHOTO_UNAVAILABLE: media root is unavailable");
    controller.pathChanged();
    await Promise.resolve();
    expect(controller.error).toContain("PHOTO_UNAVAILABLE:");
  });

  it("distinguishes a disconnected cached video from an unsupported codec", async () => {
    const { controller, sources, video } = setup({
      path: "clip.mov", sourceUrl: "video:clip.mov", width: 1080, height: 1920, posterUrl: "blob:poster",
    });
    sources.isAvailable.mockResolvedValue(false);
    controller.pathChanged();
    Object.assign(video, { error: { code: 4 } });
    controller.playbackFailed(video);
    await Promise.resolve();
    expect(controller.error).toContain("PHOTO_UNAVAILABLE:");
  });

  it("takes the first frame from a preload that is still running", async () => {
    const frame = { path: "clip.mov", sourceUrl: "video:clip.mov", width: 1080, height: 1920, posterUrl: "blob:f" };
    const { controller } = setup(null, Promise.resolve(frame));

    controller.pathChanged();
    expect(controller.showing).toBe(false);
    await Promise.resolve();
    await Promise.resolve();
    expect(controller).toMatchObject({ posterUrl: "blob:f", showing: true, size: { width: 1080, height: 1920 } });
  });
});
