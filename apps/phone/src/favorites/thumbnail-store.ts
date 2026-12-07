const DB_NAME = "warble-lark-thumbnails";
const STORE = "thumbnails";

export interface StoredThumbnail {
  id: string;
  /** The `renderKey` the thumbnail was rendered for. */
  key: string;
  blob: Blob;
}

/** Rendered grid thumbnails, kept in IndexedDB so they survive restarts. */
export class ThumbnailStore {
  private db: Promise<IDBDatabase | null> | null = null;

  async all(): Promise<StoredThumbnail[]> {
    const db = await this.open();
    if (!db) return [];
    return request<StoredThumbnail[]>(db.transaction(STORE).objectStore(STORE).getAll());
  }

  async put(thumbnail: StoredThumbnail): Promise<void> {
    const db = await this.open();
    if (db) await request(db.transaction(STORE, "readwrite").objectStore(STORE).put(thumbnail));
  }

  async delete(id: string): Promise<void> {
    const db = await this.open();
    if (db) await request(db.transaction(STORE, "readwrite").objectStore(STORE).delete(id));
  }

  private open(): Promise<IDBDatabase | null> {
    this.db ??= new Promise((resolve) => {
      if (typeof indexedDB === "undefined") {
        resolve(null);
        return;
      }
      const opening = indexedDB.open(DB_NAME, 1);
      opening.onupgradeneeded = () => opening.result.createObjectStore(STORE, { keyPath: "id" });
      opening.onsuccess = () => resolve(opening.result);
      opening.onerror = () => {
        console.warn("Thumbnails are not cached", opening.error);
        resolve(null);
      };
    });
    return this.db;
  }
}

function request<T>(req: IDBRequest): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result as T);
    req.onerror = () => reject(req.error);
  });
}
