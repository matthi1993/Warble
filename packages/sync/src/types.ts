export type DeviceState = "pending" | "connected" | "offline";

export interface PairingPayload {
  version: 2;
  /** Every private LAN address of the computer; the phone uses the first reachable one. */
  endpoints: string[];
  pairingId: string;
  secret: string;
}

export interface SyncDevice {
  id: string;
  name: string;
  state: DeviceState;
  destination: string | null;
  /** Portable library folder key for the selected destination. */
  destinationFolderId: string | null;
  syncedCount: number;
  lastSeenAt: number | null;
}
