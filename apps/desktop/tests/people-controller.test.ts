import { describe, expect, it } from "vitest";
import type { PeopleBackend, Person, Photo } from "@warble/library";
import { PeopleController } from "@app/shell/people-controller";
import { createShellFixture, Deferred, paths, photo, settle } from "./support/shell-fakes";

function person(id: number, name: string | null): Person {
  return { id, name, photoCount: 2, faceCount: 2, avatar: null };
}

function peopleFixture(initial: Person[]) {
  const fixture = createShellFixture();
  let people = initial;
  const photoRequests: { id: number; answer: Deferred<Photo[]> }[] = [];
  const renames: [number, string][] = [];
  let renameResult: (id: number) => number = (id) => id;
  let renameFails = false;
  const backend: PeopleBackend = {
    getPeople: async () => people,
    renamePerson: async (id, name) => {
      if (renameFails) throw new Error("locked");
      renames.push([id, name]);
      return renameResult(id);
    },
    getPersonPhotos: (id) => {
      const answer = new Deferred<Photo[]>();
      photoRequests.push({ id, answer });
      return answer.promise;
    },
    getPhotoFaces: async () => [],
    deletePhotoFace: async () => {},
    setPhotoFacePerson: async () => {},
    onPeopleChanged: async () => () => {},
  };
  const controller = new PeopleController(fixture.state, backend, fixture.photoList, fixture.sections);
  return {
    ...fixture,
    controller,
    photoRequests,
    renames,
    setPeople: (next: Person[]) => (people = next),
    mergeInto: (id: number) => (renameResult = () => id),
    failRename: () => (renameFails = true),
  };
}

describe("PeopleController", () => {
  it("shows the photos of the selected person and ignores an answer for a person left behind", async () => {
    const { controller, state, photoRequests } = peopleFixture([person(1, "Anna"), person(2, null)]);
    await controller.load();
    controller.select(1);
    controller.select(2);
    expect(state).toMatchObject({ mode: "people", selectedPersonId: 2, sidebarTopic: "people" });

    photoRequests[0].answer.resolve([photo("root/anna.jpg")]);
    photoRequests[1].answer.resolve([photo("root/other.jpg")]);
    await settle();
    expect(paths(state.photos)).toEqual(["root/other.jpg"]);
  });

  it("renames through the dialog and follows the person when a name merges two people", async () => {
    const { controller, state, renames, mergeInto, setPeople, photoRequests } = peopleFixture([
      person(1, "Anna"),
      person(2, null),
    ]);
    await controller.load();
    controller.select(2);
    controller.openDialog(2);
    expect(state.personDialog?.id).toBe(2);

    mergeInto(1);
    setPeople([person(1, "Anna")]);
    const saved = controller.save("  anna ");
    await settle();
    photoRequests[photoRequests.length - 1].answer.resolve([photo("root/anna.jpg")]);
    await saved;
    expect(renames).toEqual([[2, "anna"]]);
    expect(state).toMatchObject({ personDialog: null, selectedPersonId: 1 });
    expect(state.people.map((p) => p.id)).toEqual([1]);
    expect(photoRequests[photoRequests.length - 1].id).toBe(1);
  });

  it("keeps the dialog open and reports a failed rename", async () => {
    const { controller, state, failRename } = peopleFixture([person(1, null)]);
    await controller.load();
    controller.openDialog(1);
    failRename();
    await controller.save("Anna");
    expect(state.personDialog?.id).toBe(1);
    expect(state.personError).toBe("Error: locked");
  });

  it("leaves a person that disappeared from the list", async () => {
    const { controller, state, setPeople } = peopleFixture([person(1, "Anna")]);
    await controller.load();
    controller.select(1);
    setPeople([]);
    await controller.load();
    expect(state.selectedPersonId).toBeNull();
    expect(state.photos).toEqual([]);
  });
});
