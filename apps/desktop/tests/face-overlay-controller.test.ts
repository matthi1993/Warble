import { describe, expect, it, vi } from "vitest";
import type { PeopleBackend, PhotoFace } from "@warble/library";
import { FaceOverlayController } from "@app/views/full-view/face-overlay-controller";
import { settle } from "./support/full-view-fakes";

const face: PhotoFace = {
  id: 7,
  path: "root/a.jpg",
  x: 0.1,
  y: 0.2,
  w: 0.3,
  h: 0.4,
  personId: 2,
  personName: "Anna",
};

function fixture() {
  let faces = [face];
  const backend: PeopleBackend = {
    getPeople: vi.fn(async () => []),
    renamePerson: vi.fn(),
    getPersonPhotos: vi.fn(),
    getPhotoFaces: vi.fn(async () => faces),
    deletePhotoFace: vi.fn(async () => {
      faces = [];
    }),
    setPhotoFacePerson: vi.fn(async (id, personId) => {
      faces = faces.map((item) => item.id === id ? { ...item, personId, personName: personId ? "Ben" : null } : item);
    }),
    onPeopleChanged: vi.fn(async () => () => {}),
  };
  const dialogs = {
    ask: vi.fn(async () => true),
    message: vi.fn(async () => {}),
  };
  const host = { requestUpdate: vi.fn() };
  const controller = new FaceOverlayController(host, () => "root/a.jpg", backend, dialogs);
  return { backend, dialogs, controller };
}

describe("FaceOverlayController", () => {
  it("loads the current photo's faces only after faces are shown", async () => {
    const { backend, controller } = fixture();
    controller.toggle();
    await settle();
    expect(controller.visible).toBe(true);
    expect(controller.faces).toEqual([face]);
    expect(backend.getPhotoFaces).toHaveBeenCalledWith("root/a.jpg");

    controller.toggle();
    expect(controller.visible).toBe(false);
  });

  it("deletes a face and changes its person through the face backend", async () => {
    const { backend, dialogs, controller } = fixture();
    controller.toggle();
    await settle();

    await controller.assign(face.id, 3);
    expect(controller.faces[0]).toMatchObject({ personId: 3, personName: "Ben" });

    await controller.remove(face.id);
    expect(dialogs.ask).toHaveBeenCalledOnce();
    expect(backend.deletePhotoFace).toHaveBeenCalledWith(face.id);
    expect(controller.faces).toEqual([]);
  });
});
