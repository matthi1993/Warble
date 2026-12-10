import type { Album, Folder, Person, Photo } from "@warble/library";
import type { PairingPayload, SyncDevice } from "@warble/sync";

export type LibraryMode = "folders" | "allPhotos" | "favorites" | "days" | "albums" | "people";
export type SidebarSection = "folders" | "days" | "albums" | "people" | "devices";
export type SidebarTopic = LibraryMode | "devices";

export interface PhotoMenu {
  path: string;
  filename: string;
  paths: string[];
  hidden: boolean;
  x: number;
  y: number;
}

export interface FolderMenu {
  folderId: string;
  path: string;
  name: string;
  isRoot: boolean;
  available: boolean;
  hidden: boolean;
  x: number;
  y: number;
}

export interface AlbumMenu {
  id: string;
  x: number;
  y: number;
}

export class ShellFields {
  readonly imports: Folder[] = [];
  readonly folderPhotoCounts: Readonly<Record<string, number>> = {};
  readonly pendingRestoreFolderPath: string | null = null;

  readonly mode: LibraryMode = "folders";
  readonly selectedFolderId: string | null = null;
  readonly selectedFolderName: string | null = null;
  readonly selectedAlbumId: string | null = null;
  readonly selectedPersonId: number | null = null;
  readonly selectedDateKey: string | null = null;
  readonly includeSubfolders: boolean = false;

  readonly photos: Photo[] = [];
  readonly sourcePhotos: Photo[] = [];
  readonly libraryPhotos: Photo[] = [];
  readonly showHidden: boolean = false;
  readonly restoringCachedDates: boolean = false;
  readonly filterMetadataLoading: boolean = false;

  readonly selectedPhoto: Photo | null = null;
  readonly gridSelectionPaths: string[] = [];
  readonly fullViewPhotos: Photo[] = [];
  readonly fullViewIndex: number | null = null;
  readonly editPanelOpen: boolean = false;
  readonly windowFullscreen: boolean = false;
  readonly immersiveView: boolean = false;

  readonly sidebarTopic: SidebarTopic = "folders";
  readonly sidebarCollapsed: boolean = false;
  readonly detailCollapsed: boolean = false;
  readonly mobileSidebarOpen: boolean = false;
  readonly detailOpen: boolean = false;

  readonly albums: Album[] = [];
  readonly albumDialog: Album | "new" | null = null;
  readonly albumError: string = "";
  readonly albumDropMode: boolean = false;
  readonly people: Person[] = [];
  readonly personDialog: Person | null = null;
  readonly personError: string = "";
  readonly photoDragLabel: string | null = null;

  readonly photoMenu: PhotoMenu | null = null;
  readonly folderMenu: FolderMenu | null = null;
  readonly albumMenu: AlbumMenu | null = null;
  readonly metadataPaths: string[] = [];
  readonly syncDevices: SyncDevice[] = [];
  readonly syncPairing: PairingPayload | null = null;
  readonly syncError: string = "";
}
