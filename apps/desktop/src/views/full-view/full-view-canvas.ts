import type { EditorCanvas } from "@warble/editing";
import type { JpegExportOptions } from "@warble/viewer";

export type { JpegExportOptions };

export interface FullViewCanvas extends EditorCanvas {
  readonly path: string | null;
  readonly imageReady: boolean;
  resetView(): void;
  reloadSource(): void;
  projectImageRect(rect: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  }): { x: number; y: number; width: number; height: number } | null;
  exportJpeg(options?: JpegExportOptions): Promise<Uint8Array>;
  beginEditInteraction(): void;
  endEditInteraction(): void;
}

export type CanvasAccessor = () => FullViewCanvas | null;
