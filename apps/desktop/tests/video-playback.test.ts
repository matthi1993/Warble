import { describe, expect, it, vi } from "vitest";
import type { VideoFrame } from "@warble/media";
import { VideoPlaybackController } from "../src/viewer/video-playback-controller";
import { VideoViewEvents, type VideoEventSource } from "../src/viewer/video-view-events";

function setup(cached: VideoFrame | null = null) {
  const view: VideoEventSource & {
    presenting: boolean;
    isConnected: boolean;
    requestUpdate: () => void;
  } = Object.assign(new EventTarget(), {
    path: "clip.mov",
    presenting: false,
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
  const controller = new VideoPlaybackController(
    view,
    () => video,
    { sourceFor: async () => "video:clip.mov" },
    { peek: (path) => (path === cached?.path ? cached : null) },
    new VideoViewEvents(view),
  );
  return { controller, video };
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
});
