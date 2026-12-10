import type { EditRepository, PersistedPhotoEdit } from "@warble/editing";
import type { FavoritePhoto } from "./favorite-photo";

/**
 * Read-only desktop edits and presets for the phone viewer. The phone can
 * choose a global style, but it never writes photo edits or the preset catalog.
 */
export class FavoriteEditRepository implements EditRepository {
  private photos: readonly FavoritePhoto[] = [];
  private presets: string | null = null;

  setPhotos(photos: readonly FavoritePhoto[]): void {
    this.photos = photos;
  }

  setPresets(presets: string | null): void {
    this.presets = presets;
  }

  async getPhotoEdits(): Promise<PersistedPhotoEdit[]> {
    return this.photos.flatMap((photo) => {
      return photo.edits ? [toPersistedEdit(photo.id, photo.edits)] : [];
    });
  }

  async setPhotoEdit(_edit: PersistedPhotoEdit): Promise<void> {}

  async clearPhotoEdit(_path: string): Promise<void> {}

  async getPhotoEffects(): Promise<string | null> {
    const entries = this.photos.flatMap((photo): Array<[string, Record<string, unknown>]> => {
      return photo.effects ? [[photo.id, photo.effects]] : [];
    });
    return JSON.stringify(Object.fromEntries(entries));
  }

  async setPhotoEffects(_effectsJson: string): Promise<void> {}

  async getPostProcessPresets(): Promise<string | null> {
    return this.presets;
  }

  async setPostProcessPresets(_presetsJson: string): Promise<void> {}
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
