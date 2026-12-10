import { LitElement, css, html, nothing, type PropertyValues } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { monthAtFraction, monthAtTop, trackFraction } from "./month-scrub-math";

export interface ScrubMonth {
  /** Matches the `data-month` attribute of the month's section inside the scroller. */
  key: string;
  label: string;
}

/** Month positions for a scroller whose sections are not all in the DOM. */
export interface MonthLocator {
  /** The month at a scroll offset and how far through it that is (0–1). */
  monthAt(scrollTop: number): { index: number; progress: number };
}

const HANDLE_HEIGHT = 44;
const HIDE_AFTER_MS = 1200;

/**
 * Shows the month in view next to the scrollbar while the photos scroll, and
 * lets the handle be dragged to jump to a month. Size and place the element
 * where the scrollbar is; it fills that space.
 *
 * With a `locator` it replaces the scrollbar: the handle is always there, tracks
 * the scroll position and scrolls the photos smoothly as it is dragged.
 */
@customElement("pf-month-scrubber")
export class PfMonthScrubber extends LitElement {
  static styles = css`
    :host {
      display: block;
      position: relative;
      width: 36px;
      pointer-events: none;
      z-index: 0;
    }
    .handle {
      position: absolute;
      right: 0;
      width: 36px;
      height: ${HANDLE_HEIGHT}px;
      display: flex;
      align-items: center;
      justify-content: flex-end;
      opacity: 0;
      transition: opacity 160ms ease;
      touch-action: none;
      user-select: none;
      -webkit-user-select: none;
    }
    :host([active]) .handle {
      opacity: 1;
      pointer-events: auto;
    }
    .track { position: absolute; inset: 0; }
    :host([persistent]) { width: 14px; }
    :host([persistent]) .track {
      pointer-events: auto;
      touch-action: none;
      cursor: pointer;
    }
    :host([persistent]) .handle {
      width: 14px;
      opacity: 1;
      pointer-events: none;
    }
    :host([persistent]) .grip {
      width: 6px;
      border-radius: 3px;
      background: var(--pf-text-subtle);
      opacity: 0.55;
      transition: width 120ms ease, opacity 120ms ease, background 120ms ease;
    }
    :host([persistent]:hover) .grip,
    :host([persistent][active]) .grip,
    :host([persistent][dragging]) .grip {
      width: 10px;
      opacity: 1;
      background: var(--pf-accent);
    }
    :host([persistent]) .label {
      right: 18px;
      opacity: 0;
      transition: opacity 160ms ease;
    }
    :host([persistent][active]) .label,
    :host([persistent][dragging]) .label { opacity: 1; }
    .grip {
      width: 10px;
      height: 100%;
      border-radius: 5px 0 0 5px;
      background: var(--pf-accent);
      box-shadow: 0 1px 6px rgb(0 0 0 / 30%);
    }
    .label {
      position: absolute;
      right: 16px;
      padding: 6px 12px;
      border: 1px solid var(--pf-border);
      border-radius: 999px;
      background: var(--pf-surface);
      color: var(--pf-text);
      box-shadow: 0 2px 10px rgb(0 0 0 / 25%);
      font-family: var(--pf-font-serif);
      font-size: 1rem;
      font-weight: 600;
      white-space: nowrap;
    }
  `;

  /** The element that scrolls the photos. */
  @property({ attribute: false })
  scroller: HTMLElement | null = null;

  /** Every month, in display order, also those not rendered yet. */
  @property({ attribute: false })
  months: readonly ScrubMonth[] = [];

  /** Where the months are without reading the DOM; makes this the scrollbar. */
  @property({ attribute: false })
  locator: MonthLocator | null = null;

  /** Makes sure the month's section exists, for grids that render months a page at a time. */
  @property({ attribute: false })
  reveal: (index: number) => void | Promise<void> = () => undefined;

  @property({ type: Boolean, reflect: true })
  active = false;

  /** Keeps the handle in view and draggable instead of showing it only while scrolling. */
  @property({ type: Boolean, reflect: true })
  persistent = false;

  @property({ type: Boolean, reflect: true })
  dragging = false;

  @state() private fraction = 0;
  @state() private shown = 0;
  @state() private scrollable = true;
  private grab = HANDLE_HEIGHT / 2;
  private resizeObserver: ResizeObserver | null = null;
  private hideTimer: ReturnType<typeof setTimeout> | undefined;
  private frame = 0;
  private latestJump = -1;
  private watched: HTMLElement | null = null;

  private readonly onScroll = () => {
    if (this.dragging || this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.follow();
    });
  };

  protected willUpdate(): void {
    if (this.watched === this.scroller) return;
    this.watched?.removeEventListener("scroll", this.onScroll);
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.watched = this.scroller;
    this.watched?.addEventListener("scroll", this.onScroll, { passive: true });
    if (this.watched && this.locator) {
      // The content can grow or shrink without a scroll, for example when the photos per row change.
      this.resizeObserver = new ResizeObserver(() => this.onScroll());
      this.resizeObserver.observe(this.watched);
      if (this.watched.firstElementChild) this.resizeObserver.observe(this.watched.firstElementChild);
    }
  }

  protected updated(changed: PropertyValues<this>): void {
    if (this.locator && (changed.has("months") || changed.has("locator") || changed.has("scroller"))) {
      this.follow(false);
    }
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this.watched?.removeEventListener("scroll", this.onScroll);
    this.watched = null;
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    cancelAnimationFrame(this.frame);
    clearTimeout(this.hideTimer);
  }

  render() {
    const month = this.months[this.shown];
    const needed = this.locator ? 1 : 2;
    if (this.months.length < needed || !month || (this.locator && !this.scrollable)) return nothing;
    const top = `calc((100% - ${HANDLE_HEIGHT}px) * ${this.fraction})`;
    return html`<div class="track"
      @pointerdown=${this.startDrag} @pointermove=${this.drag}
      @pointerup=${this.endDrag} @pointercancel=${this.endDrag}>
      <div class="handle" style="top:${top}">
        <span class="label">${month.label}</span>
        <span class="grip"></span>
      </div>
    </div>`;
  }

  private follow(flash = true): void {
    const scroller = this.scroller;
    if (!scroller || this.months.length < 1) return;
    if (this.locator) {
      this.followLocated(scroller, this.locator);
    } else {
      if (this.months.length < 2 || !this.followSections(scroller)) return;
    }
    if (flash) this.flash();
  }

  private followLocated(scroller: HTMLElement, locator: MonthLocator): void {
    const room = scroller.scrollHeight - scroller.clientHeight;
    this.scrollable = room > 1;
    this.shown = Math.min(this.months.length - 1, locator.monthAt(scroller.scrollTop).index);
    this.fraction = room > 0 ? Math.min(1, Math.max(0, scroller.scrollTop / room)) : 0;
  }

  private followSections(scroller: HTMLElement): boolean {
    const viewportTop = scroller.getBoundingClientRect().top;
    const sections = Array.from(scroller.querySelectorAll<HTMLElement>("[data-month]")).map((element) => {
      const box = element.getBoundingClientRect();
      return { key: element.dataset.month ?? "", top: box.top - viewportTop, height: box.height };
    });
    const found = monthAtTop(sections);
    if (!found) return false;
    const index = this.months.findIndex((month) => month.key === sections[found.index].key);
    if (index < 0) return false;
    this.shown = index;
    this.fraction = trackFraction(index, found.progress, this.months.length);
    return true;
  }

  private flash(): void {
    this.active = true;
    clearTimeout(this.hideTimer);
    if (!this.dragging) this.hideTimer = setTimeout(() => { this.active = false; }, HIDE_AFTER_MS);
  }

  private startDrag(event: PointerEvent): void {
    this.dragging = true;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    clearTimeout(this.hideTimer);
    this.active = true;
    // Grabbing the handle keeps it under the pointer; anywhere else on the track centers it there.
    const handle = this.renderRoot.querySelector(".handle")?.getBoundingClientRect();
    const onHandle = handle && event.clientY >= handle.top && event.clientY <= handle.bottom;
    this.grab = onHandle ? event.clientY - handle.top : HANDLE_HEIGHT / 2;
    this.drag(event);
  }

  private drag(event: PointerEvent): void {
    if (!this.dragging) return;
    const track = this.getBoundingClientRect();
    const room = Math.max(1, track.height - HANDLE_HEIGHT);
    const fraction = Math.min(1, Math.max(0, (event.clientY - track.top - this.grab) / room));
    this.fraction = fraction;
    const scroller = this.scroller;
    if (this.locator && scroller) {
      scroller.scrollTop = fraction * (scroller.scrollHeight - scroller.clientHeight);
      this.shown = Math.min(this.months.length - 1, this.locator.monthAt(scroller.scrollTop).index);
      return;
    }
    const index = monthAtFraction(fraction, this.months.length);
    this.shown = index;
    void this.jumpTo(index);
  }

  private endDrag(event: PointerEvent): void {
    if (!this.dragging) return;
    this.dragging = false;
    (event.currentTarget as HTMLElement).releasePointerCapture?.(event.pointerId);
    this.flash();
  }

  private async jumpTo(index: number): Promise<void> {
    this.latestJump = index;
    await this.reveal(index);
    const scroller = this.scroller;
    const key = this.months[index]?.key;
    // A later drag position supersedes this one while the month was being rendered.
    if (!scroller || key === undefined || this.latestJump !== index) return;
    const section = Array.from(scroller.querySelectorAll<HTMLElement>("[data-month]"))
      .find((element) => element.dataset.month === key);
    if (!section) return;
    scroller.scrollTop += section.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "pf-month-scrubber": PfMonthScrubber;
  }
}
