import type { Photo } from "./photo";
import { RAW_EXTS } from "./variants";

export type MediaType = "image" | "raw" | "movie";

export const VIDEO_EXTENSIONS = ["mov", "mp4", "m4v"] as const;

export function photoMediaTypes(photo: Photo): Set<MediaType> {
  const extensions = [
    ...(photo.extensions ?? []),
    ...(photo.files ?? []).map((file) => file.extension),
    photo.path.split(".").pop() ?? "",
  ];
  return new Set(extensions.map(mediaTypeOfExtension));
}

export function variantCount(photo: Photo): number {
  const files = photo.files ?? [];
  if (files.length === 0) return 1;
  return Math.max(1, new Set(files.map((file) => file.variant)).size);
}

export function mediaBadgeLabels(photo: Photo): string[] {
  const extensions =
    photo.files?.map((file) => file.extension) ?? photo.extensions ?? [];
  const counts = new Map<string, number>();
  for (const extension of extensions) {
    const normalized = normalizeBadgeExtension(extension);
    if (normalized) counts.set(normalized, (counts.get(normalized) ?? 0) + 1);
  }
  return Array.from(counts, ([extension, count]) =>
    count > 1 ? `${extension}+${count - 1}` : extension,
  );
}

function normalizeBadgeExtension(extension: string): string {
  const normalized = extension.toLowerCase();
  return normalized === "jpeg" ? "JPG" : normalized.toUpperCase();
}

function mediaTypeOfExtension(extension: string): MediaType {
  const normalized = extension.toLowerCase();
  if (RAW_EXTS.includes(normalized)) return "raw";
  if (VIDEO_EXTENSIONS.some((videoExtension) => videoExtension === normalized)) return "movie";
  return "image";
}
