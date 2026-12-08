import { LitElement, css, html } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { isCancellation } from "@warble/core";
import type { ThumbnailHandle, ThumbnailImage } from "@warble/media";
import type { FaceRef } from "@warble/library";
import { app } from "@app/composition/app";
import "@warble/ui/icons/pf-icon";

/** How much of the photo around the face is shown, relative to the face. */
const CONTEXT = 1.6;

/** A round picture of one face, cropped out of the photo's cached thumbnail. */
@customElement("pf-face-avatar")
export class PfFaceAvatar extends LitElement {
  static styles = css`
    :host {
      display: inline-block;
      width: var(--avatar-size, 32px);
      height: var(--avatar-size, 32px);
      flex: 0 0 auto;
    }
    .frame {
      position: relative;
      width: 100%;
      height: 100%;
      overflow: hidden;
      border-radius: 50%;
      background: var(--pf-surface-2);
      color: var(--pf-text-subtle);
      display: grid;
      place-items: center;
    }
    img {
      position: absolute;
      max-width: none;
      -webkit-user-drag: none;
    }
  `;

  @property({ attribute: false })
  face: FaceRef | null = null;

  @state() private url: string | null = null;
  @state() private natural: { width: number; height: number } | null = null;
  private loadedPath: string | null = null;
  private handle: ThumbnailHandle | null = null;
  private image: ThumbnailImage | null = null;

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this.release();
  }

  protected willUpdate(): void {
    const path = this.face?.path ?? null;
    if (path === this.loadedPath) return;
    this.release();
    this.loadedPath = path;
    if (path) this.load(path);
  }

  private load(path: string): void {
    const handle = app.media.thumbnails.request(path, "normal");
    this.handle = handle;
    handle.promise.then(
      (bytes) => {
        if (this.handle !== handle) return;
        this.image = app.media.thumbnails.acquireImage(bytes);
        this.url = this.image.url;
      },
      (error) => {
        if (!isCancellation(error)) console.warn("Failed to load face picture", path, error);
      },
    );
  }

  private release(): void {
    this.handle?.cancel();
    this.handle = null;
    this.image?.release();
    this.image = null;
    this.url = null;
    this.natural = null;
    this.loadedPath = null;
  }

  private imageStyle(): string {
    const { face, natural } = this;
    if (!face || !natural) return "visibility: hidden";
    const side = Math.min(
      Math.max(face.w * natural.width, face.h * natural.height) * CONTEXT,
      Math.min(natural.width, natural.height),
    );
    const clamp = (value: number, max: number) => Math.min(Math.max(value, 0), max);
    const left = clamp((face.x + face.w / 2) * natural.width - side / 2, natural.width - side);
    const top = clamp((face.y + face.h / 2) * natural.height - side / 2, natural.height - side);
    return [
      `width: ${(natural.width / side) * 100}%`,
      `height: ${(natural.height / side) * 100}%`,
      `left: ${(-left / side) * 100}%`,
      `top: ${(-top / side) * 100}%`,
    ].join("; ");
  }

  render() {
    return html`<div class="frame">
      ${this.url
        ? html`<img src=${this.url} alt="" draggable="false" style=${this.imageStyle()}
            @load=${(event: Event) => {
              const img = event.target as HTMLImageElement;
              this.natural = { width: img.naturalWidth, height: img.naturalHeight };
            }} />`
        : html`<pf-icon name="users"></pf-icon>`}
    </div>`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "pf-face-avatar": PfFaceAvatar;
  }
}
