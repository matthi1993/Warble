import { Channel, convertFileSrc, invoke } from "@tauri-apps/api/core";
import type { FavoritePhoto } from "../favorites/favorite-photo";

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

/** Favorites mirrored from the computer into app-private storage by the native plugin. */
export interface FavoritesNative {
  sync(endpoint: string, token: string, onProgress?: (progress: FavoritesProgress) => void): Promise<FavoritesSyncResult>;
  list(): Promise<FavoritePhoto[]>;
  fileUrl(file: string): string;
}

export const nativeFavorites: FavoritesNative = {
  sync(endpoint, token, onProgress) {
    const channel = new Channel<FavoritesProgress>();
    if (onProgress) channel.onmessage = onProgress;
    return invoke<FavoritesSyncResult>(`${PLUGIN}|sync_favorites`, { endpoint, token, onProgress: channel });
  },
  async list() {
    const { items } = await invoke<{ items: FavoritePhoto[] }>(`${PLUGIN}|list_favorites`);
    return items;
  },
  fileUrl(file) {
    return convertFileSrc(file);
  },
};
