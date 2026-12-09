import { invoke, isTauri } from "@tauri-apps/api/core";
import type {
  HttpRequest, HttpResponse, MediaAlbum, MediaItem, MediaLibrary, MediaUploadRequest, SyncHttp,
} from "@warble/sync";

const PLUGIN = "plugin:media-library";

export interface MediaAccess {
  granted: boolean;
  limited: boolean;
}

/** Photo library backed by Android MediaStore / iOS PhotoKit. */
export class NativeMediaLibrary implements MediaLibrary {
  async albums(): Promise<MediaAlbum[]> {
    const { albums } = await invoke<{ albums: MediaAlbum[] }>(`${PLUGIN}|list_albums`);
    return albums;
  }

  async list(albumIds: string[]): Promise<MediaItem[]> {
    const { items } = await invoke<{ items: MediaItem[] }>(`${PLUGIN}|list_media`, { albumIds });
    return items;
  }

  async fingerprint(ids: string[]): Promise<Record<string, string>> {
    const { fingerprints } = await invoke<{ fingerprints: Record<string, string> }>(`${PLUGIN}|fingerprint`, { ids });
    return fingerprints;
  }
}

/**
 * Native HTTP keeps sync independent of webview rules (secure contexts,
 * CORS, mixed content) and streams media without loading it into JS.
 */
export class NativeSyncHttp implements SyncHttp {
  request(request: HttpRequest): Promise<HttpResponse> {
    return invoke<HttpResponse>(`${PLUGIN}|request`, { ...request });
  }

  upload(request: MediaUploadRequest): Promise<HttpResponse> {
    return invoke<HttpResponse>(`${PLUGIN}|upload`, { ...request });
  }
}

/** `full` asks again even when access is limited, so the user can allow all photos. */
export async function requestMediaAccess(full = false): Promise<MediaAccess> {
  return invoke<MediaAccess>(`${PLUGIN}|request_access`, { full });
}

export async function deviceName(): Promise<string> {
  try {
    const { name } = await invoke<{ name: string }>(`${PLUGIN}|device_name`);
    return name.trim() || "Phone";
  } catch {
    return "Phone";
  }
}

/** What the Android background worker needs to sync while the app is closed. */
export interface BackgroundSyncConfig {
  endpoints: string[];
  activeEndpoint: string;
  token: string;
  albums: string[];
  /** Favorites to mirror from the computer: at least this many stars (0 = ignore stars) or one of the labels. */
  minRating: number;
  labels: string[];
}

/**
 * Hands the pairing and folder choice to the native background worker
 * (Android); `null` turns background sync off. A no-op where unsupported.
 */
export async function configureBackgroundSync(config: BackgroundSyncConfig | null): Promise<void> {
  try {
    await invoke(`${PLUGIN}|configure_background`, { config });
  } catch (error) {
    console.warn("Background sync is unavailable", error);
  }
}

export function isNativeApp(): boolean {
  return isTauri();
}
