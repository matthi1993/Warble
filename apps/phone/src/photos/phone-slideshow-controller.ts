const FADE_MS = 500;

interface PlaybackServices {
  count(): number;
  idAt(index: number): string | null;
  index(): number;
  imageReady(): boolean;
  navigate(index: number): void;
  requestUpdate(): void;
  overlay(): HTMLCanvasElement | null;
  source(): HTMLCanvasElement | null;
  durationSeconds(): number;
}

/** Timed navigation with the previous phone slide captured over the incoming one. */
export class PhoneSlideshowController {
  private playing = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private generation = 0;
  private transitionId: string | null = null;
  private fade: Animation | null = null;

  constructor(private readonly services: PlaybackServices) {}

  get presenting(): boolean {
    return this.playing;
  }

  toggle(): void {
    if (this.playing) this.stop();
    else this.start();
  }

  start(): void {
    if (this.playing || !this.services.idAt(this.services.index())) return;
    this.playing = true;
    this.services.requestUpdate();
    if (this.services.imageReady()) this.schedule();
  }

  stop(): void {
    if (!this.playing) return;
    this.playing = false;
    this.cancel();
    this.hideOverlay();
    this.services.requestUpdate();
  }

  imageReady(id: string): void {
    if (!this.playing || id !== this.services.idAt(this.services.index())) return;
    if (this.transitionId === id) {
      this.transitionId = null;
      this.fadeOut();
    }
    if (!this.timer) this.schedule();
  }

  private schedule(): void {
    const generation = ++this.generation;
    const delay = this.services.durationSeconds() * 1000;
    this.timer = setTimeout(() => {
      this.timer = null;
      if (!this.playing || generation !== this.generation) return;
      const next = this.services.index() + 1;
      if (next >= this.services.count()) {
        this.stop();
        return;
      }
      this.capture();
      this.services.navigate(next);
      this.transitionId = this.services.idAt(next);
    }, delay);
  }

  private capture(): void {
    const overlay = this.services.overlay();
    const source = this.services.source();
    if (!overlay || !source) return;
    this.fade?.cancel();
    this.fade = null;
    overlay.width = source.width;
    overlay.height = source.height;
    overlay.getContext("2d")?.drawImage(source, 0, 0);
    overlay.style.transition = "none";
    overlay.style.opacity = "1";
    overlay.style.display = "block";
  }

  private fadeOut(): void {
    const overlay = this.services.overlay();
    if (!overlay) return;
    requestAnimationFrame(() => {
      if (!this.playing) return;
      if (typeof overlay.animate === "function") {
        overlay.style.transition = "none";
        this.fade?.cancel();
        const animation = overlay.animate(
          [{ opacity: 1 }, { opacity: 0 }],
          { duration: FADE_MS, easing: "ease" },
        );
        this.fade = animation;
        animation.onfinish = () => {
          if (this.fade !== animation) return;
          overlay.style.opacity = "0";
          this.fade = null;
        };
        return;
      }
      overlay.style.transition = `opacity ${FADE_MS}ms ease`;
      overlay.style.opacity = "0";
    });
  }

  private hideOverlay(): void {
    this.fade?.cancel();
    this.fade = null;
    const overlay = this.services.overlay();
    if (overlay) overlay.style.display = "none";
  }

  private cancel(): void {
    this.generation++;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.transitionId = null;
  }
}
