import { getMonthGroups, type Photo } from "@warble/library";
import type { ShellState } from "./shell-state";
import type { GridView } from "./shell-views";

export class PhotoViewController {
  constructor(
    private readonly state: ShellState,
    private readonly grid: { grid(): GridView | null },
  ) {}

  select(path: string | null): void {
    this.state.change({ selectedPhoto: this.state.photos.find((photo) => photo.path === path) ?? null });
  }

  setGridSelection(paths: string[]): void {
    this.state.change({ gridSelectionPaths: paths });
  }

  open(path: string): void {
    const photos = this.navigationPhotos();
    const index = photos.findIndex((photo) => photo.path === path);
    if (index >= 0) this.showInFullView(photos, index);
  }

  openSelected(): void {
    const state = this.state;
    const selected = state.selectedPhoto;
    const photos = this.navigationPhotos();
    const index = selected ? photos.findIndex((photo) => photo.path === selected.path) : 0;
    if (index >= 0 && index < photos.length) this.showInFullView(photos, index);
  }

  openForPresentation(): void {
    const state = this.state;
    const photos = this.navigationPhotos();
    const selectedIndex = photos.findIndex((photo) => photo.path === state.selectedPhoto?.path);
    const index = selectedIndex >= 0 ? selectedIndex : 0;
    if (photos.length === 0) return;
    state.change({ selectedPhoto: photos[index], fullViewPhotos: photos, fullViewIndex: index });
  }

  navigate(index: number): void {
    const state = this.state;
    const photos = this.openPhotos();
    if (index < 0 || index >= photos.length) return;
    state.change({ fullViewIndex: index, selectedPhoto: photos[index] });
  }

  closeFullView(): void {
    this.state.change({ fullViewIndex: null, fullViewPhotos: [], immersiveView: false });
  }

  /**
   * Keeps the open sequence on the grid's filtered, newest-first order and follows the selected photo,
   * since other controllers (restore, metadata refreshes, deletes) only know the unfiltered list.
   */
  syncFullView(): void {
    const state = this.state;
    if (state.fullViewIndex === null) return;
    const photos = this.navigationPhotos();
    if (photos.length === 0) return;
    const selectedPath = state.selectedPhoto?.path;
    const found = photos.findIndex((photo) => photo.path === selectedPath);
    const index = found >= 0 ? found : Math.min(state.fullViewIndex, photos.length - 1);
    const current = state.fullViewPhotos;
    const samePhotos = photos.length === current.length && photos.every((photo, i) => photo === current[i]);
    state.change({
      ...(samePhotos ? {} : { fullViewPhotos: photos }),
      fullViewIndex: index,
      selectedPhoto: photos[index],
    });
  }

  setEditPanelOpen(open: boolean): void {
    this.state.change({ editPanelOpen: open });
  }

  private navigationPhotos(): Photo[] {
    return (
      this.grid.grid()?.getNavigationPhotos() ??
      getMonthGroups(this.state.photos).flatMap((group) => group.photos)
    );
  }

  private openPhotos(): Photo[] {
    return this.state.fullViewPhotos.length > 0 ? this.state.fullViewPhotos : this.state.photos;
  }

  private showInFullView(photos: Photo[], index: number): void {
    this.state.change({
      detailOpen: false,
      immersiveView: false,
      selectedPhoto: photos[index],
      fullViewPhotos: photos,
      fullViewIndex: index,
    });
  }
}
