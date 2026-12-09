import { RatingStore } from "@warble/library";

const ratings = new RatingStore({ getPhotoRatings: async () => [], setPhotoRating: async () => 1 });
const hue = (path: string) => [...path].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
(window as unknown as { requests: number }).requests = 0;

export const app = {
  library: { ratings, tags: undefined, analysis: undefined },
  platform: { storage: window.localStorage },
  media: {
    thumbnails: {
      cached: () => null,
      acquireImage: (bytes: ArrayBuffer) => {
        const path = new TextDecoder().decode(bytes);
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 32;
        const ctx = canvas.getContext("2d")!;
        ctx.fillStyle = `hsl(${hue(path)},60%,50%)`;
        ctx.fillRect(0, 0, 32, 32);
        return { url: canvas.toDataURL('image/png'), release() {} };
      },
      request: (path: string) => {
        (window as unknown as { requests: number }).requests++;
        let cancelled = false;
        return {
          promise: new Promise<ArrayBuffer>((resolve, reject) => location.search.includes('nothumbs') ? undefined :
            setTimeout(() => (cancelled ? reject(new Error("cancelled")) : resolve(new TextEncoder().encode(path).buffer as ArrayBuffer)), 30),
          ),
          setPriority() {},
          cancel() { cancelled = true; },
        };
      },
    },
    videos: { sourceFor: async () => "" },
  },
};
