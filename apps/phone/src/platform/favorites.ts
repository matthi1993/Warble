import { Channel, convertFileSrc, invoke } from "@tauri-apps/api/core";
import type { FavoritePhoto } from "../favorites/favorite-photo";
import type { FavoritesFilter } from "../favorites/favorites-filter";

const PLUGIN = "plugin:media-library";

/** How many of the computer's favorites are current on the phone. */
export interface FavoritesProgress {
  synced: number;
  total: number;
}

export interface FavoritesSyncResult extends Partial<FavoritesProgress> {
  changed: boolean;
  /** The computer no longer accepts this phone; the sync engine re-pairs on its own. */
  unauthorized?: boolean;
}

export interface StoredFavorites {
  items: FavoritePhoto[];
  /** Bytes the stored photos take on the phone. */
  bytes: number;
}

/** Favorites mirrored from the computer into app-private storage by the native plugin. */
export interface FavoritesNative {
  sync(
    endpoint: string, token: string, filter: FavoritesFilter, onProgress?: (progress: FavoritesProgress) => void,
  ): Promise<FavoritesSyncResult>;
  list(): Promise<StoredFavorites>;
  fileUrl(file: string): string;
}

export const nativeFavorites: FavoritesNative = {
  sync(endpoint, token, filter, onProgress) {
    const channel = new Channel<FavoritesProgress>();
    if (onProgress) channel.onmessage = onProgress;
    return invoke<FavoritesSyncResult>(`${PLUGIN}|sync_favorites`, {
      endpoint, token, minRating: filter.minRating, labels: filter.labels, onProgress: channel,
    });
  },
  async list() {
    const { items, bytes } = await invoke<{ items: FavoritePhoto[]; bytes?: number }>(`${PLUGIN}|list_favorites`);
    return { items, bytes: bytes ?? 0 };
  },
  fileUrl(file) {
    return convertFileSrc(file);
  },
};
