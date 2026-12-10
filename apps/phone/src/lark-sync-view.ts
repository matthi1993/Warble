import { LitElement, css, html, nothing } from "lit";
import { customElement, property } from "lit/decorators.js";
import "@warble/ui/controls/pf-button";
import "@warble/ui/icons/pf-icon";
import "@warble/ui/cards/pf-info-row";
import type { FavoritesView } from "./favorites/favorites-controller";
import type { LarkController, LarkView } from "./lark-controller";
import { larkAppStyles } from "./lark-app.styles";
import { PHASES } from "./lark-phases";
import "./lark-favorites-filter";
import "./lark-folder-list";
import type { FavoritesFilter } from "./favorites/favorites-filter";

function formatTime(time: string | number | null): string {
  return time === null ? "Not yet" : new Date(time).toLocaleString();
}

/** The Sync tab: pairing, status, folders to send, and photo access. */
@customElement("lark-sync-view")
export class LarkSyncView extends LitElement {
  static styles = [larkAppStyles, css`
    :host { height: auto; gap: var(--pf-space-5); }
    .connection {
      display: grid;
      gap: var(--pf-space-3);
      padding: var(--pf-space-3) 0;
    }
    .status-line {
      display: flex;
      align-items: center;
      gap: var(--pf-space-2);
      min-width: 0;
    }
    .status-line > span { min-width: 0; flex: 1; }
    .status-line strong, .status-line small { display: block; }
    .status-line strong { font-size: var(--pf-text-sm); }
    .status-line small {
      margin-top: 2px;
      color: var(--pf-text-muted);
      font-size: var(--pf-text-xs);
    }
    .spinner {
      flex: 0 0 auto;
      width: 16px;
      height: 16px;
      border: 2px solid var(--pf-border);
      border-top-color: var(--pf-accent);
      border-radius: 50%;
      animation: lark-sync-spin 0.9s linear infinite;
    }
    .status-line .progress { margin-top: var(--pf-space-2); }
    .status-icon { color: #22c55e; }
    .status-icon[data-warn] { color: var(--pf-warn); }
    .status-icon[data-muted] { color: var(--pf-text-muted); }
    .compact-actions {
      display: flex;
      flex-wrap: wrap;
      gap: var(--pf-space-2);
      align-items: center;
    }
    .compact-actions pf-button {
      opacity: 0.78;
    }
    @keyframes lark-sync-spin { to { transform: rotate(360deg); } }
  `];

  @property({ attribute: false }) controller!: LarkController;
  @property({ attribute: false }) view!: LarkView;
  @property({ attribute: false }) favorites!: FavoritesView;

  private unsubscribe: (() => void) | null = null;

  connectedCallback(): void {
    super.connectedCallback();
    this.unsubscribe = this.controller.filter.changes.subscribe(() => this.requestUpdate());
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  render() {
    return html`
      ${this.view.paired ? this.pairedPanel() : this.unpairedPanel()}
      ${this.accessNotice()}
      ${this.view.paired
        ? html`<lark-favorites-filter .filter=${this.controller.filter.value}
            @filter-change=${(event: CustomEvent<Partial<FavoritesFilter>>) => this.controller.filter.set(event.detail)}
          ></lark-favorites-filter>`
        : nothing}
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
    const busy = status.phase === "checking" || status.phase === "syncing";
    const title = status.phase === "pending" ? "Approve on your computer"
      : status.phase === "syncing" ? "Sending photos"
        : status.phase === "idle" ? "Everything is synced"
          : status.phase === "offline" ? "Computer not reachable"
            : PHASES[status.phase].label;
    return html`
      <section class="connection" aria-live="polite">
        <div class="status-line">
          ${busy
            ? html`<i class="spinner" role="status" aria-label=${title}></i>`
            : html`<pf-icon class="status-icon" ?data-warn=${status.phase !== "idle"}
                name=${status.phase === "idle" ? "check" : "alert"}></pf-icon>`}
          <span><strong>${title}</strong><small>${status.message}</small></span>
        </div>
        ${this.favoritesLine()}
        <dl>
          <pf-info-row label="Photos last synced" value=${formatTime(status.lastSyncedAt)}></pf-info-row>
          <pf-info-row label="Favorites last synced" value=${formatTime(this.favorites.lastSyncedAt)}></pf-info-row>
          <pf-info-row label="Presets synced" value=${this.presetsStatus()}></pf-info-row>
        </dl>
        <div class="compact-actions">
          <pf-button ?disabled=${busy} @click=${() => this.controller.syncNow()}>
            <pf-icon name="refresh"></pf-icon>${busy ? "Syncing…" : "Sync all again"}
          </pf-button>
          <pf-button @click=${() => void this.controller.connect()}>
            <pf-icon name="focus"></pf-icon>Scan a new code
          </pf-button>
          <pf-button @click=${() => this.controller.forget()}>Forget</pf-button>
        </div>
      </section>
    `;
  }

  /** Favorites copied from the computer, with "x of y" while they download, like the folders. */
  private favoritesLine() {
    const { syncing, syncError, checked, progress } = this.favorites;
    const complete = !!progress && progress.synced >= progress.total;
    const counted = progress && progress.total > 0 ? `${progress.synced} of ${progress.total} synced` : null;
    const title = syncError && !syncing ? "Favorites sync failed"
      : syncing ? (complete || !progress ? "Checking favorites" : "Downloading favorites")
        : !checked && !progress ? "Favorites waiting to check"
          : complete ? "Favorites up to date" : "Favorites partly synced";
    const detail = syncError && !syncing ? syncError
      : progress?.total === 0 ? "No favorites on your computer yet."
        : complete ? `All ${progress.total} favorites are on this phone.`
          : counted ?? (syncing ? "Checking your computer for changes…" : "Favorites are checked after the phone sync connects.");
    const showBar = !!progress && progress.total > 0 && !complete;
    return html`
      <div class="status-line">
        ${syncing
          ? html`<i class="spinner" role="status" aria-label=${title}></i>`
          : html`<pf-icon class="status-icon" ?data-warn=${!!syncError || (!!progress && !complete)}
              ?data-muted=${!checked && !progress}
              name=${syncError ? "alert" : complete ? "check" : "refresh"}></pf-icon>`}
        <span>
          <strong>${title}</strong>
          <small>${detail}</small>
          ${showBar
            ? html`<div class="progress" role="progressbar" aria-label="Favorites synced"
                aria-valuemin="0" aria-valuemax=${progress.total} aria-valuenow=${progress.synced}>
                <i style="width: ${(100 * progress.synced) / progress.total}%"></i></div>`
            : nothing}
        </span>
      </div>
    `;
  }

  private foldersPanel() {
    return html`
      <section class="panel">
        <h3>Folders to sync</h3>
        <p>Every photo and video in these folders is copied to your computer. Files already there are skipped.</p>
        <lark-folder-list .albums=${this.view.albums} .selected=${this.view.selectedAlbums}
          .progress=${this.view.status.folders}
          ?busy=${this.view.status.phase === "checking" || this.view.status.phase === "syncing"}
          @album-toggle=${(event: CustomEvent<{ id: string; selected: boolean }>) =>
            this.controller.toggleAlbum(event.detail.id, event.detail.selected)}></lark-folder-list>
      </section>
    `;
  }

  private presetsStatus(): string {
    const count = this.favorites.presetCount;
    if (count === null) return "Not yet";
    if (count === 0) return "Catalog synced · no presets";
    return `${count} preset${count === 1 ? "" : "s"} synced`;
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
