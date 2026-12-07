import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import type { FavoritePhoto } from "../favorites/favorite-photo";

const PLUGIN = "plugin:media-library";

export interface FavoritesSyncResult {
  changed: boolean;
  /** The computer no longer accepts this phone; the sync engine re-pairs on its own. */
  unauthorized?: boolean;
}

/** Favorites mirrored from the computer into app-private storage by the native plugin. */
export interface FavoritesNative {
  sync(endpoint: string, token: string): Promise<FavoritesSyncResult>;
  list(): Promise<FavoritePhoto[]>;
  fileUrl(file: string): string;
}

export const nativeFavorites: FavoritesNative = {
  sync(endpoint, token) {
    return invoke<FavoritesSyncResult>(`${PLUGIN}|sync_favorites`, { endpoint, token });
  },
  async list() {
    const { items } = await invoke<{ items: FavoritePhoto[] }>(`${PLUGIN}|list_favorites`);
    return items;
  },
  fileUrl(file) {
    return convertFileSrc(file);
  },
};
