import { SyncHttpError, SyncNetworkError, errorMessage } from "./errors";
import { relativePathFor, type MediaItem } from "./media";
import {
  SYNC_HEADERS, SYNC_PATHS,
  type HttpResponse, type ManifestItem, type ManifestResponse, type PairRequest, type PairResponse,
  type StatusResponse, type SyncHttp,
} from "./protocol";

const REQUEST_TIMEOUT_MS = 8_000;
const HEALTH_TIMEOUT_MS = 2_500;
const UPLOAD_BASE_TIMEOUT_MS = 30_000;
/** Allow at least ~256 KB/s before an upload is considered stalled. */
const UPLOAD_MIN_BYTES_PER_MS = 256;

/** Typed client for the desktop sync server. */
export class SyncApi {
  constructor(private readonly http: SyncHttp) {}

  async health(endpoint: string): Promise<boolean> {
    try {
      const response = await this.http.request({
        url: `${endpoint}${SYNC_PATHS.health}`, method: "GET", headers: {}, timeoutMs: HEALTH_TIMEOUT_MS,
      });
      return response.status === 200 && response.body.trim() === "Warble";
    } catch {
      return false;
    }
  }

  pair(endpoint: string, request: PairRequest): Promise<PairResponse> {
    return this.json(endpoint, SYNC_PATHS.pair, "POST", null, request);
  }

  status(endpoint: string, token: string): Promise<StatusResponse> {
    return this.json(endpoint, SYNC_PATHS.status, "GET", token);
  }

  manifest(endpoint: string, token: string, items: ManifestItem[]): Promise<ManifestResponse> {
    return this.json(endpoint, SYNC_PATHS.manifest, "POST", token, items);
  }

  async upload(endpoint: string, token: string, item: MediaItem, sourceId: string): Promise<void> {
    const response = await this.send(() => this.http.upload({
      url: `${endpoint}${SYNC_PATHS.media}`,
      mediaId: item.id,
      timeoutMs: UPLOAD_BASE_TIMEOUT_MS + Math.ceil(item.size / UPLOAD_MIN_BYTES_PER_MS),
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": item.mimeType || "application/octet-stream",
        [SYNC_HEADERS.sourceId]: sourceId,
        [SYNC_HEADERS.relativePath]: encodeURIComponent(relativePathFor(item)),
        [SYNC_HEADERS.size]: String(item.size),
      },
    }));
    ensureOk(response);
  }

  private async json<T>(
    endpoint: string, path: string, method: "GET" | "POST", token: string | null, body?: unknown,
  ): Promise<T> {
    const headers: Record<string, string> = {};
    if (token) headers.authorization = `Bearer ${token}`;
    if (body !== undefined) headers["content-type"] = "application/json";
    const response = await this.send(() => this.http.request({
      url: `${endpoint}${path}`, method, headers, timeoutMs: REQUEST_TIMEOUT_MS,
      body: body === undefined ? undefined : JSON.stringify(body),
    }));
    ensureOk(response);
    try {
      return JSON.parse(response.body) as T;
    } catch {
      throw new SyncHttpError(response.status, "The computer sent an unexpected response");
    }
  }

  private async send(run: () => Promise<HttpResponse>): Promise<HttpResponse> {
    try {
      return await run();
    } catch (error) {
      throw new SyncNetworkError(`Cannot reach the computer: ${errorMessage(error)}`, error);
    }
  }
}

function ensureOk(response: HttpResponse): void {
  if (response.status < 200 || response.status >= 300) {
    throw new SyncHttpError(response.status, response.body.trim());
  }
}
