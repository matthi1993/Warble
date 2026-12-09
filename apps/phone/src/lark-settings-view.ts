import { LitElement, css, html } from "lit";
import { customElement, property } from "lit/decorators.js";
import { hybridRatioLabel } from "@warble/viewer";
import "@warble/ui/cards/pf-info-row";
import type { FavoritesView } from "./favorites/favorites-controller";
import { formatBytes } from "./favorites/format-bytes";
import { larkAppStyles } from "./lark-app.styles";
import { larkOptionStyles } from "./lark-option-styles";
import type { ViewSettingsController } from "./photos/view-settings-controller";
import { renderSheet } from "./photos/view-sheet-renderer";

const count = (photos: number) => `${photos} photo${photos === 1 ? "" : "s"}`;

/** The Settings tab: how favorites look in the photo viewer. */
@customElement("lark-settings-view")
export class LarkSettingsView extends LitElement {
  static styles = [larkAppStyles, larkOptionStyles, css`
    :host { height: auto; gap: var(--pf-space-5); }
  `];

  @property({ attribute: false }) settings!: ViewSettingsController;
  @property({ attribute: false }) favorites!: FavoritesView;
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
        <p>Used for photos that don't have a frame of their own.</p>
        ${renderSheet("frame", view, change, false)}
      </section>
      <section class="panel">
        <h3>Storage</h3>
        <dl>
          <pf-info-row label="Synced favorites" value=${count(this.favorites.photos.length)}></pf-info-row>
          <pf-info-row label="Space used" value=${formatBytes(this.favorites.bytes)}></pf-info-row>
        </dl>
        <p>Favorites are removed from this phone only when your computer is connected and they no longer match your favorites choice.</p>
      </section>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "lark-settings-view": LarkSettingsView;
  }
}
