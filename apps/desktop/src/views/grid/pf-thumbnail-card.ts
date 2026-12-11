import { LitElement, html, type PropertyValues } from "lit";
import { customElement, property } from "lit/decorators.js";
import { VIDEO_EXTENSIONS, VideoSources } from "@warble/media";
import { isPhotoUnavailable } from "@warble/viewer";
import { app } from "@app/composition/app";
import "@app/views/rating/pf-rating-overlay";
import "@warble/ui/icons/pf-icon";
import { CardGestureController } from "./card-gesture-controller";
import { thumbnailCardStyles } from "./pf-thumbnail-card.styles";
import { ThumbnailLoadingController } from "./thumbnail-loading-controller";

@customElement("pf-thumbnail-card")
export class PfThumbnailCard extends LitElement {
  static styles = thumbnailCardStyles;

  @property({ type: String })
  path = "";

  @property({ type: String })
  filename = "";

  @property({ attribute: false })
  extensions: string[] = [];

  /** Distinct variants of this photo (`Foo.jpg`, `Foo (edit).jpg`); more than one shows a badge. */
  @property({ type: Number })
  variantCount = 1;

  @property({ type: Boolean })
  hidden = false;
  @property({ type: Boolean }) directHidden = false;

  /** Photo analysis is on and has not looked at this photo yet. */
  @property({ type: Boolean })
  analysisPending = false;

  @property({ type: Boolean, reflect: true })
  selected = false;

  @property({ type: Boolean })
  useHd = false;

  @property({ type: Number })
  hdRevision = 0;

  private readonly thumbnail = new ThumbnailLoadingController(
    this, app.media.thumbnails, app.media.videos, app.media.backend,
  );
  private readonly gestures = new CardGestureController(this);

  connectedCallback(): void {
    super.connectedCallback();
    this.thumbnail.connect();
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this.gestures.cancelLongPress();
    this.thumbnail.disconnect();
  }

  willUpdate(changed: PropertyValues<this>): void {
    if (changed.has("path")) this.thumbnail.pathChanged();
  }

  protected updated(): void {
    this.drawCachedHd();
  }

  reload(): void {
    this.thumbnail.reload();
    this.drawCachedHd();
  }

  private showFirstVideoFrame(event: Event): void {
    const video = event.target as HTMLVideoElement;
    video.currentTime = 0;
    video.pause();
  }

  private renderMedia() {
    const { videoUrl, thumbnailUrl, error } = this.thumbnail;
    if (videoUrl) {
      // `muted` must be a property binding: the attribute is not applied to cloned template nodes.
      return html`<video src=${videoUrl} draggable="false" .muted=${true} playsinline preload="auto"
        @loadeddata=${this.showFirstVideoFrame}
        @error=${() => void this.thumbnail.videoFailed()}></video>`;
    }
    const cachedHd = this.useHd ? app.media.hdImages.get(this.path) : null;
    if (cachedHd) {
      return html`<canvas class="hd-preview" aria-label=${this.filename}></canvas>`;
    }
    if (thumbnailUrl) {
      return html`<img src=${thumbnailUrl} alt=${this.filename} draggable="false" decoding="async" />`;
    }
    if (error) {
      const message = isPhotoUnavailable(error)
        ? VideoSources.isVideo(this.path) ? "Video can't be found" : "Photo can't be found"
        : error;
      return html`<div class="error" title=${message} role="img" aria-label=${message}>
        <pf-icon name="alert"></pf-icon>
      </div>`;
    }
    return html`<div class="placeholder">
      <pf-icon name="image"></pf-icon>
    </div>`;
  }

  private renderSourceWarning() {
    const preview = this.thumbnail.thumbnailUrl || (this.useHd && app.media.hdImages.get(this.path));
    if (!this.thumbnail.sourceMissing || !preview || VideoSources.isVideo(this.path)) return null;
    return html`<div class="source-warning" role="status" title="Photo can't be found">
      <pf-icon name="alert"></pf-icon><span>Photo can't be found</span>
    </div>`;
  }

  private drawCachedHd(): void {
    if (!this.useHd || VideoSources.isVideo(this.path)) return;
    const bitmap = app.media.hdImages.get(this.path);
    const canvas = this.renderRoot.querySelector<HTMLCanvasElement>(".hd-preview");
    if (!bitmap || !canvas) return;
    const size = Math.max(1, Math.round(canvas.clientWidth * devicePixelRatio));
    canvas.width = size;
    canvas.height = size;
    const scale = Math.max(size / bitmap.width, size / bitmap.height);
    const width = bitmap.width * scale;
    const height = bitmap.height * scale;
    canvas.getContext("2d")?.drawImage(bitmap, (size - width) / 2, (size - height) / 2, width, height);
  }

  private renderBadge() {
    const { extensions, variantCount } = this;
    const showExtensions = extensions && extensions.length > 1;
    const hasMotion = extensions.some((extension) =>
      VIDEO_EXTENSIONS.some((video) => video === extension.toLowerCase()),
    );
    if (!showExtensions && variantCount <= 1 && !hasMotion) return null;
    const variants = variantCount > 1 ? ` (${variantCount} variants)` : "";
    return html`<div class="badge" title=${`Includes: ${extensions.join(", ")}${variants}`}>
      ${showExtensions ? extensions.map((extension) => html`<span>${extension}</span>`) : null}
      ${variantCount > 1
        ? html`<span class="variants" title=${`${variantCount} variants`}>+${variantCount - 1}</span>`
        : null}
      ${hasMotion ? html`<span>${VideoSources.isVideo(this.path) ? "Video" : "Live"}</span>` : null}
    </div>`;
  }

  render() {
    const { gestures } = this;
    return html`
      <div
        class="card"
        draggable="false"
        @pointerdown=${(event: PointerEvent) => gestures.onPointerDown(event)}
        @pointermove=${(event: PointerEvent) => gestures.onPointerMove(event)}
        @pointerup=${(event: PointerEvent) => gestures.onPointerUp(event)}
        @pointercancel=${() => gestures.cancelLongPress()}
        @pointerleave=${() => gestures.cancelLongPress()}
        @touchmove=${(event: TouchEvent) => gestures.onTouchMove(event)}
        @click=${(event: MouseEvent) => gestures.onClick(event)}
        @dblclick=${(event: MouseEvent) => gestures.onDblClick(event)}
        @contextmenu=${(event: MouseEvent) => gestures.onContextMenu(event)}
      >
        <div class="thumb">
          ${this.renderMedia()}
          ${this.hidden || this.analysisPending
            ? html`<div class="indicators">
                ${this.hidden
                  ? html`<pf-icon class="hidden-indicator" name="eye-off" title="Hidden"
                      aria-label="Hidden"></pf-icon>`
                  : null}
                ${this.analysisPending
                  ? html`<span class="analysis-dot" role="img" title="Not analyzed yet"
                      aria-label="Not analyzed yet"></span>`
                  : null}
              </div>`
            : null}
          <div class="corner-overlays">${this.renderSourceWarning()}${this.renderBadge()}</div>
          <pf-rating-overlay .path=${this.path}></pf-rating-overlay>
        </div>
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "pf-thumbnail-card": PfThumbnailCard;
  }
}
