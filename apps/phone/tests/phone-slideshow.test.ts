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
    const animation = { cancel: vi.fn(), onfinish: null as Animation["onfinish"] };
    const animate = vi.fn(() => animation as unknown as Animation);
    const overlay = {
      width: 0, height: 0, style: { transition: "", opacity: "", display: "" },
      getContext: () => context,
      animate,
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
    expect(animate).toHaveBeenCalledWith(
      [{ opacity: 1 }, { opacity: 0 }],
      { duration: 500, easing: "ease" },
    );
    animation.onfinish?.call(animation as unknown as Animation, {} as AnimationPlaybackEvent);
    expect(overlay.style.opacity).toBe("0");
    vi.advanceTimersByTime(5000);
    expect(controller.presenting).toBe(false);
  });
});
