import { LitElement, css, html, nothing } from "lit";
import { customElement, property } from "lit/decorators.js";
import "@warble/ui/controls/pf-button";
import "@warble/ui/icons/pf-icon";
import "@warble/ui/cards/pf-info-row";
import type { LarkController, LarkView } from "./lark-controller";
import { larkAppStyles } from "./lark-app.styles";
import { PHASES } from "./lark-phases";
import "./lark-folder-list";

/** The Sync tab: pairing, status, folders to send, and photo access. */
@customElement("lark-sync-view")
export class LarkSyncView extends LitElement {
  static styles = [larkAppStyles, css`
    :host { height: auto; gap: var(--pf-space-5); }
  `];

  @property({ attribute: false }) controller!: LarkController;
  @property({ attribute: false }) view!: LarkView;

  render() {
    return html`
      ${this.view.paired ? this.pairedPanel() : this.unpairedPanel()}
      ${this.accessNotice()}
      ${this.view.paired && this.view.access !== "denied" ? this.foldersPanel() : nothing}
      <footer>Photos travel only over your local network.</footer>
    `;
  }

  private unpairedPanel() {
    const busy = this.view.status.phase === "pairing";
    const failed = this.view.status.phase === "error" || (this.view.status.message && this.view.status.phase === "unpaired");
    return html`
      <section class="panel">
        <h2>Send your photos to Warble</h2>
        <p>On your computer, open Warble and choose <strong>Add device</strong>. Then scan the code it shows.</p>
        ${failed && this.view.status.message ? html`<p>${this.view.status.message}</p>` : nothing}
        <div class="actions">
          <pf-button variant="primary" block ?disabled=${busy} @click=${() => void this.controller.connect()}>
            <pf-icon name="focus"></pf-icon>${busy ? "Connecting…" : "Scan pairing code"}
          </pf-button>
        </div>
      </section>
    `;
  }

  private pairedPanel() {
    const { status } = this.view;
    const percent = status.total ? Math.round((status.completed / status.total) * 100) : 0;
    const busy = status.phase === "checking" || status.phase === "syncing";
    const title = status.phase === "pending" ? "Approve on your computer"
      : status.phase === "syncing" ? "Sending photos"
        : status.phase === "idle" ? "Everything is synced"
          : status.phase === "offline" ? "Computer not reachable"
            : PHASES[status.phase].label;
    return html`
      <section class="panel" aria-live="polite">
        <h2>${title}</h2>
        <p>${status.message}</p>
        ${status.total > 0 && (status.phase === "syncing" || status.phase === "checking")
          ? html`<div class="progress"><i style="width:${percent}%"></i></div>` : nothing}
        <dl>
          ${status.destination ? html`<pf-info-row label="Saving to" value=${status.destination}></pf-info-row>` : nothing}
          <pf-info-row label="Last sync" value=${status.lastSyncedAt ? new Date(status.lastSyncedAt).toLocaleString() : "Not yet"}></pf-info-row>
        </dl>
        <div class="actions">
          <pf-button variant="primary" block ?disabled=${busy} @click=${() => this.controller.syncNow()}>
            <pf-icon name="refresh"></pf-icon>${busy ? "Syncing…" : "Sync all again"}
          </pf-button>
          <pf-button block @click=${() => void this.controller.connect()}>
            <pf-icon name="focus"></pf-icon>Scan a new code
          </pf-button>
          <pf-button block @click=${() => this.controller.forget()}>Forget this computer</pf-button>
        </div>
      </section>
    `;
  }

  private foldersPanel() {
    return html`
      <section class="panel">
        <h3>Folders to sync</h3>
        <p>Every photo and video in these folders is copied to your computer. Files already there are skipped.</p>
        <lark-folder-list .albums=${this.view.albums} .selected=${this.view.selectedAlbums}
          .progress=${this.view.status.folders}
          @album-toggle=${(event: CustomEvent<{ id: string; selected: boolean }>) =>
            this.controller.toggleAlbum(event.detail.id, event.detail.selected)}></lark-folder-list>
      </section>
    `;
  }

  private accessNotice() {
    const { access, paired } = this.view;
    if (!paired || (access !== "denied" && access !== "limited")) return nothing;
    const text = access === "denied"
      ? "Warble Lark needs access to your photos and videos to sync them."
      : "Only the photos you picked are shared with Warble Lark, so folders can't be synced completely.";
    return html`
      <section class="panel">
        <p>${text}</p>
        <div class="actions">
          <pf-button variant="primary" block @click=${() => void this.controller.ensureAccess(true)}>
            <pf-icon name="image"></pf-icon>Allow all photos
          </pf-button>
          <pf-button block @click=${() => this.controller.openSettings()}>
            <pf-icon name="settings"></pf-icon>Open app settings
          </pf-button>
        </div>
        <p class="hint">In settings choose Permissions → Photos and videos → Always allow all.</p>
      </section>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "lark-sync-view": LarkSyncView;
  }
}
