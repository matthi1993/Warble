import { describe, expect, it, vi } from "vitest";
import { SyncApi } from "../src/sync-api";
import { SyncEngine } from "../src/sync-engine";
import { UPLOAD_CONCURRENCY } from "../src/sync-upload";
import type { MediaItem } from "../src/media";
import { FakeMedia, FakeServer, MemoryStorage, photo } from "./support/fakes";

const HOME = "http://192.168.1.2:49152";
const OFFICE = "http://10.0.0.4:49152";
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup(items: MediaItem[], membership: Record<string, string[]> = {}) {
  const server = new FakeServer();
  server.reachable.add(OFFICE);
  const media = new FakeMedia(items, membership);
  const storage = new MemoryStorage();
  const timers: Array<{ run: () => void; delay: number }> = [];
  const create = () => new SyncEngine({
    api: new SyncApi(server), media, storage, deviceName: "Pixel",
    createId: () => "device-1", now: () => 1000, sleep: async () => {},
    schedule: (run, delay) => {
      const timer = { run, delay };
      timers.push(timer);
      return () => { if (timers.includes(timer)) timers.splice(timers.indexOf(timer), 1); };
    },
  });
  const engine = create();
  const fire = async () => {
    timers.shift()?.run();
    await settle();
  };
  const pairAndApprove = async () => {
    engine.start();
    await engine.pair({ version: 2, endpoints: [HOME, OFFICE], pairingId: "p", secret: "s" });
    await settle();
    server.approved = true;
    await fire();
  };
  return { server, media, storage, timers, engine, create, fire, pairAndApprove };
}

describe("SyncEngine", () => {
  it("pairs via the first reachable endpoint, waits for approval, then uploads missing media newest first", async () => {
    const { server, storage, timers, engine, fire } = setup([photo("a", 1), photo("b", 2), photo("c", 3)]);
    engine.start();
    await settle();
    expect(engine.status.phase).toBe("unpaired");

    expect(await engine.pair({ version: 2, endpoints: [HOME, OFFICE], pairingId: "p", secret: "s" })).toBe(true);
    await settle();
    expect(engine.status.phase).toBe("pending");
    expect(timers[0].delay).toBe(3000);

    server.stored.set("hash-a", 100);
    server.approved = true;
    await fire();
    expect(server.uploads).toEqual(["Camera/IMG_c.jpg", "Camera/IMG_b.jpg"]);
    expect(engine.status).toMatchObject({ phase: "idle", destination: "/Photos", lastSyncedAt: 1000 });
    expect(storage.value?.connection?.activeEndpoint).toBe(OFFICE);
    expect(storage.value?.synced.sort()).toEqual(["hash-a", "hash-b", "hash-c"]);
  });

  it("does not re-read or re-check unchanged media on later cycles", async () => {
    const { server, media, pairAndApprove, fire } = setup([photo("a"), photo("b")]);
    await pairAndApprove();
    const manifests = server.manifestCalls;
    media.items.push(photo("new", 9));
    await fire();
    expect(media.fingerprintCalls).toEqual([["a", "b"], ["new"]]);
    expect(server.manifestCalls).toBe(manifests + 1);
    expect(server.uploads[server.uploads.length - 1]).toBe("Camera/IMG_new.jpg");
  });

  it("returns to unpaired when the computer no longer knows the phone", async () => {
    const { server, storage, timers, engine, pairAndApprove, fire } = setup([photo("a")]);
    await pairAndApprove();
    server.tokens.clear();
    await fire();
    expect(engine.status.phase).toBe("unpaired");
    expect(engine.paired).toBe(false);
    expect(storage.value?.connection).toBeNull();
    expect(timers).toHaveLength(0);
  });

  it("backs off while offline and switches to another reachable address", async () => {
    const { server, storage, timers, engine, pairAndApprove, fire } = setup([photo("a")]);
    await pairAndApprove();
    server.reachable.clear();
    await fire();
    expect(engine.status.phase).toBe("offline");
    expect(timers[0].delay).toBe(4000);
    await fire();
    expect(timers[0].delay).toBe(8000);

    server.reachable.add(HOME);
    await fire();
    expect(engine.status.phase).toBe("idle");
    expect(storage.value?.connection?.activeEndpoint).toBe(HOME);
  });

  it("retries interrupted uploads and skips media that cannot be read", async () => {
    const { server, engine, pairAndApprove } = setup([photo("a", 1), photo("b", 2), photo("c", 3)]);
    server.failNextUploads = 2;
    server.rejectMedia.add("b");
    await pairAndApprove();
    expect(server.uploads.sort()).toEqual(["Camera/IMG_a.jpg", "Camera/IMG_c.jpg"]);
    expect(engine.status.message).toContain("1 could not be sent (Media could not be read)");
  });

  it("re-sends items deleted on the computer when Sync now is pressed, not on routine polls", async () => {
    const { server, engine, pairAndApprove, fire } = setup([photo("a", 1), photo("b", 2)]);
    await pairAndApprove();
    server.stored.delete("hash-a");
    await fire();
    expect(server.uploads).toEqual(["Camera/IMG_b.jpg", "Camera/IMG_a.jpg"]);

    engine.syncNow();
    await settle();
    expect(server.uploads).toEqual(["Camera/IMG_b.jpg", "Camera/IMG_a.jpg", "Camera/IMG_a.jpg"]);
    expect(engine.status.message).toContain("2 of 2 items are on your computer");
  });

  it("starts uploading the newest items before the whole library is fingerprinted", async () => {
    const items = Array.from({ length: 120 }, (_, index) => photo(`p${index}`, index));
    const { server, media, pairAndApprove } = setup(items);
    const fingerprintCallsAtFirstUpload: number[] = [];
    server.onUpload = () => fingerprintCallsAtFirstUpload.push(media.fingerprintCalls.length);
    await pairAndApprove();
    expect(fingerprintCallsAtFirstUpload[0]).toBe(1);
    expect(server.uploads[0]).toBe("Camera/IMG_p119.jpg");
    expect(server.uploads).toHaveLength(120);
  });

  it("syncs only the selected albums and picks up newly selected ones", async () => {
    const { server, media, engine, pairAndApprove } = setup(
      [photo("cam"), photo("shot")], { Screenshots: ["shot"] },
    );
    await pairAndApprove();
    expect(media.listCalls[0]).toEqual(["camera-roll"]);
    expect(server.uploads).toEqual(["Camera/IMG_cam.jpg"]);
    expect((await engine.availableAlbums()).map((album) => album.id)).toEqual(["camera-roll", "Screenshots"]);

    engine.setAlbums(["camera-roll", "Screenshots"]);
    await settle();
    expect(server.uploads).toEqual(["Camera/IMG_cam.jpg", "Camera/IMG_shot.jpg"]);
  });

  it("sends several items at once, but no more than the concurrency limit", async () => {
    const items = Array.from({ length: 7 }, (_, index) => photo(`p${index}`, index));
    const { server, engine, pairAndApprove } = setup(items);
    server.uploadLatencyMs = 5;
    await pairAndApprove();
    await vi.waitFor(() => expect(engine.status.phase).toBe("idle"));
    expect(server.uploads).toHaveLength(7);
    expect(server.maxInFlight).toBe(UPLOAD_CONCURRENCY);
  });

  it("reports per-folder progress and keeps confirmations while re-checking everything", async () => {
    const { server, engine, pairAndApprove } = setup(
      [photo("a", 1), photo("b", 2), photo("shot", 3)], { Screenshots: ["shot"] },
    );
    server.stored.set("hash-shot", 100);
    engine.setAlbums(["camera-roll", "Screenshots"]);
    await pairAndApprove();
    expect(engine.status.folders).toEqual({
      "camera-roll": { synced: 2, total: 2 }, Screenshots: { synced: 1, total: 1 },
    });

    server.stored.delete("hash-a");
    const seen: number[] = [];
    engine.changes.subscribe((status) => seen.push(status.folders["camera-roll"]?.synced ?? 0));
    engine.syncNow();
    await settle();
    expect(Math.min(...seen)).toBe(1);
    expect(engine.status.folders["camera-roll"]).toEqual({ synced: 2, total: 2 });
  });

  it("restores the pairing and device id after a restart", async () => {
    const { pairAndApprove, create, storage } = setup([photo("a")]);
    await pairAndApprove();
    const restarted = create();
    expect(restarted.paired).toBe(true);
    expect(storage.value?.deviceId).toBe("device-1");
    restarted.forget();
    expect(restarted.status.phase).toBe("unpaired");
    expect(storage.value?.connection).toBeNull();
  });
});
