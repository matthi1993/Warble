import type { PhotoLocation } from "./grid-months-controller";

export interface LayoutView {
  readonly columnCount: number;
  scrollToPhoto(location: PhotoLocation | null): void;
}

/** Answers where photos are for the keyboard selection, from the virtual layout rather than from rendered cards. */
export class GridLayoutController {
  constructor(
    private readonly view: LayoutView,
    private readonly locate: (path: string) => PhotoLocation | null,
  ) {}

  /** Cards per row; 0 while nothing is laid out. */
  columnCount(): number {
    return this.view.columnCount;
  }

  scrollToPhoto(path: string | null): void {
    if (path) this.view.scrollToPhoto(this.locate(path));
  }

  /** Waits a frame so a photo that was just revealed has its final position. */
  scrollToPhotoSoon(path: () => string | null): void {
    requestAnimationFrame(() => this.scrollToPhoto(path()));
  }
}
