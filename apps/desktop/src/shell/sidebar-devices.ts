import { LitElement, html } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { findFolderByPath, type Folder } from "@warble/library";
import type { SyncDevice } from "@warble/sync";
import { sidebarSectionStyles } from "./sidebar-section.styles";
import "./pf-folder-tree-item";
import "@warble/ui/icons/pf-icon";

@customElement("pf-sidebar-devices")
export class SidebarDevices extends LitElement {
  static styles = sidebarSectionStyles;

  @property({ attribute: false }) devices: SyncDevice[] = [];
  @property({ attribute: false }) folders: Folder[] = [];
  @property({ attribute: false }) photoCounts: Readonly<Record<string, number>> = {};
  @property({ attribute: false }) unanalyzedFolders: ReadonlySet<string> = new Set();
  @property({ type: String }) selectedId: string | null = null;
  @property({ type: String }) error = "";

  @state() private collapsed = new Set<string>();

  render() {
    return html`
      <div>
        ${this.error ? html`<div class="empty">${this.error}</div>` : ""}
        ${this.devices.map((device) => this.renderDevice(device))}
        ${this.devices.length === 0 ? html`<div class="empty">No phones connected yet.</div>` : ""}
        <div class="section-actions">
          <button type="button" class="add-button" @click=${() => this.emit("device-add")}>
            <pf-icon name="plus"></pf-icon>Add device
          </button>
        </div>
      </div>
    `;
  }

  private renderDevice(device: SyncDevice) {
    const folder = device.destinationFolderId ? findFolderByPath(this.folders, device.destinationFolderId) : null;
    const hasChildren = (folder?.children.length ?? 0) > 0;
    const expanded = hasChildren && !this.collapsed.has(device.id);
    const selected = folder !== null && this.selectedId === folder.id;
    return html`
      <div class="device-row ${selected ? "selected" : ""}">
        <span class="chevron ${hasChildren ? "" : "placeholder"}"
          @click=${() => hasChildren && this.toggle(device.id)}>
          <pf-icon name=${expanded ? "chevron-down" : "chevron-right"}></pf-icon>
        </span>
        <button type="button" class="device-main"
          ?disabled=${!device.destination}
          aria-current=${selected ? "page" : "false"}
          @click=${() => this.emit("device-select", device.id)}
          title=${device.destination ?? "Waiting for folder approval"}>
          <pf-icon name="smartphone"></pf-icon>
          <span><strong>${device.name}</strong><small>${this.label(device)}</small></span>
        </button>
        ${folder ? html`<span class="count">${this.photoCounts[folder.id]?.toLocaleString() ?? "…"}</span>` : html`<span></span>`}
        ${device.state === "pending"
          ? html`<button type="button" class="device-action" aria-label=${`Approve ${device.name}`}
              @click=${() => this.emit("device-approve", device.id)}>✓</button>`
          : html`<button type="button" class="device-action" aria-label=${`Disconnect ${device.name}`}
              @click=${() => this.emit("device-remove", device.id)}>×</button>`}
      </div>
      ${expanded && folder
        ? html`<div class="device-folders" @folder-select=${this.onFolderSelect}>
            ${folder.children.map((child) => html`<pf-folder-tree-item
              .folder=${child}
              .photoCounts=${this.photoCounts}
              .unanalyzedFolders=${this.unanalyzedFolders}
              selected-id=${this.selectedId ?? ""}
            ></pf-folder-tree-item>`)}
          </div>`
        : null}
    `;
  }

  // Keeps the Devices section open instead of the generic folder selection switching to Folders.
  private onFolderSelect = (event: CustomEvent<{ id: string; path: string }>) => {
    event.stopPropagation();
    this.emit("device-folder-select", event.detail);
  };

  private toggle(deviceId: string): void {
    const next = new Set(this.collapsed);
    if (next.has(deviceId)) next.delete(deviceId);
    else next.add(deviceId);
    this.collapsed = next;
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
