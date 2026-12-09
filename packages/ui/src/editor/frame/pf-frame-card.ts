import { LitElement, css, html } from "lit";
import { customElement, property } from "lit/decorators.js";
import { FRAME_COLORS, FRAME_RADII, FRAME_SIZES, colorCss, colorLabel, type BgColor } from "@warble/viewer";
import { editPanelStyles } from "../edit-panel.styles";
import type { FrameControls } from "./frame-controls";

function chosen(event: Event): string {
  return String((event.target as HTMLElementTagNameMap["wa-radio-group"]).value ?? "");
}

/** Frame size, color and inner corners, for the photo or for all photos. */
@customElement("pf-frame-card")
export class PfFrameCard extends LitElement {
  static styles = [editPanelStyles, css`
    :host { display: grid; align-content: start; gap: var(--pf-space-2); }
  `];

  @property({ attribute: false })
  controls!: FrameControls;

  render() {
    const { mode, frame, canCustomise } = this.controls;
    return html`
      <div class="scope-row">
        <span>${mode === "custom" ? "Custom frame for this photo" : "Global frame"}</span>
        <wa-switch
          size="s"
          .checked=${mode === "custom"}
          ?disabled=${!canCustomise}
          @change=${() => this.controls.setMode(mode === "custom" ? "global" : "custom")}
        >Custom</wa-switch>
      </div>
      <wa-radio-group
        class="segmented"
        label="Size (px)"
        size="s"
        orientation="horizontal"
        .value=${String(frame.size)}
        @change=${(event: Event) => this.controls.change({ size: Number(chosen(event)) })}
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
        @change=${(event: Event) => this.controls.change({ color: chosen(event) as BgColor })}
      >
        ${FRAME_COLORS.map(
          (color) => html`<wa-radio appearance="button" value=${color}
            ><span class="frame-swatch" style="background:${colorCss(color)}"></span>${colorLabel(color)}</wa-radio
          >`,
        )}
      </wa-radio-group>
      <wa-radio-group
        class="segmented"
        label="Inner corners"
        size="s"
        orientation="horizontal"
        .value=${String(frame.radius)}
        @change=${(event: Event) => this.controls.change({ radius: Number(chosen(event)) })}
      >
        ${FRAME_RADII.map(
          (radius) => html`<wa-radio appearance="button" value=${String(radius)}
            >${radius === 0 ? "Square" : `${radius}px`}</wa-radio
          >`,
        )}
      </wa-radio-group>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "pf-frame-card": PfFrameCard;
  }
}
