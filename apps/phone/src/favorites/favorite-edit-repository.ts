import type { EditRepository, PersistedPhotoEdit } from "@warble/editing";
import type { FavoritePhoto } from "./favorite-photo";

/**
 * Read-only edits for the editing stores, keyed by favorite id. The phone
 * never edits, so saves are ignored.
 */
export class FavoriteEditRepository implements EditRepository {
  private photos: readonly FavoritePhoto[] = [];

  setPhotos(photos: readonly FavoritePhoto[]): void {
    this.photos = photos;
  }

  async getPhotoEdits(): Promise<PersistedPhotoEdit[]> {
    return this.photos.flatMap((photo) => (photo.edits ? [toPersistedEdit(photo.id, photo.edits)] : []));
  }

  async getPhotoEffects(): Promise<string | null> {
    const effects = this.photos.filter((photo) => photo.effects).map((photo) => [photo.id, photo.effects]);
    return JSON.stringify(Object.fromEntries(effects));
  }

  async getPostProcessPresets(): Promise<string | null> {
    return null;
  }

  async setPhotoEdit(): Promise<void> {}
  async clearPhotoEdit(): Promise<void> {}
  async setPhotoEffects(): Promise<void> {}
  async setPostProcessPresets(): Promise<void> {}
}

function toPersistedEdit(path: string, edits: Record<string, unknown>): PersistedPhotoEdit {
  const value = <T>(key: string) => (edits[key] ?? null) as T;
  return {
    path,
    crop: value("crop"),
    tone: value("tone"),
    curve: value("curve"),
    color: value("color"),
    styleMode: edits.styleMode === "custom" ? "custom" : "global",
    style: value("style"),
    frameMode: edits.frameMode === "custom" ? "custom" : "global",
    frame: value("frame"),
  };
}
