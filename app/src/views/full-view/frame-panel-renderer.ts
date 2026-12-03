import { html, type TemplateResult } from "lit";
import { FRAME_RADII, FRAME_SIZES, type BgColor } from "@app/state/view-state-store";
import type { PhotoFrame } from "@warble/editing";
import type { FullViewController } from "./full-view-controller";

const FRAME_COLORS: readonly BgColor[] = ["white", "grey", "black"];

function globalFrame(view: FullViewController): PhotoFrame {
  const { frameSize, frameColor, frameRadius } = view.viewState.value;
  return { size: frameSize, color: frameColor, radius: frameRadius };
}

function updateFrame(view: FullViewController, patch: Partial<PhotoFrame>): void {
  const target = view.stage.editTarget;
  if (view.editing.frameMode() === "custom" && target) {
    view.editing.setCustomFrame({ ...view.editing.effectiveFrame(target, globalFrame(view)), ...patch });
    return;
  }
  if (patch.size !== undefined) view.viewState.setFrameSize(patch.size as never);
  if (patch.color !== undefined) view.viewState.setFrameColor(patch.color);
  if (patch.radius !== undefined) view.viewState.setFrameRadius(patch.radius as never);
}

export function renderFramePanel(view: FullViewController): TemplateResult {
  const target = view.stage.editTarget;
  const mode = view.editing.frameMode();
  const frame = target ? view.editing.effectiveFrame(target, globalFrame(view)) : globalFrame(view);
  return html`
    <div class="edit-mode-row" role="group" aria-label="Frame scope">
      <button
        type="button"
        class="edit-mode-button"
        aria-pressed=${mode === "global"}
        @click=${() => view.editing.setFrameMode("global", globalFrame(view))}
      >Global</button>
      <button
        type="button"
        class="edit-mode-button"
        aria-pressed=${mode === "custom"}
        ?disabled=${!target}
        @click=${() => view.editing.setFrameMode("custom", globalFrame(view))}
      >Custom</button>
      <button
        type="button"
        class="frame-revert"
        title="Revert frame settings"
        aria-label="Revert all frame settings"
        ?disabled=${!view.editing.hasFrameChanges(globalFrame(view))}
        @click=${() => view.editing.resetFrame(globalFrame(view))}
      ><pf-icon name="rotate-ccw"></pf-icon></button>
    </div>
    <div class="frame-section">
      <span class="frame-label">Size</span>
      <div class="frame-options">${FRAME_SIZES.map(
        (size) => html`<button
          type="button"
          class="frame-option"
          aria-pressed=${frame.size === size}
          @click=${() => updateFrame(view, { size })}
        >${size === 0 ? "None" : `${size}px`}</button>`,
      )}</div>
    </div>
    <div class="frame-section">
      <span class="frame-label">Color</span>
      <div class="frame-options">${FRAME_COLORS.map(
        (color) => html`<button
          type="button"
          class="frame-option color-option"
          aria-pressed=${frame.color === color}
          @click=${() => updateFrame(view, { color })}
        ><span class="frame-swatch" style="background:${view.viewState.colorCss(color)}"></span
        >${view.viewState.colorLabel(color)}</button>`,
      )}</div>
    </div>
    <div class="frame-section">
      <span class="frame-label">Inner corners</span>
      <div class="frame-options">${FRAME_RADII.map(
        (radius) => html`<button
          type="button"
          class="frame-option"
          aria-pressed=${frame.radius === radius}
          @click=${() => updateFrame(view, { radius })}
        >${radius === 0 ? "Square" : `${radius}px`}</button>`,
      )}</div>
    </div>
  `;
}
