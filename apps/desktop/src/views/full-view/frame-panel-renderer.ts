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

function groupValue(event: Event): string {
  return String((event.target as HTMLElementTagNameMap["wa-radio-group"]).value ?? "");
}

export function renderFramePanel(view: FullViewController): TemplateResult {
  const target = view.stage.editTarget;
  const mode = view.editing.frameMode();
  const frame = target ? view.editing.effectiveFrame(target, globalFrame(view)) : globalFrame(view);
  return html`
    <div class="scope-row">
      <span>${mode === "custom" ? "Custom frame for this photo" : "Global frame"}</span>
      <wa-switch
        size="s"
        .checked=${mode === "custom"}
        ?disabled=${!target}
        @change=${() => view.editing.setFrameMode(mode === "custom" ? "global" : "custom", globalFrame(view))}
      >Custom</wa-switch>
    </div>
    <wa-radio-group
      class="segmented"
      label="Size (px)"
      size="s"
      orientation="horizontal"
      .value=${String(frame.size)}
      @change=${(event: Event) => updateFrame(view, { size: Number(groupValue(event)) })}
    >
      ${FRAME_SIZES.map(
        (size) => html`<wa-radio appearance="button" value=${String(size)}>${size === 0 ? "None" : size}</wa-radio>`,
      )}
    </wa-radio-group>
    <wa-radio-group
      class="segmented"
      label="Color"
      size="s"
      orientation="horizontal"
      .value=${frame.color}
      @change=${(event: Event) => updateFrame(view, { color: groupValue(event) as BgColor })}
    >
      ${FRAME_COLORS.map(
        (color) => html`<wa-radio appearance="button" value=${color}
          ><span class="frame-swatch" style="background:${view.viewState.colorCss(color)}"></span
          >${view.viewState.colorLabel(color)}</wa-radio
        >`,
      )}
    </wa-radio-group>
    <wa-radio-group
      class="segmented"
      label="Inner corners"
      size="s"
      orientation="horizontal"
      .value=${String(frame.radius)}
      @change=${(event: Event) => updateFrame(view, { radius: Number(groupValue(event)) })}
    >
      ${FRAME_RADII.map(
        (radius) => html`<wa-radio appearance="button" value=${String(radius)}
          >${radius === 0 ? "Square" : `${radius}px`}</wa-radio
        >`,
      )}
    </wa-radio-group>
  `;
}
