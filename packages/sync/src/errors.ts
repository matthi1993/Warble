/** The computer could not be reached (offline, wrong network, timeout). */
export class SyncNetworkError extends Error {
  constructor(message: string, readonly cause?: unknown) {
    super(message);
    this.name = "SyncNetworkError";
  }
}

/** The computer answered with a non-success HTTP status. */
export class SyncHttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message || `Request failed (${status})`);
    this.name = "SyncHttpError";
  }

  get unauthorized(): boolean {
    return this.status === 401;
  }

  get transient(): boolean {
    return this.status >= 500 || this.status === 408 || this.status === 429;
  }
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

/** The connection or approval changed while a sync cycle was awaiting; restart the cycle. */
export class SyncCycleStale extends Error {
  constructor() {
    super("Sync cycle is stale");
    this.name = "SyncCycleStale";
  }
}
