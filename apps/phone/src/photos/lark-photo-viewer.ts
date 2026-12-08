import { LitElement, html, nothing, type PropertyValues } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { colorCss } from "@warble/viewer";
import "@warble/ui/icons/pf-icon";
import "@warble/ui/viewer/pf-image-canvas.ts";
import type { FavoritesController } from "../favorites/favorites-controller";
import { setStatusBarHidden } from "../platform/status-bar";
import type { FavoritePhoto } from "../favorites/favorite-photo";
import { photoViewerStyles } from "./lark-photo-viewer.styles";
import type { ViewSettingsController } from "./view-settings-controller";
import { renderSheet, type SheetKind } from "./view-sheet-renderer";

/**
 * Full-screen photo with its edits and frame. Swipe to move between photos,
 * pinch or double-tap to zoom, tap to show or hide the controls.
 */
@customElement("lark-photo-viewer")
export class LarkPhotoViewer extends LitElement {
  static styles = photoViewerStyles;

  @property({ attribute: false }) photos: FavoritePhoto[] = [];
  @property({ type: Number }) index = 0;
  @property({ attribute: false }) favorites!: FavoritesController;
  @property({ attribute: false }) settings!: ViewSettingsController;
  @state() private chromeHidden = false;
  @state() private sheet: SheetKind | null = null;
  @state() private showingOriginal = false;
  private unsubscribe: (() => void) | null = null;

  connectedCallback(): void {
    super.connectedCallback();
    this.unsubscribe = this.settings.changes.subscribe(() => this.requestUpdate());
    void setStatusBarHidden(true);
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this.unsubscribe?.();
    void setStatusBarHidden(false);
  }

  /** Android back: closes the sheet first. Returns false when there was nothing to close. */
  back(): boolean {
    if (!this.sheet) return false;
    this.sheet = null;
    return true;
  }

  protected updated(changed: PropertyValues<this>): void {
    if (changed.has("index") || changed.has("photos")) {
      this.showingOriginal = false;
      for (const offset of [1, -1]) {
        const neighbour = this.photos[this.index + offset];
        if (neighbour) this.favorites.images.preload(neighbour.id);
      }
    }
  }

  render() {
    const photo = this.photos[this.index];
    if (!photo) return nothing;
    const view = this.settings.value;
    const custom = this.favorites.frameFor(photo.id);
    const frame = custom ?? { size: view.frameSize, color: view.frameColor, radius: view.frameRadius };
    return html`
      <pf-image-canvas
        .path=${photo.id}
        .frameSize=${frame.size}
        .frameColor=${colorCss(frame.color)}
        .frameRadius=${frame.radius}
        .sizing=${view.sizing}
        .hybridMaxZoom=${view.hybridRatio}
        .autoRotate=${view.autoRotate}
        .smoothingQuality=${view.smoothing}
        .enableFullRes=${false}
        .previewOriginal=${this.showingOriginal}
        background=${colorCss(view.bg)}
        @image-activate=${() => this.toggleChrome()}
        @image-preview-start=${() => { this.showingOriginal = true; }}
        @image-preview-end=${() => { this.showingOriginal = false; }}
        @image-swipe=${(event: CustomEvent<{ delta: number }>) => this.go(event.detail.delta)}
      ></pf-image-canvas>
      <header class="bar top" ?hidden=${this.chromeHidden}>
        <button type="button" class="icon" aria-label="Back to photos" @click=${() => this.close()}>
          <pf-icon name="chevron-left"></pf-icon>
        </button>
        <span class="title">
          <strong>${photo.name}</strong>
          <small>${this.index + 1} of ${this.photos.length}</small>
        </span>
      </header>
      <footer class="bar bottom" ?hidden=${this.chromeHidden}>
        ${this.sheet ? html`<div class="sheet">${renderSheet(this.sheet, view, (patch) => this.settings.set(patch), !!custom)}</div>` : nothing}
        <div class="tabs">
          ${this.sheetButton("frame", "Frame", "focus")}
          ${this.sheetButton("view", "View", "settings")}
        </div>
      </footer>
    `;
  }

  private sheetButton(kind: SheetKind, label: string, icon: string) {
    return html`<button type="button" aria-pressed=${this.sheet === kind}
      @click=${() => { this.sheet = this.sheet === kind ? null : kind; }}>
      <pf-icon name=${icon}></pf-icon>${label}
    </button>`;
  }

  private toggleChrome(): void {
    if (this.sheet) {
      this.sheet = null;
      return;
    }
    this.chromeHidden = !this.chromeHidden;
  }

  private go(delta: number): void {
    const index = this.index + delta;
    if (index < 0 || index >= this.photos.length) return;
    this.dispatchEvent(new CustomEvent("viewer-index", { detail: { index }, bubbles: true, composed: true }));
  }

  private close(): void {
    this.dispatchEvent(new CustomEvent("viewer-close", { bubbles: true, composed: true }));
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "lark-photo-viewer": LarkPhotoViewer;
  }
}
