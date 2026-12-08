import { SyncCycleStale } from "./errors";
import { mediaKey, relativePathFor, type MediaItem, type MediaLibrary } from "./media";
import type { SyncApi } from "./sync-api";
import type { SyncSnapshot } from "./sync-snapshot";

/** Items handled per round trip: fingerprint, ask the computer, upload. */
export const SYNC_WINDOW = 50;

export interface QueuedUpload { item: MediaItem; sourceId: string }

/** How many items of one album the computer has confirmed. */
export interface FolderProgress { synced: number; total: number }

export interface WindowContext {
  api: SyncApi;
  media: MediaLibrary;
  snapshot: SyncSnapshot;
  endpoint: string;
  token: string;
  /** Media ids that failed this session and should not be retried yet. */
  skip: ReadonlySet<string>;
  /** Ask about confirmed items too; any the computer lost are queued again. */
  recheck: boolean;
  /** Throws when the cycle became stale (connection changed, approval revoked). */
  guard(): void;
  persist(): void;
}

/**
 * Fingerprints the window's new media (cached by id/size/mtime), then asks
 * the computer which of the not-yet-confirmed items (all items when
 * rechecking) it is missing. Items it has are recorded as synced; the rest
 * lose their confirmation and are returned for upload.
 */
export async function prepareWindow(context: WindowContext, window: MediaItem[]): Promise<QueuedUpload[]> {
  const { snapshot } = context;
  const fingerprints = snapshot.fingerprints;
  const unknown = window.filter((item) => !fingerprints[mediaKey(item)]);
  if (unknown.length > 0) {
    const result = await context.media.fingerprint(unknown.map((item) => item.id));
    context.guard();
    for (const item of unknown) if (result[item.id]) fingerprints[mediaKey(item)] = result[item.id];
    context.persist();
  }

  const synced = new Set(snapshot.synced);
  const seen = new Set<string>();
  const candidates: QueuedUpload[] = [];
  for (const item of window) {
    const sourceId = fingerprints[mediaKey(item)];
    if (!sourceId || seen.has(sourceId) || context.skip.has(item.id)) continue;
    if (synced.has(sourceId) && !context.recheck) continue;
    seen.add(sourceId);
    candidates.push({ item, sourceId });
  }
  if (candidates.length === 0) return [];

  const response = await context.api.manifest(context.endpoint, context.token, candidates.map(({ item, sourceId }) => ({
    sourceId, relativePath: relativePathFor(item), size: item.size,
  })));
  context.guard();
  if (response.state !== "connected") throw new SyncCycleStale();
  const missing = new Set(response.missing);
  const present = candidates.filter(({ sourceId }) => !missing.has(sourceId)).map(({ sourceId }) => sourceId);
  snapshot.synced = [...new Set([...snapshot.synced.filter((id) => !missing.has(id)), ...present])];
  context.persist();
  return candidates.filter(({ sourceId }) => missing.has(sourceId));
}

/** Per-album counts of listed items and those the computer has confirmed. */
export function folderProgress(snapshot: SyncSnapshot, items: MediaItem[]): Record<string, FolderProgress> {
  const synced = new Set(snapshot.synced);
  const folders: Record<string, FolderProgress> = {};
  for (const item of items) {
    const folder = folders[item.albumId] ??= { synced: 0, total: 0 };
    folder.total += 1;
    const sourceId = snapshot.fingerprints[mediaKey(item)];
    if (sourceId && synced.has(sourceId)) folder.synced += 1;
  }
  return folders;
}

/** Forget fingerprints and confirmations of media no longer in the selected albums. */
export function pruneSnapshot(snapshot: SyncSnapshot, items: MediaItem[]): void {
  const live = new Set(items.map(mediaKey));
  for (const key of Object.keys(snapshot.fingerprints)) {
    if (!live.has(key)) delete snapshot.fingerprints[key];
  }
  const liveIds = new Set(Object.values(snapshot.fingerprints));
  snapshot.synced = snapshot.synced.filter((id) => liveIds.has(id));
}
