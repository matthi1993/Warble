import type { Unsubscribe } from "@warble/core";
import { findFolderByPath, type Folder } from "@warble/library";
import type { AppContext } from "@app/composition/app-context";
import { AlbumsController } from "./albums-controller";
import { AppViewController } from "./app-view-controller";
import { BrowserEnvironment } from "./browser-environment";
import { ContextMenusController } from "./context-menus-controller";
import { DevicesController } from "./devices-controller";
import { FolderCountsController } from "./folder-counts-controller";
import { FolderEventsController } from "./folder-events-controller";
import { FolderScanTasks } from "./folder-scan-tasks";
import { FolderSelectionController } from "./folder-selection-controller";
import { FoldersController } from "./folders-controller";
import { LibraryNavigationController } from "./library-navigation-controller";
import { LibraryPhotosController } from "./library-photos-controller";
import { LibraryViewModel } from "./library-view-model";
import { PanelsController } from "./panels-controller";
import { PeopleController } from "./people-controller";
import { PhotoChangesController } from "./photo-changes-controller";
import { PhotoDataSync } from "./photo-data-sync";
import { PhotoDragController } from "./photo-drag-controller";
import { PhotoIndexController } from "./photo-index-controller";
import { PhotoListController } from "./photo-list-controller";
import { PhotoViewController } from "./photo-view-controller";
import { ShellState, type ShellChanges, type UpdateHost } from "./shell-state";
import type { ShellViews } from "./shell-views";
import { ShortcutsController } from "./shortcuts-controller";
import { SidebarSectionsController } from "./sidebar-sections-controller";
import { ThumbnailCacheController } from "./thumbnail-cache-controller";
import { WindowController } from "./window-controller";

export type ShellServices = Pick<AppContext, "platform" | "library" | "editing" | "media" | "tasks" | "busy">;

export class Shell {
  private hiddenResetTimer: number | null = null;
  readonly environment = new BrowserEnvironment();
  readonly state: ShellState;
  readonly viewModel: LibraryViewModel;
  readonly sections: SidebarSectionsController;
  readonly panels: PanelsController;
  readonly photoList: PhotoListController;
  readonly photoView: PhotoViewController;
  readonly albums: AlbumsController;
  readonly people: PeopleController;
  readonly libraryPhotos: LibraryPhotosController;
  readonly navigation: LibraryNavigationController;
  readonly folderSelection: FolderSelectionController;
  readonly folders: FoldersController;
  readonly photoChanges: PhotoChangesController;
  readonly menus: ContextMenusController;
  readonly drag: PhotoDragController;
  readonly windowControl: WindowController;
  readonly devices: DevicesController;
  readonly shortcuts: ShortcutsController;
  private readonly counts: FolderCountsController;
  private readonly folderEvents: FolderEventsController;
  private readonly photoIndex: PhotoIndexController;
  private readonly thumbnailCache: ThumbnailCacheController;
  private readonly appView: AppViewController;
  private stopRatingUpdates: Unsubscribe | null = null;
  private stopAnalysisUpdates: Unsubscribe | null = null;

  constructor(views: ShellViews, host: UpdateHost, private readonly services: ShellServices) {
    const { platform, library, editing, media, tasks, busy } = services;
    const backend = platform.library;
    const { processing: pipeline, dates, ratings } = library;
    const environment = this.environment;
    const state = (this.state = new ShellState(host));
    const photoData = new PhotoDataSync(editing.photoEdits, ratings, library.variants);

    this.viewModel = new LibraryViewModel(state, dates, ratings, library.analysis);
    this.sections = new SidebarSectionsController(state);
    this.panels = new PanelsController(state, environment);
    this.photoList = new PhotoListController(state, pipeline, dates, ratings);
    this.photoView = new PhotoViewController(state, views);
    this.albums = new AlbumsController(state, backend, platform.dialogs, this.photoList, this.sections);
    this.people = new PeopleController(state, backend, this.photoList, this.sections);
    this.libraryPhotos = new LibraryPhotosController(
      state, backend, pipeline, dates, this.photoList, this.albums, this.people,
    );
    this.navigation = new LibraryNavigationController(state, this.photoList, this.libraryPhotos, this.sections);
    this.folderSelection = new FolderSelectionController(state, backend, this.photoList, this.sections);
    this.counts = new FolderCountsController(state, backend, this.folderSelection);
    this.folders = new FoldersController(
      state,
      backend,
      platform.dialogs,
      busy,
      environment,
      photoData,
      this.folderSelection,
    );
    this.folderEvents = new FolderEventsController(
      state,
      backend,
      new FolderScanTasks(tasks),
      this.folders,
      this.folderSelection,
      this.photoList,
      this.counts,
      this.libraryPhotos,
    );
    this.photoIndex = new PhotoIndexController(
      state,
      backend,
      media,
      pipeline,
      dates,
      views,
      photoData,
      this.counts,
      this.libraryPhotos,
      this.folderSelection,
      library.analysis,
      this.people,
    );
    this.thumbnailCache = new ThumbnailCacheController(platform.images, media.thumbnails, views);
    this.photoChanges = new PhotoChangesController(
      state,
      backend,
      pipeline,
      this.photoList,
      this.counts,
      this.albums,
      this.libraryPhotos,
      views,
      this.people,
    );
    this.appView = new AppViewController(state, platform.settings, this.folderSelection);
    this.menus = new ContextMenusController(state, backend, views);
    this.drag = new PhotoDragController(state, environment, views, this.albums);
    this.windowControl = new WindowController(state, platform.window, environment, views);
    this.devices = new DevicesController(
      state,
      platform.sync,
      backend,
      platform.dialogs,
      this.folderSelection,
    );
    this.shortcuts = new ShortcutsController(
      state,
      views,
      environment,
      ratings,
      this.albums,
      this.people,
      this.menus,
      this.photoView,
      this.windowControl,
    );
  }

  async start(): Promise<void> {
    const { ratings, variants } = this.services.library;
    void this.albums.load();
    void this.people.load();
    this.stopRatingUpdates = ratings.subscribe((path) => this.photoList.ratingChanged(path));
    // The sidebar marks folders that still have photos to analyse.
    this.stopAnalysisUpdates = this.services.library.analysis.subscribe(() => this.state.refresh());
    await this.folderEvents.subscribe();
    await this.photoIndex.subscribe();
    await this.people.subscribe();
    this.thumbnailCache.subscribe();
    await this.folders.loadImported();
    void variants.load();
    void ratings.load();
    await this.folderSelection.restoreLast();
    await this.appView.restore();
    await this.devices.start();
    this.state.change({ showHidden: false });
    this.hiddenResetTimer = window.setInterval(() => this.setShowHidden(false), 30 * 60 * 1000);
  }

  stop(): void {
    this.folderEvents.dispose();
    this.photoIndex.dispose();
    this.people.dispose();
    this.thumbnailCache.dispose();
    this.stopRatingUpdates?.();
    this.stopRatingUpdates = null;
    this.stopAnalysisUpdates?.();
    this.stopAnalysisUpdates = null;
    this.photoList.stopBackgroundWork();
    this.services.media.thumbnailWarmup.stop();
    this.devices.stop();
    if (this.hiddenResetTimer !== null) window.clearInterval(this.hiddenResetTimer);
    this.hiddenResetTimer = null;
  }

  afterUpdate(changes: ShellChanges): void {
    if (changes.has("libraryPhotos")) this.services.library.analysis.sync(this.state.libraryPhotos);
    if (changes.has("libraryPhotos")) {
      this.services.media.thumbnailWarmup.sync(this.state.libraryPhotos.map(({ path }) => path));
    }
    if (changes.has("imports")) {
      void this.counts.refresh();
      this.counts.indexNewRoots();
      void this.libraryPhotos.refresh();
    }
    const previousFullViewIndex = changes.get("fullViewIndex");
    const fullViewWasOpen = previousFullViewIndex !== undefined && previousFullViewIndex !== null;
    if (fullViewWasOpen && this.state.fullViewIndex === null) this.photoList.startBackgroundWork();
    if (changes.has("photos") || changes.has("selectedPhoto") || changes.has("fullViewIndex")) {
      this.photoView.syncFullView();
    }
    this.appView.persistChanges(changes);
  }

  setShowHidden(show: boolean): void {
    this.state.change({ showHidden: show });
    this.photoList.visibilityChanged();
    if (!show) this.clearHiddenSelection();
    void this.people.refresh();
  }

  async refreshHiddenItems(): Promise<void> {
    await Promise.all([
      this.folders.loadImported(),
      this.albums.load(),
      this.people.load(),
      this.libraryPhotos.refresh(),
      this.counts.refresh(),
    ]);
    if (this.state.mode === "folders") await this.folderSelection.refreshFromIndex();
    if (this.state.mode === "albums") await this.albums.refreshPhotos();
    if (this.state.mode === "people") await this.people.refreshPhotos();
    if (!this.state.showHidden) this.clearHiddenSelection();
  }

  private findFolder(id: string): Folder | undefined {
    return findFolderByPath(this.state.imports, id) ?? undefined;
  }

  private clearHiddenSelection(): void {
    if (
      this.state.mode === "folders" &&
      this.state.selectedFolderId &&
      this.findFolder(this.state.selectedFolderId)?.hidden
    ) {
      this.folderSelection.clear();
    }
    if (
      this.state.mode === "albums" &&
      this.state.selectedAlbumId &&
      this.state.albums.find((album) => album.id === this.state.selectedAlbumId)?.hidden
    ) {
      this.state.change({ selectedAlbumId: null, selectedPhoto: null, fullViewIndex: null });
      this.photoList.setPhotos([], false);
    }
  }
}
