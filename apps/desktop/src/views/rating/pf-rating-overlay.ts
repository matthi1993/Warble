import { LitElement, html, nothing, type PropertyValues } from "lit";
import { customElement, property } from "lit/decorators.js";
import { LABEL_COLORS, LABEL_DISPLAY_NAMES } from "@warble/library";
import { app } from "@app/composition/app";
import { ratingOverlayStyles } from "./pf-rating-overlay.styles";
import { RatingOverlayController } from "./rating-overlay-controller";

@customElement("pf-rating-overlay")
export class PfRatingOverlay extends LitElement {
  static styles = ratingOverlayStyles;

  @property({ type: String })
  path = "";

  /** Shows the badges even on an unrated photo, for example while the full view's chrome is on screen. */
  @property({ type: Boolean, reflect: true })
  forceVisible = false;

  /** In the fullscreen view the badges stay hidden unless forced visible or recently changed. */
  @property({ type: Boolean, reflect: true })
  fullscreen = false;

  private readonly overlay = new RatingOverlayController(this, app.library.ratings);

  private readonly arm = () => this.overlay.arm();

  connectedCallback(): void {
    super.connectedCallback();
    this.overlay.connect();
    // This element ignores the pointer itself, so the photo it sits on is what the pointer enters.
    this.parentElement?.addEventListener("pointerenter", this.arm, { once: true });
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this.overlay.disconnect();
    this.parentElement?.removeEventListener("pointerenter", this.arm);
  }

  willUpdate(changed: PropertyValues<this>): void {
    if (changed.has("path")) this.overlay.pathChanged();
  }

  private onRatingChange(event: Event): void {
    event.preventDefault();
    event.stopPropagation();
    this.overlay.rate((event.target as HTMLElementTagNameMap["wa-rating"]).value);
  }

  private keepPointerFromCard(event: Event): void {
    event.stopPropagation();
  }

  render() {
    const { rating, label } = this.overlay.value;
    const labelTitle = label ? LABEL_DISPLAY_NAMES[label] : "";
    const labelBadge = label
      ? html`<span
          class=${this.fullscreen ? "label label-text" : "label"}
          style=${`--pf-rating-label-color: ${LABEL_COLORS[label]};`}
          title=${labelTitle}
          aria-label=${labelTitle}
        >${this.fullscreen ? labelTitle : nothing}</span>`
      : nothing;
    // Grids hold many photos and most are unrated, so their stars are only built once they can be needed.
    const needsStars = this.fullscreen || this.forceVisible || rating > 0 || this.overlay.armed;
    const starsBadge = !needsStars ? nothing : html`<span
      class=${`stars${rating === 0 ? " idle" : ""}`}
      @pointerdown=${this.keepPointerFromCard}
      @click=${this.keepPointerFromCard}
    >
      <wa-rating
        label="Photo rating"
        size="xs"
        .value=${rating}
        @change=${this.onRatingChange}
      ></wa-rating>
    </span>`;
    return this.fullscreen
      ? html`<div class="fullscreen-badges">${labelBadge}${starsBadge}</div>`
      : html`${labelBadge}${starsBadge}`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "pf-rating-overlay": PfRatingOverlay;
  }
}
