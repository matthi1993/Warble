import { DisposableBag } from "@warble/core";
import type { PeopleBackend } from "@warble/library";
import type { PhotoListController } from "./photo-list-controller";
import type { ShellState } from "./shell-state";
import type { SidebarSectionsController } from "./sidebar-sections-controller";

/** The people found in photos: listing, showing one person's photos, and naming. */
export class PeopleController {
  private photoRequest = 0;
  private readonly subscriptions = new DisposableBag();

  constructor(
    private readonly state: ShellState,
    private readonly backend: PeopleBackend,
    private readonly photoList: Pick<PhotoListController, "setPhotos">,
    private readonly sections: SidebarSectionsController,
  ) {}

  async subscribe(): Promise<void> {
    this.subscriptions.add(await this.backend.onPeopleChanged(() => void this.refresh()));
  }

  dispose(): void {
    this.subscriptions.dispose();
  }

  /** Reloads the list, and the shown person's photos when one is open. */
  async refresh(): Promise<void> {
    await this.load();
    if (this.state.mode === "people") await this.refreshPhotos();
  }

  async load(): Promise<void> {
    const state = this.state;
    try {
      const people = await this.backend.getPeople(state.showHidden);
      state.change({ people });
      if (state.mode === "people" && state.selectedPersonId !== null && !people.some((p) => p.id === state.selectedPersonId)) {
        this.clearSelection();
      }
    } catch (error) {
      console.error("Failed to load people", error);
    }
  }

  select(id: number): void {
    this.sections.select("people");
    this.state.change({
      mode: "people",
      selectedFolderId: null,
      selectedFolderName: null,
      selectedPersonId: id,
    });
    this.photoList.setPhotos([], false);
    this.state.change({ selectedPhoto: null, fullViewIndex: null, detailOpen: false, mobileSidebarOpen: false });
    void this.refreshPhotos();
  }

  async refreshPhotos(): Promise<void> {
    const state = this.state;
    const id = state.selectedPersonId;
    if (id === null || state.mode !== "people") return;
    const request = ++this.photoRequest;
    try {
      const photos = await this.backend.getPersonPhotos(id);
      if (request !== this.photoRequest || state.mode !== "people" || state.selectedPersonId !== id) return;
      this.photoList.setPhotos(photos);
      if (!state.selectedPhoto) return;
      const selectedPath = state.selectedPhoto.path;
      state.change({ selectedPhoto: state.photos.find((photo) => photo.path === selectedPath) ?? null });
    } catch (error) {
      console.error("Failed to load person photos", error);
    }
  }

  openDialog(id: number): void {
    const person = this.state.people.find((item) => item.id === id);
    if (person) this.state.change({ personError: "", personDialog: person });
  }

  closeDialog(): void {
    this.state.change({ personDialog: null });
  }

  /** Names the person in the dialog. A name another person has merges the two. */
  async save(rawName: string): Promise<void> {
    const state = this.state;
    const person = state.personDialog;
    if (!person) return;
    try {
      const remaining = await this.backend.renamePerson(person.id, rawName.trim());
      state.change({
        personDialog: null,
        selectedPersonId: state.selectedPersonId === person.id ? remaining : state.selectedPersonId,
      });
      await this.refresh();
    } catch (error) {
      state.change({ personError: String(error) });
    }
  }

  private clearSelection(): void {
    this.photoRequest++;
    this.state.change({ selectedPersonId: null, selectedPhoto: null, fullViewIndex: null });
    this.photoList.setPhotos([], false);
  }
}
