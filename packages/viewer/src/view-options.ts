/** Presentation choices shared by every app that shows photos: background, frame and scaling. */
export type BgColor = "black" | "grey" | "white";
export const FRAME_SIZES = [0, 6, 12, 24, 48] as const;
export const PROOFING_SIZES = [0, 12, 24, 48, 96] as const;
export const FRAME_RADII = [0, 8, 20, 48, 96] as const;
export const FRAME_COLORS: readonly BgColor[] = ["white", "grey", "black"];
/** Largest cover / contain zoom at which hybrid sizing still fills the view. */
export const HYBRID_RATIOS = [1.1, 1.25, 1.5, 2, 3] as const;
export type FrameSize = (typeof FRAME_SIZES)[number];
export type ProofingSize = (typeof PROOFING_SIZES)[number];
export type FrameRadius = (typeof FRAME_RADII)[number];
export type HybridRatio = (typeof HYBRID_RATIOS)[number];
export type SizingMode = "fit" | "fill" | "hybrid";
export type SmoothingQuality = "low" | "medium" | "high";

export interface ViewState {
  bg: BgColor;
  proofingSize: ProofingSize;
  frameSize: FrameSize;
  frameColor: BgColor;
  frameRadius: FrameRadius;
  sizing: SizingMode;
  hybridRatio: HybridRatio;
  autoRotate: boolean;
  smoothing: SmoothingQuality;
}

export const DEFAULT_VIEW_STATE: ViewState = {
  bg: "black",
  proofingSize: 0,
  frameSize: 0,
  frameColor: "white",
  frameRadius: 0,
  sizing: "fit",
  hybridRatio: 1.5,
  autoRotate: false,
  smoothing: "high",
};

const COLOR_CSS: Record<BgColor, string> = { black: "#000", grey: "#808080", white: "#fff" };

export function colorCss(color: BgColor): string {
  return COLOR_CSS[color];
}

export function colorLabel(color: BgColor): string {
  return color.charAt(0).toUpperCase() + color.slice(1);
}

/** "1.5× · crops up to 33%": a hybrid zoom and how much of the long side it may cut off. */
export function hybridRatioLabel(ratio: HybridRatio): string {
  return `${ratio}× · crops up to ${Math.round((1 - 1 / ratio) * 100)}%`;
}
