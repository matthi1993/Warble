import { Emitter } from "@warble/core";
import {
  DEFAULT_VIEW_STATE, FRAME_RADII, FRAME_SIZES, HYBRID_RATIOS, type BgColor, type SizingMode, type SmoothingQuality, type ViewState,
} from "@warble/viewer";

const STORAGE_KEY = "warble-lark-view-v1";
const COLORS: readonly BgColor[] = ["black", "grey", "white"];
const SIZINGS: readonly SizingMode[] = ["fit", "fill", "hybrid"];
const QUALITIES: readonly SmoothingQuality[] = ["low", "medium", "high"];

/** Frame and view choices for the photo viewer, saved on the phone. */
export class ViewSettingsController {
  readonly changes = new Emitter<ViewState>();
  private current: ViewState;

  constructor(private readonly storage: Pick<Storage, "getItem" | "setItem"> = localStorage) {
    this.current = this.load();
  }

  get value(): ViewState { return this.current; }

  set(patch: Partial<ViewState>): void {
    this.current = { ...this.current, ...patch };
    try {
      this.storage.setItem(STORAGE_KEY, JSON.stringify(this.current));
    } catch (error) {
      console.warn("Could not save view settings", error);
    }
    this.changes.emit(this.current);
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
