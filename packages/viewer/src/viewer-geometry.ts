import { cropRegion, ImageGeometry, RotatedImageBounds, type DisplayImage, type ImageSource, type Rect } from "@warble/render";
import type { ImageSources } from "./image-sources";
import type { ViewerEdits } from "./viewer-edits";
import type { ViewerSettings } from "./viewer-settings";
import type { ViewerSurface } from "./viewer-surface";

export class ViewerGeometry {
  constructor(
    private readonly settings: ViewerSettings,
    private readonly sources: ImageSources,
    private readonly edits: ViewerEdits,
    private readonly surface: ViewerSurface,
    private readonly geometry = new ImageGeometry(),
  ) {}

  image(): DisplayImage | null {
    const source = this.sources.current;
    if (!source) return null;
    const { autoRotate, cropMode, editing, smoothingQuality } = this.settings;
    const followsScreen = this.surface.attached && autoRotate && !cropMode && !editing;
    return this.geometry.resolve({
      source,
      rotation: this.edits.rotation(),
      crop: this.edits.appliedCrop(),
      smoothingQuality,
      screenLandscape: followsScreen ? this.surface.screenLandscape : null,
    });
  }

  rotated(bitmap: ImageBitmap): ImageSource {
    return this.geometry.rotated(bitmap, this.edits.rotation(), this.settings.smoothingQuality);
  }

  /** Face coordinates in the source image mapped into the currently displayed region. */
  projectImageRect(face: Rect): Rect | null {
    const original = this.sources.current;
    const displayed = this.image();
    if (!original || !displayed) return null;
    const rotation = this.edits.rotation();
    const rotated = this.geometry.rotated(original, rotation, this.settings.smoothingQuality);
    if (rotation !== 0 && rotated === original) return null;
    const rotatedRect = rotateRect(
      {
        x: face.x * original.width,
        y: face.y * original.height,
        width: face.width * original.width,
        height: face.height * original.height,
      },
      original,
      rotated,
      rotation,
    );
    const crop = cropRegion(rotated, this.edits.appliedCrop());
    const faceRect = intersect(rotatedRect, crop);
    if (!faceRect) return null;

    const presentationTurned = displayed.source !== rotated;
    const projection = presentationTurned
      ? {
          x: crop.height - (faceRect.y - crop.y) - faceRect.height,
          y: faceRect.x - crop.x,
          width: faceRect.height,
          height: faceRect.width,
        }
      : {
          x: faceRect.x - displayed.region.x,
          y: faceRect.y - displayed.region.y,
          width: faceRect.width,
          height: faceRect.height,
        };
    const projectionWidth = displayed.region.width;
    const projectionHeight = displayed.region.height;
    const projected = intersect(projection, {
      x: 0,
      y: 0,
      width: projectionWidth,
      height: projectionHeight,
    });
    if (!projected) return null;
    return {
      x: projected.x / projectionWidth,
      y: projected.y / projectionHeight,
      width: projected.width / projectionWidth,
      height: projected.height / projectionHeight,
    };
  }

  /** Only meaningful in the crop tool, where the image is shown uncropped and upright. */
  rotatedBounds(): RotatedImageBounds | null {
    const original = this.sources.current;
    const shown = this.image();
    if (!original || !shown) return null;
    return new RotatedImageBounds(original, shown.source, this.edits.rotation());
  }

  releaseRotations(): void {
    this.geometry.releaseRotations();
  }

  releasePresentation(): void {
    this.geometry.releasePresentation();
  }
}

function rotateRect(rect: Rect, original: ImageSource, rotated: ImageSource, degrees: number): Rect {
  if (degrees === 0) return rect;
  const radians = (degrees * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const sourceCenter = { x: original.width / 2, y: original.height / 2 };
  const targetCenter = { x: rotated.width / 2, y: rotated.height / 2 };
  const points = [
    [rect.x, rect.y],
    [rect.x + rect.width, rect.y],
    [rect.x + rect.width, rect.y + rect.height],
    [rect.x, rect.y + rect.height],
  ].map(([x, y]) => {
    const dx = x - sourceCenter.x;
    const dy = y - sourceCenter.y;
    return { x: targetCenter.x + dx * cos - dy * sin, y: targetCenter.y + dx * sin + dy * cos };
  });
  const left = Math.min(...points.map((point) => point.x));
  const top = Math.min(...points.map((point) => point.y));
  const right = Math.max(...points.map((point) => point.x));
  const bottom = Math.max(...points.map((point) => point.y));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

function intersect(left: Rect, right: Rect): Rect | null {
  const x = Math.max(left.x, right.x);
  const y = Math.max(left.y, right.y);
  const rightEdge = Math.min(left.x + left.width, right.x + right.width);
  const bottomEdge = Math.min(left.y + left.height, right.y + right.height);
  if (rightEdge <= x || bottomEdge <= y) return null;
  return { x, y, width: rightEdge - x, height: bottomEdge - y };
}
