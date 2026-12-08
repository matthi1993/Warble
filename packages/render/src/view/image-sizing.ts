import type { Size } from "../geometry/rect";

export type ImageSizing = "fit" | "fill" | "hybrid";

/** How much more than "contain" hybrid may zoom in order to cover the view. */
export const DEFAULT_HYBRID_MAX_ZOOM = 3 / 2;

/** Hybrid covers the view unless that would zoom past `hybridMaxZoom` (cover scale / contain scale). */
export function imageViewScale(
  sizing: ImageSizing,
  image: Size,
  view: Size,
  hybridMaxZoom = DEFAULT_HYBRID_MAX_ZOOM,
): number {
  const widthScale = view.width / image.width;
  const heightScale = view.height / image.height;
  const contain = Math.min(widthScale, heightScale);
  const cover = Math.max(widthScale, heightScale);
  return sizing === "fill" || (sizing === "hybrid" && cover / contain <= hybridMaxZoom)
    ? cover
    : contain;
}
