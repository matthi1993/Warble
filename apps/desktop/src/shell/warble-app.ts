import { LitElement, html } from "lit";
import { customElement } from "lit/decorators.js";
import { app } from "@app/composition/app";
import "@app/views/detail";
import "@app/views/full-view";
import "@app/views/grid";
import "@app/views/settings";
import type { PfSettings } from "@app/views/settings";
import type { PhotoCatalogChange } from "./photo-changes-controller";
import "./pf-album-context-menu";
import "./pf-album-dialog";
import "./pf-person-dialog";
import "./pf-app-footer";
import "./pf-app-sidebar";
import "./pf-busy-overlay";
import "./pf-content-topbar";
import "./pf-device-pairing-dialog";
import "./pf-folder-context-menu";
import "./pf-library-placeholder";
import "./pf-photo-context-menu";
import { Shell } from "./shell";
import { ShellDom } from "./shell-dom";
import { ShellOverlaysRenderer } from "./shell-overlays-renderer";
import type { ShellChanges } from "./shell-state";
import { warbleAppStyles } from "./warble-app.styles";

type CatalogChangeEvent = CustomEvent<PhotoCatalogChange & { waitUntil?: (operation: Promise<void>) => void }>;

@customElement("warble-app")
export class WarbleApp extends LitElement {
  static styles = warbleAppStyles;

  private readonly shell = new Shell(new ShellDom(this), this, app);
  private readonly overlays = new ShellOverlaysRenderer(this.shell);

  private readonly onKeyDown = (event: KeyboardEvent) => this.shell.shortcuts.handle(event);
  private readonly onDragMove = (event: PointerEvent) => {
    if (this.shell.drag.move(event.pointerId, event.clientX, event.clientY)) event.preventDefault();
  };
  private readonly onDragEnd = (event: PointerEvent) =>
    this.shell.drag.end(event.pointerId, event.clientX, event.clientY);
  private readonly onDragCancel = (event: PointerEvent) => this.shell.drag.cancel(event.pointerId);

  connectedCallback(): void {
    super.connectedCallback();
    window.addEventListener("pointermove", this.onDragMove, { capture: true });
    window.addEventListener("pointerup", this.onDragEnd, { capture: true });
    window.addEventListener("pointercancel", this.onDragCancel, { capture: true });
    window.addEventListener("keydown", this.onKeyDown);
    this.classList.toggle("mac-titlebar", this.shell.environment.isMacDesktop);
    void this.shell.start();
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("pointermove", this.onDragMove, true);
    window.removeEventListener("pointerup", this.onDragEnd, true);
    window.removeEventListener("pointercancel", this.onDragCancel, true);
    this.shell.stop();
  }

  protected updated(): void {
    const changes = this.shell.state.takeChanges();
    this.syncHostClasses(changes);
    this.shell.afterUpdate(changes);
  }

  private syncHostClasses(changes: ShellChanges): void {
    const state = this.shell.state;
    const fullViewOpen = state.fullViewIndex !== null;
    if (changes.has("windowFullscreen")) this.classList.toggle("window-fullscreen", state.windowFullscreen);
    if (changes.has("detailOpen")) this.classList.toggle("detail-open", state.detailOpen);
    if (changes.has("mobileSidebarOpen")) this.classList.toggle("mobile-sidebar-open", state.mobileSidebarOpen);
    if (changes.has("sidebarCollapsed")) this.classList.toggle("sidebar-collapsed", state.sidebarCollapsed);
    if (changes.has("detailCollapsed")) this.classList.toggle("detail-collapsed", state.detailCollapsed);
    if (!changes.has("immersiveView") && !changes.has("fullViewIndex")) return;
    this.classList.toggle("full-view-open", fullViewOpen);
    this.classList.toggle("fs-fullview", state.immersiveView && fullViewOpen);
    if (!state.immersiveView || !fullViewOpen) this.classList.remove("fs-controls-hidden");
  }

  private onCatalogChanged(event: CatalogChangeEvent): void {
    const refresh = this.shell.photoChanges.catalogChanged(event.detail);
    event.detail.waitUntil?.(refresh);
  }

  private renderSidebar() {
    const { shell } = this;
    return html`
      <aside class="sidebar">
        <pf-app-sidebar .view=${shell.viewModel.sidebar}
          @sidebar-toggle=${() => shell.panels.toggleSidebar()}
          @folders-refresh=${() => shell.folders.refreshAll()}
          @all-photos-select=${() => shell.navigation.selectAllPhotos()}
          @favorites-select=${() => shell.navigation.selectFavorites()}
          @topic-select=${(event: CustomEvent<{ topic: "folders" | "days" | "albums" | "people" | "devices" }>) =>
            shell.sections.select(event.detail.topic)}
          @add-folders=${() => shell.folders.import()}
          @folder-select=${(event: CustomEvent) =>
            shell.folderSelection.selectFromSidebar(event.detail.id, event.detail.path)}
          @root-reconnect=${(event: CustomEvent) => {
            event.stopPropagation();
            void shell.folders.reconnect(event.detail.rootId);
          }}
          @folder-context-menu=${(event: CustomEvent) => {
            event.stopPropagation();
            shell.menus.openFolderMenu(event.detail);
          }}
          @date-select=${(event: CustomEvent) => shell.navigation.selectDate(event.detail.key)}
          @album-select=${(event: CustomEvent) => shell.albums.select(event.detail.id)}
          @album-context-menu=${(event: CustomEvent) => shell.menus.openAlbumMenu(event.detail)}
          @album-create=${() => shell.albums.openDialog("new")}
          @person-select=${(event: CustomEvent) => shell.people.select(event.detail.id)}
          @person-rename=${(event: CustomEvent) => shell.people.openDialog(event.detail.id)}
          @device-add=${() => shell.devices.add()}
          @device-select=${(event: CustomEvent<string>) => shell.devices.select(event.detail)}
          @device-folder-select=${(event: CustomEvent<{ id: string; path: string }>) =>
            shell.folderSelection.selectFromSidebar(event.detail.id, event.detail.path, { sidebarTopic: "devices" })}
          @device-approve=${(event: CustomEvent<string>) => shell.devices.approve(event.detail)}
          @device-remove=${(event: CustomEvent<string>) => shell.devices.remove(event.detail)}></pf-app-sidebar>
        <pf-device-pairing-dialog .pairing=${shell.state.syncPairing}
          @pairing-close=${() => shell.devices.closePairing()}></pf-device-pairing-dialog>
      </aside>
    `;
  }

  private renderContent() {
    const { state, viewModel } = this.shell;
    const kind = viewModel.contentKind;
    if (kind !== "grid") {
      return html`<pf-library-placeholder .kind=${kind} .heading=${viewModel.title}
        .message=${viewModel.emptyMessage} .showSubfolderToggle=${viewModel.showsSubfolderToggle}
        .includeSubfolders=${state.includeSubfolders}></pf-library-placeholder>`;
    }
    return html`<pf-photo-grid
      .photos=${state.photos}
      .selectedPath=${state.selectedPhoto?.path ?? null}
      .folderName=${viewModel.title}
      .showSubfolderToggle=${viewModel.showsSubfolderToggle}
      .includeSubfolders=${state.includeSubfolders}
      .filterMetadataLoading=${state.filterMetadataLoading}
      ?full-view-open=${state.fullViewIndex !== null}
    ></pf-photo-grid>`;
  }

  private renderMain() {
    const { shell } = this;
    const state = shell.state;
    return html`
      <main class="content"
        @photo-selected=${(event: CustomEvent) => shell.photoView.select(event.detail.path)}
        @photo-selection-change=${(event: CustomEvent) => shell.photoView.setGridSelection(event.detail.paths)}
        @photo-open=${(event: CustomEvent) => shell.photoView.open(event.detail.path)}
        @photo-grid-pointer-drag-start=${(event: CustomEvent) => shell.drag.start(event.detail)}
        @photo-context-menu=${(event: CustomEvent) => shell.menus.openPhotoMenu(event.detail)}
        @toggle-include-subfolders=${() => shell.folderSelection.toggleIncludeSubfolders()}>
        <pf-content-topbar .breadcrumb=${shell.viewModel.breadcrumb}
          ?sidebarCollapsed=${state.sidebarCollapsed}
          ?detailCollapsed=${state.detailCollapsed}
          ?windowFullscreen=${state.windowFullscreen}
          .showWindowFullscreen=${!shell.environment.isIPad}
          .imageDisabled=${!state.photos.length}
          .showDetailToggle=${state.selectedPhoto !== null} .detailOpen=${state.detailOpen}
          @sidebar-toggle=${() => shell.panels.toggleSidebar()}
          @view-mode-toggle=${() => shell.photoView.openSelected()}
          @toggle-window-fullscreen=${() => void shell.windowControl.toggleFullscreen()}
          @detail-collapse=${() => shell.panels.toggleDetailCollapsed()}
          @detail-toggle=${() => shell.panels.toggleDetail()}></pf-content-topbar>
        ${this.renderContent()}
      </main>
      <aside class="detail"
        @photo-open=${(event: CustomEvent) => shell.photoView.open(event.detail.path)}
      >
        <pf-detail-panel
          .photo=${state.selectedPhoto}
          .selectionPaths=${state.fullViewIndex === null ? state.gridSelectionPaths : []}
          ?fullViewOpen=${state.fullViewIndex !== null}
        ></pf-detail-panel>
      </aside>
    `;
  }

  private renderFullView() {
    const { shell } = this;
    const state = shell.state;
    if (state.fullViewIndex === null) return null;
    const photos = state.fullViewPhotos.length > 0 ? state.fullViewPhotos : state.photos;
    const shown = photos.findIndex((photo) => photo.path === state.selectedPhoto?.path);
    return html`<pf-full-view
      .photos=${photos}
      .index=${shown >= 0 ? shown : state.fullViewIndex}
      ?immersive=${state.immersiveView}
      ?windowFullscreen=${state.windowFullscreen}
      ?sidebarCollapsed=${state.sidebarCollapsed}
      .editPanelOpenWindowed=${state.editPanelOpen}
      @full-view-navigate=${(event: CustomEvent) => shell.photoView.navigate(event.detail.index)}
      @slideshow-start=${() => void shell.windowControl.startSlideshow()}
      @photo-catalog-changed=${this.onCatalogChanged}
      @edit-panel-open-changed=${(event: CustomEvent) => shell.photoView.setEditPanelOpen(event.detail.open)}
      @full-view-controls-visibility=${(event: CustomEvent) =>
        this.classList.toggle("fs-controls-hidden", event.detail.hidden)}
      @toggle-window-fullscreen=${() => void shell.windowControl.toggleFullscreen()}
      @toggle-immersive-view=${() => shell.windowControl.toggleImmersive()}
      @view-mode-toggle=${() => shell.photoView.closeFullView()}
      @sidebar-toggle=${() => shell.panels.toggleSidebar()}
    ></pf-full-view>`;
  }

  render() {
    const { shell } = this;
    const state = shell.state;
    return html`
      <div class="titlebar-drag" data-tauri-drag-region></div>
      <div class="mobile-backdrop" @click=${() => shell.panels.closeMobileSidebar()}></div>
      <div class="detail-backdrop" @click=${() => shell.panels.closeDetail()}></div>
      ${this.renderSidebar()}
      ${this.renderMain()}
      ${this.renderFullView()}
      <footer class="app-footer" role="status" aria-live="polite">
        <pf-app-footer
          @settings-open=${() => void this.renderRoot.querySelector<PfSettings>("pf-settings")?.open()}></pf-app-footer>
      </footer>
      ${this.overlays.render()}
      <pf-settings .showHidden=${state.showHidden}
        @show-hidden-changed=${(event: CustomEvent<{ show: boolean }>) =>
          shell.setShowHidden(event.detail.show)}
        @workspace-reset-starting=${() => shell.photoList.stopBackgroundWork()}></pf-settings>
      <pf-busy-overlay></pf-busy-overlay>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "warble-app": WarbleApp;
  }
}
