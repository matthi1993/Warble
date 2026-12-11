import { LitElement, css, html, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import "@awesome.me/webawesome/dist/components/input/input.js";
import "@awesome.me/webawesome/dist/components/popup/popup.js";
import "./pf-icon-button";

const MONTH_NAMES = Array.from({ length: 12 }, (_, index) =>
  new Date(2000, index, 1).toLocaleDateString(undefined, { month: "short" }),
);

const formatMonth = (value: string): string => {
  const [year, month] = value.split("-").map(Number);
  return new Date(year, month - 1, 1).toLocaleDateString(undefined, { month: "short", year: "numeric" });
};

/**
 * A field that selects an inclusive range of calendar months. Values use `YYYY-MM`.
 */
@customElement("pf-month-range-field")
export class PfMonthRangeField extends LitElement {
  static styles = css`
    :host { display: block; }
    wa-input { width: 100%; }
    wa-input::part(form-control-label) {
      margin-bottom: 4px;
      color: var(--pf-text-muted);
      font-size: var(--pf-text-xs);
      font-weight: 500;
    }
    wa-input::part(input) { cursor: pointer; }
    wa-popup { --arrow-size: 0; }
    .picker {
      width: 224px;
      padding: var(--pf-space-3);
      border: 1px solid var(--pf-border);
      border-radius: var(--pf-radius-md);
      background: var(--pf-surface);
      box-shadow: var(--pf-shadow-md);
      color: var(--pf-text);
      font-size: var(--pf-text-sm);
    }
    .year {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: var(--pf-space-2);
    }
    .year strong { font-size: var(--pf-text-md); }
    .months {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: var(--pf-space-1);
    }
    .month {
      min-height: 34px;
      border: 0;
      border-radius: var(--pf-radius-sm);
      background: transparent;
      color: var(--pf-text);
      font: inherit;
      cursor: pointer;
    }
    .month:hover { background: var(--pf-surface-2); }
    .month[aria-pressed="true"],
    .month[data-in-range="true"] {
      background: var(--pf-accent-soft);
      color: var(--pf-accent);
    }
    .month[aria-pressed="true"] {
      font-weight: 600;
    }
    .clear { margin-left: auto; }
  `;

  @property() label = "";
  @property() start = "";
  @property() end = "";
  @property() placeholder = "Any time";

  @state() private open = false;
  @state() private displayYear = new Date().getFullYear();
  @state() private selectingFrom = "";

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this.removeListeners();
  }

  private readonly onOutsidePointerDown = (event: PointerEvent): void => {
    if (!event.composedPath().includes(this)) this.setOpen(false);
  };

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    this.setOpen(false);
  };

  private removeListeners(): void {
    document.removeEventListener("pointerdown", this.onOutsidePointerDown, true);
    this.removeEventListener("keydown", this.onKeyDown);
  }

  private setOpen(open: boolean): void {
    this.open = open;
    if (open) {
      this.selectingFrom = "";
      if (this.start) this.displayYear = Number(this.start.slice(0, 4));
    }
    this.removeListeners();
    if (!open) return;
    document.addEventListener("pointerdown", this.onOutsidePointerDown, true);
    this.addEventListener("keydown", this.onKeyDown);
  }

  private get summary(): string {
    if (!this.start && !this.end) return "";
    if (this.start === this.end) return formatMonth(this.start);
    if (!this.start) return `Until ${formatMonth(this.end)}`;
    if (!this.end) return `From ${formatMonth(this.start)}`;
    return `${formatMonth(this.start)} – ${formatMonth(this.end)}`;
  }

  private emit(start: string, end: string): void {
    this.start = start;
    this.end = end;
    this.dispatchEvent(new CustomEvent("range-change", { detail: { start, end }, bubbles: true, composed: true }));
  }

  private selectMonth(month: number): void {
    const value = `${this.displayYear}-${String(month + 1).padStart(2, "0")}`;
    if (!this.selectingFrom) {
      this.selectingFrom = value;
      this.emit(value, value);
      return;
    }
    const [start, end] = [this.selectingFrom, value].sort();
    this.emit(start, end);
    this.selectingFrom = "";
    this.setOpen(false);
  }

  private inRange(value: string): boolean {
    const end = this.selectingFrom || this.end;
    return Boolean(this.start && end && value > this.start && value < end);
  }

  render() {
    return html`<wa-popup placement="bottom-start" distance="4" flip shift strategy="fixed" ?active=${this.open}>
      <wa-input
        slot="anchor"
        size="s"
        readonly
        label=${this.label}
        placeholder=${this.placeholder}
        .value=${this.summary}
        @click=${() => this.setOpen(!this.open)}
      >
        ${this.summary
          ? html`<pf-icon-button slot="end" class="clear" icon="x" label="Clear month range"
              @click=${(event: Event) => {
                event.stopPropagation();
                this.emit("", "");
              }}></pf-icon-button>`
          : nothing}
      </wa-input>
      <div class="picker" role="dialog" aria-label=${this.label || "Month range"}>
        <div class="year">
          <pf-icon-button icon="chevron-left" label="Previous year"
            @click=${() => { this.displayYear -= 1; }}></pf-icon-button>
          <strong>${this.displayYear}</strong>
          <pf-icon-button icon="chevron-right" label="Next year"
            @click=${() => { this.displayYear += 1; }}></pf-icon-button>
        </div>
        <div class="months" role="group" aria-label="Months">
          ${MONTH_NAMES.map((name, index) => {
            const value = `${this.displayYear}-${String(index + 1).padStart(2, "0")}`;
            return html`<button
            type="button"
            class="month"
            aria-pressed=${value === this.start || value === this.end || value === this.selectingFrom}
            data-in-range=${this.inRange(value)}
            @click=${() => this.selectMonth(index)}
          >${name}</button>`;
          })}
        </div>
      </div>
    </wa-popup>`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "pf-month-range-field": PfMonthRangeField;
  }
}
