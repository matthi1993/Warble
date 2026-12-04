import type { EditorCanvas } from "@warble/editing";

export interface JpegExportOptions {
  readonly includeStyle: boolean;
  readonly includeFrame: boolean;
}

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
