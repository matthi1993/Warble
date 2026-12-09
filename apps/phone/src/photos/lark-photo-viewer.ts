import { LitElement, html, nothing, type PropertyValues } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { colorCss, type ViewState } from "@warble/viewer";
import "@warble/ui/editor/index.ts";
import type { EditTab } from "@warble/ui/editor/index.ts";
import "@warble/ui/icons/pf-icon";
import "@warble/ui/viewer/pf-image-canvas.ts";
import type { FavoritesController } from "../favorites/favorites-controller";
import { setStatusBarHidden } from "../platform/status-bar";
import type { FavoritePhoto } from "../favorites/favorite-photo";
import { photoViewerStyles } from "./lark-photo-viewer.styles";
import { PhotoEditSession } from "./photo-edit-session";
import type { ViewSettingsController } from "./view-settings-controller";
import { renderSheet, type SheetKind } from "./view-sheet-renderer";

/**
 * Full-screen photo with its edits and frame. Swipe to move between photos,
 * pinch or double-tap to zoom, tap to show or hide the controls.
 */
type Sheet = SheetKind | "edit";

@customElement("lark-photo-viewer")
export class LarkPhotoViewer extends LitElement {
  static styles = photoViewerStyles;

  @property({ attribute: false }) photos: FavoritePhoto[] = [];
  @property({ type: Number }) index = 0;
  @property({ attribute: false }) favorites!: FavoritesController;
  @property({ attribute: false }) settings!: ViewSettingsController;
  @state() private chromeHidden = false;
  @state() private sheet: Sheet | null = null;
  @state() private editTab: EditTab = "base";
  @state() private showingOriginal = false;
  private unsubscribe: (() => void) | null = null;
  private session: PhotoEditSession | null = null;

  connectedCallback(): void {
    super.connectedCallback();
    this.unsubscribe = this.settings.changes.subscribe(() => this.requestUpdate());
    this.session = new PhotoEditSession({
      target: () => this.photos[this.index]?.id ?? null,
      canvas: () => this.renderRoot.querySelector("pf-image-canvas"),
      requestUpdate: () => this.requestUpdate(),
    }, this.favorites.editor, this.settings);
    this.session.connect();
    this.favorites.setRenderingPaused(true);
    void setStatusBarHidden(true);
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this.session?.deactivate();
    this.session?.disconnect();
    this.unsubscribe?.();
    this.favorites.setRenderingPaused(false);
    void setStatusBarHidden(false);
  }

  /** Android back: closes the sheet first. Returns false when there was nothing to close. */
  back(): boolean {
    if (!this.sheet) return false;
    this.closeSheet();
    return true;
  }

  protected updated(changed: PropertyValues<this>): void {
    // The sheet decides how much room the photo gets.
    if ((changed as Map<PropertyKey, unknown>).has("sheet")) this.toggleAttribute("sheet-edit", this.sheet === "edit");
    if (changed.has("index") || changed.has("photos")) {
      this.showingOriginal = false;
      this.session?.syncFromStore();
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
    const session = this.session!;
    const overrides = session.overrides;
    return html`
      <pf-image-canvas
        .path=${photo.id}
        .frameSize=${frame.size}
        .frameColor=${colorCss(frame.color)}
        .frameRadius=${frame.radius}
        .sizing=${overrides.sizing ?? view.sizing}
        .hybridMaxZoom=${view.hybridRatio}
        .autoRotate=${view.autoRotate}
        .smoothingQuality=${view.smoothing}
        .enableFullRes=${false}
        .editing=${this.sheet === "edit"}
        .cropMode=${overrides.cropMode ?? false}
        .cropAspect=${overrides.cropAspect ?? null}
        .rotation=${overrides.rotation ?? 0}
        ?horizonMode=${overrides.horizonMode ?? false}
        @crop-change=${() => session.canvasCropChanged()}
        @orientation-flip=${() => session.canvasOrientationFlipped()}
        @horizon-line=${(event: CustomEvent<number>) => session.canvasHorizonDrawn(Number(event.detail))}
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
        ${this.renderSheet(photo.id, view, !!custom)}
        <div class="tabs">
          ${this.sheetButton("edit", "Edit", "pencil")}
          ${this.sheetButton("frame", "Frame", "focus")}
          ${this.sheetButton("view", "View", "settings")}
        </div>
      </footer>
    `;
  }

  private renderSheet(id: string, view: ViewState, customFrame: boolean) {
    if (!this.sheet) return nothing;
    if (this.sheet !== "edit") {
      return html`<div class="sheet">${renderSheet(this.sheet, view, (patch) => this.settings.set(patch), customFrame)}</div>`;
    }
    const session = this.session!;
    return html`<div class="sheet edit" @click=${(event: Event) => event.stopPropagation()}
      @slider-interaction-start=${() => this.canvas()?.beginEditInteraction()}
      @slider-interaction-end=${() => this.canvas()?.endEditInteraction()}>
      <pf-edit-tabs
        .tab=${this.editTab}
        .services=${this.favorites.editor}
        .tools=${[...session.tools]}
        .toolHost=${session.toolHost}
        .editsEnabled=${session.editsEnabled}
        .target=${id}
        .frame=${session.frameControls()}
        @edit-tab-change=${(event: CustomEvent<EditTab>) => { this.editTab = event.detail; }}
      ></pf-edit-tabs>
    </div>`;
  }

  private canvas() {
    return this.renderRoot.querySelector("pf-image-canvas");
  }

  private sheetButton(kind: Sheet, label: string, icon: string) {
    return html`<button type="button" aria-pressed=${this.sheet === kind}
      @click=${() => this.chooseSheet(kind)}>
      <pf-icon name=${icon}></pf-icon>${label}
    </button>`;
  }

  private chooseSheet(kind: Sheet): void {
    if (this.sheet === kind) this.closeSheet();
    else {
      if (this.sheet === "edit") this.session?.deactivate();
      this.sheet = kind;
    }
  }

  private closeSheet(): void {
    this.session?.deactivate();
    this.sheet = null;
  }

  private toggleChrome(): void {
    if (this.sheet === "edit") return;
    if (this.sheet) {
      this.sheet = null;
      return;
    }
    this.chromeHidden = !this.chromeHidden;
  }

  private go(delta: number): void {
    const index = this.index + delta;
    if (index < 0 || index >= this.photos.length) return;
    this.session?.deactivate();
    this.dispatchEvent(new CustomEvent("viewer-index", { detail: { index }, bubbles: true, composed: true }));
  }

  private close(): void {
    this.session?.deactivate();
    this.dispatchEvent(new CustomEvent("viewer-close", { bubbles: true, composed: true }));
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "lark-photo-viewer": LarkPhotoViewer;
  }
}
