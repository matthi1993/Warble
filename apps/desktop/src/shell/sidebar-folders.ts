import { LitElement, html } from "lit";
import { customElement, property } from "lit/decorators.js";
import type { Folder } from "@warble/library";
import { sidebarSectionStyles } from "./sidebar-section.styles";
import "./pf-folder-tree-item";
import "@warble/ui/icons/pf-icon";

@customElement("pf-sidebar-folders")
export class SidebarFolders extends LitElement {
  static styles = [sidebarSectionStyles];

  @property({ attribute: false }) folders: Folder[] = [];
  @property({ attribute: false }) photoCounts: Readonly<Record<string, number>> = {};
  @property({ attribute: false }) unanalyzedFolders: ReadonlySet<string> = new Set();
  @property({ attribute: false }) syncDeviceNames: Readonly<Record<string, string[]>> = {};
  @property({ type: String }) selectedId: string | null = null;

  render() {
    return html`
      <div>
        ${this.folders.length
          ? this.folders.map((folder) => html`
              <pf-folder-tree-item .folder=${folder} .photoCounts=${this.photoCounts}
                .unanalyzedFolders=${this.unanalyzedFolders}
                .syncDeviceNames=${this.syncDeviceNames}
                is-root selected-id=${this.selectedId ?? ""}></pf-folder-tree-item>
            `)
          : html`<div class="empty">No folders imported yet.</div>`}
        <div class="section-actions">
          <button type="button" class="add-button" @click=${() => this.dispatchEvent(new CustomEvent("add-folders", { bubbles: true, composed: true }))}>
            <pf-icon name="folder-plus"></pf-icon>
            Add folders
          </button>
        </div>
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "pf-sidebar-folders": SidebarFolders;
  }
}
