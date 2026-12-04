import { SyncCycleStale } from "./errors";
import { mediaKey, relativePathFor, type MediaItem, type MediaLibrary } from "./media";
import type { SyncApi } from "./sync-api";
import type { SyncSnapshot } from "./sync-snapshot";

/** Items handled per round trip: fingerprint, ask the computer, upload. */
export const SYNC_WINDOW = 50;

export interface QueuedUpload { item: MediaItem; sourceId: string }

export interface WindowContext {
  api: SyncApi;
  media: MediaLibrary;
  snapshot: SyncSnapshot;
  endpoint: string;
  token: string;
  /** Media ids that failed this session and should not be retried yet. */
  skip: ReadonlySet<string>;
  /** Throws when the cycle became stale (connection changed, approval revoked). */
  guard(): void;
  persist(): void;
}

/**
 * Fingerprints the window's new media (cached by id/size/mtime), then asks
 * the computer which of the not-yet-confirmed items it is missing. Items it
 * already has are recorded as synced; the rest are returned for upload.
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
    if (!sourceId || synced.has(sourceId) || seen.has(sourceId) || context.skip.has(item.id)) continue;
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
  if (present.length > 0) {
    snapshot.synced = [...new Set([...snapshot.synced, ...present])];
    context.persist();
  }
  return candidates.filter(({ sourceId }) => missing.has(sourceId));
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
