import { html, type TemplateResult } from "lit";
import {
  FRAME_COLORS, FRAME_RADII, FRAME_SIZES, HYBRID_RATIOS, colorCss, colorLabel,
  type BgColor, type SizingMode, type SmoothingQuality, type ViewState,
} from "@warble/viewer";

const BACKGROUNDS: readonly BgColor[] = ["black", "grey", "white"];
const SCALES: ReadonlyArray<{ mode: SizingMode; label: string }> = [
  { mode: "fit", label: "Contain" },
  { mode: "fill", label: "Cover" },
  { mode: "hybrid", label: "Hybrid" },
];
const QUALITIES: readonly SmoothingQuality[] = ["low", "medium", "high"];

export type SheetKind = "frame" | "view";

interface Option<T> {
  value: T;
  label: string;
  swatch?: string;
}

function group<T>(
  label: string, options: readonly Option<T>[], current: T, choose: (value: T) => void,
): TemplateResult {
  return html`<div class="group" role="group" aria-label=${label}>
    <span class="group-label">${label}</span>
    <div class="options">
      ${options.map((option) => html`<button type="button" aria-pressed=${option.value === current}
        @click=${() => choose(option.value)}>
        ${option.swatch ? html`<span class="swatch" style="background:${option.swatch}"></span>` : null}${option.label}
      </button>`)}
    </div>
  </div>`;
}

const colorOptions = (colors: readonly BgColor[]) =>
  colors.map((color) => ({ value: color, label: colorLabel(color), swatch: colorCss(color) }));

/**
 * Frame or view options for the viewer's bottom sheet. `customFrame` is true
 * when the photo carries its own frame from the computer, which then wins.
 */
export function renderSheet(
  kind: SheetKind, state: ViewState, change: (patch: Partial<ViewState>) => void, customFrame: boolean,
): TemplateResult {
  if (kind === "frame") {
    return html`
      ${customFrame ? html`<p class="hint">This photo has its own frame from your computer.</p>` : null}
      ${group("Size", FRAME_SIZES.map((size) => ({ value: size, label: size === 0 ? "None" : `${size}px` })),
        state.frameSize, (frameSize) => change({ frameSize }))}
      ${group("Color", colorOptions(FRAME_COLORS), state.frameColor, (frameColor) => change({ frameColor }))}
      ${group("Inner corners", FRAME_RADII.map((radius) => ({ value: radius, label: radius === 0 ? "Square" : `${radius}px` })),
        state.frameRadius, (frameRadius) => change({ frameRadius }))}
    `;
  }
  return html`
    ${group("Background", colorOptions(BACKGROUNDS), state.bg, (bg) => change({ bg }))}
    ${group("Scale", SCALES.map(({ mode, label }) => ({ value: mode, label })), state.sizing, (sizing) => change({ sizing }))}
    ${state.sizing === "hybrid"
      ? group("Hybrid ratio", HYBRID_RATIOS.map((ratio) => ({ value: ratio, label: `${ratio}×` })),
        state.hybridRatio, (hybridRatio) => change({ hybridRatio }))
      : null}
    ${group("Orientation", [{ value: true, label: "Auto rotate" }, { value: false, label: "Off" }],
      state.autoRotate, (autoRotate) => change({ autoRotate }))}
    ${group("Quality", QUALITIES.map((quality) => ({ value: quality, label: quality.charAt(0).toUpperCase() + quality.slice(1) })),
      state.smoothing, (smoothing) => change({ smoothing }))}
  `;
}
