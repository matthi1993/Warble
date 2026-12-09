import { Emitter } from "@warble/core";
import { COLOR_LABELS, type ColorLabel } from "@warble/library";

export type FavoriteLabel = Exclude<ColorLabel, "">;

/** Which photos the phone asks the computer for: enough stars, or one of the labels. */
export interface FavoritesFilter {
  /** 1–5 stars or more; 0 ignores stars. */
  minRating: number;
  labels: FavoriteLabel[];
}

export const DEFAULT_FILTER: FavoritesFilter = { minRating: 2, labels: [] };

const STORAGE_KEY = "warble-lark-favorites-filter-v1";

/** The phone decides what to sync; the choice is saved on the phone. */
export class FavoritesFilterStore {
  readonly changes = new Emitter<FavoritesFilter>();
  private current: FavoritesFilter;

  constructor(private readonly storage: Pick<Storage, "getItem" | "setItem"> | null = globalThis.localStorage ?? null) {
    this.current = this.load();
  }

  get value(): FavoritesFilter { return this.current; }

  set(patch: Partial<FavoritesFilter>): void {
    const next = normalize({ ...this.current, ...patch });
    if (sameFilter(next, this.current)) return;
    this.current = next;
    try {
      this.storage?.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch (error) {
      console.warn("Could not save the favorites filter", error);
    }
    this.changes.emit(next);
  }

  private load(): FavoritesFilter {
    try {
      return normalize(JSON.parse(this.storage?.getItem(STORAGE_KEY) ?? "null"));
    } catch {
      return DEFAULT_FILTER;
    }
  }
}

export function sameFilter(left: FavoritesFilter, right: FavoritesFilter): boolean {
  return left.minRating === right.minRating && left.labels.join() === right.labels.join();
}

function normalize(value: unknown): FavoritesFilter {
  const stored = (value ?? {}) as Partial<Record<keyof FavoritesFilter, unknown>>;
  const stars = Number(stored.minRating);
  const minRating = Number.isInteger(stars) && stars >= 0 && stars <= 5 ? stars : DEFAULT_FILTER.minRating;
  const chosen = Array.isArray(stored.labels) ? stored.labels : [];
  return { minRating, labels: COLOR_LABELS.filter((label) => chosen.includes(label)) };
}
