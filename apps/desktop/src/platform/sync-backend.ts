import type { PairingPayload, SyncDevice } from "@warble/sync";

export interface SyncBackend {
  createPairing(): Promise<PairingPayload>;
  devices(): Promise<SyncDevice[]>;
  approveDevice(deviceId: string): Promise<string>;
  removeDevice(deviceId: string): Promise<void>;
}
