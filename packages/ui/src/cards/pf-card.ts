import { LitElement, css, html } from "lit";
import { customElement, property } from "lit/decorators.js";
import "../icons/pf-icon";
import "../controls/pf-effect-toggle";

@customElement("pf-card")
export class PfCard extends LitElement {
  static styles = css`
    :host {
      display: block;
      overflow: hidden;
    }
    :host([effect-disabled]) { opacity: 0.5; }
    wa-card {
      display: block;
      --border-radius: var(--pf-radius-md);
    }
    wa-card::part(header) {
      padding: 0;
      background: var(--pf-surface-2);
    }
    wa-card::part(body) {
      padding: 0;
      background: var(--pf-surface-2);
    }
    .header-row {
      display: flex;
      align-items: stretch;
      width: 100%;
    }
    .header {
      display: flex;
      align-items: center;
      gap: 6px;
      flex: 1 1 auto;
      min-width: 0;
      background: transparent;
      color: var(--pf-text);
      border: none;
      padding: 8px 10px;
      font-size: var(--pf-text-sm);
      font-weight: 600;
      letter-spacing: 0.02em;
      cursor: pointer;
      text-align: left;
    }
    .header:hover {
      background: var(--pf-surface-hover);
    }
    .header pf-icon {
      font-size: 0.9rem;
      transition: transform 150ms ease;
    }
    :host(:not([open])) .header pf-icon.chevron {
      transform: rotate(-90deg);
    }
    .body {
      padding: 6px 10px 10px;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    :host(:not([open])) .body {
      display: none;
    }
    ::slotted([slot="revert"]) {
      flex: 0 0 auto;
      background: transparent;
      color: var(--pf-text-muted);
      border: none;
      border-left: 1px solid var(--pf-border);
      padding: 0 10px;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }
    ::slotted([slot="revert"]:hover) {
      background: var(--pf-surface-hover);
      color: var(--pf-text);
    }
    ::slotted([slot="revert"]:disabled) {
      opacity: 0.35;
      cursor: default;
    }
  `;

  @property({ type: String })
  title = "";

  @property({ type: Boolean, reflect: true })
  open = false;

  @property({ type: Boolean, attribute: "effect-disabled", reflect: true })
  effectDisabled = false;

  @property({ type: Boolean })
  allowDisable = true;

  private toggle = () => {
    this.dispatchEvent(
      new CustomEvent("toggle", {
        detail: { open: !this.open },
        bubbles: true,
        composed: true,
      })
    );
  };

  render() {
    return html`
      <wa-card appearance="filled-outlined">
        <div class="header-row" slot="header">
          <button type="button" class="header" aria-expanded=${this.open} @click=${this.toggle}>
            <pf-icon class="chevron" name="chevron-down"></pf-icon>
            <span>${this.title}</span>
          </button>
          ${this.allowDisable
            ? html`<pf-effect-toggle .disabled=${this.effectDisabled} .label=${this.title}></pf-effect-toggle>`
            : html``}
          <slot name="revert"></slot>
        </div>
        <div class="body"><slot></slot></div>
      </wa-card>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "pf-card": PfCard;
  }
}
