import { LitElement, css, html } from "lit";
import { customElement, property } from "lit/decorators.js";
import { hybridRatioLabel } from "@warble/viewer";
import { larkAppStyles } from "./lark-app.styles";
import type { ViewSettingsController } from "./photos/view-settings-controller";
import { renderSheet } from "./photos/view-sheet-renderer";

/** The Settings tab: how favorites look in the photo viewer. */
@customElement("lark-settings-view")
export class LarkSettingsView extends LitElement {
  static styles = [larkAppStyles, css`
    :host { height: auto; gap: var(--pf-space-5); }
    .group { display: grid; gap: var(--pf-space-2); }
    .group-label {
      color: var(--pf-text-subtle);
      font-size: var(--pf-text-xs);
      font-weight: 600;
      letter-spacing: 0.06em;
      text-transform: uppercase;
    }
    .options { display: flex; flex-wrap: wrap; gap: var(--pf-space-2); }
    .options button {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      min-height: 36px;
      padding: 0 var(--pf-space-3);
      border: 1px solid var(--pf-border);
      border-radius: 999px;
      background: var(--pf-surface);
      color: var(--pf-text);
      font: inherit;
      font-size: var(--pf-text-sm);
    }
    .options button[aria-pressed="true"] {
      border-color: var(--pf-accent);
      background: var(--pf-accent);
      color: var(--pf-on-accent);
    }
    .swatch {
      width: 12px;
      height: 12px;
      border-radius: 50%;
      border: 1px solid rgb(128 128 128 / 60%);
    }
  `];

  @property({ attribute: false }) settings!: ViewSettingsController;
  private unsubscribe: (() => void) | null = null;

  connectedCallback(): void {
    super.connectedCallback();
    this.unsubscribe = this.settings.changes.subscribe(() => this.requestUpdate());
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  render() {
    const view = this.settings.value;
    const change = (patch: Parameters<ViewSettingsController["set"]>[0]) => this.settings.set(patch);
    return html`
      <section class="panel">
        <h3>View</h3>
        <p>Background, scaling and quality of the photo viewer.</p>
        ${renderSheet("view", view, change, false)}
        ${view.sizing === "hybrid"
          ? html`<p class="hint">${hybridRatioLabel(view.hybridRatio)}. Hybrid fills the screen unless that would
              crop more; then it shows the whole photo.</p>`
          : null}
      </section>
      <section class="panel">
        <h3>Frame</h3>
        <p>Used for photos that don't bring their own frame from your computer.</p>
        ${renderSheet("frame", view, change, false)}
      </section>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "lark-settings-view": LarkSettingsView;
  }
}
