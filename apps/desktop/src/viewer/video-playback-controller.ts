import type { VideoSources } from "@warble/media";
import type { VideoPosterController } from "./video-poster-controller";
import type { VideoViewEvents } from "./video-view-events";
import type { VideoViewHost } from "./video-view-host";

type VideoLookup = () => HTMLVideoElement | null;

export class VideoPlaybackController {
  private sourceUrl: string | null = null;
  private errorMessage: string | null = null;
  private readyToPlay = false;
  private renderedUrl: string | null | undefined;

  constructor(
    private readonly view: VideoViewHost,
    private readonly video: VideoLookup,
    private readonly sources: Pick<VideoSources, "sourceFor">,
    private readonly poster: VideoPosterController,
    private readonly events: VideoViewEvents,
  ) {}

  get url(): string | null {
    return this.sourceUrl;
  }

  get error(): string | null {
    return this.errorMessage;
  }

  pathChanged(): void {
    this.poster.reset();
    this.sourceUrl = null;
    this.errorMessage = null;
    this.readyToPlay = false;
    this.renderedUrl = null;
    this.view.requestUpdate();
    const path = this.view.path;
    if (path) void this.loadSource(path);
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

  /** Starts each newly loaded video as soon as its first-frame poster is available. */
  rendered(presentingChanged: boolean): void {
    const urlChanged = this.sourceUrl !== this.renderedUrl;
    if (!this.readyToPlay || (!urlChanged && !presentingChanged)) return;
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
      await this.poster.load(path, url);
      if (!current()) return;
      this.readyToPlay = true;
      this.view.requestUpdate();
    } catch (error) {
      if (!current()) return;
      this.fail(String(error));
      if (this.view.presenting) this.events.presentation("video-error");
    }
  }

  /** Webviews may refuse to autoplay with sound, so a refused start is retried muted. */
  private async autoplay(video: HTMLVideoElement): Promise<void> {
    const stillWanted = () => this.readyToPlay && video === this.video();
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
