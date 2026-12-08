import {
  buildFolderForest,
  dateSelectionLabel,
  type Album,
  type DateTreeNode,
  type Folder,
  type Person,
  type PhotoRatingLookup,
} from "@warble/library";
import type { DateIndex } from "./photo-list-controller";
import type { LibraryMode, SidebarTopic } from "./shell-fields";
import type { SyncDevice } from "@warble/sync";
import type { ShellState } from "./shell-state";

/** What the sidebar needs to know about photo analysis. */
export interface AnalysisProgress {
  readonly revision: number;
  isPending(path: string): boolean;
}

export type ContentKind = "welcome" | "albumsWelcome" | "peopleWelcome" | "empty" | "grid";

export interface SidebarView {
  mode: LibraryMode;
  topic: SidebarTopic;
  albumDropMode: boolean;
  allCount: number | null;
  favoriteCount: number | null;
  folders: Folder[];
  folderPhotoCounts: Readonly<Record<string, number>>;
  /** Folders (including parents) holding photos that analysis has yet to look at. */
  unanalyzedFolders: ReadonlySet<string>;
  selectedFolderId: string | null;
  dateNodes: DateTreeNode[];
  selectedDateKey: string | null;
  datesLoading: boolean;
  restoringCachedDates: boolean;
  hasPhotos: boolean;
  albums: Album[];
  selectedAlbumId: string | null;
  people: Person[];
  selectedPersonId: number | null;
  syncDevices: SyncDevice[];
  folderSyncDeviceNames: Readonly<Record<string, string[]>>;
  syncError: string;
}

const NO_FOLDERS: ReadonlySet<string> = new Set();

export class LibraryViewModel {
  private unanalyzedInputs: readonly unknown[] = [];
  private unanalyzed: ReadonlySet<string> = NO_FOLDERS;

  constructor(
    private readonly state: ShellState,
    private readonly dates: Pick<DateIndex, "nodes">,
    private readonly ratings: PhotoRatingLookup,
    private readonly analysis: AnalysisProgress = { revision: 0, isPending: () => false },
  ) {}

  get contentKind(): ContentKind {
    const state = this.state;
    if (!state.hasSelection) return "welcome";
    if (state.mode === "albums" && !state.selectedAlbumId) return "albumsWelcome";
    if (state.mode === "people" && state.selectedPersonId === null) return "peopleWelcome";
    return state.photos.length === 0 ? "empty" : "grid";
  }

  get breadcrumb(): string | null {
    const state = this.state;
    if (state.mode === "days") return "Days";
    if (state.mode === "folders") return state.selectedFolderName || null;
    return this.title;
  }

  get title(): string {
    const state = this.state;
    switch (state.mode) {
      case "favorites": return "Favorites";
      case "allPhotos": return "All Photos";
      case "days": return dateSelectionLabel(state.selectedDateKey);
      case "albums": return this.selectedAlbum?.name ?? "Albums";
      case "people": return this.selectedPerson ? this.selectedPerson.name ?? "Unnamed person" : "People";
      default: return state.selectedFolderName ?? "";
    }
  }

  get emptyMessage(): string {
    switch (this.state.mode) {
      case "favorites": return "No photos with at least one star yet.";
      case "allPhotos": return "No photos indexed yet.";
      case "days": return "No photos for this date.";
      case "albums": return "No photos in this album. Drag photos here to add them.";
      case "people": return "No photos for this person.";
      default: return "No photos in this folder.";
    }
  }

  get showsSubfolderToggle(): boolean {
    return this.state.mode === "folders";
  }

  get selectedAlbum(): Album | undefined {
    return this.state.albums.find((album) => album.id === this.state.selectedAlbumId);
  }

  get selectedPerson(): Person | undefined {
    return this.state.people.find((person) => person.id === this.state.selectedPersonId);
  }

  get menuAlbum(): Album | undefined {
    return this.state.albums.find((album) => album.id === this.state.albumMenu?.id);
  }

  get sidebar(): SidebarView {
    const state = this.state;
    const allCount = this.allCount;
    return {
      mode: state.mode,
      topic: state.sidebarTopic,
      albumDropMode: state.albumDropMode,
      allCount,
      favoriteCount: allCount === null ? null : this.favoriteCount,
      folders: this.visibleFolders(buildFolderForest(state.imports)),
      folderPhotoCounts: state.showHidden
        ? { ...state.folderPhotoCounts, ...this.allFolderCounts(state.libraryPhotos) }
        : state.folderPhotoCounts,
      unanalyzedFolders: this.unanalyzedFolders(),
      selectedFolderId: state.selectedFolderId,
      dateNodes: state.sidebarTopic === "days"
        ? this.dates.nodes(this.visiblePhotos(state.libraryPhotos))
        : [],
      selectedDateKey: state.selectedDateKey,
      datesLoading: state.filterMetadataLoading,
      restoringCachedDates: state.restoringCachedDates,
      hasPhotos: state.libraryPhotos.length > 0,
      albums: state.showHidden ? state.albums : state.albums.filter((album) => !album.hidden),
      selectedAlbumId: state.selectedAlbumId,
      people: state.people,
      selectedPersonId: state.selectedPersonId,
      syncDevices: state.syncDevices,
      folderSyncDeviceNames: state.syncDevices.reduce<Record<string, string[]>>((byPath, device) => {
        if (!device.destinationFolderId) return byPath;
        (byPath[device.destinationFolderId] ??= []).push(device.name);
        return byPath;
      }, {}),
      syncError: state.syncError,
    };
  }

  /** Unknown until every connected root reported its count. */
  private get allCount(): number | null {
    const counts = this.state.folderPhotoCounts;
    const roots = this.state.imports.filter((root) => root.available);
    return roots.every((root) => counts[root.id] !== undefined)
      ? this.visiblePhotos(this.state.libraryPhotos).length
      : null;
  }

  private get favoriteCount(): number {
    return this.visiblePhotos(this.state.libraryPhotos)
      .filter((photo) => this.ratings.get(photo.path).rating >= 1).length;
  }

  private visiblePhotos<T extends { hidden?: boolean }>(items: T[]): T[] {
    return this.state.showHidden ? items : items.filter((item) => !item.hidden);
  }

  private visibleFolders(folders: Folder[]): Folder[] {
    if (this.state.showHidden) return folders;
    return folders
      .filter((folder) => !folder.hidden)
      .map((folder) => ({ ...folder, children: this.visibleFolders(folder.children) }));
  }

  /** Recomputed only when the photos, their visibility or the analysis progress changed. */
  private unanalyzedFolders(): ReadonlySet<string> {
    const { libraryPhotos, showHidden } = this.state;
    const inputs = [libraryPhotos, showHidden, this.analysis.revision];
    if (inputs.every((input, index) => input === this.unanalyzedInputs[index])) return this.unanalyzed;
    this.unanalyzedInputs = inputs;
    const folders = new Set<string>();
    for (const photo of this.visiblePhotos(libraryPhotos)) {
      if (!this.analysis.isPending(photo.path)) continue;
      const parts = photo.path.split("/");
      for (let length = 1; length < parts.length; length++) folders.add(parts.slice(0, length).join("/"));
    }
    this.unanalyzed = folders.size === 0 ? NO_FOLDERS : folders;
    return this.unanalyzed;
  }

  private allFolderCounts(photos: readonly { path: string }[]): Readonly<Record<string, number>> {
    const counts: Record<string, number> = {};
    for (const photo of photos) {
      const parts = photo.path.split("/");
      for (let length = 1; length < parts.length; length++) {
        const key = parts.slice(0, length).join("/");
        counts[key] = (counts[key] ?? 0) + 1;
      }
    }
    return counts;
  }
}
