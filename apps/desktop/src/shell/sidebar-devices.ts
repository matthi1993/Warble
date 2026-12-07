import { LitElement, html } from "lit";
import { customElement, property } from "lit/decorators.js";
import type { SyncDevice } from "@warble/sync";
import { sidebarSectionStyles } from "./sidebar-section.styles";
import "@warble/ui/icons/pf-icon";

@customElement("pf-sidebar-devices")
export class SidebarDevices extends LitElement {
  static styles = sidebarSectionStyles;

  @property({ attribute: false }) devices: SyncDevice[] = [];
  @property({ type: String }) error = "";

  render() {
    return html`
      <div>
        ${this.error ? html`<div class="empty">${this.error}</div>` : ""}
        ${this.devices.map((device) => html`
          <div class="device-row">
            <button type="button" class="device-main"
              ?disabled=${!device.destination}
              @click=${() => this.emit("device-select", device.id)}
              title=${device.destination ?? "Waiting for folder approval"}>
              <pf-icon name="smartphone"></pf-icon>
              <span><strong>${device.name}</strong><small>${this.label(device)}</small></span>
            </button>
            ${device.state === "pending"
              ? html`<button type="button" class="device-action" aria-label=${`Approve ${device.name}`}
                  @click=${() => this.emit("device-approve", device.id)}>✓</button>`
              : html`<button type="button" class="device-action" aria-label=${`Disconnect ${device.name}`}
                  @click=${() => this.emit("device-remove", device.id)}>×</button>`}
          </div>
        `)}
        ${this.devices.length === 0 ? html`<div class="empty">No phones connected yet.</div>` : ""}
        <div class="section-actions">
          <button type="button" class="add-button" @click=${() => this.emit("device-add")}>
            <pf-icon name="plus"></pf-icon>Add device
          </button>
        </div>
      </div>
    `;
  }

  private label(device: SyncDevice): string {
    if (device.state === "pending") return "Waiting for folder approval";
    if (device.syncedCount === 0) return "Ready to sync";
    return `${device.syncedCount} items synced`;
  }

  private emit(name: string, detail?: unknown): void {
    this.dispatchEvent(new CustomEvent(name, { detail, bubbles: true, composed: true }));
  }
}

declare global {
  interface HTMLElementTagNameMap { "pf-sidebar-devices": SidebarDevices; }
}
