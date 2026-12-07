import { SyncHttpError, SyncNetworkError } from "./errors";
import type { SyncApi } from "./sync-api";
import type { QueuedUpload } from "./sync-plan";

/** Uploads in flight at once; the computer writes each to its own temp file. */
export const UPLOAD_CONCURRENCY = 3;
const UPLOAD_ATTEMPTS = 3;

export interface UploadContext {
  api: SyncApi;
  endpoint: string;
  token: string;
  sleep(ms: number): Promise<void>;
  /** Throws when the cycle became stale; stops the remaining uploads. */
  guard(): void;
  onStart(entry: QueuedUpload): void;
  onSent(entry: QueuedUpload): void;
  /** The computer refused the item; it is skipped until the next full check. */
  onSkipped(entry: QueuedUpload, reason: string): void;
}

/**
 * Sends the queue with up to {@link UPLOAD_CONCURRENCY} uploads at a time,
 * picking items in queue order. The first error stops new uploads, waits
 * for those in flight, then is rethrown.
 */
export async function uploadQueue(context: UploadContext, queue: QueuedUpload[]): Promise<void> {
  let next = 0;
  let failure: { error: unknown } | null = null;
  const worker = async () => {
    while (!failure && next < queue.length) {
      const entry = queue[next++];
      try {
        context.onStart(entry);
        const skipReason = await uploadWithRetries(context, entry);
        if (skipReason === null) context.onSent(entry);
        else context.onSkipped(entry, skipReason);
        context.guard();
      } catch (error) {
        failure ??= { error };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(UPLOAD_CONCURRENCY, queue.length) }, worker));
  if (failure) throw (failure as { error: unknown }).error;
}

/** Resolves to null once sent, or to the reason the computer refused the item. */
async function uploadWithRetries(context: UploadContext, entry: QueuedUpload): Promise<string | null> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await context.api.upload(context.endpoint, context.token, entry.item, entry.sourceId);
      return null;
    } catch (error) {
      if (error instanceof SyncHttpError && !error.unauthorized && !error.transient) return error.message;
      const retry = error instanceof SyncNetworkError || (error instanceof SyncHttpError && error.transient);
      if (!retry || attempt >= UPLOAD_ATTEMPTS) throw error;
      await context.sleep(1000 * attempt);
    }
  }
}
