import { invoke } from "@tauri-apps/api/core";
import type { PairingPayload, SyncDevice } from "@warble/sync";
import type { SyncBackend } from "./sync-backend";

export class TauriSyncBackend implements SyncBackend {
  createPairing(): Promise<PairingPayload> {
    return invoke("sync_create_pairing");
  }

  devices(): Promise<SyncDevice[]> {
    return invoke("sync_devices");
  }

  approveDevice(deviceId: string): Promise<string> {
    return invoke("sync_approve_device", { deviceId });
  }

  removeDevice(deviceId: string): Promise<void> {
    return invoke("sync_remove_device", { deviceId });
  }
}
