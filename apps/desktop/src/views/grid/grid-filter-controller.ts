import type { Unsubscribe } from "@warble/core";
import {
  PhotoFilter,
  type ColorLabel,
  type MediaType,
  type Photo,
  type PhotoFilterCriteria,
  type PhotoRatingLookup,
  type PhotoTagLookup,
  type TagOptions,
} from "@warble/library";

export interface GridFilterHost {
  requestUpdate(): void;
}

export interface FilterRatings extends PhotoRatingLookup {
  subscribe(listener: (path: string) => void): Unsubscribe;
}

export interface FilterTags extends PhotoTagLookup {
  readonly revision: number;
  subscribe(listener: () => void): Unsubscribe;
  options(photos: readonly Photo[]): TagOptions;
}

const NO_TAGS: FilterTags = {
  revision: 0,
  get: () => undefined,
  subscribe: () => () => {},
  options: () => ({ objects: [], scenes: [] }),
};

/** The grid's filter settings and the photos that pass them. */
export class GridFilterController {
  criteria: PhotoFilterCriteria = PhotoFilter.emptyCriteria();
  expanded = false;
  private filter: PhotoFilter;
  private ratingsRevision = 0;
  private appliedInputs: readonly unknown[] = [];
  private appliedPhotos: Photo[] = [];
  private unsubscribeRatings: Unsubscribe | null = null;
  private unsubscribeTags: Unsubscribe | null = null;
  private optionInputs: readonly unknown[] = [];
  private options: TagOptions = { objects: [], scenes: [] };

  constructor(
    private readonly host: GridFilterHost,
    private readonly ratings: FilterRatings,
    private readonly tags: FilterTags = NO_TAGS,
  ) {
    this.filter = new PhotoFilter(this.criteria, ratings, tags);
  }

  connect(): void {
    this.unsubscribeRatings = this.ratings.subscribe(() => {
      this.ratingsRevision += 1;
      this.host.requestUpdate();
    });
    this.unsubscribeTags = this.tags.subscribe(() => this.host.requestUpdate());
  }

  disconnect(): void {
    this.unsubscribeRatings?.();
    this.unsubscribeRatings = null;
    this.unsubscribeTags?.();
    this.unsubscribeTags = null;
  }

  /** Analysis tags present among `photos`, for the filter choices. */
  tagOptions(photos: Photo[]): TagOptions {
    const inputs = [photos, this.tags.revision];
    if (inputs.some((input, index) => input !== this.optionInputs[index])) {
      this.optionInputs = inputs;
      this.options = this.tags.options(photos);
    }
    return this.options;
  }

  get filtersActive(): boolean {
    return this.filter.active;
  }

  /** Returns the same array until the photos, the ratings or the criteria change. */
  filterPhotos(photos: Photo[], metadataLoading: boolean): Photo[] {
    const { objects, scenes } = this.criteria;
    // New tags only matter while a tag filter is active.
    const tagsRevision = objects.size > 0 || scenes.size > 0 ? this.tags.revision : 0;
    const inputs = [photos, this.ratingsRevision, this.criteria, metadataLoading, tagsRevision];
    if (inputs.some((input, index) => input !== this.appliedInputs[index])) {
      this.appliedInputs = inputs;
      this.appliedPhotos = this.filter.apply(photos, metadataLoading);
    }
    return this.appliedPhotos;
  }

  toggleExpanded(): void {
    this.expanded = !this.expanded;
    this.host.requestUpdate();
  }

  setMinStars(stars: number): void {
    this.change({ minStars: this.criteria.minStars === stars ? 0 : stars });
  }

  toggleLabelFilter(label: Exclude<ColorLabel, "">): void {
    this.change({ labels: this.toggled(this.criteria.labels, label) });
  }

  toggleType(type: MediaType): void {
    this.change({ types: this.toggled(this.criteria.types, type) });
  }

  setObjects(objects: readonly string[]): void {
    this.change({ objects: new Set(objects) });
  }

  setScenes(scenes: readonly string[]): void {
    this.change({ scenes: new Set(scenes) });
  }

  setCamera(camera: string): void {
    this.change({ camera });
  }

  setLens(lens: string): void {
    this.change({ lens });
  }

  setTakenMonthRange(startMonth: string, endMonth: string): void {
    if (!startMonth && !endMonth) {
      this.change({ startDate: "", endDate: "" });
      return;
    }
    const start = parseMonth(startMonth);
    const end = parseMonth(endMonth);
    const [from, to] = startMonth && endMonth && startMonth > endMonth ? [endMonth, startMonth] : [startMonth, endMonth];
    const startDate = start ? `${from}-01` : "";
    const endDate = end ? lastDayOfMonth(to) : "";
    this.change({ startDate, endDate });
  }

  clearFilters(): void {
    this.change(PhotoFilter.emptyCriteria());
  }

  private toggled<T>(values: ReadonlySet<T>, value: T): Set<T> {
    const next = new Set(values);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    return next;
  }

  private change(changes: Partial<PhotoFilterCriteria>): void {
    this.criteria = { ...this.criteria, ...changes };
    this.filter = new PhotoFilter(this.criteria, this.ratings, this.tags);
    this.host.requestUpdate();
  }
}

function parseMonth(month: string): boolean {
  if (!month) return false;
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new RangeError(`Invalid calendar month: ${month}`);
  return true;
}

function lastDayOfMonth(month: string): string {
  const [year, monthNumber] = month.split("-").map(Number);
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return `${month}-${String(daysInMonth[monthNumber - 1]).padStart(2, "0")}`;
}
