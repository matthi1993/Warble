import { LitElement, css, html } from "lit";
import { customElement, property } from "lit/decorators.js";
import { LABEL_COLORS, LABEL_DISPLAY_NAMES, COLOR_LABELS } from "@warble/library";
import { larkAppStyles } from "./lark-app.styles";
import { larkOptionStyles } from "./lark-option-styles";
import type { FavoritesFilter } from "./favorites/favorites-filter";

const STAR_CHOICES = [0, 1, 2, 3, 4, 5];

function summary({ minRating, labels }: FavoritesFilter): string {
  const parts = [
    ...(minRating > 0 ? [`rated ${minRating} ${minRating === 1 ? "star" : "stars"} or more`] : []),
    ...(labels.length ? [`labeled ${labels.map((label) => LABEL_DISPLAY_NAMES[label]).join(", ")}`] : []),
  ];
  return parts.length ? `Photos ${parts.join(" or ")} are copied to this phone.` : "Nothing is copied until you choose stars or a label.";
}

/** Which of the computer's photos to copy to the phone; emits `filter-change` with the changed fields. */
@customElement("lark-favorites-filter")
export class LarkFavoritesFilter extends LitElement {
  static styles = [larkAppStyles, larkOptionStyles, css`
    :host { height: auto; }
  `];

  @property({ attribute: false }) filter!: FavoritesFilter;

  render() {
    const { minRating, labels } = this.filter;
    return html`
      <section class="panel">
        <h3>Photos to copy from your computer</h3>
        <p>You decide what Warble Lark keeps. Rate or label photos in Warble on your computer.</p>
        <div class="group" role="group" aria-label="Stars">
          <span class="group-label">Stars</span>
          <div class="options">
            ${STAR_CHOICES.map((stars) => html`<button type="button" aria-pressed=${minRating === stars}
              @click=${() => this.change({ minRating: stars })}>${stars === 0 ? "Ignore" : `${stars}+`}</button>`)}
          </div>
        </div>
        <div class="group" role="group" aria-label="Labels">
          <span class="group-label">Labels</span>
          <div class="options">
            ${COLOR_LABELS.map((label) => html`<button type="button" aria-pressed=${labels.includes(label)}
              @click=${() => this.change({ labels: this.toggled(label) })}>
              <span class="swatch" style="background:${LABEL_COLORS[label]}"></span>${LABEL_DISPLAY_NAMES[label]}
            </button>`)}
          </div>
        </div>
        <p class="hint">${summary(this.filter)}</p>
      </section>
    `;
  }

  private toggled(label: FavoritesFilter["labels"][number]): FavoritesFilter["labels"] {
    const { labels } = this.filter;
    return labels.includes(label) ? labels.filter((chosen) => chosen !== label) : [...labels, label];
  }

  private change(patch: Partial<FavoritesFilter>): void {
    this.dispatchEvent(new CustomEvent("filter-change", { detail: patch, bubbles: true, composed: true }));
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "lark-favorites-filter": LarkFavoritesFilter;
  }
}
