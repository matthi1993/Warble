import { LitElement, html, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import type { SyncPhase } from "@warble/sync";
import "@warble/ui/controls/pf-button";
import "@warble/ui/icons/pf-icon";
import "@warble/ui/cards/pf-info-row";
import { LarkController, type LarkView } from "./lark-controller";
import { larkAppStyles } from "./lark-app.styles";
import "./lark-scanner-overlay";
import "./lark-folder-list";

const APP_ICON_URL = new URL("../src-tauri/icons/128x128@2x.png", import.meta.url).href;

const PHASES: Record<SyncPhase, { label: string; tone: "good" | "busy" | "warn" | "idle" }> = {
  unpaired: { label: "Not connected", tone: "idle" },
  pairing: { label: "Connecting", tone: "busy" },
  pending: { label: "Waiting", tone: "busy" },
  checking: { label: "Checking", tone: "busy" },
  syncing: { label: "Syncing", tone: "busy" },
  idle: { label: "Up to date", tone: "good" },
  offline: { label: "Offline", tone: "warn" },
  error: { label: "Problem", tone: "warn" },
};

@customElement("warble-lark")
export class WarbleLark extends LitElement {
  static styles = larkAppStyles;

  @property({ type: Boolean, reflect: true }) scanning = false;
  @state() private view: LarkView;
  private readonly controller = new LarkController();
  private unsubscribe: (() => void) | null = null;

  constructor() {
    super();
    this.view = this.controller.state;
  }

  connectedCallback(): void {
    super.connectedCallback();
    this.unsubscribe = this.controller.changes.subscribe((view) => {
      this.view = view;
      this.scanning = view.scanning;
      // The camera preview renders behind the webview, so the page must be see-through.
      document.documentElement.classList.toggle("lark-scanning", view.scanning);
    });
    void this.controller.start();
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this.unsubscribe?.();
    this.controller.stop();
  }

  render() {
    const { status } = this.view;
    const phase = PHASES[status.phase];
    return html`
      ${this.view.scanning
        ? html`<lark-scanner-overlay @scan-cancel=${() => void this.controller.cancelScan()}></lark-scanner-overlay>`
        : nothing}
      <div class="shell">
        <header>
          <img src=${APP_ICON_URL} alt="" />
          <h1>Warble Lark</h1>
          <span class="pill" data-tone=${phase.tone}><i></i>${phase.label}</span>
        </header>
        ${this.view.paired ? this.pairedPanel() : this.unpairedPanel()}
        ${this.accessNotice()}
        ${this.view.paired && this.view.access !== "denied" ? this.foldersPanel() : nothing}
        ${this.view.notice ? html`
          <div class="notice" role="alert">
            <pf-icon name="alert"></pf-icon>
            <span>${this.view.notice}</span>
            ${this.view.cameraDenied
              ? html`<button @click=${() => this.controller.openSettings()}>Settings</button>`
              : html`<button aria-label="Dismiss" @click=${() => this.controller.dismissNotice()}>OK</button>`}
          </div>` : nothing}
        <footer>Photos travel only over your local network.</footer>
      </div>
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
    "warble-lark": WarbleLark;
  }
}
