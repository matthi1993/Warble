import { LitElement, html } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import type { PairingPayload } from "@warble/sync";
import { createPairingUrl } from "@warble/sync";
import QRCode from "qrcode";
import "@warble/ui/controls/pf-button";
import { pairingDialogStyles } from "./pf-device-pairing-dialog.styles";

@customElement("pf-device-pairing-dialog")
export class PfDevicePairingDialog extends LitElement {
  static styles = pairingDialogStyles;

  @property({ attribute: false }) pairing: PairingPayload | null = null;
  @state() private qrImage = "";
  @state() private error = "";

  protected updated(changed: Map<PropertyKey, unknown>): void {
    if (changed.has("pairing") && this.pairing) void this.createQr();
  }

  render() {
    if (!this.pairing) return null;
    return html`
      <div class="backdrop" role="presentation" @click=${this.backdropClick}>
        <section class="dialog" role="dialog" aria-modal="true" aria-labelledby="pairing-title">
          <h2 id="pairing-title">Connect your phone</h2>
          <p>Keep both devices on the same network, open Warble Lark on your phone, and scan this code.</p>
          ${this.qrImage ? html`<img src=${this.qrImage} alt="Device pairing QR code" />` : html`<p>${this.error || "Creating code…"}</p>`}
          <pf-button @click=${this.close}>Done</pf-button>
        </section>
      </div>
    `;
  }

  private async createQr(): Promise<void> {
    if (!this.pairing) return;
    try {
      this.error = "";
      this.qrImage = await QRCode.toDataURL(createPairingUrl(this.pairing), {
        width: 520, margin: 2, errorCorrectionLevel: "M",
      });
    } catch (error) {
      console.error("Could not render pairing code", error);
      this.error = "Could not create the QR code.";
    }
  }

  private backdropClick(event: MouseEvent): void {
    if (event.target === event.currentTarget) this.close();
  }

  private close = (): void => {
    this.dispatchEvent(new CustomEvent("pairing-close", { bubbles: true, composed: true }));
  };
}

declare global {
  interface HTMLElementTagNameMap {
    "pf-device-pairing-dialog": PfDevicePairingDialog;
  }
}
