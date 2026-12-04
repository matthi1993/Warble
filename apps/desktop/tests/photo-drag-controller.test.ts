import { describe, expect, it, vi } from "vitest";
import { PhotoDragController } from "@app/shell/photo-drag-controller";
import { createShellFixture } from "./support/shell-fakes";

describe("PhotoDragController", () => {
  it("keeps album drop targets usable while dragging", async () => {
    const { state } = createShellFixture();
    const target = { albumAt: vi.fn(() => "album-1"), highlightAlbum: vi.fn() };
    const addPhotos = vi.fn(async () => undefined);
    const drag = new PhotoDragController(
      state,
      { isNarrowScreen: false },
      {
        updateComplete: Promise.resolve(true),
        albumDropTarget: () => target,
        moveDragPreview: vi.fn(),
      },
      { addPhotos },
    );

    drag.start({ paths: ["/photo.jpg"], pointerId: 4, x: 10, y: 20 });
    expect(state.albumDropMode).toBe(true);
    await Promise.resolve();
    drag.end(4, 10, 20);

    expect(addPhotos).toHaveBeenCalledWith("album-1", ["/photo.jpg"]);
    expect(state.albumDropMode).toBe(false);
  });
});
