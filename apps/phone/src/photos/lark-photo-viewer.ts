import { LitElement, html, nothing, type PropertyValues } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { colorCss, type ViewState } from "@warble/viewer";
import "@warble/ui/icons/pf-icon";
import "@warble/ui/viewer/pf-image-canvas.ts";
import type { FavoritesController } from "../favorites/favorites-controller";
import { setStatusBarHidden } from "../platform/status-bar";
import type { FavoritePhoto } from "../favorites/favorite-photo";
import { photoViewerStyles } from "./lark-photo-viewer.styles";
import type { ViewSettingsController } from "./view-settings-controller";
import { renderFrameSheet, renderViewSheet } from "./view-sheet-renderer";
import { PhoneSlideshowController } from "./phone-slideshow-controller";

/**
 * Full-screen photo with its edits and frame. Swipe to move between photos,
 * pinch or double-tap to zoom, tap to show or hide the controls.
 */
type Sheet = "style" | "frame" | "view";

@customElement("lark-photo-viewer")
export class LarkPhotoViewer extends LitElement {
  static styles = photoViewerStyles;

  @property({ attribute: false }) photos: FavoritePhoto[] = [];
  @property({ type: Number }) index = 0;
  @property({ attribute: false }) favorites!: FavoritesController;
  @property({ attribute: false }) settings!: ViewSettingsController;
  @state() private chromeHidden = false;
  @state() private sheet: Sheet | null = null;
  @state() private showingOriginal = false;
  private unsubscribe: (() => void) | null = null;
  private readonly slideshow = new PhoneSlideshowController({
    count: () => this.photos.length,
    idAt: (index) => this.photos[index]?.id ?? null,
    index: () => this.index,
    imageReady: () => this.canvas()?.imageReady ?? false,
    navigate: (index) => this.navigate(index),
    requestUpdate: () => {
      if (this.slideshow.presenting) {
        this.sheet = null;
        this.chromeHidden = true;
      } else {
        this.chromeHidden = false;
      }
      this.requestUpdate();
    },
    overlay: () => this.renderRoot.querySelector(".slideshow-overlay"),
    source: () => this.canvas()?.shadowRoot?.querySelector("canvas") ?? null,
    durationSeconds: () => this.settings.playbackSeconds,
  });

  connectedCallback(): void {
    super.connectedCallback();
    this.unsubscribe = this.settings.changes.subscribe(() => this.requestUpdate());
    this.favorites.setRenderingPaused(true);
    void setStatusBarHidden(true);
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this.slideshow.stop();
    this.unsubscribe?.();
    this.favorites.setRenderingPaused(false);
    void setStatusBarHidden(false);
  }

  /** Android back: closes the sheet first. Returns false when there was nothing to close. */
  back(): boolean {
    if (this.slideshow.presenting) {
      this.slideshow.stop();
      return true;
    }
    if (!this.sheet) return false;
    this.closeSheet();
    return true;
  }

  protected updated(changed: PropertyValues<this>): void {
    if (changed.has("photos")) this.slideshow.stop();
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
        ?presenting=${this.slideshow.presenting}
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
        @image-ready=${(event: CustomEvent<{ path: string }>) => this.slideshow.imageReady(event.detail.path)}
        @image-error=${() => this.slideshow.stop()}
        @image-activate=${() => this.toggleChrome()}
        @image-preview-start=${() => { this.showingOriginal = true; }}
        @image-preview-end=${() => { this.showingOriginal = false; }}
        @image-swipe=${(event: CustomEvent<{ delta: number }>) => this.go(event.detail.delta)}
      ></pf-image-canvas>
      <canvas class="slideshow-overlay" aria-hidden="true"></canvas>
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
        ${this.renderSheet(view, !!custom)}
        <div class="tabs">
          ${this.sheetButton("style", "Style", "wand")}
          ${this.sheetButton("frame", "Frame", "focus")}
          <button type="button" aria-pressed=${this.slideshow.presenting}
            @click=${() => this.toggleSlideshow()}>
            <pf-icon name=${this.slideshow.presenting ? "pause" : "play"}></pf-icon>
            ${this.slideshow.presenting ? "Stop" : "Play"}
          </button>
          ${this.sheetButton("view", "View", "eye")}
        </div>
      </footer>
    `;
  }

  private renderSheet(view: ViewState, customFrame: boolean) {
    if (!this.sheet) return nothing;
    if (this.sheet === "frame") {
      return html`<div class="sheet">${renderFrameSheet(
        view, (patch) => this.settings.set(patch), customFrame,
      )}</div>`;
    }
    if (this.sheet === "view") {
      return html`<div class="sheet">${renderViewSheet(
        view,
        (patch) => this.settings.set(patch),
        this.settings.playbackSeconds,
        (seconds) => this.settings.setPlaybackSeconds(seconds),
      )}</div>`;
    }
    const { presets, post } = this.favorites.editing;
    return html`<div class="sheet">
      <div class="group" role="group" aria-label="Global style">
        <span class="group-label">Global style</span>
        ${presets.presets.length
          ? html`<div class="options presets">${presets.presets.map((preset) =>
            html`<button type="button" aria-pressed=${presets.matches(preset, post.settings)}
              @click=${() => this.applyPreset(preset.id)}>
              ${preset.group ? html`<small>${preset.group}</small>` : null}${preset.name}
            </button>`)}</div>`
          : html`<p class="hint">Create presets on your computer, then sync favorites to see them here.</p>`}
      </div>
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
    this.slideshow.stop();
    if (this.sheet === kind) this.closeSheet();
    else {
      this.sheet = kind;
    }
  }

  private closeSheet(): void {
    this.sheet = null;
  }

  private toggleChrome(): void {
    if (this.sheet) {
      this.sheet = null;
      return;
    }
    this.chromeHidden = !this.chromeHidden;
  }

  private go(delta: number): void {
    this.slideshow.stop();
    const index = this.index + delta;
    if (index < 0 || index >= this.photos.length) return;
    this.navigate(index);
  }

  private navigate(index: number): void {
    this.dispatchEvent(new CustomEvent("viewer-index", { detail: { index }, bubbles: true, composed: true }));
  }

  private close(): void {
    this.slideshow.stop();
    this.dispatchEvent(new CustomEvent("viewer-close", { bubbles: true, composed: true }));
  }

  private toggleSlideshow(): void {
    this.slideshow.toggle();
  }

  private applyPreset(id: string): void {
    const { post, presets } = this.favorites.editing;
    const preset = presets.presets.find((candidate) => candidate.id === id);
    if (!preset) return;
    post.replace(presets.settingsFrom(preset, post.committed));
    this.requestUpdate();
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "lark-photo-viewer": LarkPhotoViewer;
  }
}
