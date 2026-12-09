import type { EditRepository, PersistedPhotoEdit } from "@warble/editing";
import type { FavoritePhoto } from "./favorite-photo";

const EDITS_KEY = "warble-lark-local-edits-v1";
const PRESETS_KEY = "warble-lark-presets-v1";

/** `base` is the computer's edits version the change was made on; a newer one on the computer wins. */
interface LocalEdit { base: string; edit: PersistedPhotoEdit | null }
interface LocalEffects { base: string; effects: Record<string, unknown> | null }
interface LocalChanges { edits: Record<string, LocalEdit>; effects: Record<string, LocalEffects> }

/**
 * Edits for the editing stores, keyed by favorite id. They start as the
 * computer's sidecar edits; what is changed on the phone is kept here and
 * never written back, until the computer's edits of that photo change.
 */
export class FavoriteEditRepository implements EditRepository {
  private photos: readonly FavoritePhoto[] = [];
  private local: LocalChanges;

  constructor(private readonly storage: Pick<Storage, "getItem" | "setItem"> | null = null) {
    this.local = this.load();
  }

  setPhotos(photos: readonly FavoritePhoto[]): void {
    this.photos = photos;
    const versions = new Map(photos.map((photo) => [photo.id, photo.editsVersion]));
    let changed = false;
    for (const table of [this.local.edits, this.local.effects] as Array<Record<string, { base: string }>>) {
      for (const [id, entry] of Object.entries(table)) {
        if (versions.get(id) === entry.base) continue;
        delete table[id];
        changed = true;
      }
    }
    if (changed) this.save();
  }

  async getPhotoEdits(): Promise<PersistedPhotoEdit[]> {
    return this.photos.flatMap((photo) => {
      const local = this.local.edits[photo.id];
      if (local) return local.edit ? [local.edit] : [];
      return photo.edits ? [toPersistedEdit(photo.id, photo.edits)] : [];
    });
  }

  async setPhotoEdit(edit: PersistedPhotoEdit): Promise<void> {
    const base = this.versionOf(edit.path);
    if (base === null) return;
    this.local.edits[edit.path] = { base, edit };
    this.save();
  }

  async clearPhotoEdit(path: string): Promise<void> {
    const base = this.versionOf(path);
    if (base === null) return;
    this.local.edits[path] = { base, edit: null };
    this.save();
  }

  async getPhotoEffects(): Promise<string | null> {
    const entries = this.photos.flatMap((photo): Array<[string, Record<string, unknown>]> => {
      const local = this.local.effects[photo.id];
      const effects = local ? local.effects : photo.effects;
      return effects ? [[photo.id, effects]] : [];
    });
    return JSON.stringify(Object.fromEntries(entries));
  }

  async setPhotoEffects(effectsJson: string): Promise<void> {
    let document: Record<string, Record<string, unknown> | null>;
    try {
      document = JSON.parse(effectsJson) ?? {};
    } catch {
      return;
    }
    for (const photo of this.photos) {
      const effects = document[photo.id] ?? null;
      if (JSON.stringify(effects) === JSON.stringify(photo.effects ?? null)) delete this.local.effects[photo.id];
      else this.local.effects[photo.id] = { base: photo.editsVersion, effects };
    }
    this.save();
  }

  async getPostProcessPresets(): Promise<string | null> {
    return this.storage?.getItem(PRESETS_KEY) ?? null;
  }

  async setPostProcessPresets(presetsJson: string): Promise<void> {
    try {
      this.storage?.setItem(PRESETS_KEY, presetsJson);
    } catch (error) {
      console.warn("Could not save presets", error);
    }
  }

  private versionOf(id: string): string | null {
    return this.photos.find((photo) => photo.id === id)?.editsVersion ?? null;
  }

  private load(): LocalChanges {
    try {
      const stored = JSON.parse(this.storage?.getItem(EDITS_KEY) ?? "{}") ?? {};
      return { edits: stored.edits ?? {}, effects: stored.effects ?? {} };
    } catch {
      return { edits: {}, effects: {} };
    }
  }

  private save(): void {
    try {
      this.storage?.setItem(EDITS_KEY, JSON.stringify(this.local));
    } catch (error) {
      console.warn("Could not save edits", error);
    }
  }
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
