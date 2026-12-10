import { afterEach, describe, expect, it, vi } from "vitest";
import { PhoneSlideshowController } from "../src/photos/phone-slideshow-controller";

describe("PhoneSlideshowController", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("advances after five seconds, fades the old slide, and stops after the last slide", () => {
    vi.useFakeTimers();
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      callback(0);
      return 0;
    });
    const ids = ["a", "b"];
    let index = 0;
    const context = { drawImage: vi.fn() };
    const overlay = {
      width: 0, height: 0, style: { transition: "", opacity: "", display: "" },
      getContext: () => context,
    } as unknown as HTMLCanvasElement;
    const controller = new PhoneSlideshowController({
      count: () => ids.length,
      idAt: (position) => ids[position] ?? null,
      index: () => index,
      imageReady: () => true,
      navigate: (position) => { index = position; },
      requestUpdate: vi.fn(),
      overlay: () => overlay,
      source: () => ({ width: 100, height: 200 }) as HTMLCanvasElement,
      durationSeconds: () => 5,
    });

    controller.start();
    vi.advanceTimersByTime(5000);
    expect(index).toBe(1);
    expect(context.drawImage).toHaveBeenCalledOnce();

    controller.imageReady("b");
    expect(overlay.style.transition).toContain("500ms");
    vi.advanceTimersByTime(5000);
    expect(controller.presenting).toBe(false);
  });
});
