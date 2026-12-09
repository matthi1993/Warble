export interface MonthSection {
  key: string;
  /** Top edge relative to the scroll viewport's top edge. */
  top: number;
  height: number;
}

/**
 * The month at the top of the viewport and how far through it the viewport is
 * (0–1). Sections are in display order; before the first one counts as inside it.
 */
export function monthAtTop(sections: readonly MonthSection[]): { index: number; progress: number } | null {
  if (sections.length === 0) return null;
  let index = 0;
  for (let candidate = 0; candidate < sections.length; candidate++) {
    if (sections[candidate].top > 1) break;
    index = candidate;
  }
  const { top, height } = sections[index];
  const progress = height > 0 ? Math.min(1, Math.max(0, -top / height)) : 0;
  return { index, progress };
}

/** Where the handle sits along the track (0 top, 1 bottom) for a position inside the month list. */
export function trackFraction(index: number, progress: number, count: number): number {
  if (count <= 1) return 0;
  return Math.min(1, Math.max(0, (index + progress) / count));
}

/** The month a handle dragged to `fraction` of the track stands for. */
export function monthAtFraction(fraction: number, count: number): number {
  return Math.min(count - 1, Math.max(0, Math.floor(fraction * count)));
}
