import type { Unsubscribe } from "@warble/core";
import type { Person } from "../people/person";
import type { Photo } from "../photo/photo";

export interface PeopleBackend {
  /** People worth listing, named ones first. Hidden photos are left out unless asked for. */
  getPeople(includeHidden: boolean): Promise<Person[]>;
  /** Names a person; an empty name clears it. A name another person has merges the two. Resolves to the remaining person's id. */
  renamePerson(id: number, name: string): Promise<number>;
  getPersonPhotos(id: number): Promise<Photo[]>;
  /** Fires when faces were grouped again or a person changed. */
  onPeopleChanged(listener: () => void): Promise<Unsubscribe>;
}
