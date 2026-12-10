import type { PhotoMonthGroup } from "@warble/library";
import type { PhotoLocation } from "./grid-months-controller";
import { VirtualGridLayout, type GridRow } from "./virtual-grid-layout";

/** The narrowest a thumbnail may get; fewer columns are used when the grid is too narrow. */
const MIN_CELL = 100;
const MIN_OVERSCAN = 400;
const OVERSCAN_RATIO = 0.75;
/** Rows are rendered again once the view comes this close (as a share of the overscan) to the rendered edge. */
const REFILL_RATIO = 0.4;

export interface VirtualHost {
  requestUpdate(): void;
}

export interface VirtualInputs {
  groups: readonly PhotoMonthGroup[];
  expansionRevision: number;
  isExpanded(group: PhotoMonthGroup): boolean;
  /** The requested number of thumbnails per row. */
  columns: number;
  locate(path: string): PhotoLocation | null;
}

interface Anchor {
  path: string;
  offset: number;
}

/**
 * Renders only the rows near the viewport of a very long grid. The scroll area keeps
 * the height of the whole list, so scrolling, the scrollbar and jumps stay cheap no
 * matter how many photos there are.
 */
export class GridVirtualController {
  private scroller: HTMLElement | null = null;
  private content: HTMLElement | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private layout = new VirtualGridLayout([], 1, 0);
  private groups: readonly PhotoMonthGroup[] = [];
  private appliedKey: readonly unknown[] = [];
  private width = 0;
  private height = 0;
  private rendered = { first: 0, last: -1 };
  private frame = 0;
  private scrollOverride: number | null = null;

  /** The month positions for a scrubber that stands in for the scrollbar. */
  readonly locator = {
    monthAt: (scrollTop: number) => this.layout.monthAt(scrollTop),
    offsetOf: (index: number) => this.layout.groupTop(index),
  };

  constructor(private readonly host: VirtualHost) {}

  get columnCount(): number {
    return this.layout.rows.length > 0 ? this.layout.columns : 0;
  }

  get cellSize(): number {
    return this.columnCount > 0 ? this.layout.cellSize : 0;
  }

  attach(scroller: HTMLElement, content: HTMLElement): void {
    this.detach();
    this.scroller = scroller;
    this.content = content;
    this.measure();
    scroller.addEventListener("scroll", this.onScroll, { passive: true });
    this.resizeObserver = new ResizeObserver(() => {
      if (this.measure()) this.host.requestUpdate();
    });
    this.resizeObserver.observe(scroller);
    this.resizeObserver.observe(content);
    this.host.requestUpdate();
  }

  detach(): void {
    this.scroller?.removeEventListener("scroll", this.onScroll);
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.scroller = null;
    this.content = null;
    cancelAnimationFrame(this.frame);
    this.frame = 0;
  }

  /** The layout for the current photos and size; keeps the photo at the top of the view in place when it changes. */
  update(inputs: VirtualInputs): VirtualGridLayout {
    if (this.width <= 0) return this.layout;
    const columns = Math.max(1, Math.min(inputs.columns, Math.floor(this.width / MIN_CELL)));
    const key = [inputs.groups, inputs.expansionRevision, columns, this.width];
    if (key.every((value, index) => value === this.appliedKey[index])) return this.layout;
    const anchor = this.captureAnchor();
    this.appliedKey = key;
    this.groups = inputs.groups;
    this.layout = new VirtualGridLayout(
      inputs.groups.map((group) => ({ photoCount: group.photos.length, expanded: inputs.isExpanded(group) })),
      columns,
      this.width / columns,
    );
    this.restoreAnchor(anchor, inputs.locate);
    return this.layout;
  }

  /** The rows to render now: those in view plus a margin, so scrolling meets rendered rows. */
  visibleRows(): GridRow[] {
    const top = this.scrollOverride ?? this.scroller?.scrollTop ?? 0;
    const overscan = this.overscan();
    this.rendered = this.layout.rowRange(top - overscan, top + this.height + overscan);
    return this.layout.rows.slice(this.rendered.first, this.rendered.last + 1);
  }

  /** Applies a scroll position chosen while rendering, once the content has its new height. */
  rendering(): void {
    if (this.scrollOverride === null || !this.scroller) return;
    this.scroller.scrollTop = this.scrollOverride;
    this.scrollOverride = null;
  }

  /** Scrolls the least distance that brings the photo into view. */
  scrollToPhoto(location: PhotoLocation | null): void {
    const scroller = this.scroller;
    const position = location && this.layout.photoPosition(location.group, location.index);
    if (!scroller || !position) return;
    const top = scroller.scrollTop;
    let target = top;
    if (position.top < top) target = position.top;
    else if (position.top + position.height > top + this.height) target = position.top + position.height - this.height;
    if (target === top) return;
    scroller.scrollTop = target;
    this.host.requestUpdate();
  }

  private readonly onScroll = (): void => {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      if (this.needsRefill()) this.host.requestUpdate();
    });
  };

  private needsRefill(): boolean {
    const { rows } = this.layout;
    const { first, last } = this.rendered;
    if (rows.length === 0) return false;
    if (last < first) return true;
    const top = this.scroller?.scrollTop ?? 0;
    const margin = this.overscan() * REFILL_RATIO;
    const renderedBottom = rows[last].top + rows[last].height;
    return (first > 0 && top - rows[first].top < margin) ||
      (last < rows.length - 1 && renderedBottom - (top + this.height) < margin);
  }

  private overscan(): number {
    return Math.max(MIN_OVERSCAN, this.height * OVERSCAN_RATIO);
  }

  private measure(): boolean {
    const width = this.content?.clientWidth ?? 0;
    const height = this.scroller?.clientHeight ?? 0;
    const changed = width !== this.width || height !== this.height;
    this.width = width;
    this.height = height;
    return changed;
  }

  private captureAnchor(): Anchor | null {
    const top = this.scroller?.scrollTop ?? 0;
    if (top <= 0) return null;
    const photo = this.layout.photoAt(top);
    const path = photo && this.groups[photo.group]?.photos[photo.index]?.path;
    return photo && path ? { path, offset: photo.offset } : null;
  }

  private restoreAnchor(anchor: Anchor | null, locate: VirtualInputs["locate"]): void {
    if (!anchor || !this.scroller) return;
    const location = locate(anchor.path);
    const position = location && this.layout.photoPosition(location.group, location.index);
    // Without the photo it is another set of photos, which starts at the top.
    this.scrollOverride = position ? Math.max(0, position.top + anchor.offset) : 0;
  }
}
