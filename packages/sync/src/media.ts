/** Id of the synthetic album holding everything the camera captured. */
export const CAMERA_ROLL_ID = "camera-roll";

/** A folder or album on the phone that the user can choose to sync. */
export interface MediaAlbum {
  id: string;
  name: string;
  count: number;
  cameraRoll: boolean;
}

/** One photo or video known to the phone's media library. */
export interface MediaItem {
  /** Platform identifier (Android MediaStore id, iOS asset identifier). */
  id: string;
  name: string;
  /** Id of the selected album the item was listed from. */
  albumId: string;
  /** Album or folder name, used as the destination subfolder. */
  album: string;
  size: number;
  mimeType: string;
  modifiedAt: number;
}

/** Native media library port. */
export interface MediaLibrary {
  albums(): Promise<MediaAlbum[]>;
  /** Every photo and video in the given albums, without duplicates. */
  list(albumIds: string[]): Promise<MediaItem[]>;
  /**
   * Content fingerprints keyed by media id. A fingerprint hashes the size
   * plus leading (and on Android trailing) bytes, so it survives renames,
   * reinstalls and re-pairing while staying cheap for large videos.
   */
  fingerprint(ids: string[]): Promise<Record<string, string>>;
}

export function mediaKey(item: MediaItem): string {
  return `${item.id}:${item.size}:${item.modifiedAt}`;
}

export function relativePathFor(item: MediaItem): string {
  const clean = (value: string) => value.replace(/[\\/:*?"<>|]+/g, "_").replace(/^\.+/, "").trim();
  return `${clean(item.album) || "Camera Roll"}/${clean(item.name) || item.id}`;
}
