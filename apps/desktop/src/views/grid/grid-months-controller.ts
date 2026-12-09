import { getMonthGroups, UNDATED_KEY, type Photo, type PhotoMonthGroup } from "@warble/library";

export interface GridMonthsHost {
  requestUpdate(): void;
}

export interface PhotoLocation {
  group: number;
  index: number;
}

/** The filtered photos grouped by capture month, and which months are collapsed. */
export class GridMonthsController {
  /** Changes whenever a month is collapsed or expanded, for layouts that depend on it. */
  expansionRevision = 0;
  private collapsedMonths = new Set<string>();
  private groupedPhotos: Photo[] | null = null;
  private monthGroupCache: PhotoMonthGroup[] = [];
  private orderedKey: unknown[] = [];
  private orderedCache: Photo[] = [];
  private expandedKey: unknown[] = [];
  private expandedCache: Photo[] = [];
  private locations: { groups: PhotoMonthGroup[]; byPath: Map<string, PhotoLocation> } | null = null;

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

  /** Every filtered photo in display order, including those in collapsed months. */
  get ordered(): Photo[] {
    const groups = this.monthGroups;
    if (this.orderedKey[0] !== groups) {
      this.orderedKey = [groups];
      this.orderedCache = groups.flatMap((group) => group.photos);
    }
    return this.orderedCache;
  }

  get expandedPhotos(): Photo[] {
    const groups = this.monthGroups;
    if (this.expandedKey[0] !== groups || this.expandedKey[1] !== this.expansionRevision) {
      this.expandedKey = [groups, this.expansionRevision];
      this.expandedCache = groups.flatMap((group) => (this.isExpanded(group) ? group.photos : []));
    }
    return this.expandedCache;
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
    this.expansionRevision++;
    this.host.requestUpdate();
  }

  /** Where a photo sits among the month groups; `null` when it is not shown. */
  locate(path: string): PhotoLocation | null {
    const groups = this.monthGroups;
    if (this.locations?.groups !== groups) {
      const byPath = new Map<string, PhotoLocation>();
      groups.forEach((group, groupIndex) =>
        group.photos.forEach((photo, index) => byPath.set(photo.path, { group: groupIndex, index })),
      );
      this.locations = { groups, byPath };
    }
    return this.locations.byPath.get(path) ?? null;
  }

  /** Back to every month expanded, for a different set of photos. */
  reset(): void {
    this.collapsedMonths.clear();
    this.expansionRevision++;
    this.host.requestUpdate();
  }
}
