import type { HttpRequest, HttpResponse, MediaUploadRequest, SyncHttp } from "../../src/protocol";
import { CAMERA_ROLL_ID, type MediaAlbum, type MediaItem, type MediaLibrary } from "../../src/media";
import type { SyncSnapshot, SyncStorage } from "../../src/sync-snapshot";

/** In-memory stand-in for the desktop sync server. */
export class FakeServer implements SyncHttp {
  reachable = new Set<string>();
  approved = false;
  tokens = new Set<string>();
  stored = new Map<string, number>();
  uploads: string[] = [];
  manifestCalls = 0;
  failNextUploads = 0;
  rejectMedia = new Set<string>();
  /** When set, uploads take this long, so overlapping uploads can be observed. */
  uploadLatencyMs = 0;
  inFlight = 0;
  maxInFlight = 0;
  /** Called on every upload, e.g. to observe ordering. */
  onUpload: (mediaId: string) => void = () => undefined;

  async request(request: HttpRequest): Promise<HttpResponse> {
    const url = new URL(request.url);
    if (!this.reachable.has(url.origin)) throw new TypeError("Failed to fetch");
    const token = request.headers.authorization?.replace("Bearer ", "");
    switch (url.pathname) {
      case "/warble/health": return ok("Warble");
      case "/warble/pair": {
        const next = `token-${this.tokens.size + 1}`;
        this.tokens.add(next);
        return ok(JSON.stringify({ token: next, state: this.state() }));
      }
      case "/warble/status":
        if (!token || !this.tokens.has(token)) return { status: 401, body: "Device is not paired" };
        return ok(JSON.stringify({ state: this.state(), destination: this.approved ? "/Photos" : null }));
      case "/warble/manifest": {
        if (!token || !this.tokens.has(token)) return { status: 401, body: "Device is not paired" };
        this.manifestCalls += 1;
        const items = JSON.parse(request.body ?? "[]") as Array<{ sourceId: string }>;
        const missing = items.map((item) => item.sourceId).filter((id) => !this.stored.has(id));
        return ok(JSON.stringify({ state: this.state(), missing: this.approved ? missing : [] }));
      }
      default: return { status: 404, body: "" };
    }
  }

  async upload(request: MediaUploadRequest): Promise<HttpResponse> {
    if (!this.reachable.has(new URL(request.url).origin)) throw new TypeError("Failed to fetch");
    if (this.failNextUploads > 0) {
      this.failNextUploads -= 1;
      throw new TypeError("Connection reset");
    }
    this.onUpload(request.mediaId);
    this.inFlight += 1;
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    if (this.uploadLatencyMs > 0) await new Promise((resolve) => setTimeout(resolve, this.uploadLatencyMs));
    this.inFlight -= 1;
    if (this.rejectMedia.has(request.mediaId)) return { status: 0, body: "Media could not be read" };
    const sourceId = request.headers["x-warble-source-id"];
    this.stored.set(sourceId, Number(request.headers["x-warble-size"]));
    this.uploads.push(decodeURIComponent(request.headers["x-warble-relative-path"]));
    return ok(JSON.stringify({ ok: true }));
  }

  private state(): "pending" | "connected" {
    return this.approved ? "connected" : "pending";
  }
}

export class FakeMedia implements MediaLibrary {
  fingerprintCalls: string[][] = [];
  listCalls: string[][] = [];
  /** album id → media ids; everything is in the camera roll unless stated. */
  constructor(public items: MediaItem[], public membership: Record<string, string[]> = {}) {}

  async albums(): Promise<MediaAlbum[]> {
    return [CAMERA_ROLL_ID, ...Object.keys(this.membership)].map((id) => ({
      id, name: id, count: this.inAlbum(id).length, cameraRoll: id === CAMERA_ROLL_ID,
    }));
  }

  async list(albumIds: string[]): Promise<MediaItem[]> {
    this.listCalls.push(albumIds);
    return this.items.flatMap((item) => {
      const albumId = albumIds.find((id) => this.inAlbum(id).includes(item));
      return albumId ? [{ ...item, albumId }] : [];
    });
  }

  private inAlbum(id: string): MediaItem[] {
    if (id !== CAMERA_ROLL_ID) return this.items.filter((item) => this.membership[id]?.includes(item.id));
    const elsewhere = new Set(Object.values(this.membership).flat());
    return this.items.filter((item) => !elsewhere.has(item.id));
  }

  async fingerprint(ids: string[]): Promise<Record<string, string>> {
    this.fingerprintCalls.push(ids);
    return Object.fromEntries(ids.map((id) => [id, `hash-${id}`]));
  }
}

export class MemoryStorage implements SyncStorage {
  value: SyncSnapshot | null = null;
  load(): SyncSnapshot | null {
    return this.value ? structuredClone(this.value) : null;
  }
  save(snapshot: SyncSnapshot): void {
    this.value = structuredClone(snapshot);
  }
}

export function photo(id: string, modifiedAt = 1): MediaItem {
  return { id, name: `IMG_${id}.jpg`, albumId: CAMERA_ROLL_ID, album: "Camera", size: 100, mimeType: "image/jpeg", modifiedAt };
}

function ok(body: string): HttpResponse {
  return { status: 200, body };
}
