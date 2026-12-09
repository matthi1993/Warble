import type { FavoriteEntry } from "@warble/sync";

/** A favorite stored on the phone: the HD JPEG plus the edits from its Warble sidecar. */
export interface FavoritePhoto extends FavoriteEntry {
  /** Absolute path of the HD JPEG in app-private storage. */
  file: string;
  edits: Record<string, unknown> | null;
  effects: Record<string, unknown> | null;
}

/** The capture day (`YYYY-MM-DD`) a photo is grouped under, or null when unknown. */
export function captureDay(photo: FavoritePhoto): string | null {
  const day = (photo.dateTaken ?? photo.takenAt ?? "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null;
}

/** Newest first, like the computer's library; photos without a capture date go last. */
export function sortFavorites(photos: FavoritePhoto[]): FavoritePhoto[] {
  return [...photos].sort((left, right) =>
    newestFirst(captureDay(left), captureDay(right))
    || newestFirst(left.takenAt, right.takenAt)
    || left.name.localeCompare(right.name, undefined, { numeric: true, sensitivity: "base" })
    || left.id.localeCompare(right.id));
}

function newestFirst(left: string | null | undefined, right: string | null | undefined): number {
  if (left === right) return 0;
  if (!left) return 1;
  if (!right) return -1;
  return right.localeCompare(left);
}

export interface MonthGroup {
  /** `YYYY-MM`, or null for photos without a capture date. */
  month: string | null;
  photos: FavoritePhoto[];
  /** Position of the group's first photo in the sorted list. */
  start: number;
}

/** Splits photos that are already sorted newest first into consecutive month groups. */
export function groupByMonth(photos: readonly FavoritePhoto[]): MonthGroup[] {
  const groups: MonthGroup[] = [];
  photos.forEach((photo, index) => {
    const month = captureDay(photo)?.slice(0, 7) ?? null;
    const last = groups[groups.length - 1];
    if (last && last.month === month) last.photos.push(photo);
    else groups.push({ month, photos: [photo], start: index });
  });
  return groups;
}
