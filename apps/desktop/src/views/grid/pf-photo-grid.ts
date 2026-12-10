import { LitElement, html, type PropertyValues, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { repeat } from "lit/directives/repeat.js";
import { cameraOptions, lensOptions, variantCount, type Photo, type PhotoMonthGroup } from "@warble/library";
import { app } from "@app/composition/app";
import "@warble/ui/controls/pf-month-scrubber";
import "@warble/ui/controls/pf-slider";
import { GridColumnsController } from "./grid-columns-controller";
import { GridLayoutController } from "./grid-layout-controller";
import type { PhotoLocation } from "./grid-months-controller";
import { GridVirtualController } from "./grid-virtual-controller";
import type { CardDragStart, CardSelection } from "./grid-selection-controller";
import "./pf-photo-filter-panel";
import { photoGridStyles } from "./pf-photo-grid.styles";
import type { GridRow } from "./virtual-grid-layout";
import "./pf-thumbnail-card";
import { PhotoGridController } from "./photo-grid-controller";

@customElement("pf-photo-grid")
export class PfPhotoGrid extends LitElement {
  static styles = photoGridStyles;

  @property({ attribute: false })
  photos: Photo[] = [];

  @property({ type: String })
  selectedPath: string | null = null;

  @property({ type: String })
  folderName: string | null = null;

  @property({ type: Boolean })
  includeSubfolders = false;

  @property({ type: Boolean })
  showSubfolderToggle = true;

  @property({ type: Boolean })
  filterMetadataLoading = false;

  /** Hides the header while the full view covers the grid, so it does not show through the overlay. */
  @property({ type: Boolean, reflect: true, attribute: "full-view-open" })
  fullViewOpen = false;

  @state() private scroller: HTMLElement | null = null;
  @state() private hdRevision = 0;
  private readonly virtual = new GridVirtualController(this);
  private readonly layout = new GridLayoutController(this.virtual, (path): PhotoLocation | null =>
    this.grid.months.locate(path),
  );
  private readonly grid = new PhotoGridController(this, {
    ratings: app.library.ratings,
    tags: app.library.tags,
    analysis: app.library.analysis,
    storage: app.platform.storage,
    layout: this.layout,
  });
  private scrubMonths: { groups: PhotoMonthGroup[]; months: { key: string; label: string }[] } | null = null;
  private filterOptions: { photos: Photo[]; cameras: string[]; lenses: string[] } | null = null;
  private unsubscribeHd: (() => void) | null = null;

  connectedCallback(): void {
    super.connectedCallback();
    this.grid.connect();
    this.unsubscribeHd = app.media.hdImages.subscribe(() => { this.hdRevision++; });
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this.grid.disconnect();
    this.unsubscribeHd?.();
    this.unsubscribeHd = null;
    this.virtual.detach();
  }

  getSelectionPaths(): string[] {
    return this.grid.selection.getSelectionPaths();
  }
  getNavigationPhotos(): Photo[] {
    return this.grid.months.ordered;
  }
  selectAll(): void {
    this.grid.selection.selectAll();
  }

  scrollSelectionIntoView(): void {
    this.layout.scrollToPhoto(this.selectedPath);
  }

  /** Moves the selection by whole cells; rows follow the live thumbnail layout. */
  moveSelection(dx: number, dy: number): boolean {
    return this.grid.selection.moveSelection(dx, dy);
  }

  openSelected(): void {
    this.grid.selection.openSelected();
  }

  protected firstUpdated(): void {
    this.scroller = this.renderRoot.querySelector<HTMLElement>(".grid-scroll");
    const content = this.renderRoot.querySelector<HTMLElement>(".virtual");
    if (this.scroller && content) this.virtual.attach(this.scroller, content);
    this.grid.firstRendered();
  }

  protected updated(changed: PropertyValues<this>): void {
    if (changed.get("fullViewOpen") === true && !this.fullViewOpen) this.hdRevision++;
    this.grid.hostUpdated({
      photos: changed.has("photos"),
      selectedPath: changed.has("selectedPath"),
      fullViewClosed: changed.get("fullViewOpen") === true && !this.fullViewOpen,
    });
    this.virtual.rendering();
    this.grid.selection.publishSelection();
  }

  private onCardSelected(event: CustomEvent<CardSelection>): void {
    event.stopPropagation();
    this.grid.selection.selectCard(event.detail);
  }

  private onCardContextMenu(event: CustomEvent<{ path: string; longPress?: boolean }>): void {
    this.grid.selection.selectForContextMenu(event.detail);
  }

  private onCardPointerDragStart(event: CustomEvent<CardDragStart>): void {
    event.stopPropagation();
    this.grid.selection.startPointerDrag(event.detail);
  }

  private toggleIncludeSubfolders(): void {
    this.dispatchEvent(new CustomEvent("toggle-include-subfolders", { bubbles: true, composed: true }));
  }

  /** Camera and lens choices are only worked out again for another list of photos, not on every scroll. */
  private options(): { cameras: string[]; lenses: string[] } {
    if (this.filterOptions?.photos !== this.photos) {
      this.filterOptions = {
        photos: this.photos,
        cameras: cameraOptions(this.photos),
        lenses: lensOptions(this.photos),
      };
    }
    return this.filterOptions;
  }

  private renderHeader(): TemplateResult {
    const { columns, filters } = this.grid;
    const total = this.photos.length;
    const count = filters.filtersActive ? `${this.grid.filteredPhotos.length} of ${total}` : total;
    return html`<div class="grid-header">
      <div class="header-row">
        <div class="folder-heading">
          <h2 class="folder-title" title=${this.folderName ?? ""}>${this.folderName ?? ""}</h2>
          <span class="count">${count} photos${this.filterMetadataLoading ? " · Reading camera info…" : ""}</span>
        </div>
        ${this.showSubfolderToggle
          ? html`<label class="subfolder-toggle" title="Show photos from all nested subfolders of the selected folder">
              <input type="checkbox" .checked=${this.includeSubfolders} @change=${this.toggleIncludeSubfolders} />
              Include subfolders
            </label>`
          : null}
        <div class="size-controls">
          <span class="label">Size</span>
          <pf-slider
            min=${GridColumnsController.MIN}
            max=${GridColumnsController.MAX}
            step="1"
            fill-from=${GridColumnsController.MIN}
            .value=${columns.sliderValue}
            .label=${"Thumbnails per row"}
            @change=${(event: CustomEvent<number>) => columns.setFromSlider(event.detail)}
          ></pf-slider>
        </div>
      </div>
      <pf-photo-filter-panel
        .filters=${filters}
        .criteria=${filters.criteria}
        .active=${filters.filtersActive}
        .expanded=${filters.expanded}
        .cameras=${this.options().cameras}
        .lenses=${this.options().lenses}
        .tagOptions=${filters.tagOptions(this.photos)}
      ></pf-photo-filter-panel>
    </div>`;
  }

  private rowKey(row: GridRow, groups: PhotoMonthGroup[]): string {
    const month = this.grid.months.monthKey(groups[row.group]);
    return row.kind === "heading" ? `h${month}` : `r${month}:${row.start}`;
  }

  private renderRow(row: GridRow, groups: PhotoMonthGroup[]): TemplateResult {
    const { months } = this.grid;
    const group = groups[row.group];
    const month = months.monthKey(group);
    const place = `top:${row.top}px;height:${row.height}px`;
    if (row.kind === "photos") {
      return html`<div class="row" style=${place}>
        ${this.renderPhotoCards(group.photos.slice(row.start, row.end))}
      </div>`;
    }
    return html`<div class="row" style=${place} data-month=${month}>
      <button
        type="button"
        class="month-heading"
        aria-expanded=${months.isExpanded(group)}
        @click=${() => months.toggleMonth(group)}
      >
        <span class="month-title">${months.formatMonth(group.month)}</span>
        <span class="month-count">${group.photos.length} photo${group.photos.length === 1 ? "" : "s"}</span>
        <span class="month-chevron" aria-hidden="true">⌄</span>
      </button>
    </div>`;
  }

  private renderPhotoCards(photos: Photo[]): TemplateResult {
    const { selection } = this.grid;
    return html`<div
      class="grid"
      style=${`--pf-grid-cols: ${this.virtual.columnCount}`}
      @photo-selected=${this.onCardSelected}
      @photo-context-menu=${this.onCardContextMenu}
      @photo-pointer-drag-start=${this.onCardPointerDragStart}
    >
      ${repeat(
        photos,
        (photo) => photo.path,
        (photo) => html`
          <pf-thumbnail-card
            data-path=${photo.path}
            .path=${photo.path}
            .filename=${photo.filename}
            .extensions=${photo.extensions ?? []}
            .variantCount=${variantCount(photo)}
            .hidden=${photo.hidden ?? false}
            .directHidden=${photo.directHidden ?? false}
            .analysisPending=${this.grid.isAnalysisPending(photo.path)}
            .useHd=${this.virtual.cellSize >= 280}
            .hdRevision=${this.hdRevision}
            ?selected=${selection.isSelected(photo.path)}
            .showSelectionCheck=${!this.fullViewOpen}
          ></pf-thumbnail-card>
        `,
      )}
    </div>`;
  }

  private scrubberMonths(groups: PhotoMonthGroup[]): { key: string; label: string }[] {
    if (this.scrubMonths?.groups !== groups) {
      const { months } = this.grid;
      this.scrubMonths = {
        groups,
        months: groups.map((group) => ({ key: months.monthKey(group), label: months.formatMonth(group.month) })),
      };
    }
    return this.scrubMonths.months;
  }

  render() {
    const { months, filters, columns } = this.grid;
    const groups = months.monthGroups;
    const layout = this.virtual.update({
      groups,
      expansionRevision: months.expansionRevision,
      isExpanded: (group) => months.isExpanded(group),
      columns: columns.count,
      locate: (path) => months.locate(path),
    });
    const noMatches = this.grid.filteredPhotos.length === 0 && filters.filtersActive;
    return html`
      ${this.renderHeader()}
      <div class="grid-body">
        <div class="grid-scroll">
          ${noMatches ? html`<div class="empty-filter">No photos match the current filters.</div>` : null}
          <div class="virtual" style=${`height:${layout.totalHeight}px`}>
            ${repeat(
              this.virtual.visibleRows(),
              (row) => this.rowKey(row, groups),
              (row) => this.renderRow(row, groups),
            )}
          </div>
        </div>
        <pf-month-scrubber
          persistent
          .scroller=${this.scroller}
          .months=${this.scrubberMonths(groups)}
          .locator=${this.virtual.locator}
        ></pf-month-scrubber>
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "pf-photo-grid": PfPhotoGrid;
  }
}
