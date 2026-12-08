export interface VideoFrameInfo {
  width: number;
  height: number;
  /** Object URL of a JPEG of the first frame; null when the webview refuses to read frames. */
  posterUrl: string | null;
}

export type VideoFrameProbe = (sourceUrl: string) => Promise<VideoFrameInfo>;

const POSTER_MAX_EDGE = 1920;
const POSTER_JPEG_QUALITY = 0.85;
const PROBE_TIMEOUT_MS = 8000;

/** Draws the frame a loaded video currently shows into a decoded poster image. */
export async function captureVideoFrame(video: HTMLVideoElement): Promise<VideoFrameInfo> {
  const width = video.videoWidth;
  const height = video.videoHeight;
  let posterUrl: string | null = null;
  try {
    const scale = Math.min(1, POSTER_MAX_EDGE / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext("2d");
    if (context) {
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", POSTER_JPEG_QUALITY),
      );
      if (blob) posterUrl = URL.createObjectURL(blob);
    }
    // Decoding up front lets the poster paint in the same frame the video view appears.
    if (posterUrl) {
      const image = new Image();
      image.src = posterUrl;
      await image.decode();
    }
  } catch {
    // The webview may not allow reading the frame; the size alone still helps.
  }
  return { width, height, posterUrl };
}

/** Loads a video off-screen until its first frame is decoded and captures it. */
export async function probeVideoFrame(sourceUrl: string): Promise<VideoFrameInfo> {
  const video = document.createElement("video");
  video.crossOrigin = "anonymous";
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      video.addEventListener("loadeddata", () => resolve(), { once: true });
      video.addEventListener("error", () => reject(new Error("Video preview unavailable")), { once: true });
      timer = setTimeout(() => reject(new Error("Video preview timed out")), PROBE_TIMEOUT_MS);
      video.src = sourceUrl;
    });
    return await captureVideoFrame(video);
  } finally {
    clearTimeout(timer);
    video.removeAttribute("src");
    video.load();
  }
}
