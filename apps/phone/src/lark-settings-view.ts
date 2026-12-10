import { LitElement, css, html } from "lit";
import { customElement, property } from "lit/decorators.js";
import "@warble/ui/cards/pf-info-row";
import type { FavoritesView } from "./favorites/favorites-controller";
import { formatBytes } from "./favorites/format-bytes";
import { larkAppStyles } from "./lark-app.styles";

const count = (photos: number) => `${photos} photo${photos === 1 ? "" : "s"}`;

/** The Settings tab's on-device favorites information. */
@customElement("lark-settings-view")
export class LarkSettingsView extends LitElement {
  static styles = [larkAppStyles, css`
    :host { height: auto; gap: var(--pf-space-5); }
  `];

  @property({ attribute: false }) favorites!: FavoritesView;

  render() {
    return html`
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
