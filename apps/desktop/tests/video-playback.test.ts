import { describe, expect, it, vi } from "vitest";
import { VideoPlaybackController } from "../src/viewer/video-playback-controller";
import type { VideoPosterController } from "../src/viewer/video-poster-controller";
import { VideoViewEvents, type VideoEventSource } from "../src/viewer/video-view-events";

function deferred(): { promise: Promise<void>; resolve(): void } {
  let resolve = () => {};
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

describe("VideoPlaybackController", () => {
  it("waits for the first-frame poster, then starts playback immediately", async () => {
    const firstFrame = deferred();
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
      play: vi.fn().mockResolvedValue(undefined),
      pause: vi.fn(),
    } as unknown as HTMLVideoElement;
    const poster = {
      reset: vi.fn(),
      load: vi.fn(() => firstFrame.promise),
    } as unknown as VideoPosterController;
    const controller = new VideoPlaybackController(
      view,
      () => video,
      { sourceFor: async () => "video:clip.mov" },
      poster,
      new VideoViewEvents(view),
    );

    controller.pathChanged();
    await Promise.resolve();
    controller.rendered(false);
    expect(video.play).not.toHaveBeenCalled();

    firstFrame.resolve();
    await firstFrame.promise;
    await Promise.resolve();
    controller.rendered(false);
    expect(video.play).toHaveBeenCalledOnce();
  });

  it("retries autoplay muted when the webview blocks sound", async () => {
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
      muted: false,
      currentTime: 0,
      play: vi.fn().mockRejectedValueOnce(new Error("blocked")).mockResolvedValue(undefined),
      pause: vi.fn(),
    } as unknown as HTMLVideoElement;
    const poster = {
      reset: vi.fn(),
      load: vi.fn().mockResolvedValue(undefined),
    } as unknown as VideoPosterController;
    const controller = new VideoPlaybackController(
      view,
      () => video,
      { sourceFor: async () => "video:clip.mov" },
      poster,
      new VideoViewEvents(view),
    );

    controller.pathChanged();
    await Promise.resolve();
    await Promise.resolve();
    controller.rendered(false);
    await Promise.resolve();
    await Promise.resolve();

    expect(video.muted).toBe(true);
    expect(video.play).toHaveBeenCalledTimes(2);
  });
});
