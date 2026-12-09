import type { RecipeBuilder } from "@warble/editing";
import type { FavoritePhoto } from "./favorite-photo";

/** Short fingerprint of a text, to tell when a stored thumbnail is stale. */
export function fingerprint(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193) >>> 0;
  }
  return hash.toString(16);
}

/**
 * Changes whenever the image or anything that decides how it is drawn changes:
 * its own edits, the global style, toggles, presets applied to it. Derived
 * thumbnails can be reused until then.
 */
export function renderKey(photo: FavoritePhoto, signature: string): string {
  return `${photo.version}|${signature}`;
}

/** Remembers each photo's edit signature until an edit that concerns it. */
export class EditSignatures {
  private readonly cache = new Map<string, string>();

  constructor(private readonly recipes: RecipeBuilder) {}

  of(photo: FavoritePhoto): string {
    let signature = this.cache.get(photo.id);
    if (signature === undefined) {
      signature = fingerprint(JSON.stringify([this.recipes.build(photo.id), this.recipes.crop(photo.id)]));
      this.cache.set(photo.id, signature);
    }
    return signature;
  }

  /** `null` when every photo may have changed. */
  invalidate(id: string | null): void {
    if (id === null) this.cache.clear();
    else this.cache.delete(id);
  }
}
