import type { SyncPhase } from "@warble/sync";

/** Short status label and colour for each sync phase. */
export const PHASES: Record<SyncPhase, { label: string; tone: "good" | "busy" | "warn" | "idle" }> = {
  unpaired: { label: "Not connected", tone: "idle" },
  pairing: { label: "Connecting", tone: "busy" },
  pending: { label: "Waiting", tone: "busy" },
  checking: { label: "Checking", tone: "busy" },
  syncing: { label: "Syncing", tone: "busy" },
  idle: { label: "Up to date", tone: "good" },
  offline: { label: "Offline", tone: "warn" },
  error: { label: "Problem", tone: "warn" },
};
