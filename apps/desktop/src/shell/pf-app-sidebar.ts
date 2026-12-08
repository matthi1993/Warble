import { LitElement, html } from "lit";
import { customElement, property } from "lit/decorators.js";
import "@warble/ui/controls/pf-button";
import "@warble/ui/controls/pf-icon-button";
import "@warble/ui/controls/pf-theme-toggle";
import "@warble/ui/icons/pf-icon";
import { APP_ICON_URL } from "./app-icon";
import type { SidebarView } from "./library-view-model";
import { appSidebarStyles } from "./pf-app-sidebar.styles";
import type { LibraryMode, SidebarSection } from "./shell-fields";
import type { SidebarAlbums } from "./sidebar-albums";
import "./sidebar-albums";
import "./sidebar-days";
import "./sidebar-folders";
import "./sidebar-people";
import "./sidebar-devices";

@customElement("pf-app-sidebar")
export class PfAppSidebar extends LitElement {
  static styles = appSidebarStyles;

  @property({ attribute: false }) view!: SidebarView;

  albumDropTarget(): SidebarAlbums | null {
    return this.renderRoot.querySelector("pf-sidebar-albums");
  }

  private emit(name: string, detail?: unknown): void {
    this.dispatchEvent(new CustomEvent(name, { detail }));
  }

  private renderLibraryButton(label: string, icon: string, active: boolean, count: number | null, event: string) {
    return html`
      <button type="button" class=${`nav-button ${active ? "active" : ""}`} aria-current=${active ? "page" : "false"}
        @click=${() => this.emit(event)}>
        <pf-icon name=${icon}></pf-icon>
        <span class="nav-label">${label}</span>
        <span class="nav-count">${count?.toLocaleString() ?? "…"}</span>
      </button>
    `;
  }

  private renderTopicButton(
    topic: SidebarSection,
    label: string,
    icon: string,
    active: boolean,
  ) {
    return html`
      <button type="button" class=${`nav-button ${active ? "active" : ""}`}
        aria-current=${active ? "page" : "false"}
        @click=${() => this.emit("topic-select", { topic })}>
        <pf-icon name=${icon}></pf-icon>
        <span class="nav-label">${label}</span>
      </button>
    `;
  }

  private renderTopicDetails(view: SidebarView, topic: LibraryMode | "devices") {
    switch (topic) {
      case "folders":
        return html`<pf-sidebar-folders
          .folders=${view.folders} .photoCounts=${view.folderPhotoCounts}
          .unanalyzedFolders=${view.unanalyzedFolders}
          .syncDeviceNames=${view.folderSyncDeviceNames}
          .selectedId=${view.selectedFolderId}></pf-sidebar-folders>`;
      case "days":
        return html`<pf-sidebar-days aria-label="Photos by capture date"
          .nodes=${view.dateNodes} .selectedKey=${view.selectedDateKey} .loading=${view.datesLoading}
          .restoringCachedDates=${view.restoringCachedDates} .hasPhotos=${view.hasPhotos}></pf-sidebar-days>`;
      case "albums":
        return html`<pf-sidebar-albums aria-label="Albums"
          .albums=${view.albums} .selectedId=${view.selectedAlbumId}
          .active=${view.mode === "albums"}></pf-sidebar-albums>`;
      case "people":
        return html`<pf-sidebar-people aria-label="People"
          .people=${view.people} .selectedId=${view.selectedPersonId}
          .active=${view.mode === "people"}></pf-sidebar-people>`;
      case "devices":
        return html`<pf-sidebar-devices .devices=${view.syncDevices}
          .folders=${view.folders} .photoCounts=${view.folderPhotoCounts}
          .unanalyzedFolders=${view.unanalyzedFolders}
          .selectedId=${view.selectedFolderId}
          .error=${view.syncError}></pf-sidebar-devices>`;
      case "favorites":
        return html`<div class="topic-summary">Favorite photos are shown in the photo grid.</div>`;
      default:
        return html`<div class="topic-summary">All indexed photos are shown in the photo grid.</div>`;
    }
  }

  render() {
    const view = this.view;
    const topic = view.albumDropMode ? "albums" : view.topic;
    return html`
      <div class="sidebar-header">
        <div class="sidebar-brand">
          <span class="sidebar-brand-name">
            <pf-icon-button class="sidebar-toggle" icon="panel-left-close" label="Hide sidebar"
              @click=${() => this.emit("sidebar-toggle")}></pf-icon-button>
            <img src=${APP_ICON_URL} alt="" />
            <span>Warble</span>
          </span>
          <span class="header-actions">
            <pf-icon-button icon="refresh" label="Refresh folders"
              @click=${() => this.emit("folders-refresh")}></pf-icon-button>
            <pf-theme-toggle></pf-theme-toggle>
          </span>
        </div>
      </div>
      <nav class="sidebar-navigation" aria-label="Library views">
        <section class="topic-section" aria-labelledby="library-topics-heading">
          <h2 id="library-topics-heading">Library</h2>
          ${this.renderLibraryButton("All Photos", "image", topic === "allPhotos", view.allCount, "all-photos-select")}
          ${this.renderLibraryButton("Favorites", "star", topic === "favorites", view.favoriteCount, "favorites-select")}
          ${this.renderTopicButton("folders", "Folders", "folder", topic === "folders")}
          ${this.renderTopicButton("days", "Days", "calendar", topic === "days")}
          ${this.renderTopicButton("albums", "Albums", "image", topic === "albums")}
          ${this.renderTopicButton("people", "People", "users", topic === "people")}
          ${this.renderTopicButton("devices", "Devices", "smartphone", topic === "devices")}
        </section>
        <section class="topic-details" aria-labelledby="topic-details-heading">
          <h2 id="topic-details-heading">${{
            allPhotos: "All Photos",
            favorites: "Favorites",
            folders: "Folders",
            days: "Days",
            albums: "Albums",
            people: "People",
            devices: "Devices",
          }[topic]}</h2>
          <div class="topic-details-content">${this.renderTopicDetails(view, topic)}</div>
        </section>
      </nav>
      <div class="sidebar-footer">
        <div class="sidebar-settings">
          <pf-button @click=${() => this.emit("settings-open")}>
            <pf-icon name="settings"></pf-icon>
            Settings
          </pf-button>
        </div>
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "pf-app-sidebar": PfAppSidebar;
  }
}
