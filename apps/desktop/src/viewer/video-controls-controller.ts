const HIDE_DELAY_MS = 2500;

export interface VideoControlsHost {
  readonly presenting: boolean;
  requestUpdate(): void;
}

/** Native video controls stay hidden until the pointer moves over the video or it is tapped. */
export class VideoControlsController {
  private shown = false;
  private hideTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly view: VideoControlsHost,
    private readonly paused: () => boolean,
  ) {}

  get visible(): boolean {
    return this.shown && !this.view.presenting;
  }

  pointerActive(): void {
    this.setShown(true);
    this.scheduleHide();
  }

  pointerLeft(event: PointerEvent): void {
    if (event.pointerType === "mouse") this.hide();
  }

  hide(): void {
    this.cancelHide();
    this.setShown(false);
  }

  private scheduleHide(): void {
    this.cancelHide();
    this.hideTimer = setTimeout(() => {
      this.hideTimer = null;
      // A paused video keeps its controls, so the user can resume or seek.
      if (!this.paused()) this.setShown(false);
    }, HIDE_DELAY_MS);
  }

  private cancelHide(): void {
    if (this.hideTimer === null) return;
    clearTimeout(this.hideTimer);
    this.hideTimer = null;
  }

  private setShown(shown: boolean): void {
    if (this.shown === shown) return;
    this.shown = shown;
    this.view.requestUpdate();
  }
}
