import type { Unsubscribe } from "@warble/core";
import type { Person, PhotoFace } from "../people/person";
import type { Photo } from "../photo/photo";

export interface PeopleBackend {
  /** People worth listing, ordered by photo count. Hidden photos are left out unless asked for. */
  getPeople(includeHidden: boolean): Promise<Person[]>;
  /** Names a person; an empty name clears it. A name another person has merges the two. Resolves to the remaining person's id. */
  renamePerson(id: number, name: string): Promise<number>;
  getPersonPhotos(id: number): Promise<Photo[]>;
  /** Detected faces in one photo, in reading order. */
  getPhotoFaces(path: string): Promise<PhotoFace[]>;
  deletePhotoFace(id: number): Promise<void>;
  setPhotoFacePerson(id: number, personId: number | null): Promise<void>;
  /** Fires when faces were grouped again or a person changed. */
  onPeopleChanged(listener: () => void): Promise<Unsubscribe>;
}
