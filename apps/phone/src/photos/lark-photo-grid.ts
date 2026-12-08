import { LitElement, css, html, nothing } from "lit";
import { customElement, property } from "lit/decorators.js";
import "@warble/ui/icons/pf-icon";
import type { FavoritePhoto } from "../favorites/favorite-photo";

/** Square grid of favorite thumbnails; tapping one asks to open it. */
@customElement("lark-photo-grid")
export class LarkPhotoGrid extends LitElement {
  static styles = css`
    :host { display: block; }
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(104px, 1fr));
      gap: 2px;
    }
    button {
      position: relative;
      aspect-ratio: 1;
      padding: 0;
      border: 0;
      background: var(--pf-surface-2);
      overflow: hidden;
      cursor: pointer;
    }
    img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
    .empty {
      display: grid;
      justify-items: center;
      gap: var(--pf-space-3);
      padding: var(--pf-space-8, 48px) var(--pf-space-5);
      text-align: center;
      color: var(--pf-text-muted);
    }
    .empty pf-icon { width: 36px; height: 36px; color: var(--pf-text-subtle); }
    .empty h2 { margin: 0; font-family: var(--pf-font-serif); font-size: var(--pf-text-lg); color: var(--pf-text); }
    .empty p { margin: 0; }
  `;

  @property({ attribute: false }) photos: FavoritePhoto[] = [];
  @property({ attribute: false }) thumbnails: Record<string, string> = {};
  @property({ type: Boolean }) loaded = false;
  @property({ type: Boolean }) paired = false;

  render() {
    if (this.photos.length === 0) return this.renderEmpty();
    return html`<div class="grid">
      ${this.photos.map((photo, index) => {
        const thumbnail = this.thumbnails[photo.id];
        return html`<button type="button" aria-label=${photo.name} @click=${() => this.open(index)}>
          ${thumbnail ? html`<img src=${thumbnail} alt="" loading="lazy" decoding="async" />` : nothing}
        </button>`;
      })}
    </div>`;
  }

  private renderEmpty() {
    if (!this.loaded) return nothing;
    const [title, text] = this.paired
      ? ["No favorites yet", "Favorite photos from Warble on your computer appear here."]
      : ["Connect your computer", "Pair with Warble on the Sync tab to see your favorite photos here."];
    return html`<div class="empty">
      <pf-icon name="star"></pf-icon>
      <h2>${title}</h2>
      <p>${text}</p>
    </div>`;
  }

  private open(index: number): void {
    this.dispatchEvent(new CustomEvent("photo-open", { detail: { index }, bubbles: true, composed: true }));
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "lark-photo-grid": LarkPhotoGrid;
  }
}
