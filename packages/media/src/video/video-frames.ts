import { probeVideoFrame, type VideoFrameInfo, type VideoFrameProbe } from "./video-frame-probe";
import type { VideoSources } from "./video-sources";

export interface VideoFrame extends VideoFrameInfo {
  path: string;
  sourceUrl: string;
}

const DEFAULT_CAPACITY = 8;

/**
 * Remembers each video's size and first frame so a video view can appear
 * correctly sized and showing its first frame, and loads them ahead of time
 * for videos the user is likely to open next.
 */
export class VideoFrames {
  private readonly ready = new Map<string, VideoFrame>();
  private readonly loading = new Map<string, Promise<VideoFrame>>();
  private queue: string[] = [];
  private preloading = false;

  constructor(
    private readonly sources: Pick<VideoSources, "sourceFor">,
    private readonly probe: VideoFrameProbe = probeVideoFrame,
    private readonly capacity = DEFAULT_CAPACITY,
  ) {}

  peek(path: string): VideoFrame | null {
    const frame = this.ready.get(path);
    if (!frame) return null;
    this.ready.delete(path);
    this.ready.set(path, frame);
    return frame;
  }

  /** The frame of a video that is being preloaded right now, without starting a new load. */
  pending(path: string): Promise<VideoFrame> | null {
    return this.loading.get(path) ?? null;
  }

  load(path: string): Promise<VideoFrame> {
    const frame = this.peek(path);
    if (frame) return Promise.resolve(frame);
    let pending = this.loading.get(path);
    if (!pending) {
      pending = this.fetch(path).finally(() => this.loading.delete(path));
      this.loading.set(path, pending);
    }
    return pending;
  }

  /** Loads the given videos one after another, replacing any earlier preload request. */
  preload(paths: readonly string[]): void {
    this.queue = [...new Set(paths)].filter((path) => !this.ready.has(path));
    void this.preloadNext();
  }

  private async preloadNext(): Promise<void> {
    if (this.preloading) return;
    this.preloading = true;
    try {
      for (let path = this.queue.shift(); path !== undefined; path = this.queue.shift()) {
        await this.load(path).catch(() => undefined);
      }
    } finally {
      this.preloading = false;
    }
  }

  private async fetch(path: string): Promise<VideoFrame> {
    const sourceUrl = await this.sources.sourceFor(path);
    const frame: VideoFrame = { path, sourceUrl, ...(await this.probe(sourceUrl)) };
    this.store(frame);
    return frame;
  }

  private store(frame: VideoFrame): void {
    this.ready.set(frame.path, frame);
    for (const [path, oldest] of this.ready) {
      if (this.ready.size <= this.capacity) break;
      this.ready.delete(path);
      if (oldest.posterUrl) URL.revokeObjectURL(oldest.posterUrl);
    }
  }
}
