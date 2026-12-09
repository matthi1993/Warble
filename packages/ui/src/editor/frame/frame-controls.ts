import type { EditMode, PhotoFrame } from "@warble/editing";

/** What the frame card shows and how it changes things; each app decides where a frame is stored. */
export interface FrameControls {
  readonly mode: EditMode;
  /** The frame in effect for the photo. */
  readonly frame: PhotoFrame;
  /** False without a photo, because then there is nothing to give a frame of its own. */
  readonly canCustomise: boolean;
  setMode(mode: EditMode): void;
  change(patch: Partial<PhotoFrame>): void;
}
