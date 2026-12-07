import type { SyncBackend } from "@app/platform/sync-backend";
import type { LibraryBackend } from "@warble/library";
import { buildFolderForest, findFolderByPath } from "@warble/library";
import type { Dialogs } from "@app/platform/desktop";
import type { FolderSelectionController } from "./folder-selection-controller";
import type { ShellState } from "./shell-state";

export class DevicesController {
  private timer: number | null = null;
  private readonly prompted = new Set<string>();

  constructor(
    private readonly state: ShellState,
    private readonly backend: SyncBackend,
    private readonly library: Pick<LibraryBackend, "importFolders">,
    private readonly dialogs: Pick<Dialogs, "confirm" | "message">,
    private readonly folderSelection: Pick<FolderSelectionController, "select">,
  ) {}

  async start(): Promise<void> {
    await this.refresh();
    this.timer = window.setInterval(() => void this.refresh(), 1500);
  }

  stop(): void {
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
  }

  async add(): Promise<void> {
    try {
      this.state.change({ syncPairing: await this.backend.createPairing(), syncError: "" });
    } catch (error) {
      this.showError("Could not create a pairing code", error);
    }
  }

  closePairing(): void {
    this.state.change({ syncPairing: null });
  }

  async select(deviceId: string): Promise<void> {
    const device = this.state.syncDevices.find((candidate) => candidate.id === deviceId);
    if (!device?.destination) return;
    const folder = device.destinationFolderId
      ? findFolderByPath(buildFolderForest(this.state.imports), device.destinationFolderId)
      : null;
    if (!folder) {
      this.showError(`Could not open ${device.name}'s sync folder`, "The folder is no longer imported");
      return;
    }
    this.state.change({ syncError: "", mobileSidebarOpen: false });
    await this.folderSelection.select(folder.id, folder.path, {
      sidebarTopic: "devices",
      includeSubfolders: true,
    });
  }

  async approve(deviceId: string): Promise<void> {
    try {
      const destination = await this.backend.approveDevice(deviceId);
      const result = await this.library.importFolders([{ path: destination, bookmark: null }]);
      this.state.change({ imports: result.folders });
      await this.refresh();
    } catch (error) {
      if (String(error).includes("No destination")) return;
      this.showError("Could not approve the device", error);
    }
  }

  async remove(deviceId: string): Promise<void> {
    const device = this.state.syncDevices.find((candidate) => candidate.id === deviceId);
    const confirmed = await this.dialogs.confirm(
      `Disconnect ${device?.name ?? "this device"}? Synced photos will stay on this computer.`,
      { title: "Disconnect Device", kind: "warning", okLabel: "Disconnect" },
    );
    if (!confirmed) return;
    await this.backend.removeDevice(deviceId);
    await this.refresh();
  }

  private async refresh(): Promise<void> {
    try {
      const devices = await this.backend.devices();
      this.state.change({ syncDevices: devices, syncError: "" });
      // Forget prompts for devices that were approved or removed, so a later re-pair asks again.
      const pendingIds = new Set(devices.filter((device) => device.state === "pending").map((device) => device.id));
      for (const id of this.prompted) if (!pendingIds.has(id)) this.prompted.delete(id);
      const pending = devices.find((device) => device.state === "pending" && !this.prompted.has(device.id));
      if (!pending) return;
      this.prompted.add(pending.id);
      const accepted = await this.dialogs.confirm(
        `${pending.name} wants to sync photos and videos. Choose a destination folder?`,
        { title: "Connect Device", okLabel: "Choose Folder" },
      );
      if (accepted) await this.approve(pending.id);
    } catch (error) {
      this.showError("Device sync is unavailable", error);
    }
  }

  private showError(prefix: string, error: unknown): void {
    const message = `${prefix}: ${String(error)}`;
    console.error(message);
    this.state.change({ syncError: message });
  }
}
