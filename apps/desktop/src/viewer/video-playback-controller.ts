import type { VideoFrame, VideoFrames, VideoSources } from "@warble/media";
import type { VideoViewEvents } from "./video-view-events";
import type { VideoViewHost } from "./video-view-host";

type VideoLookup = () => HTMLVideoElement | null;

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
    private readonly sources: Pick<VideoSources, "sourceFor">,
    private readonly frames: Pick<VideoFrames, "peek">,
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
    }
  }

  firstFrameLoaded(video: HTMLVideoElement): void {
    if (!video.videoWidth || !video.videoHeight) return;
    this.loadedSize = { width: video.videoWidth, height: video.videoHeight };
    this.view.requestUpdate();
  }

  toggle(): boolean {
    const video = this.video();
    if (!video) return false;
    if (video.paused) {
      void video.play().catch(() => this.fail("Video playback is unavailable on this device."));
    } else {
      video.pause();
    }
    return true;
  }

  playbackFailed(): void {
    this.fail("This device cannot play the video's codec.");
    if (this.view.presenting) this.events.presentation("video-error");
  }

  /** Starts each newly loaded video right away. */
  rendered(presentingChanged: boolean): void {
    const urlChanged = this.sourceUrl !== this.renderedUrl;
    if (!this.sourceUrl || (!urlChanged && !presentingChanged)) return;
    this.renderedUrl = this.sourceUrl;
    const video = this.video();
    if (!video) return;
    if (this.view.presenting && presentingChanged) {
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
      this.fail(String(error));
      if (this.view.presenting) this.events.presentation("video-error");
    }
  }

  /** Webviews may refuse to autoplay with sound, so a refused start is retried muted. */
  private async autoplay(video: HTMLVideoElement): Promise<void> {
    const stillWanted = () => this.sourceUrl !== null && video === this.video();
    try {
      await video.play();
    } catch {
      if (!stillWanted()) return;
      video.muted = true;
      try {
        await video.play();
      } catch {
        if (!stillWanted()) return;
        this.fail("Video autoplay is unavailable on this device.");
        if (this.view.presenting) this.events.presentation("video-error");
      }
    }
  }

  private fail(message: string): void {
    this.errorMessage = message;
    this.view.requestUpdate();
  }
}
