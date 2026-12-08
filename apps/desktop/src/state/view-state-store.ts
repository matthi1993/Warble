import { Emitter } from "@warble/core";
import {
  DEFAULT_VIEW_STATE,
  FRAME_RADII,
  FRAME_SIZES,
  HYBRID_RATIOS,
  PROOFING_SIZES,
  type BgColor,
  type SizingMode,
  type SmoothingQuality,
  type ViewState,
} from "@warble/viewer";
import type { SettingsBackend } from "../platform/settings-backend";

export {
  DEFAULT_VIEW_STATE,
  FRAME_RADII,
  FRAME_SIZES,
  HYBRID_RATIOS,
  PROOFING_SIZES,
  type BgColor,
  type FrameRadius,
  type FrameSize,
  type HybridRatio,
  type ProofingSize,
  type SizingMode,
  type SmoothingQuality,
  type ViewState,
} from "@warble/viewer";

/** Includes the legacy `fit` field and the old "auto" sizing value. */
export interface PersistedViewState {
  bg?: string | null;
  proofingSize?: number | null;
  fit?: string | null;
  frameSize?: number | null;
  frameColor?: string | null;
  frameRadius?: number | null;
  sizing?: string | null;
  hybridRatio?: number | null;
  autoRotate?: boolean | null;
  smoothing?: string | null;
}

export class ViewStateStore {
  /** Every saved state, so open views follow changes made elsewhere (for example in Settings). */
  readonly changes = new Emitter<ViewState>();

  constructor(private readonly backend: SettingsBackend) {}

  async load(): Promise<Partial<ViewState>> {
    try {
      const persisted = await this.backend.getViewState();
      return persisted ? this.migrate(persisted) : {};
    } catch (error) {
      console.warn("Failed to load view state", error);
      return {};
    }
  }

  async save(view: ViewState): Promise<void> {
    this.changes.emit(view);
    try {
      await this.backend.setViewState(view);
    } catch (error) {
      console.warn("Failed to persist view state", error);
    }
  }

  private migrate(persisted: PersistedViewState): Partial<ViewState> {
    const bg = this.color(persisted.bg);
    const smoothing = this.smoothing(persisted.smoothing);
    const legacyFrameSize = persisted.fit === "tight" ? 12 : persisted.fit === "proof" ? 48 : 0;
    return {
      ...(bg ? { bg } : {}),
      proofingSize: PROOFING_SIZES.find((size) => size === persisted.proofingSize) ?? DEFAULT_VIEW_STATE.proofingSize,
      frameSize: FRAME_SIZES.find((size) => size === persisted.frameSize) ?? legacyFrameSize,
      frameColor: this.color(persisted.frameColor) ?? DEFAULT_VIEW_STATE.frameColor,
      frameRadius: FRAME_RADII.find((radius) => radius === persisted.frameRadius) ?? DEFAULT_VIEW_STATE.frameRadius,
      sizing: this.sizing(persisted.sizing) ?? DEFAULT_VIEW_STATE.sizing,
      hybridRatio: HYBRID_RATIOS.find((ratio) => ratio === persisted.hybridRatio) ?? DEFAULT_VIEW_STATE.hybridRatio,
      autoRotate: persisted.autoRotate ?? persisted.sizing === "auto",
      ...(smoothing ? { smoothing } : {}),
    };
  }

  private color(value: string | null | undefined): BgColor | null {
    return value === "black" || value === "grey" || value === "white" ? value : null;
  }

  private sizing(value: string | null | undefined): SizingMode | null {
    return value === "fit" || value === "fill" || value === "hybrid" ? value : null;
  }

  private smoothing(value: string | null | undefined): SmoothingQuality | null {
    return value === "low" || value === "medium" || value === "high" ? value : null;
  }
}
