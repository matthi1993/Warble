import type { EditorCanvas } from "@warble/editing";
import type { JpegExportOptions } from "@warble/viewer";

export type { JpegExportOptions };

export interface FullViewCanvas extends EditorCanvas {
  readonly path: string | null;
  readonly imageReady: boolean;
  resetView(): void;
  reloadSource(): void;
  exportJpeg(options?: JpegExportOptions): Promise<Uint8Array>;
  beginEditInteraction(): void;
  endEditInteraction(): void;
}

export type CanvasAccessor = () => FullViewCanvas | null;
