/**
 * Wire protocol shared with the desktop server in
 * `apps/desktop/src-tauri/src/sync/server.rs`. Keep both sides in step.
 */
export const SYNC_PORT = 49152;

export const SYNC_PATHS = {
  health: "/warble/health",
  pair: "/warble/pair",
  status: "/warble/status",
  manifest: "/warble/manifest",
  media: "/warble/media",
} as const;

export const SYNC_HEADERS = {
  sourceId: "x-warble-source-id",
  relativePath: "x-warble-relative-path",
  size: "x-warble-size",
} as const;

export type RemoteState = "pending" | "connected";

export interface PairRequest {
  pairingId: string;
  secret: string;
  deviceId: string;
  name: string;
}

export interface PairResponse {
  token: string;
  state: RemoteState;
}

export interface StatusResponse {
  state: RemoteState;
  destination: string | null;
}

/** The computer checks its destination folder for `relativePath` with the same `size`. */
export interface ManifestItem {
  sourceId: string;
  relativePath: string;
  size: number;
}

export interface ManifestResponse {
  state: RemoteState;
  missing: string[];
}

export interface HttpRequest {
  url: string;
  method: "GET" | "POST";
  headers: Record<string, string>;
  body?: string;
  timeoutMs: number;
}

export interface MediaUploadRequest {
  url: string;
  headers: Record<string, string>;
  mediaId: string;
  timeoutMs: number;
}

export interface HttpResponse {
  status: number;
  body: string;
}

/**
 * Transport port. Implementations must reject only when the request could
 * not complete (network down, timeout); HTTP error statuses resolve normally.
 */
export interface SyncHttp {
  request(request: HttpRequest): Promise<HttpResponse>;
  upload(request: MediaUploadRequest): Promise<HttpResponse>;
}
