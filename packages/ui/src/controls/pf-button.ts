import { LitElement, css, html } from "lit";
import { customElement, property } from "lit/decorators.js";

@customElement("pf-button")
export class PfButton extends LitElement {
  static styles = css`
    :host {
      display: inline-flex;
    }
    :host([block]) {
      display: flex;
    }
    :host([block]) wa-button { flex: 1; }
    wa-button::part(button) { width: 100%; }
  `;

  @property({ type: String, reflect: true })
  variant: "default" | "primary" = "default";

  /** Stretch to the container width (mobile action stacks). */
  @property({ type: Boolean, reflect: true })
  block = false;

  @property({ type: Boolean, reflect: true })
  disabled = false;

  render() {
    return html`<wa-button
      variant=${this.variant === "primary" ? "brand" : "neutral"}
      appearance=${this.variant === "primary" ? "accent" : "filled-outlined"}
      ?disabled=${this.disabled}
    ><slot></slot></wa-button>`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "pf-button": PfButton;
  }
}
