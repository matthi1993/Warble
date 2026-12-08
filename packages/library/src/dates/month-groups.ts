import type { Photo } from "../photo/photo";
import { sortPhotosNewestFirst } from "../photo/photo-sort";
import { captureDay } from "./capture-day";
import { UNDATED_KEY } from "./date-selection";

export interface PhotoMonthGroup {
  /** YYYY-MM, or `null` for photos without a capture date. */
  month: string | null;
  photos: Photo[];
}

/** Photos and months are ordered newest first, with undated photos last. */
export function getMonthGroups(photos: readonly Photo[]): PhotoMonthGroup[] {
  const groups = new Map<string, Photo[]>();
  for (const photo of photos) {
    const month = captureDay(photo)?.slice(0, 7) ?? UNDATED_KEY;
    const group = groups.get(month);
    if (group) group.push(photo);
    else groups.set(month, [photo]);
  }
  return [...groups.entries()]
    .map(([month, group]) => ({
      month: month === UNDATED_KEY ? null : month,
      photos: sortPhotosNewestFirst(group),
    }))
    .sort((a, b) => {
      if (a.month === null) return b.month === null ? 0 : 1;
      if (b.month === null) return -1;
      return b.month.localeCompare(a.month);
    });
}
