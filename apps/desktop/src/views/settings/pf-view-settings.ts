import { LitElement, css, html } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { app } from "@app/composition/app";
import {
  DEFAULT_VIEW_STATE, FRAME_RADII, FRAME_SIZES, HYBRID_RATIOS, PROOFING_SIZES, type ViewState,
} from "@app/state/view-state-store";
import { FRAME_COLORS, colorLabel, hybridRatioLabel, type BgColor } from "@warble/viewer";
import { settingsStyles } from "./pf-settings.styles";

const BACKGROUNDS: readonly BgColor[] = ["black", "grey", "white"];
const SCALES = [
  { value: "fit", label: "Contain" },
  { value: "fill", label: "Cover" },
  { value: "hybrid", label: "Hybrid" },
] as const;
const QUALITIES = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
] as const;

interface Choice<T> {
  value: T;
  label: string;
}

const pixels = <T extends number>(values: readonly T[], none: string): Choice<T>[] =>
  values.map((value) => ({ value, label: value === 0 ? none : `${value}px` }));
const colors = (values: readonly BgColor[]): Choice<BgColor>[] =>
  values.map((value) => ({ value, label: colorLabel(value) }));

/** Settings tab for how photos are shown in the full view; changes apply and save immediately. */
@customElement("pf-view-settings")
export class PfViewSettings extends LitElement {
  static styles = [settingsStyles, css`
    :host { position: static; inset: auto; z-index: auto; display: grid; gap: 16px; pointer-events: auto; }
  `];

  @state() private view: ViewState = { ...DEFAULT_VIEW_STATE };
  @property({ type: Boolean }) showHidden = false;
  private unsubscribe: (() => void) | null = null;

  connectedCallback(): void {
    super.connectedCallback();
    this.unsubscribe = app.viewState.changes.subscribe((view) => { this.view = view; });
    void app.viewState.load().then((persisted) => { this.view = { ...DEFAULT_VIEW_STATE, ...persisted }; });
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  private change(patch: Partial<ViewState>): void {
    this.view = { ...this.view, ...patch };
    void app.viewState.save(this.view);
  }

  private select<K extends keyof ViewState>(
    key: K, title: string, detail: string, choices: readonly Choice<ViewState[K]>[], disabled = false,
  ) {
    const current = choices.findIndex((choice) => choice.value === this.view[key]);
    return html`<div class="row"><label for=${key}>${title}<small>${detail}</small></label><wa-select id=${key}
      label=${title} ?disabled=${disabled} .value=${String(Math.max(0, current))}
      @change=${(event: Event) => {
        const index = Number((event.target as HTMLElementTagNameMap["wa-select"]).value);
        const choice = choices[index];
        if (choice) this.change({ [key]: choice.value } as Partial<ViewState>);
      }}
      >${choices.map((choice, index) => html`<wa-option value=${index}>${choice.label}</wa-option>`)}</wa-select></div>`;
  }

  render() {
    const view = this.view;
    return html`
      <section>
        <div class="heading"><h3>Library</h3><p class="note">Hidden photos, folders, and albums are kept on this device but excluded from device sync.</p></div>
        <div class="row"><label for="showHidden">Show hidden items<small>Automatically turns off after 30 minutes or when Warble starts</small></label>
          <wa-switch id="showHidden" .checked=${this.showHidden} aria-label="Show hidden items"
            @change=${(event: Event) => this.dispatchEvent(new CustomEvent("show-hidden-changed", {
              detail: { show: (event.target as HTMLElementTagNameMap["wa-switch"]).checked },
              bubbles: true,
              composed: true,
            }))}
          ></wa-switch></div>
      </section>
      <section>
        <div class="heading"><h3>Stage</h3><p class="note">The area around each photo in the full view. Changes here apply right away.</p></div>
        ${this.select("bg", "Background", "Colour behind the photo", colors(BACKGROUNDS))}
        ${this.select("proofingSize", "Margin", "Empty space between the photo and the window edge", pixels(PROOFING_SIZES, "None"))}
      </section>
      <section>
        <div class="heading"><h3>Frame</h3><p class="note">Used unless a photo has its own frame.</p></div>
        ${this.select("frameSize", "Frame size", "Border drawn around the photo", pixels(FRAME_SIZES, "None"))}
        ${this.select("frameColor", "Frame colour", "", colors(FRAME_COLORS), view.frameSize === 0)}
        ${this.select("frameRadius", "Inner corners", "Rounding of the photo inside the frame", pixels(FRAME_RADII, "Square"))}
      </section>
      <section>
        <div class="heading"><h3>Scaling</h3><p class="note">How photos are sized to the window.</p></div>
        ${this.select("sizing", "Scale", "Contain shows the whole photo, Cover fills the window, Hybrid covers only when little is cropped", SCALES)}
        ${this.select("hybridRatio", "Hybrid ratio", "How far Hybrid may zoom past Contain to fill the window",
          HYBRID_RATIOS.map((value) => ({ value, label: hybridRatioLabel(value) })), view.sizing !== "hybrid")}
        <div class="row"><label for="autoRotate">Auto rotate<small>Turn photos to match the screen orientation</small></label>
          <wa-switch id="autoRotate" .checked=${view.autoRotate} aria-label="Auto rotate"
            @change=${(event: Event) => this.change({ autoRotate: (event.target as HTMLElementTagNameMap["wa-switch"]).checked })}
          ></wa-switch></div>
        ${this.select("smoothing", "Quality", "Smoothing when photos are scaled down", QUALITIES)}
      </section>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "pf-view-settings": PfViewSettings;
  }
}
