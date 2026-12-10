import { Emitter } from "@warble/core";
import {
  DEFAULT_VIEW_STATE, FRAME_RADII, FRAME_SIZES, HYBRID_RATIOS, type BgColor, type SizingMode, type SmoothingQuality, type ViewState,
} from "@warble/viewer";

const STORAGE_KEY = "warble-lark-view-v1";
const COLORS: readonly BgColor[] = ["black", "grey", "white"];
const SIZINGS: readonly SizingMode[] = ["fit", "fill", "hybrid"];
const QUALITIES: readonly SmoothingQuality[] = ["low", "medium", "high"];
const PLAYBACK_KEY = "warble-lark-playback-v1";

export const PLAYBACK_DURATIONS = [3, 5, 10, 20, 60] as const;

/** Frame and view choices for the photo viewer, saved on the phone. */
export class ViewSettingsController {
  readonly changes = new Emitter<ViewState>();
  private current: ViewState;
  private playbackDuration = 5;

  constructor(private readonly storage: Pick<Storage, "getItem" | "setItem"> = localStorage) {
    this.current = this.load();
    this.playbackDuration = this.loadPlaybackDuration();
  }

  get value(): ViewState { return this.current; }
  get playbackSeconds(): number { return this.playbackDuration; }

  set(patch: Partial<ViewState>): void {
    this.current = { ...this.current, ...patch };
    try {
      this.storage.setItem(STORAGE_KEY, JSON.stringify(this.current));
    } catch (error) {
      console.warn("Could not save view settings", error);
    }
    this.changes.emit(this.current);
  }

  setPlaybackSeconds(seconds: number): void {
    if (!PLAYBACK_DURATIONS.includes(seconds as (typeof PLAYBACK_DURATIONS)[number])) return;
    this.playbackDuration = seconds;
    try {
      this.storage.setItem(PLAYBACK_KEY, JSON.stringify(seconds));
    } catch (error) {
      console.warn("Could not save playback duration", error);
    }
    this.changes.emit(this.current);
  }

  private loadPlaybackDuration(): number {
    try {
      const stored = JSON.parse(this.storage.getItem(PLAYBACK_KEY) ?? "5");
      return PLAYBACK_DURATIONS.includes(stored) ? stored : 5;
    } catch {
      return 5;
    }
  }

  private load(): ViewState {
    let stored: Partial<Record<keyof ViewState, unknown>> = {};
    try {
      stored = JSON.parse(this.storage.getItem(STORAGE_KEY) ?? "{}") ?? {};
    } catch {
      stored = {};
    }
    const pick = <T>(options: readonly T[], value: unknown, fallback: T): T =>
      options.includes(value as T) ? value as T : fallback;
    const defaults = DEFAULT_VIEW_STATE;
    return {
      ...defaults,
      bg: pick(COLORS, stored.bg, defaults.bg),
      frameSize: pick(FRAME_SIZES, stored.frameSize, defaults.frameSize),
      frameColor: pick(COLORS, stored.frameColor, defaults.frameColor),
      frameRadius: pick(FRAME_RADII, stored.frameRadius, defaults.frameRadius),
      sizing: pick(SIZINGS, stored.sizing, defaults.sizing),
      hybridRatio: pick(HYBRID_RATIOS, stored.hybridRatio, defaults.hybridRatio),
      autoRotate: typeof stored.autoRotate === "boolean" ? stored.autoRotate : defaults.autoRotate,
      smoothing: pick(QUALITIES, stored.smoothing, defaults.smoothing),
    };
  }
}
