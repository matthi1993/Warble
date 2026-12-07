import { Emitter } from "@warble/core";
import { SyncCycleStale, SyncHttpError, SyncNetworkError, errorMessage } from "./errors";
import type { MediaAlbum, MediaItem, MediaLibrary } from "./media";
import type { SyncApi } from "./sync-api";
import { SYNC_WINDOW, folderProgress, prepareWindow, pruneSnapshot, type FolderProgress } from "./sync-plan";
import { uploadQueue } from "./sync-upload";
import {
  createRandomId, restoreSnapshot,
  type SyncConnection, type SyncSnapshot, type SyncStorage,
} from "./sync-snapshot";
import type { PairingPayload } from "./types";

export type SyncPhase = "unpaired" | "pairing" | "pending" | "checking" | "syncing" | "idle" | "offline" | "error";

export interface SyncStatus {
  phase: SyncPhase;
  message: string;
  completed: number;
  total: number;
  destination: string | null;
  lastSyncedAt: number | null;
  /** Album id → confirmed/listed counts for the selected albums, once listed. */
  folders: Record<string, FolderProgress>;
}

export interface SyncEngineOptions {
  api: SyncApi;
  media: MediaLibrary;
  storage: SyncStorage;
  deviceName: string;
  createId?: () => string;
  now?: () => number;
  schedule?: (run: () => void, delayMs: number) => () => void;
  sleep?: (ms: number) => Promise<void>;
}

export const SYNC_DELAYS = { idle: 20_000, pending: 3_000, error: 30_000, offlineMin: 4_000, offlineMax: 60_000 };
const OFFLINE_MESSAGE = "Can't reach your computer. Keep Warble open there and stay on the same Wi-Fi.";

/**
 * Drives pairing and media sync. One cycle at a time: find a reachable
 * endpoint, check approval, fingerprint new media, ask which items are
 * missing, then upload those newest-first, a few at a time, with retries.
 */
export class SyncEngine {
  readonly changes = new Emitter<SyncStatus>();
  private readonly snapshot: SyncSnapshot;
  private current: SyncStatus;
  private running = false;
  private rerun = false;
  private started = false;
  private cancelTimer: (() => void) | null = null;
  private failures = 0;
  /** Re-check every item with the computer instead of trusting the local cache. */
  private fullCheck = true;
  private readonly unreadable = new Set<string>();
  private lastSkipReason = "";
  /** Media listed by the latest cycle, for per-folder progress. */
  private listed: MediaItem[] = [];
  private readonly now: () => number;
  private readonly schedule: NonNullable<SyncEngineOptions["schedule"]>;
  private readonly sleep: NonNullable<SyncEngineOptions["sleep"]>;

  constructor(private readonly options: SyncEngineOptions) {
    this.snapshot = restoreSnapshot(options.storage, options.createId ?? createRandomId);
    this.now = options.now ?? Date.now;
    this.schedule = options.schedule ?? ((run, ms) => {
      const id = setTimeout(run, ms);
      return () => clearTimeout(id);
    });
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.current = this.compose(this.snapshot.connection
      ? { phase: "checking", message: "Connecting to your computer…" }
      : { phase: "unpaired", message: "Scan the code shown in Warble on your computer." });
    this.persist();
  }

  get status(): SyncStatus { return this.current; }
  get paired(): boolean { return this.snapshot.connection !== null; }
  get connection(): Readonly<SyncConnection> | null { return this.snapshot.connection; }

  start(): void {
    this.started = true;
    void this.run();
  }

  /** Stops scheduling; a running cycle aborts after its in-flight uploads. */
  stop(): void {
    this.started = false;
    this.cancelTimer?.();
    this.cancelTimer = null;
  }

  /** Selected album ids. */
  get albums(): string[] { return [...this.snapshot.albums]; }

  availableAlbums(): Promise<MediaAlbum[]> {
    return this.options.media.albums();
  }

  setAlbums(ids: string[]): void {
    this.snapshot.albums = [...new Set(ids)];
    this.persist();
    this.syncNow();
  }

  /** Full sync: every item in the selected albums is checked against the computer's folder again. */
  syncNow(): void {
    this.fullCheck = true;
    this.unreadable.clear();
    void this.run();
  }

  async pair(payload: PairingPayload): Promise<boolean> {
    this.setStatus({ phase: "pairing", message: "Connecting to your computer…" });
    try {
      const endpoint = await this.firstReachable(payload.endpoints);
      const response = await this.options.api.pair(endpoint, {
        pairingId: payload.pairingId, secret: payload.secret,
        deviceId: this.snapshot.deviceId, name: this.options.deviceName,
      });
      this.snapshot.connection = { endpoints: payload.endpoints, activeEndpoint: endpoint, token: response.token };
      this.snapshot.synced = [];
      this.failures = 0;
      this.fullCheck = true;
      this.persist();
      this.setStatus({ phase: "pending", message: "Approve this phone in Warble on your computer." });
      void this.run();
      return true;
    } catch (error) {
      this.setStatus({ phase: "error", message: `Pairing failed. ${errorMessage(error)}` });
      return false;
    }
  }

  forget(): void {
    this.dropConnection("Scan the code shown in Warble on your computer.");
  }

  private async run(): Promise<void> {
    if (!this.started) return;
    if (this.running) {
      this.rerun = true;
      return;
    }
    this.running = true;
    this.rerun = false;
    this.cancelTimer?.();
    this.cancelTimer = null;
    let delay: number | null;
    try {
      delay = await this.cycle();
      this.failures = 0;
    } catch (error) {
      delay = this.recover(error);
    } finally {
      this.running = false;
    }
    if (this.rerun || delay === 0) {
      void this.run();
    } else if (delay !== null && this.started) {
      this.cancelTimer = this.schedule(() => void this.run(), delay);
    }
  }

  private async cycle(): Promise<number | null> {
    const connection = this.snapshot.connection;
    if (!connection) return null;
    const guard = () => {
      if (this.snapshot.connection !== connection || !this.started) throw new SyncCycleStale();
    };
    const endpoint = await this.reachableEndpoint(connection);
    guard();
    const remote = await this.options.api.status(endpoint, connection.token);
    guard();
    if (remote.state === "pending") {
      this.setStatus({ phase: "pending", message: "Approve this phone in Warble on your computer." });
      return SYNC_DELAYS.pending;
    }
    const full = this.fullCheck;
    this.fullCheck = false;
    this.setStatus({ phase: "checking", message: "Looking for photos…", destination: remote.destination });
    const items = (await this.options.media.list(this.snapshot.albums))
      .sort((left, right) => right.modifiedAt - left.modifiedAt);
    guard();
    pruneSnapshot(this.snapshot, items);
    this.listed = items;
    this.persist();
    const context = {
      api: this.options.api, media: this.options.media, snapshot: this.snapshot, recheck: full,
      endpoint, token: connection.token, skip: this.unreadable, guard, persist: () => this.persist(),
    };
    let sent = 0;
    let skipped = 0;
    const sending: string[] = [];
    for (let start = 0; start < items.length; start += SYNC_WINDOW) {
      const progress = { completed: start, total: items.length };
      const showSending = () => this.setStatus({ phase: "syncing", message: sendingMessage(sending, sent), ...progress });
      this.setStatus({ phase: "checking", message: `Checking ${start + 1}–${Math.min(start + SYNC_WINDOW, items.length)} of ${items.length}`, ...progress });
      const queue = await prepareWindow(context, items.slice(start, start + SYNC_WINDOW));
      await uploadQueue({
        api: this.options.api, endpoint, token: connection.token, sleep: this.sleep, guard,
        onStart: (entry) => { sending.push(entry.item.name); showSending(); },
        onSent: (entry) => {
          sending.splice(sending.indexOf(entry.item.name), 1);
          sent += 1;
          this.addSynced([entry.sourceId]);
          showSending();
        },
        onSkipped: (entry, reason) => {
          sending.splice(sending.indexOf(entry.item.name), 1);
          skipped += 1;
          this.unreadable.add(entry.item.id);
          this.lastSkipReason = reason;
          console.warn(`Skipping ${entry.item.name}: ${reason}`);
        },
      }, queue);
    }
    if (sent > 0 || this.snapshot.lastSyncedAt === null) this.snapshot.lastSyncedAt = this.now();
    this.persist();
    const summary = items.length === 0
      ? "No photos or videos in the selected folders."
      : `${items.length - skipped} of ${items.length} items are on your computer.${sent ? ` Sent ${sent} just now.` : ""}`;
    this.setStatus({
      phase: "idle",
      message: skipped > 0 ? `${summary} ${skipped} could not be sent (${this.lastSkipReason}).` : summary,
    });
    return SYNC_DELAYS.idle;
  }

  private recover(error: unknown): number | null {
    // An interrupted cycle may have skipped items, so the next one re-checks everything.
    this.fullCheck = true;
    if (error instanceof SyncCycleStale) return 0;
    if (error instanceof SyncHttpError && error.unauthorized) {
      this.dropConnection("This computer no longer recognises this phone. Scan a new code to reconnect.");
      return null;
    }
    this.failures += 1;
    if (error instanceof SyncNetworkError) {
      this.setStatus({ phase: "offline", message: OFFLINE_MESSAGE });
      return Math.min(SYNC_DELAYS.offlineMax, SYNC_DELAYS.offlineMin * 2 ** (this.failures - 1));
    }
    this.setStatus({ phase: "error", message: errorMessage(error) });
    return SYNC_DELAYS.error;
  }

  private async reachableEndpoint(connection: SyncConnection): Promise<string> {
    const ordered = [connection.activeEndpoint, ...connection.endpoints.filter((e) => e !== connection.activeEndpoint)];
    const endpoint = await this.firstReachable(ordered);
    if (endpoint !== connection.activeEndpoint) {
      connection.activeEndpoint = endpoint;
      this.persist();
    }
    return endpoint;
  }

  private async firstReachable(endpoints: string[]): Promise<string> {
    for (const endpoint of endpoints) {
      if (await this.options.api.health(endpoint)) return endpoint;
    }
    throw new SyncNetworkError(OFFLINE_MESSAGE);
  }

  private addSynced(ids: string[]): void {
    this.snapshot.synced = [...new Set([...this.snapshot.synced, ...ids])];
    this.persist();
  }

  private dropConnection(message: string): void {
    this.snapshot.connection = null;
    this.snapshot.synced = [];
    this.listed = [];
    this.persist();
    this.cancelTimer?.();
    this.cancelTimer = null;
    this.setStatus({ phase: "unpaired", message });
  }

  private persist(): void {
    this.options.storage.save(this.snapshot);
  }

  private compose(partial: Partial<SyncStatus> & Pick<SyncStatus, "phase" | "message">): SyncStatus {
    return {
      completed: 0, total: 0, lastSyncedAt: this.snapshot.lastSyncedAt, folders: folderProgress(this.snapshot, this.listed),
      destination: partial.destination ?? this.current?.destination ?? null, ...partial,
    };
  }

  private setStatus(partial: Partial<SyncStatus> & Pick<SyncStatus, "phase" | "message">): void {
    this.current = this.compose(partial);
    this.changes.emit(this.current);
  }
}

function sendingMessage(names: string[], sent: number): string {
  const more = names.length > 1 ? ` and ${names.length - 1} more` : "";
  return `Sending ${names[0] ?? "photos"}${more} (${sent} sent so far)`;
}
