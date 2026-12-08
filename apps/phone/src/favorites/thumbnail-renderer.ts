import type { RecipeBuilder } from "@warble/editing";
import { JpegEncoder, RenderPipeline, SourceRotator, cropRegion, normalizeRotation, type ImageSource } from "@warble/render";
import type { FavoritePhoto } from "./favorite-photo";

/** Long side of grid thumbnails in pixels; about three columns on a high-density phone screen. */
const THUMBNAIL_PX = 480;

/**
 * Renders a small JPEG of a favorite with its edits applied: rotation, crop,
 * base edits and a Custom Style. Effect sizes follow the full HD image, so
 * grain and sharpening look like they do in the viewer.
 */
export class ThumbnailRenderer {
  private readonly pipeline = new RenderPipeline();
  private readonly rotator = new SourceRotator();
  private readonly encoder = new JpegEncoder();

  constructor(
    private readonly recipes: RecipeBuilder,
    private readonly decode: (photo: FavoritePhoto) => Promise<ImageBitmap>,
  ) {}

  async render(photo: FavoritePhoto): Promise<Blob> {
    const bitmap = await this.decode(photo);
    try {
      const crop = this.recipes.crop(photo.id);
      const rotation = normalizeRotation(crop?.rotation ?? 0);
      const source: ImageSource = rotation ? this.rotator.rotate(bitmap, rotation, "high") ?? bitmap : bitmap;
      const region = cropRegion(source, crop);
      const scale = Math.min(1, THUMBNAIL_PX / Math.max(region.width, region.height));
      const width = Math.max(1, Math.round(region.width * scale));
      const height = Math.max(1, Math.round(region.height * scale));
      const rendered = this.pipeline.render({
        source,
        recipe: this.recipes.build(photo.id),
        region,
        outputWidth: width,
        outputHeight: height,
        effectSize: { width: region.width, height: region.height },
      });
      const bytes = rendered
        ? await this.encoder.encode(rendered, width, height)
        : await this.encodeUnedited(source, region, width, height);
      return new Blob([bytes as BlobPart], { type: "image/jpeg" });
    } finally {
      this.pipeline.releaseSources();
      this.rotator.clear();
      bitmap.close();
    }
  }

  dispose(): void {
    this.pipeline.dispose();
  }

  /** Without WebGL the thumbnail still shows the crop. */
  private encodeUnedited(
    source: ImageSource, region: { x: number; y: number; width: number; height: number }, width: number, height: number,
  ): Promise<Uint8Array> {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    canvas.getContext("2d")?.drawImage(source, region.x, region.y, region.width, region.height, 0, 0, width, height);
    return this.encoder.encode(canvas, width, height);
  }
}
