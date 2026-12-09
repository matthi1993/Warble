import { LitElement, css, html, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import "@warble/ui/icons/pf-icon";
import { PfImageCanvas } from "@warble/ui/viewer/pf-image-canvas.ts";
import type { FavoritesView } from "./favorites/favorites-controller";
import { LarkController, type LarkView } from "./lark-controller";
import { larkAppStyles } from "./lark-app.styles";
import { PHASES } from "./lark-phases";
import "./lark-scanner-overlay";
import "./lark-settings-view";
import "./lark-sync-view";
import "./photos/lark-photo-grid";
import "./photos/lark-photo-viewer";
import type { LarkPhotoViewer } from "./photos/lark-photo-viewer";
import { ViewSettingsController } from "./photos/view-settings-controller";

const APP_ICON_URL = new URL("../src-tauri/icons/128x128@2x.png", import.meta.url).href;

type Tab = "photos" | "sync" | "settings";

const TITLES: Record<Tab, string> = { photos: "Favorites", sync: "Warble Lark", settings: "Settings" };

@customElement("warble-lark")
export class WarbleLark extends LitElement {
  static styles = [larkAppStyles, css`
    .shell { padding-bottom: var(--pf-space-4); }
    .shell.photos { padding-left: 0; padding-right: 0; }
    .shell.photos header { padding: 0 var(--pf-space-5); }
    nav {
      display: flex;
      border-top: 1px solid var(--pf-border);
      background: var(--pf-surface);
      padding-bottom: env(safe-area-inset-bottom);
    }
    nav button {
      flex: 1;
      display: grid;
      justify-items: center;
      gap: 2px;
      padding: var(--pf-space-2) 0;
      border: 0;
      background: transparent;
      color: var(--pf-text-muted);
      font: inherit;
      font-size: var(--pf-text-xs);
      font-weight: 600;
    }
    nav button[aria-pressed="true"] { color: var(--pf-accent); }
    nav pf-icon { width: 22px; height: 22px; }
    :host([scanning]) nav { display: none; }
  `];

  @property({ type: Boolean, reflect: true }) scanning = false;
  @state() private view: LarkView;
  @state() private photos: FavoritesView;
  @state() private tab: Tab = "photos";
  /** Index of the photo shown full screen, or null in the grid. */
  @state() private openIndex: number | null = null;
  private readonly controller = new LarkController();
  private readonly settings = new ViewSettingsController();
  private readonly cleanups: Array<() => void> = [];

  constructor() {
    super();
    this.view = this.controller.state;
    this.photos = this.controller.favorites.view;
    PfImageCanvas.dependencies = this.controller.favorites.viewer;
    this.controller.backHandler = () => this.back();
  }

  connectedCallback(): void {
    super.connectedCallback();
    this.cleanups.push(this.controller.changes.subscribe((view) => {
      this.view = view;
      this.scanning = view.scanning;
      // The camera preview renders behind the webview, so the page must be see-through.
      document.documentElement.classList.toggle("lark-scanning", view.scanning);
    }));
    this.cleanups.push(this.controller.favorites.changes.subscribe((photos) => {
      this.photos = photos;
      if (this.openIndex !== null && this.openIndex >= photos.photos.length) {
        this.openIndex = photos.photos.length ? photos.photos.length - 1 : null;
      }
    }));
    void this.controller.start();
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this.cleanups.splice(0).forEach((cleanup) => cleanup());
    this.controller.stop();
  }

  render() {
    const phase = PHASES[this.view.status.phase];
    return html`
      ${this.view.scanning
        ? html`<lark-scanner-overlay @scan-cancel=${() => void this.controller.cancelScan()}></lark-scanner-overlay>`
        : nothing}
      <div class="shell ${this.tab}">
        <header>
          <img src=${APP_ICON_URL} alt="" />
          <h1>${TITLES[this.tab]}</h1>
          <span class="pill" data-tone=${phase.tone}><i></i>${phase.label}</span>
        </header>
        ${this.notice()}
        ${this.tab === "photos"
          ? html`<lark-photo-grid .photos=${this.photos.photos} .thumbnails=${this.photos.thumbnails}
              ?loaded=${this.photos.loaded} ?paired=${this.view.paired}
              @photo-open=${(event: CustomEvent<{ index: number }>) => { this.openIndex = event.detail.index; }}
            ></lark-photo-grid>`
          : this.tab === "sync"
            ? html`<lark-sync-view .controller=${this.controller} .view=${this.view}
                .favorites=${this.photos}></lark-sync-view>`
            : html`<lark-settings-view .settings=${this.settings}
              .favorites=${this.photos}></lark-settings-view>`}
      </div>
      <nav aria-label="Sections">
        ${this.tabButton("photos", "Photos", "grid")}
        ${this.tabButton("sync", "Sync", "refresh")}
        ${this.tabButton("settings", "Settings", "settings")}
      </nav>
      ${this.openIndex !== null
        ? html`<lark-photo-viewer .photos=${this.photos.photos} .index=${this.openIndex}
            .favorites=${this.controller.favorites} .settings=${this.settings}
            @viewer-index=${(event: CustomEvent<{ index: number }>) => { this.openIndex = event.detail.index; }}
            @viewer-close=${() => { this.openIndex = null; }}
          ></lark-photo-viewer>`
        : nothing}
    `;
  }

  private tabButton(tab: Tab, label: string, icon: string) {
    return html`<button type="button" aria-pressed=${this.tab === tab} @click=${() => { this.tab = tab; }}>
      <pf-icon name=${icon}></pf-icon>${label}
    </button>`;
  }

  private notice() {
    if (!this.view.notice) return nothing;
    return html`<div class="notice" role="alert">
      <pf-icon name="alert"></pf-icon>
      <span>${this.view.notice}</span>
      ${this.view.cameraDenied
        ? html`<button @click=${() => this.controller.openSettings()}>Settings</button>`
        : html`<button aria-label="Dismiss" @click=${() => this.controller.dismissNotice()}>OK</button>`}
    </div>`;
  }

  /** Android back: closes the viewer's sheet, then the viewer, then returns to Photos. */
  private back(): boolean {
    if (this.openIndex !== null) {
      const viewer = this.renderRoot.querySelector<LarkPhotoViewer>("lark-photo-viewer");
      if (!viewer?.back()) this.openIndex = null;
      return true;
    }
    if (this.tab !== "photos") {
      this.tab = "photos";
      return true;
    }
    return false;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "warble-lark": WarbleLark;
  }
}
