import { LitElement, css, html, nothing } from "lit";
import { customElement, property } from "lit/decorators.js";
import "@warble/ui/controls/pf-month-scrubber";
import "@warble/ui/icons/pf-icon";
import { monthAtTop, type MonthSection } from "@warble/ui/controls/month-scrub-math.ts";
import { groupByMonth, type FavoritePhoto } from "../favorites/favorite-photo";

/** Month heading text like the computer's grid, for example "March 2025". */
export function formatMonth(month: string | null): string {
  if (!month) return "Date unknown";
  const parsed = new Date(`${month}-01T12:00:00`);
  if (Number.isNaN(parsed.getTime())) return month;
  return new Intl.DateTimeFormat(undefined, { year: "numeric", month: "long" }).format(parsed);
}

const monthKey = (month: string | null) => month ?? "undated";

/** Favorites grouped by capture month, newest first, as square thumbnails; tapping one asks to open it. */
@customElement("lark-photo-grid")
export class LarkPhotoGrid extends LitElement {
  static styles = css`
    :host { display: block; }
    .month-heading {
      display: flex;
      align-items: baseline;
      gap: var(--pf-space-2);
      margin: 0;
      padding: var(--pf-space-4) var(--pf-space-5) var(--pf-space-2);
      font-family: var(--pf-font-serif);
      font-size: 1.25rem;
      font-weight: 600;
      letter-spacing: -0.01em;
    }
    .month-count {
      color: var(--pf-text-muted);
      font-size: var(--pf-text-xs);
      font-weight: 400;
    }
    pf-month-scrubber {
      position: fixed;
      right: 0;
      top: calc(max(var(--pf-space-4), env(safe-area-inset-top)) + 64px);
      bottom: calc(72px + env(safe-area-inset-bottom));
    }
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

  private readonly locator = {
    monthAt: (scrollTop: number) => this.monthAt(scrollTop),
  };

  render() {
    if (this.photos.length === 0) return this.renderEmpty();
    const groups = groupByMonth(this.photos);
    const months = groups.map((group) => ({ key: monthKey(group.month), label: formatMonth(group.month) }));
    return html`${groups.map((group) => html`
      <section data-month=${monthKey(group.month)}>
        <h2 class="month-heading">
          <span>${formatMonth(group.month)}</span>
          <span class="month-count">${group.photos.length} photo${group.photos.length === 1 ? "" : "s"}</span>
        </h2>
        <div class="grid">
          ${group.photos.map((photo, offset) => {
            const thumbnail = this.thumbnails[photo.id];
            return html`<button type="button" aria-label=${photo.name} @click=${() => this.open(group.start + offset)}>
              ${thumbnail ? html`<img src=${thumbnail} alt="" loading="lazy" decoding="async" />` : nothing}
            </button>`;
          })}
        </div>
      </section>
    `)}
    <pf-month-scrubber
      persistent
      .scroller=${this.parentElement}
      .months=${months}
      .locator=${this.locator}
    ></pf-month-scrubber>`;
  }

  /**
   * The scroll viewport and the month sections live on opposite sides of this
   * component's shadow root, so the scrubber cannot discover the sections itself.
   */
  private monthAt(scrollTop: number): { index: number; progress: number } {
    const scroller = this.parentElement;
    if (!scroller) return { index: 0, progress: 0 };
    const viewportTop = scroller.getBoundingClientRect().top;
    const sections: MonthSection[] = Array.from(this.renderRoot.querySelectorAll<HTMLElement>("[data-month]"))
      .map((element) => {
        const box = element.getBoundingClientRect();
        const contentTop = box.top - viewportTop + scroller.scrollTop;
        return { key: element.dataset.month ?? "", top: contentTop - scrollTop, height: box.height };
      });
    return monthAtTop(sections) ?? { index: 0, progress: 0 };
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
