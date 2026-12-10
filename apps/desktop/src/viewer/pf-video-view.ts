import { LitElement, html, type PropertyValues } from "lit";
import { customElement, property } from "lit/decorators.js";
import { keyed } from "lit/directives/keyed.js";
import { DEFAULT_HYBRID_MAX_ZOOM, imageViewScale } from "@warble/render";
import { isPhotoUnavailable } from "@warble/viewer";
import "@warble/ui/icons/pf-icon";
import { app } from "@app/composition/app";
import { videoViewStyles } from "./pf-video-view.styles";
import { VideoControlsController } from "./video-controls-controller";
import { VideoGestureController } from "./video-gesture-controller";
import { VideoPlaybackController } from "./video-playback-controller";
import { VideoViewEvents } from "./video-view-events";

@customElement("pf-video-view")
export class PfVideoView extends LitElement {
  static styles = videoViewStyles;

  @property({ type: String })
  path: string | null = null;

  @property({ type: Number })
  proofingSize = 0;

  @property({ type: Number })
  frameSize = 0;

  @property({ type: String })
  frameColor = "#fff";

  @property({ type: Number })
  frameRadius = 0;

  @property({ type: String, reflect: true })
  sizing = "fit";

  @property({ type: Number })
  hybridMaxZoom = DEFAULT_HYBRID_MAX_ZOOM;

  @property({ type: String })
  background = "#000";

  @property({ type: Boolean })
  presenting = false;

  @property({ type: Boolean })
  autoplay = true;

  private readonly events = new VideoViewEvents(this);
  private fittedWidth = 0;
  private fittedHeight = 0;
  /** Hybrid sizing that decided to cover the view, like the image canvas does. */
  private hybridCovers = false;
  private resizeObserver: ResizeObserver | null = null;
  private readonly playback = new VideoPlaybackController(
    this,
    () => this.renderRoot.querySelector("video"),
    app.media.videos,
    app.media.videoFrames,
    this.events,
  );
  private readonly gestures = new VideoGestureController(this, this.events);
  private readonly controls = new VideoControlsController(
    this,
    () => this.renderRoot.querySelector("video")?.paused ?? true,
  );

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this.gestures.cancelPendingActivation();
    this.controls.hide();
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
  }

  togglePlayback(): boolean {
    return this.playback.toggle();
  }

  protected willUpdate(changed: PropertyValues<this>): void {
    if (changed.has("path")) {
      this.fittedWidth = 0;
      this.fittedHeight = 0;
      this.hybridCovers = false;
      this.controls.hide();
      this.playback.pathChanged();
    }
  }

  protected updated(changed: PropertyValues<this>): void {
    this.playback.rendered(changed.has("presenting") || changed.has("autoplay"));
    this.observeSize();
    this.fitVideo();
  }

  private onPlaying(): void {
    if (this.presenting) this.events.presentation("video-playing");
  }

  private onEnded(): void {
    if (this.presenting) this.events.presentation("video-ended");
  }

  private observeSize(): void {
    const proof = this.renderRoot.querySelector<HTMLElement>(".proof");
    if (!proof || this.resizeObserver) return;
    this.resizeObserver = new ResizeObserver(() => this.fitVideo());
    this.resizeObserver.observe(proof);
  }

  private get fillsView(): boolean {
    return this.sizing === "fill" || (this.sizing === "hybrid" && this.hybridCovers);
  }

  /** Sizes the frame to the video before it is shown, so it never appears in the wrong orientation. */
  private fitVideo(): void {
    const size = this.playback.size;
    if (this.sizing === "fill" || !size) return;
    const proof = this.renderRoot.querySelector<HTMLElement>(".proof");
    if (!proof) return;
    const availableWidth = Math.max(1, proof.clientWidth - 2 * (this.proofingSize + this.frameSize));
    const availableHeight = Math.max(1, proof.clientHeight - 2 * (this.proofingSize + this.frameSize));
    const scale = Math.min(availableWidth / size.width, availableHeight / size.height);
    const covers =
      this.sizing === "hybrid" &&
      imageViewScale("hybrid", size, { width: availableWidth, height: availableHeight }, this.hybridMaxZoom) > scale;
    const width = Math.max(1, Math.floor(size.width * scale + 2 * this.frameSize));
    const height = Math.max(1, Math.floor(size.height * scale + 2 * this.frameSize));
    if (width === this.fittedWidth && height === this.fittedHeight && covers === this.hybridCovers) return;
    this.fittedWidth = width;
    this.fittedHeight = height;
    this.hybridCovers = covers;
    this.requestUpdate();
  }

  private renderContent() {
    const { error, url, posterUrl, showing } = this.playback;
    if (error) {
      return isPhotoUnavailable(error)
        ? html`<div class="missing" role="status">
            <pf-icon name="question"></pf-icon><span>Video can't be found</span>
          </div>`
        : html`<span class="error">${error}</span>`;
    }
    if (!url) return html`<span class="loading" role="status" aria-label="Loading video"></span>`;
    const fitted = this.sizing === "fill" || this.fittedWidth > 0;
    // A fresh element per video: a reused one keeps painting the previous video's frame and size.
    return keyed(url, html`<div class="frame ${showing && fitted ? "" : "pending"}">
      <video
        src=${url}
        poster=${posterUrl ?? ""}
        style=${posterUrl ? `background-image:url("${posterUrl}")` : ""}
        ?controls=${this.controls.visible}
        ?loop=${!this.presenting}
        playsinline
        preload="auto"
        @loadeddata=${(event: Event) => this.playback.firstFrameLoaded(event.target as HTMLVideoElement)}
        @click=${(event: MouseEvent) => this.gestures.clicked(event)}
        @dblclick=${(event: MouseEvent) => this.gestures.doubleClicked(event)}
        @playing=${this.onPlaying}
        @ended=${this.onEnded}
        @error=${(event: Event) => this.playback.playbackFailed(event.target as HTMLVideoElement)}
      ></video>
    </div>`);
  }

  render() {
    const fittedWidth = this.fittedWidth ? `${this.fittedWidth}px` : "auto";
    const fittedHeight = this.fittedHeight ? `${this.fittedHeight}px` : "auto";
    const styles = `--proof-size:${this.proofingSize}px;--frame-size:${this.frameSize}px;--frame-color:${this.frameColor};--frame-radius:${this.frameRadius}px;--video-background:${this.background};--fitted-width:${fittedWidth};--fitted-height:${fittedHeight}`;
    return html`<div
      class="proof ${this.fillsView ? "fills" : "fits"}"
      style=${styles}
      @pointerdown=${(event: PointerEvent) => {
        this.controls.pointerActive();
        this.gestures.pointerDown(event);
      }}
      @pointermove=${() => this.controls.pointerActive()}
      @pointerleave=${(event: PointerEvent) => this.controls.pointerLeft(event)}
      @pointerup=${(event: PointerEvent) => this.gestures.pointerUp(event)}
      @pointercancel=${(event: PointerEvent) => this.gestures.pointerUp(event)}
    >
      ${this.renderContent()}
    </div>`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "pf-video-view": PfVideoView;
  }
}
