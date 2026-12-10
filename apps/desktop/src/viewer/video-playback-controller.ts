import type { VideoFrame, VideoFrames, VideoSources } from "@warble/media";
import type { VideoViewEvents } from "./video-view-events";
import type { VideoViewHost } from "./video-view-host";

type VideoLookup = () => HTMLVideoElement | null;

const MEDIA_ERR_ABORTED = 1;

/** `play()` rejects with an AbortError when a new source or a pause interrupts it. */
function isAbort(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { name?: unknown }).name === "AbortError";
}

export interface VideoSize {
  width: number;
  height: number;
}

export class VideoPlaybackController {
  private sourceUrl: string | null = null;
  private cachedFrame: VideoFrame | null = null;
  private loadedSize: VideoSize | null = null;
  private errorMessage: string | null = null;
  private renderedUrl: string | null | undefined;

  constructor(
    private readonly view: VideoViewHost,
    private readonly video: VideoLookup,
    private readonly sources: Pick<VideoSources, "sourceFor" | "isAvailable">,
    private readonly frames: Pick<VideoFrames, "peek" | "pending">,
    private readonly events: VideoViewEvents,
  ) {}

  get url(): string | null {
    return this.sourceUrl;
  }

  get error(): string | null {
    return this.errorMessage;
  }

  get posterUrl(): string | null {
    return this.cachedFrame?.posterUrl ?? null;
  }

  /** The video's frame size, known up front for preloaded videos. */
  get size(): VideoSize | null {
    if (this.loadedSize) return this.loadedSize;
    const frame = this.cachedFrame;
    return frame?.width && frame.height ? { width: frame.width, height: frame.height } : null;
  }

  /** The video stays invisible until it can appear at its final size, showing its first frame. */
  get showing(): boolean {
    return this.loadedSize !== null || (this.posterUrl !== null && this.size !== null);
  }

  pathChanged(): void {
    this.sourceUrl = null;
    this.cachedFrame = null;
    this.loadedSize = null;
    this.errorMessage = null;
    this.renderedUrl = null;
    this.view.requestUpdate();
    const path = this.view.path;
    if (!path) return;
    const frame = this.frames.peek(path);
    if (frame) {
      this.cachedFrame = frame;
      this.sourceUrl = frame.sourceUrl;
    } else {
      void this.loadSource(path);
      void this.adoptPreloadedFrame(path);
    }
  }

  firstFrameLoaded(video: HTMLVideoElement): void {
    if (video !== this.video() || !video.videoWidth || !video.videoHeight) return;
    this.loadedSize = { width: video.videoWidth, height: video.videoHeight };
    this.view.requestUpdate();
  }

  toggle(): boolean {
    const video = this.video();
    if (!video) return false;
    if (video.paused) {
      void video.play().catch((error) => {
        if (!isAbort(error)) void this.reportPlaybackFailure(video, "Video playback is unavailable on this device.");
      });
    } else {
      video.pause();
    }
    return true;
  }

  /** Errors of a video that was already replaced, or whose load was cancelled by skipping on, are not failures. */
  playbackFailed(video: HTMLVideoElement): void {
    if (video !== this.video() || video.error?.code === MEDIA_ERR_ABORTED) return;
    void this.reportPlaybackFailure(video);
  }

  /** Starts each newly loaded video when autoplay is enabled. */
  rendered(playbackSettingsChanged: boolean): void {
    const urlChanged = this.sourceUrl !== this.renderedUrl;
    if (!this.sourceUrl || (!urlChanged && !playbackSettingsChanged)) return;
    this.renderedUrl = this.sourceUrl;
    const video = this.video();
    if (!video) return;
    if (!this.view.autoplay) {
      video.pause();
      return;
    }
    if (this.view.presenting && playbackSettingsChanged) {
      video.currentTime = 0;
      video.muted = false;
    }
    void this.autoplay(video);
  }

  private async loadSource(path: string): Promise<void> {
    const current = () => this.view.path === path && this.view.isConnected;
    try {
      const url = await this.sources.sourceFor(path);
      if (!current()) return;
      this.sourceUrl = url;
      this.view.requestUpdate();
    } catch (error) {
      if (!current()) return;
      console.warn("Video source load failed", error);
      this.fail(String(error));
      if (this.view.presenting) this.events.presentation("video-error");
    }
  }

  private async reportPlaybackFailure(
    video: HTMLVideoElement,
    fallback = "This device cannot play the video's codec.",
  ): Promise<void> {
    const path = this.view.path;
    if (!path) return;
    let message = fallback;
    try {
      if (!(await this.sources.isAvailable(path))) message = "PHOTO_UNAVAILABLE: video can't be found";
    } catch (error) {
      console.warn("Video availability check failed", error);
    }
    if (this.view.path !== path || !this.view.isConnected || video !== this.video()) return;
    this.fail(message);
    if (this.view.presenting) this.events.presentation("video-error");
  }

  /** A preload still running for this video gives its first frame and size sooner than the view's own load. */
  private async adoptPreloadedFrame(path: string): Promise<void> {
    const pending = this.frames.pending(path);
    if (!pending) return;
    try {
      const frame = await pending;
      if (this.view.path !== path || this.loadedSize) return;
      this.cachedFrame = frame;
      this.view.requestUpdate();
    } catch {
      // The view's own load still shows the video.
    }
  }

  /** Webviews may refuse to autoplay with sound, so a refused start is retried muted. */
  private async autoplay(video: HTMLVideoElement): Promise<void> {
    const url = this.sourceUrl;
    const stillWanted = () => url !== null && this.sourceUrl === url && video === this.video();
    try {
      await video.play();
    } catch (error) {
      if (isAbort(error) || !stillWanted()) return;
      video.muted = true;
      try {
        await video.play();
      } catch (retryError) {
        if (isAbort(retryError) || !stillWanted()) return;
        await this.reportPlaybackFailure(video, "Video autoplay is unavailable on this device.");
      }
    }
  }

  private fail(message: string): void {
    this.errorMessage = message;
    this.view.requestUpdate();
  }
}
