import { describe, expect, it } from "vitest";
import { GROUP_GAP, HEADING_HEIGHT, VirtualGridLayout } from "../src/views/grid/virtual-grid-layout";

const CELL = 100;

function layout(...groups: { photoCount: number; expanded?: boolean }[]) {
  return new VirtualGridLayout(
    groups.map((group) => ({ photoCount: group.photoCount, expanded: group.expanded ?? true })),
    4,
    CELL,
  );
}

describe("VirtualGridLayout", () => {
  it("stacks a heading and rows of photos per month and leaves collapsed months at their heading", () => {
    const grid = layout({ photoCount: 9 }, { photoCount: 5, expanded: false }, { photoCount: 4 });

    expect(grid.rows.map((row) => [row.kind, row.group, row.top])).toEqual([
      ["heading", 0, 0],
      ["photos", 0, HEADING_HEIGHT],
      ["photos", 0, HEADING_HEIGHT + CELL],
      ["photos", 0, HEADING_HEIGHT + 2 * CELL],
      ["heading", 1, HEADING_HEIGHT + 3 * CELL + GROUP_GAP],
      ["heading", 2, 2 * HEADING_HEIGHT + 3 * CELL + 2 * GROUP_GAP],
      ["photos", 2, 3 * HEADING_HEIGHT + 3 * CELL + 2 * GROUP_GAP],
    ]);
    expect(grid.totalHeight).toBe(3 * HEADING_HEIGHT + 4 * CELL + 3 * GROUP_GAP);
  });

  it("finds the rows in a span without walking every row", () => {
    const grid = layout({ photoCount: 4000 });

    expect(grid.rowRange(0, 10)).toEqual({ first: 0, last: 0 });
    expect(grid.rowRange(0, HEADING_HEIGHT + 1)).toEqual({ first: 0, last: 1 });
    const top = HEADING_HEIGHT + 500 * CELL + 30;
    const { first, last } = grid.rowRange(top, top + 250);
    expect(grid.rows[first].top).toBe(HEADING_HEIGHT + 500 * CELL);
    expect(last - first).toBe(2);
    expect(layout().rowRange(0, 100).last).toBeLessThan(0);
  });

  it("names the month at a scroll offset and the position of a photo", () => {
    const grid = layout({ photoCount: 8 }, { photoCount: 8 });
    const second = grid.groupTop(1);

    expect(grid.monthAt(0).index).toBe(0);
    expect(grid.monthAt(second - 5).index).toBe(0);
    expect(grid.monthAt(second)).toEqual({ index: 1, progress: 0 });
    expect(grid.photoPosition(1, 5)).toEqual({ top: second + HEADING_HEIGHT + CELL, height: CELL });
    expect(grid.photoPosition(1, 8)).toBeNull();
    expect(layout({ photoCount: 3, expanded: false }).photoPosition(0, 0)).toBeNull();
  });

  it("names the photo at the top of the view with how far its row has scrolled", () => {
    const grid = layout({ photoCount: 8 });

    expect(grid.photoAt(HEADING_HEIGHT + CELL + 30)).toEqual({ group: 0, index: 4, offset: 30 });
    expect(grid.photoAt(5)).toEqual({ group: 0, index: 0, offset: 5 - HEADING_HEIGHT });
    expect(layout({ photoCount: 3, expanded: false }).photoAt(0)).toBeNull();
  });
});
