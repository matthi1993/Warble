import type { Photo } from "./photo";

const filenameCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

interface SortKey {
  photo: Photo;
  date: string | null;
  time: string | null;
}

export function sortPhotosOldestFirst(photos: readonly Photo[]): Photo[] {
  return sortPhotos(photos, 1);
}

export function sortPhotosNewestFirst(photos: readonly Photo[]): Photo[] {
  return sortPhotos(photos, -1);
}

/** Dates and times are fixed-width digits, so comparing them as plain strings is exact and far cheaper than a collator. */
function sortPhotos(photos: readonly Photo[], direction: 1 | -1): Photo[] {
  const keyed: SortKey[] = photos.map((photo) => ({
    photo,
    date: photo.filterInfo?.dateTaken ?? null,
    time: photo.filterInfo?.captureTime ?? null,
  }));
  keyed.sort(
    (a, b) =>
      compareNullsLast(a.date, b.date, direction) ||
      compareNullsLast(a.time, b.time, direction) ||
      filenameCollator.compare(a.photo.filename, b.photo.filename) ||
      a.photo.path.localeCompare(b.photo.path),
  );
  return keyed.map((key) => key.photo);
}

function compareNullsLast(a: string | null, b: string | null, direction: 1 | -1): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a < b ? -direction : direction;
}
