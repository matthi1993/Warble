import type { Person, PhotoFace, PeopleBackend } from "@warble/library";
import type { Dialogs } from "@app/platform/desktop";
import type { FullViewHost } from "./full-view-parts";

export class FaceOverlayController {
  visible = false;
  loading = false;
  faces: PhotoFace[] = [];
  people: Person[] = [];
  editingFaceId: number | null = null;
  private loadRequest = 0;

  constructor(
    private readonly host: Pick<FullViewHost, "requestUpdate">,
    private readonly path: () => string | null,
    private readonly backend: PeopleBackend,
    private readonly dialogs: Pick<Dialogs, "ask" | "message">,
  ) {}

  toggle(): void {
    this.visible = !this.visible;
    this.editingFaceId = null;
    if (this.visible) void this.load();
    else this.loading = false;
    this.host.requestUpdate();
  }

  photoChanged(): void {
    this.loadRequest++;
    this.faces = [];
    this.editingFaceId = null;
    this.loading = false;
    if (this.visible) void this.load();
  }

  edit(id: number): void {
    this.editingFaceId = this.editingFaceId === id ? null : id;
    this.host.requestUpdate();
  }

  async remove(id: number): Promise<void> {
    const confirmed = await this.dialogs.ask("Delete this detected face from the photo?", {
      title: "Delete face",
      kind: "warning",
      okLabel: "Delete",
    });
    if (!confirmed) return;
    try {
      await this.backend.deletePhotoFace(id);
      this.editingFaceId = null;
      await this.load();
    } catch (error) {
      console.error("Failed to delete detected face", error);
      await this.dialogs.message(`Failed to delete detected face: ${error}`, {
        title: "Delete face",
        kind: "error",
      });
    }
  }

  async assign(id: number, personId: number | null): Promise<void> {
    try {
      await this.backend.setPhotoFacePerson(id, personId);
      this.editingFaceId = null;
      await this.load();
    } catch (error) {
      console.error("Failed to change detected person", error);
      await this.dialogs.message(`Failed to change detected person: ${error}`, {
        title: "Change person",
        kind: "error",
      });
    }
  }

  private async load(): Promise<void> {
    const path = this.path();
    if (!path) {
      this.faces = [];
      this.host.requestUpdate();
      return;
    }
    const request = ++this.loadRequest;
    this.loading = true;
    this.host.requestUpdate();
    try {
      const [faces, people] = await Promise.all([
        this.backend.getPhotoFaces(path),
        this.backend.getPeople(false),
      ]);
      if (request !== this.loadRequest || path !== this.path()) return;
      this.faces = faces;
      this.people = people;
    } catch (error) {
      console.error("Failed to load detected faces", error);
      if (request === this.loadRequest) this.faces = [];
    } finally {
      if (request === this.loadRequest) {
        this.loading = false;
        this.host.requestUpdate();
      }
    }
  }
}
