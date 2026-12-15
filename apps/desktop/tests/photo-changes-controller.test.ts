import { describe, expect, it } from "vitest";
import { PhotoChangesController } from "../src/shell/photo-changes-controller";
import { ShellState } from "../src/shell/shell-state";
import type { Photo } from "@warble/library";

function photo(path: string): Photo {
  return { path, filename: path, files: [{ path, extension: "jpg", variant: "" }] };
}

describe("PhotoChangesController", () => {
  it("removes a deleted photo before the catalog refresh finishes", async () => {
    const state = new ShellState({ requestUpdate() {} });
    const first = photo("root/first.jpg");
    const second = photo("root/second.jpg");
    state.change({
      mode: "allPhotos",
      selectedPhoto: first,
      photos: [first, second],
      sourcePhotos: [first, second],
      libraryPhotos: [first, second],
      gridSelectionPaths: [first.path],
      fullViewIndex: 0,
    });
    let release!: () => void;
    const refresh = new Promise<void>((resolve) => { release = resolve; });
    const invalidated: string[] = [];
    const controller = new PhotoChangesController(
      state,
      {
        refreshPhotoParent: () => refresh,
        getPhotosInFolder: async () => [],
      },
      { invalidate: (paths) => invalidated.push(...paths) },
      { setPhotos() {}, showLibraryPhotos() {} },
      { refresh: async () => {} },
      { refreshPhotos: async () => {} },
      { refresh: async () => {} },
      { detailPanel: () => null },
    );

    await controller.catalogChanged({
      kind: "photo-delete",
      photoPath: first.path,
      memberPaths: [first.path],
      previousIndex: 0,
    });

    expect(state.photos.map((item) => item.path)).toEqual([second.path]);
    expect(state.sourcePhotos.map((item) => item.path)).toEqual([second.path]);
    expect(state.libraryPhotos.map((item) => item.path)).toEqual([second.path]);
    expect(state.gridSelectionPaths).toEqual([]);
    expect(state.selectedPhoto?.path).toBe(second.path);
    expect(state.fullViewIndex).toBe(0);
    expect(invalidated).toEqual([first.path]);

    release();
    await Promise.resolve();
  });
});
