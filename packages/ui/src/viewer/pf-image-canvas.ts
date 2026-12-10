import { LitElement, html, type PropertyValues } from "lit";
import { customElement, property } from "lit/decorators.js";
import { DEFAULT_HYBRID_MAX_ZOOM, type CropFrame, type ImageSizing, type ImageSmoothingQuality } from "@warble/render";
import {
  ImageViewer,
  isPhotoUnavailable,
  type ChangedSettings,
  type JpegExportOptions,
  type ViewerCursor,
  type ViewerDependencies,
} from "@warble/viewer";
import { imageCanvasStyles } from "./pf-image-canvas.styles";
import "../icons/pf-icon";

export type { CropFrame, ImageSizing, ImageSmoothingQuality } from "@warble/render";

@customElement("pf-image-canvas")
export class PfImageCanvas extends LitElement {
  static styles = imageCanvasStyles;

  /** Each app sets where images and edits come from before the first canvas is created. */
  static dependencies: ViewerDependencies | null = null;

  @property({ type: String })
  path: string | null = null;

  @property({ type: Boolean, reflect: true })
  presenting = false;

  @property({ type: Number })
  frameSize = 0;

  @property({ type: Number })
  proofingSize = 0;

  @property({ type: String })
  frameColor = "#fff";

  @property({ type: Number })
  frameRadius = 0;

  @property({ type: String, reflect: true })
  sizing: ImageSizing = "fit";

  @property({ type: Number })
  hybridMaxZoom = DEFAULT_HYBRID_MAX_ZOOM;

  @property({ type: Boolean })
  autoRotate = false;

  @property({ type: String })
  smoothingQuality: ImageSmoothingQuality = "high";

  @property({ type: String })
  background = "transparent";

  @property({ type: Boolean, reflect: true })
  cropMode = false;

  @property({ type: Boolean, reflect: true })
  editing = false;

  /** Upgrades from the HD preview to the full-resolution image after a short linger. */
  @property({ type: Boolean })
  enableFullRes = true;

  /** Locked width / height of the crop frame; `null` leaves it free. */
  @property({ type: Number })
  cropAspect: number | null = null;

  /** Degrees applied before the crop while the crop tool is open. */
  @property({ type: Number })
  rotation = 0;

  @property({ type: Boolean, reflect: true })
  horizonMode = false;

  /** Reflected so the styles can pick the cursor for the current crop interaction. */
  @property({ type: String, reflect: true })
  cursor: ViewerCursor = "";

  /** Shows the image without effects while keeping the current framing. */
  @property({ type: Boolean, reflect: true })
  previewOriginal = false;

  @property({ attribute: false })
  onViewportChange?: () => void;

  private readonly viewer = new ImageViewer(this, requireDependencies());

  firstUpdated(): void {
    this.viewer.connect(this.renderRoot.querySelector("canvas") as HTMLCanvasElement);
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this.viewer.disconnect();
  }

  willUpdate(changed: PropertyValues<this>): void {
    this.viewer.settingsChanged(changed as ChangedSettings);
  }

  get imageReady(): boolean {
    return this.viewer.imageReady;
  }

  beginEditInteraction(): void {
    this.viewer.beginEditInteraction();
  }

  endEditInteraction(): void {
    this.viewer.endEditInteraction();
  }

  reloadSource(): void {
    this.viewer.reloadSource();
  }

  resetView(): void {
    this.viewer.resetView();
  }

  projectImageRect(rect: { readonly x: number; readonly y: number; readonly width: number; readonly height: number }) {
    return this.viewer.projectImageRect(rect);
  }

  exportJpeg(options?: JpegExportOptions): Promise<Uint8Array> {
    return this.viewer.exportJpeg(options);
  }

  getCropFrame(): CropFrame | null {
    return this.viewer.getCropFrame();
  }

  setCropFrame(frame: CropFrame | null): void {
    this.viewer.setCropFrame(frame);
  }

  render() {
    const { status, errorMessage, awaitingFirstImage, upgradingToFullResolution, sourceMissing } = this.viewer;
    const missing = sourceMissing || isPhotoUnavailable(errorMessage);
    return html`
      <canvas></canvas>
      ${sourceMissing && this.viewer.sources.current
        ? html`<div class="source-warning" role="status">
            <pf-icon name="question"></pf-icon><span>Photo can't be found</span>
          </div>`
        : null}
      ${status === "error" && !this.viewer.sources.current
        ? html`<div class=${missing ? "status missing" : "status error"} role="status">
            ${missing ? html`<pf-icon name="question"></pf-icon><span>Photo can't be found</span>`
              : html`Failed to load: ${errorMessage}`}
          </div>`
        : null}
      ${awaitingFirstImage ? html`<div class="status">Loading…</div>` : null}
      ${upgradingToFullResolution
        ? html`<div class="loading-spinner" role="status" aria-label="Loading full resolution"></div>`
        : null}
    `;
  }
}

function requireDependencies(): ViewerDependencies {
  if (!PfImageCanvas.dependencies) throw new Error("Set PfImageCanvas.dependencies before creating pf-image-canvas");
  return PfImageCanvas.dependencies;
}

declare global {
  interface HTMLElementTagNameMap {
    "pf-image-canvas": PfImageCanvas;
  }
}
