/** Space taken by a month heading, including the gap below it. */
export const HEADING_HEIGHT = 44;
/** Empty space after the photos of a month. */
export const GROUP_GAP = 16;

export interface LayoutGroup {
  photoCount: number;
  expanded: boolean;
}

export type GridRow =
  | { kind: "heading"; group: number; top: number; height: number }
  | { kind: "photos"; group: number; start: number; end: number; top: number; height: number };

export interface PhotoPosition {
  top: number;
  height: number;
}

/**
 * Where every month heading and row of square thumbnails sits in the scrolled
 * content. All heights are known up front, so the grid can render just the rows
 * in view while the scroll area keeps the height of the complete list.
 */
export class VirtualGridLayout {
  readonly rows: GridRow[] = [];
  readonly totalHeight: number;
  private readonly groupTops: number[] = [];
  private readonly groupHeights: number[] = [];

  constructor(
    private readonly groups: readonly LayoutGroup[],
    readonly columns: number,
    readonly cellSize: number,
  ) {
    let top = 0;
    groups.forEach((group, index) => {
      const groupTop = top;
      this.rows.push({ kind: "heading", group: index, top, height: HEADING_HEIGHT });
      top += HEADING_HEIGHT;
      if (group.expanded) {
        for (let start = 0; start < group.photoCount; start += columns) {
          const end = Math.min(group.photoCount, start + columns);
          this.rows.push({ kind: "photos", group: index, start, end, top, height: cellSize });
          top += cellSize;
        }

      }
      top += GROUP_GAP;
      this.groupTops.push(groupTop);
      this.groupHeights.push(top - groupTop);
    });
    this.totalHeight = top;
  }

  get groupCount(): number {
    return this.groups.length;
  }

  groupTop(group: number): number {
    return this.groupTops[group] ?? 0;
  }

  /** The inclusive index range of rows that overlap the vertical span; `last < first` when none do. */
  rowRange(top: number, bottom: number): { first: number; last: number } {
    if (this.rows.length === 0) return { first: 0, last: -1 };
    const first = this.rowAt(top);
    let last = first;
    while (last + 1 < this.rows.length && this.rows[last + 1].top < bottom) last++;
    return { first, last };
  }

  /** The month at `scrollTop` and how far through it that is (0–1). */
  monthAt(scrollTop: number): { index: number; progress: number } {
    if (this.groupTops.length === 0) return { index: 0, progress: 0 };
    let low = 0;
    let high = this.groupTops.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (this.groupTops[middle] <= scrollTop + 1) low = middle;
      else high = middle - 1;
    }
    const height = this.groupHeights[low];
    const progress = height > 0 ? Math.min(1, Math.max(0, (scrollTop - this.groupTops[low]) / height)) : 0;
    return { index: low, progress };
  }

  /** The row of a photo, or `null` while its month is collapsed. */
  photoPosition(group: number, index: number): PhotoPosition | null {
    if (!this.groups[group]?.expanded || index < 0 || index >= this.groups[group].photoCount) return null;
    const row = Math.floor(index / this.columns);
    return { top: this.groupTops[group] + HEADING_HEIGHT + row * this.cellSize, height: this.cellSize };
  }

  /** The photo at the top of the view: the first one of a row, with how far that row has scrolled past. */
  photoAt(scrollTop: number): { group: number; index: number; offset: number } | null {
    for (let row = this.rowAt(scrollTop); row < this.rows.length; row++) {
      const item = this.rows[row];
      if (item.kind === "photos") return { group: item.group, index: item.start, offset: scrollTop - item.top };
    }
    return null;
  }

  private rowAt(top: number): number {
    let low = 0;
    let high = this.rows.length - 1;
    while (low < high) {
      const middle = (low + high) >> 1;
      const row = this.rows[middle];
      if (row.top + row.height <= top) low = middle + 1;
      else high = middle;
    }
    return low;
  }
}
