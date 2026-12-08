import type { FavoriteEntry } from "@warble/sync";

/** A favorite stored on the phone: the HD JPEG plus the edits from its Warble sidecar. */
export interface FavoritePhoto extends FavoriteEntry {
  /** Absolute path of the HD JPEG in app-private storage. */
  file: string;
  edits: Record<string, unknown> | null;
  effects: Record<string, unknown> | null;
}

/** Changes whenever the image or its edits change, so derived thumbnails can be reused until then. */
export function renderKey(photo: FavoritePhoto): string {
  return `${photo.version}|${photo.editsVersion}`;
}

/** Newest first; photos without a capture time go last. */
export function sortFavorites(photos: FavoritePhoto[]): FavoritePhoto[] {
  return [...photos].sort((left, right) => {
    if (left.takenAt !== right.takenAt) {
      if (!left.takenAt) return 1;
      if (!right.takenAt) return -1;
      return right.takenAt.localeCompare(left.takenAt);
    }
    return left.name.localeCompare(right.name);
  });
}
