import { getMonthGroups, UNDATED_KEY, type Photo, type PhotoMonthGroup } from "@warble/library";

const PHOTO_PAGE_SIZE = 48;
const GROUP_PAGE_SIZE = 8;

export interface GridMonthsHost {
  requestUpdate(): void;
}

/** The filtered photos grouped by capture month, and how much of each group is rendered. */
export class GridMonthsController {
  private collapsedMonths = new Set<string>();
  private visibleCountByMonth = new Map<string, number>();
  private visibleGroupCount = GROUP_PAGE_SIZE;
  private groupedPhotos: Photo[] | null = null;
  private monthGroupCache: PhotoMonthGroup[] = [];

  constructor(
    private readonly host: GridMonthsHost,
    private readonly filteredPhotos: () => Photo[],
  ) {}

  get filtered(): Photo[] {
    return this.filteredPhotos();
  }

  get monthGroups(): PhotoMonthGroup[] {
    const photos = this.filteredPhotos();
    if (photos !== this.groupedPhotos) {
      this.groupedPhotos = photos;
      this.monthGroupCache = getMonthGroups(photos);
    }
    return this.monthGroupCache;
  }

  get visibleGroups(): PhotoMonthGroup[] {
    return this.monthGroups.slice(0, this.visibleGroupCount);
  }

  get hasMoreGroups(): boolean {
    return this.monthGroups.length > this.visibleGroupCount;
  }

  /** Every filtered photo in display order, including collapsed and not yet rendered ones. */
  get ordered(): Photo[] {
    return this.monthGroups.flatMap((group) => group.photos);
  }

  get expandedPhotos(): Photo[] {
    return this.monthGroups.flatMap((group) => (this.isExpanded(group) ? group.photos : []));
  }

  monthKey(group: PhotoMonthGroup): string {
    return group.month ?? UNDATED_KEY;
  }

  formatMonth(month: string | null): string {
    if (!month) return "Date unknown";
    const parsed = new Date(`${month}-01T12:00:00`);
    if (Number.isNaN(parsed.getTime())) return month;
    return new Intl.DateTimeFormat(undefined, {
      year: "numeric",
      month: "long",
    }).format(parsed);
  }

  isExpanded(group: PhotoMonthGroup): boolean {
    return !this.collapsedMonths.has(this.monthKey(group));
  }

  toggleMonth(group: PhotoMonthGroup): void {
    const month = this.monthKey(group);
    if (!this.collapsedMonths.delete(month)) this.collapsedMonths.add(month);
    this.host.requestUpdate();
  }

  visiblePhotos(group: PhotoMonthGroup): Photo[] {
    return group.photos.slice(0, this.visiblePhotoCount(group));
  }

  hasMorePhotos(group: PhotoMonthGroup): boolean {
    return this.visiblePhotoCount(group) < group.photos.length;
  }

  showMoreForMonth(month: string): void {
    const current = this.visibleCountByMonth.get(month) ?? PHOTO_PAGE_SIZE;
    this.visibleCountByMonth.set(month, current + PHOTO_PAGE_SIZE);
    this.host.requestUpdate();
  }

  showMoreGroups(): void {
    this.visibleGroupCount += GROUP_PAGE_SIZE;
    this.host.requestUpdate();
  }

  resetVisiblePhotoPages(): void {
    this.visibleCountByMonth.clear();
    this.host.requestUpdate();
  }

  /** Back to the first page with every month expanded, for a different set of photos. */
  reset(): void {
    this.collapsedMonths.clear();
    this.visibleGroupCount = GROUP_PAGE_SIZE;
    this.resetVisiblePhotoPages();
  }

  ensurePhotoIsRendered(path: string): void {
    for (const [groupIndex, group] of this.monthGroups.entries()) {
      const index = group.photos.findIndex((photo) => photo.path === path);
      if (index < 0) continue;
      if (groupIndex >= this.visibleGroupCount) {
        this.visibleGroupCount = groupIndex + GROUP_PAGE_SIZE;
      }
      if (index >= this.visiblePhotoCount(group)) {
        this.visibleCountByMonth.set(this.monthKey(group), index + PHOTO_PAGE_SIZE);
      }
      this.host.requestUpdate();
      return;
    }
  }

  private visiblePhotoCount(group: PhotoMonthGroup): number {
    const count = this.visibleCountByMonth.get(this.monthKey(group)) ?? PHOTO_PAGE_SIZE;
    return Math.min(count, group.photos.length);
  }
}
