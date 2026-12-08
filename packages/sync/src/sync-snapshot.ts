import { CAMERA_ROLL_ID } from "./media";

export interface SyncConnection {
  endpoints: string[];
  activeEndpoint: string;
  token: string;
}

/** Everything the phone persists between launches. */
export interface SyncSnapshot {
  deviceId: string;
  connection: SyncConnection | null;
  /** mediaKey → fingerprint, so unchanged media is never re-read. */
  fingerprints: Record<string, string>;
  /** Fingerprints the computer has confirmed it stores. */
  synced: string[];
  lastSyncedAt: number | null;
  /** Album ids the user chose to sync. */
  albums: string[];
}

export interface SyncStorage {
  load(): SyncSnapshot | null;
  save(snapshot: SyncSnapshot): void;
}

export function restoreSnapshot(storage: SyncStorage, createId: () => string): SyncSnapshot {
  let stored: Partial<SyncSnapshot> | null = null;
  try {
    stored = storage.load();
  } catch {
    stored = null;
  }
  const connection = stored?.connection;
  return {
    deviceId: typeof stored?.deviceId === "string" && stored.deviceId ? stored.deviceId : createId(),
    connection: connection && typeof connection.token === "string" && Array.isArray(connection.endpoints)
      ? connection : null,
    fingerprints: isRecord(stored?.fingerprints) ? stored.fingerprints as Record<string, string> : {},
    synced: Array.isArray(stored?.synced) ? stored.synced.filter((id) => typeof id === "string") : [],
    lastSyncedAt: typeof stored?.lastSyncedAt === "number" ? stored.lastSyncedAt : null,
    albums: Array.isArray(stored?.albums) ? stored.albums.filter((id) => typeof id === "string") : [CAMERA_ROLL_ID],
  };
}

/** localStorage-backed storage; tolerant of quota errors. */
export class LocalSyncStorage implements SyncStorage {
  constructor(private readonly key: string, private readonly storage: Storage = localStorage) {}

  load(): SyncSnapshot | null {
    const raw = this.storage.getItem(this.key);
    return raw ? JSON.parse(raw) as SyncSnapshot : null;
  }

  save(snapshot: SyncSnapshot): void {
    try {
      this.storage.setItem(this.key, JSON.stringify(snapshot));
    } catch (error) {
      console.warn("Could not persist sync state", error);
    }
  }
}

/** Random id that works outside secure contexts (no crypto.randomUUID). */
export function createRandomId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
