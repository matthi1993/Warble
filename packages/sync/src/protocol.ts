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
  /** Laptop → phone: the favorites list; `/{id}/hd` and `/{id}/edits` below it. */
  favorites: "/warble/favorites",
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

/** One favorite photo the computer offers to the phone. */
export interface FavoriteEntry {
  /** Stable hash of the library path; also the phone's file name. */
  id: string;
  name: string;
  /** Normalised capture time (sortable), or null when unknown. */
  takenAt: string | null;
  /** Capture day (`YYYY-MM-DD`) the library groups months by, or null when unknown. */
  dateTaken?: string | null;
  /** Changes when the source image changes, so the HD image must be fetched again. */
  version: string;
  /** Changes when the Warble sidecar changes, so the edits must be fetched again. */
  editsVersion: string;
}

export interface FavoritesResponse {
  state: RemoteState;
  items: FavoriteEntry[];
  /** The desktop post-process preset catalog, as persisted by the editing repository. */
  presets: string | null;
  /**
   * True when `items` is everything the computer has. While its library is still
   * loading or a drive is offline it is false, and phones must not delete anything.
   */
  complete?: boolean;
}

/** `GET /warble/favorites/{id}/edits`: the `edits` and `effects` fields of the Warble sidecar. */
export interface FavoriteEdits {
  edits: Record<string, unknown> | null;
  effects: Record<string, unknown> | null;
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
