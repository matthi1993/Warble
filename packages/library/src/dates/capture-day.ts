import type { Photo } from "../photo/photo";

const DAY_FORMAT = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

export function captureDay(photo: Photo): string | null {
  return normalizeCaptureDay(photo.filterInfo?.dateTaken);
}

export function normalizeCaptureDay(date: string | null | undefined): string | null {
  if (!date) return null;
  const match = DAY_FORMAT.exec(date);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1) return null;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  return day <= DAYS_IN_MONTH[month - 1] + (month === 2 && leap ? 1 : 0) ? date : null;
}
