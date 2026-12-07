import { describe, expect, it } from "vitest";
import { FavoriteEditRepository } from "../src/favorites/favorite-edit-repository";
import { sortFavorites, type FavoritePhoto } from "../src/favorites/favorite-photo";

function photo(id: string, takenAt: string | null, partial: Partial<FavoritePhoto> = {}): FavoritePhoto {
  return {
    id, name: `${id}.jpg`, takenAt, version: "1", editsVersion: "1", file: `/f/${id}.jpg`, edits: null, effects: null,
    ...partial,
  };
}

describe("favorites", () => {
  it("lists newest first and puts photos without a date last", () => {
    const sorted = sortFavorites([photo("a", null), photo("b", "2023-01-01T00:00:00"), photo("c", "2024-01-01T00:00:00")]);
    expect(sorted.map((entry) => entry.id)).toEqual(["c", "b", "a"]);
  });

  it("turns sidecar edits into read-only photo edits keyed by favorite id", async () => {
    const repository = new FavoriteEditRepository();
    const frame = { size: 12, color: "white", radius: 0 };
    repository.setPhotos([
      photo("a", null, { edits: { tone: { exposure: 1 }, frameMode: "custom", frame }, effects: { grain: { amount: 0.3 } } }),
      photo("b", null),
    ]);

    const edits = await repository.getPhotoEdits();
    expect(edits).toEqual([{
      path: "a", crop: null, tone: { exposure: 1 }, curve: null, color: null,
      styleMode: "global", style: null, frameMode: "custom", frame,
    }]);
    expect(JSON.parse((await repository.getPhotoEffects())!)).toEqual({ a: { grain: { amount: 0.3 } } });
  });
});
