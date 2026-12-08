import { describe, expect, it, vi } from "vitest";
import type { SyncDevice } from "@warble/sync";
import { DevicesController } from "@app/shell/devices-controller";
import { LibraryViewModel } from "@app/shell/library-view-model";
import { createShellFixture, folder, photo } from "./support/shell-fakes";

function device(destination: string | null, destinationFolderId: string | null = destination): SyncDevice {
  return {
    id: "phone",
    name: "My phone",
    state: destination ? "connected" : "pending",
    destination,
    destinationFolderId,
    syncedCount: 2,
    lastSeenAt: 1,
  };
}

describe("DevicesController", () => {
  it("shows a device's imported destination recursively and keeps the device list open", async () => {
    const { state } = createShellFixture();
    state.change({
      imports: [folder("/photos", [folder("/photos/Camera Roll")])],
      syncDevices: [device("/physical/photos", "/photos")],
    });
    const select = vi.fn(async () => {});
    const controller = new DevicesController(
      state,
      { devices: vi.fn(), createPairing: vi.fn(), approveDevice: vi.fn(), removeDevice: vi.fn() },
      { importFolders: vi.fn() },
      { confirm: vi.fn(), message: vi.fn() },
      { select },
    );

    await controller.select("phone");

    expect(select).toHaveBeenCalledWith("/photos", "/photos", {
      sidebarTopic: "devices",
      includeSubfolders: true,
    });
    expect(state.mobileSidebarOpen).toBe(false);
    expect(state.syncError).toBe("");
  });

  it("reports when an approved device folder is no longer imported", async () => {
    const { state } = createShellFixture();
    state.change({ syncDevices: [device("/removed")] });
    const select = vi.fn();
    const controller = new DevicesController(
      state,
      { devices: vi.fn(), createPairing: vi.fn(), approveDevice: vi.fn(), removeDevice: vi.fn() },
      { importFolders: vi.fn() },
      { confirm: vi.fn(), message: vi.fn() },
      { select },
    );

    await controller.select("phone");

    expect(select).not.toHaveBeenCalled();
    expect(state.syncError).toContain("folder is no longer imported");
  });
});

describe("LibraryViewModel device folders", () => {
  it("maps sync destinations to the device names used by folder badges", () => {
    const fixture = createShellFixture();
    fixture.state.change({
      syncDevices: [
        device("/photos"),
        { ...device("/photos"), id: "other", name: "Other phone" },
        device(null),
      ],
    });
    const view = new LibraryViewModel(fixture.state, fixture.dates, fixture.ratings);

    expect(view.sidebar.folderSyncDeviceNames).toEqual({
      "/photos": ["My phone", "Other phone"],
    });
  });
});

describe("LibraryViewModel analysis marks", () => {
  it("marks every ancestor folder of a photo that analysis has yet to look at", () => {
    const fixture = createShellFixture();
    const pending = new Set(["root/trips/2026/a.jpg"]);
    const analysis = { revision: 0, isPending: (path: string) => pending.has(path) };
    fixture.state.change({
      libraryPhotos: [photo("root/trips/2026/a.jpg"), photo("root/other/b.jpg"), { ...photo("root/hidden/c.jpg"), hidden: true }],
    });
    const view = new LibraryViewModel(fixture.state, fixture.dates, fixture.ratings, analysis);

    const marked = view.sidebar.unanalyzedFolders;
    expect([...marked].sort()).toEqual(["root", "root/trips", "root/trips/2026"]);
    expect(view.sidebar.unanalyzedFolders).toBe(marked);

    pending.clear();
    analysis.revision++;
    expect(view.sidebar.unanalyzedFolders.size).toBe(0);
  });
});
