import { afterEach, describe, expect, it, vi } from "vitest";
import { FavoriteEditRepository } from "../src/favorites/favorite-edit-repository";
import { FavoriteImages } from "../src/favorites/favorite-images";
import { groupByMonth, sortFavorites, type FavoritePhoto } from "../src/favorites/favorite-photo";
import { FavoritesController } from "../src/favorites/favorites-controller";
import { FavoritesFilterStore } from "../src/favorites/favorites-filter";
import { formatBytes } from "../src/favorites/format-bytes";
import { renderKey } from "../src/favorites/thumbnail-keys";
import type { FavoritesNative } from "../src/platform/favorites";

function photo(id: string, takenAt: string | null, partial: Partial<FavoritePhoto> = {}): FavoritePhoto {
  return {
    id, name: `${id}.jpg`, takenAt, version: "1", editsVersion: "1", file: `/f/${id}.jpg`, edits: null, effects: null,
    ...partial,
  };
}

describe("favorites", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("lists newest first and puts photos without a date last", () => {
    const sorted = sortFavorites([photo("a", null), photo("b", "2023-01-01T00:00:00"), photo("c", "2024-01-01T00:00:00")]);
    expect(sorted.map((entry) => entry.id)).toEqual(["c", "b", "a"]);
  });

  it("turns sidecar edits into photo edits keyed by favorite id", async () => {
    const repository = new FavoriteEditRepository();
    const frame = { size: 12, color: "white", radius: 0 };
    repository.setPhotos([
      photo("a", null, { edits: { tone: { exposure: 1 }, frameMode: "custom", frame }, effects: { grain: { amount: 0.3 } } }),
      photo("b", null),
    ]);

    const edits = await repository.getPhotoEdits();
    expect(edits).toEqual([{
      path: "a", crop: null, tone: { exposure: 1 }, curve: null, color: null,
      styleMode: "global", style: null, frameMode: "custom", frame,
    }]);
    expect(JSON.parse((await repository.getPhotoEffects())!)).toEqual({ a: { grain: { amount: 0.3 } } });
  });

  it("keeps viewer HD bitmaps separate from owned thumbnails and list refreshes", async () => {
    const thumbnail = { close: vi.fn() } as unknown as ImageBitmap;
    const hd = { close: vi.fn() } as unknown as ImageBitmap;
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true, status: 200, blob: async () => new Blob(),
    }));
    vi.stubGlobal("createImageBitmap", vi.fn()
      .mockResolvedValueOnce(thumbnail)
      .mockResolvedValueOnce(hd));
    const images = new FavoriteImages((file) => `asset://${file}`);
    images.setPhotos([photo("a", null)]);

    const preview = await images.loadThumbnail("a").promise;
    const full = await images.loadHd("a");
    preview.close();
    images.setPhotos([photo("a", null, { version: "2" })]);

    expect(preview).toBe(thumbnail);
    expect(full).toBe(hd);
    expect(hd.close).not.toHaveBeenCalled();
  });

  it("orders like the library: by capture day, then time, and groups by month", () => {
    const sorted = sortFavorites([
      photo("old", "2024-03-30 09:00:00", { dateTaken: "2024-03-30" }),
      photo("none", null, { dateTaken: null }),
      photo("late", "2024-04-02 18:00:00", { dateTaken: "2024-04-02" }),
      photo("early", "2024-04-02 08:00:00", { dateTaken: "2024-04-02" }),
      photo("dayOnly", "2024-04-02", { dateTaken: "2024-04-02" }),
    ]);

    expect(sorted.map((entry) => entry.id)).toEqual(["late", "early", "dayOnly", "old", "none"]);
    expect(groupByMonth(sorted).map((group) => [group.month, group.start, group.photos.length])).toEqual([
      ["2024-04", 0, 3], ["2024-03", 3, 1], [null, 4, 1],
    ]);
  });

  it("keeps desktop edits and presets read-only on the phone", async () => {
    const original = photo("a", null, { edits: { tone: { exposure: 1 } } });
    const first = new FavoriteEditRepository();
    first.setPhotos([original, photo("b", null)]);
    first.setPresets("[1]");

    await first.setPhotoEdit({ path: "a", crop: null, tone: { exposure: 2 } as never, curve: null, color: null });
    await first.setPhotoEffects(JSON.stringify({ b: { grain: { amount: 0.5 } } }));
    await first.setPostProcessPresets("[2]");

    expect((await first.getPhotoEdits())[0].tone).toEqual({ exposure: 1 });
    expect(JSON.parse((await first.getPhotoEffects())!)).toEqual({});
    expect(await first.getPostProcessPresets()).toBe("[1]");
  });

  it("keeps desktop edits when the phone asks to clear one", async () => {
    const repository = new FavoriteEditRepository();
    repository.setPhotos([photo("a", null, { edits: { tone: { exposure: 1 } } })]);

    await repository.clearPhotoEdit("a");

    expect((await repository.getPhotoEdits())[0].tone).toEqual({ exposure: 1 });
  });

  it("renders a thumbnail again only when the image or what is drawn on it changes", () => {
    const a = photo("a", null);
    expect(renderKey(a, "x")).toBe(renderKey(a, "x"));
    expect(renderKey(a, "x")).not.toBe(renderKey(a, "y"));
    expect(renderKey(a, "x")).not.toBe(renderKey({ ...a, version: "2" }, "x"));
  });

  it("writes how much space the favorites take", () => {
    expect([0, 950, 12_400_000, 1_500_000_000].map(formatBytes)).toEqual(["0 MB", "950 B", "12.4 MB", "1.5 GB"]);
  });

  it("keeps the favorites choice on the phone and ignores invalid saved values", () => {
    const saved = new Map<string, string>();
    const storage = { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => void saved.set(key, value) };
    const filter = new FavoritesFilterStore(storage);
    expect(filter.value).toEqual({ minRating: 2, labels: [] });

    filter.set({ minRating: 0, labels: ["red", "blue"] });

    expect(new FavoritesFilterStore(storage).value).toEqual({ minRating: 0, labels: ["blue", "red"] });
    saved.set("warble-lark-favorites-filter-v1", JSON.stringify({ minRating: 9, labels: ["pink", "green"] }));
    expect(new FavoritesFilterStore(storage).value).toEqual({ minRating: 2, labels: ["green"] });
  });

  describe("controller", () => {
    function setup() {
      // The thumbnail renderer creates its canvas up front.
      vi.stubGlobal("document", { createElement: () => ({}) });
      const sync = vi.fn<FavoritesNative["sync"]>().mockResolvedValue({ changed: true, synced: 0, total: 0 });
      const native: FavoritesNative = {
        sync,
        list: async () => ({ items: [], bytes: 0 }),
        fileUrl: (file) => file,
      };
      const controller = new FavoritesController(
        native, null, new FavoritesFilterStore(null), { render: vi.fn() },
      );
      return { controller, sync };
    }

    it("asks for the photos the phone chose", async () => {
      const { controller, sync } = setup();
      controller.filter.set({ minRating: 4, labels: ["green"] });

      await controller.sync({ endpoint: "http://pc", token: "t" });

      expect(sync).toHaveBeenCalledWith("http://pc", "t", { minRating: 4, labels: ["green"] }, expect.any(Function));
    });

    it("syncs again when the choice changes during a sync", async () => {
      const { controller, sync } = setup();
      let release: () => void = () => {};
      sync.mockImplementationOnce(() => new Promise((resolve) => {
        release = () => resolve({ changed: false, synced: 0, total: 0 });
      }));
      const target = { endpoint: "http://pc", token: "t" };

      const first = controller.sync(target);
      controller.filter.set({ minRating: 5 });
      void controller.sync(target);
      release();
      await first;

      expect(sync).toHaveBeenCalledTimes(2);
      expect(sync.mock.calls[1][2]).toEqual({ minRating: 5, labels: [] });
    });

    it("renders an already-synced thumbnail without contacting the computer", async () => {
      const synced = photo("a", "2024-04-02T12:00:00");
      const sync = vi.fn<FavoritesNative["sync"]>();
      const native: FavoritesNative = {
        sync,
        list: async () => ({ items: [synced], bytes: 123 }),
        fileUrl: (file) => file,
      };
      const render = vi.fn().mockResolvedValue(new Blob(["thumbnail"], { type: "image/jpeg" }));
      const controller = new FavoritesController(
        native, null, new FavoritesFilterStore(null), { render },
      );

      await controller.start();
      await vi.waitFor(() => expect(render).toHaveBeenCalledWith(synced));
      await vi.waitFor(() => expect(controller.view.thumbnails.a).toBeTypeOf("string"));

      expect(sync).not.toHaveBeenCalled();
      expect(controller.view.loaded).toBe(true);
    });

    it("loads presets received with the desktop favorites mirror", async () => {
      const presets = JSON.stringify({
        groups: ["Looks"],
        parents: {},
        presets: [{ id: "film", name: "Film", group: "Looks", values: {} }],
      });
      const native: FavoritesNative = {
        sync: vi.fn(),
        list: async () => ({ items: [], bytes: 0, presets }),
        fileUrl: (file) => file,
      };
      const controller = new FavoritesController(
        native, null, new FavoritesFilterStore(null), { render: vi.fn() },
      );

      await controller.start();

      expect(controller.editing.presets.presets.map((preset) => preset.name)).toEqual(["Film"]);
      expect(controller.editing.presets.groups).toEqual(["Looks"]);
      expect(controller.view.presetCount).toBe(1);
    });

    it("retries a thumbnail that could not be rendered during the previous local reload", async () => {
      const synced = photo("a", "2024-04-02T12:00:00");
      const native: FavoritesNative = {
        sync: vi.fn(),
        list: async () => ({ items: [synced], bytes: 123 }),
        fileUrl: (file) => file,
      };
      const render = vi.fn()
        .mockRejectedValueOnce(new Error("temporarily unavailable"))
        .mockResolvedValueOnce(new Blob(["thumbnail"], { type: "image/jpeg" }));
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const controller = new FavoritesController(
        native, null, new FavoritesFilterStore(null), { render },
      );

      await controller.start();
      await vi.waitFor(() => expect(render).toHaveBeenCalledTimes(1));
      await controller.reload();
      await vi.waitFor(() => expect(render).toHaveBeenCalledTimes(2));
      await vi.waitFor(() => expect(controller.view.thumbnails.a).toBeTypeOf("string"));

      warn.mockRestore();
    });
  });
});
