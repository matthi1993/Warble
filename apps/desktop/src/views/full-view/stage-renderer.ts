import { html, type TemplateResult } from "lit";
import { VideoSources } from "@warble/media";
import type { FullViewController } from "./full-view-controller";
import "@warble/ui/icons/pf-icon";

type PathEvent = CustomEvent<{ path: string }>;

function renderVideo(view: FullViewController, videoPath: string): TemplateResult {
  const { stage, viewState, slideshow } = view;
  const { proofingSize, frameSize, frameColor, frameRadius, sizing, hybridRatio } = viewState.value;
  return html`<pf-video-view
    .path=${videoPath}
    .presenting=${stage.presenting}
    .proofingSize=${proofingSize}
    .frameSize=${frameSize}
    .frameColor=${viewState.colorCss(frameColor)}
    .frameRadius=${frameRadius}
    .sizing=${sizing}
    .hybridMaxZoom=${hybridRatio}
    .background=${viewState.backgroundCss}
    @video-playing=${(event: PathEvent) => slideshow.videoPlaying(event.detail.path)}
    @video-ended=${(event: PathEvent) => slideshow.videoEnded(event.detail.path)}
    @video-error=${(event: PathEvent) => slideshow.videoFailed(event.detail.path)}
    @video-activate=${() => view.stageActivated()}
    @video-double-activate=${(event: Event) => view.stageDoubleActivated(event)}
    @video-swipe=${(event: CustomEvent<{ delta: number }>) => view.navigation.go(event.detail.delta)}
  ></pf-video-view>`;
}

function renderImage(view: FullViewController, path: string): TemplateResult {
  const { stage, viewState, editing, compare, slideshow } = view;
  const { proofingSize, sizing, hybridRatio, autoRotate, smoothing } = viewState.value;
  const frame = editing.effectiveFrame(path, {
    size: viewState.value.frameSize,
    color: viewState.value.frameColor,
    radius: viewState.value.frameRadius,
  });
  const overrides = editing.canvasOverrides();
  return html`<pf-image-canvas
    .path=${path}
    ?presenting=${stage.presenting}
    .proofingSize=${proofingSize}
    .frameSize=${frame.size}
    .frameColor=${viewState.colorCss(frame.color)}
    .frameRadius=${frame.radius}
    .sizing=${overrides.sizing ?? sizing}
    .hybridMaxZoom=${hybridRatio}
    .autoRotate=${autoRotate}
    .smoothingQuality=${smoothing}
    .cropMode=${overrides.cropMode ?? false}
    .cropAspect=${overrides.cropAspect ?? null}
    .rotation=${overrides.rotation ?? 0}
    ?horizonMode=${overrides.horizonMode ?? false}
    .previewOriginal=${compare.showing}
    .editing=${view.canvasEditing}
    .enableFullRes=${view.fullResolutionEnabled}
    .onViewportChange=${() => view.host.requestUpdate()}
    background=${viewState.backgroundCss}
    @crop-change=${() => editing.canvasCropChanged()}
    @orientation-flip=${() => editing.canvasOrientationFlipped()}
    @horizon-line=${(event: CustomEvent<number>) => editing.canvasHorizonDrawn(Number(event.detail))}
    @image-activate=${() => view.stageActivated()}
    @image-double-activate=${(event: Event) => view.stageDoubleActivated(event)}
    @image-swipe=${(event: CustomEvent<{ delta: number }>) => view.navigation.go(event.detail.delta)}
    @image-ready=${(event: PathEvent) => view.imageReady(event.detail.path)}
    @image-error=${(event: PathEvent) => slideshow.imageFailed(event.detail.path)}
    @image-preview-start=${() => compare.show(true)}
    @image-preview-end=${() => compare.show(false)}
  ></pf-image-canvas>`;
}

function renderFaces(view: FullViewController): TemplateResult[] {
  if (!view.faces.visible || view.stage.presenting) return [];
  const canvas = view.canvas();
  if (!canvas) return [];
  return view.faces.faces.flatMap((face) => {
    const rect = canvas.projectImageRect({ x: face.x, y: face.y, width: face.w, height: face.h });
    if (!rect) return [];
    const editing = view.faces.editingFaceId === face.id;
    const personName = face.personName ?? "Unknown person";
    return [html`
      <div
        class="face-box"
        style=${`left:${rect.x}px;top:${rect.y}px;width:${rect.width}px;height:${rect.height}px`}
      >
        <button
          class="face-delete"
          type="button"
          title="Delete detected face"
          aria-label="Delete detected face"
          @click=${(event: MouseEvent) => {
            event.stopPropagation();
            void view.faces.remove(face.id);
          }}
        ><pf-icon name="trash"></pf-icon></button>
        <button
          class="face-edit"
          type="button"
          title="Change detected person"
          aria-label="Change detected person"
          aria-expanded=${editing}
          @click=${(event: MouseEvent) => {
            event.stopPropagation();
            view.faces.edit(face.id);
          }}
        ><pf-icon name="pencil"></pf-icon></button>
        ${editing
          ? html`<select
              class="face-person-select"
              aria-label="Person"
              .value=${face.personId === null ? "" : String(face.personId)}
              @click=${(event: MouseEvent) => event.stopPropagation()}
              @change=${(event: Event) => {
                const value = (event.currentTarget as HTMLSelectElement).value;
                void view.faces.assign(face.id, value ? Number(value) : null);
              }}
            >
              <option value="">Unassigned</option>
              ${view.faces.people.map((person) => {
                return html`<option value=${person.id}>${person.name ?? `Unnamed person ${person.id}`}</option>`;
              })}
            </select>`
          : null}
        <span class="face-name">${personName}</span>
      </div>
    `];
  });
}

function hideWhenFaded(event: TransitionEvent): void {
  (event.target as HTMLCanvasElement).style.display = "none";
}

export function renderStage(view: FullViewController, path: string): TemplateResult {
  const { stage, controls, host } = view;
  const videoPath = stage.activeVideoPath;
  const offersLivePhoto = stage.liveVideoPath && !VideoSources.isVideo(path) && !stage.presenting;
  const hidden = host.photos.find((photo) => photo.path === path)?.hidden;
  return html`
    <div class="stage">
      ${offersLivePhoto
        ? html`<button class="live-toggle" type="button" @click=${() => view.toggleLivePhoto()}>
            ${stage.playLivePhoto ? "Show photo" : "Play Live Photo"}
          </button>`
        : null}
      ${videoPath ? renderVideo(view, videoPath) : renderImage(view, path)}
      ${videoPath ? null : renderFaces(view)}
      ${hidden
        ? html`<pf-icon class="hidden-indicator" name="eye-off" title="Hidden"
            aria-label="Hidden"></pf-icon>`
        : null}
      <canvas class="slideshow-overlay" aria-hidden="true" @transitionend=${hideWhenFaded}></canvas>
      ${!videoPath && path
        ? html`<pf-rating-overlay
            class="fv-rating-overlay"
            .path=${path}
            ?fullscreen=${true}
            ?forceVisible=${!host.immersive || !controls.hidden}
            style="--pf-rating-inset: 16px; --pf-rating-star-size: 14px; --pf-rating-label-size: 8px;"
          ></pf-rating-overlay>`
        : null}
    </div>
  `;
}
