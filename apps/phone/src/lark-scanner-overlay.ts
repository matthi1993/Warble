import { LitElement, css, html } from "lit";
import { customElement } from "lit/decorators.js";
import "@warble/ui/controls/pf-button";

/**
 * Shown while the native camera runs behind the transparent webview:
 * dims everything except a square viewfinder and offers Cancel.
 */
@customElement("lark-scanner-overlay")
export class LarkScannerOverlay extends LitElement {
  static styles = css`
    :host {
      position: fixed;
      inset: 0;
      z-index: 10;
      display: grid;
      place-items: center;
      background: transparent;
    }
    .frame {
      width: min(70vw, 300px);
      aspect-ratio: 1;
      border-radius: 24px;
      border: 3px solid var(--pf-accent);
      box-shadow: 0 0 0 100vmax rgb(0 0 0 / 0.6);
    }
    .hint {
      position: absolute;
      top: max(18%, env(safe-area-inset-top));
      left: 0;
      right: 0;
      padding: 0 var(--pf-space-6);
      text-align: center;
      color: #fff;
      font-size: var(--pf-text-lg);
      font-weight: 600;
    }
    .cancel {
      position: absolute;
      left: var(--pf-space-6);
      right: var(--pf-space-6);
      bottom: max(var(--pf-space-6), env(safe-area-inset-bottom));
    }
  `;

  render() {
    return html`
      <p class="hint">Point the camera at the code in Warble on your computer</p>
      <div class="frame" aria-hidden="true"></div>
      <pf-button class="cancel" block @click=${this.cancel}>Cancel</pf-button>
    `;
  }

  private cancel = (): void => {
    this.dispatchEvent(new CustomEvent("scan-cancel", { bubbles: true, composed: true }));
  };
}

declare global {
  interface HTMLElementTagNameMap {
    "lark-scanner-overlay": LarkScannerOverlay;
  }
}
