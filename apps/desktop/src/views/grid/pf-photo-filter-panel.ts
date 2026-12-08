import { LitElement, html } from "lit";
import { customElement, property } from "lit/decorators.js";
import {
  COLOR_LABELS,
  LABEL_COLORS,
  LABEL_DISPLAY_NAMES,
  PhotoFilter,
  type MediaType,
  type PhotoFilterCriteria,
  type TagOption,
  type TagOptions,
} from "@warble/library";
import "@warble/ui/icons/pf-icon";
import type { GridFilterController } from "./grid-filter-controller";
import { photoFilterPanelStyles } from "./pf-photo-filter-panel.styles";

const MEDIA_TYPE_NAMES: Record<MediaType, string> = { image: "Photos", raw: "RAW", movie: "Videos" };

/** The collapsible filter controls of the photo grid; state and actions live in the grid's filter controller. */
@customElement("pf-photo-filter-panel")
export class PfPhotoFilterPanel extends LitElement {
  static styles = photoFilterPanelStyles;

  @property({ attribute: false })
  filters!: GridFilterController;

  @property({ attribute: false })
  criteria: PhotoFilterCriteria = PhotoFilter.emptyCriteria();

  @property({ type: Boolean })
  active = false;

  @property({ type: Boolean })
  expanded = false;

  @property({ attribute: false })
  cameras: string[] = [];

  @property({ attribute: false })
  lenses: string[] = [];

  @property({ attribute: false })
  tagOptions: TagOptions = { objects: [], scenes: [] };

  private get activeCount(): number {
    const { types, minStars, labels, camera, lens, startDate, endDate, objects, scenes } = this.criteria;
    return [types.size > 0, minStars > 0, labels.size > 0, camera, lens, startDate || endDate, objects.size > 0, scenes.size > 0]
      .filter(Boolean).length;
  }

  // Web Awesome option values may not contain spaces, so options are addressed by index.
  private renderSelect(label: string, placeholder: string, value: string, options: string[], change: (value: string) => void) {
    const selected = options.indexOf(value);
    return html`<wa-select
      size="s"
      label=${label}
      placeholder=${placeholder}
      with-clear
      ?disabled=${options.length === 0}
      .value=${selected < 0 ? "" : String(selected)}
      @change=${(event: Event) => {
        const index = (event.target as HTMLElementTagNameMap["wa-select"]).value;
        change(index === "" || index === null ? "" : options[Number(index)] ?? "");
      }}
    >${options.map((option, index) => html`<wa-option value=${String(index)}>${option}</wa-option>`)}</wa-select>`;
  }

  /** Multi-select of analysis tags; a photo must carry every selected tag. */
  private renderTagSelect(
    label: string,
    placeholder: string,
    selected: ReadonlySet<string>,
    available: TagOption[],
    change: (tags: string[]) => void,
  ) {
    // Keep selected tags choosable even when no photo in this view carries them.
    const missing = [...selected].filter((tag) => !available.some((option) => option.tag === tag));
    const options = [...available, ...missing.map((tag) => ({ tag, count: 0 }))];
    return html`<wa-select
      size="s"
      multiple
      with-clear
      label=${label}
      placeholder=${placeholder}
      ?disabled=${options.length === 0}
      .value=${options.flatMap((option, index) => (selected.has(option.tag) ? [String(index)] : []))}
      @change=${(event: Event) => {
        const value = (event.target as HTMLElementTagNameMap["wa-select"]).value;
        const indexes = Array.isArray(value) ? value : value ? [value] : [];
        change(indexes.flatMap((index) => options[Number(index)]?.tag ?? []));
      }}
    >${options.map((option, index) => html`<wa-option value=${String(index)} label=${option.tag}>${option.tag}
        <span slot="end" class="tag-count">${option.count}</span></wa-option>`)}</wa-select>`;
  }

  private renderDate(label: string, value: string, change: (value: string) => void) {
    return html`<wa-input
      size="s"
      type="date"
      label=${label}
      .value=${value}
      @change=${(event: Event) => change((event.target as HTMLElementTagNameMap["wa-input"]).value ?? "")}
    ></wa-input>`;
  }

  private renderAttributes() {
    const { filters, criteria } = this;
    return html`<div class="attributes">
      <div class="field">
        <span class="field-label">Type</span>
        <div class="chips" role="group" aria-label="Filter by file type">
          ${(["image", "raw", "movie"] as const).map((type) => html`<button
            type="button"
            class="chip"
            aria-pressed=${criteria.types.has(type)}
            @click=${() => filters.toggleType(type)}
          >${MEDIA_TYPE_NAMES[type]}</button>`)}
        </div>
      </div>
      <div class="field">
        <span class="field-label">Minimum rating</span>
        <wa-rating
          label="Minimum rating"
          size="s"
          .value=${criteria.minStars}
          @change=${(event: Event) =>
            filters.setMinStars((event.target as HTMLElementTagNameMap["wa-rating"]).value || criteria.minStars)}
        ></wa-rating>
      </div>
      <div class="field">
        <span class="field-label">Color label</span>
        <div class="swatches" role="group" aria-label="Filter by color label">
          ${COLOR_LABELS.map((label) => html`<button
            type="button"
            class="swatch"
            style=${`--swatch: ${LABEL_COLORS[label]};`}
            title=${LABEL_DISPLAY_NAMES[label]}
            aria-label=${LABEL_DISPLAY_NAMES[label]}
            aria-pressed=${criteria.labels.has(label)}
            @click=${() => filters.toggleLabelFilter(label)}
          ></button>`)}
        </div>
      </div>
    </div>`;
  }

  render() {
    const { filters, criteria } = this;
    const count = this.activeCount;
    return html`<section class="filter-panel" ?data-expanded=${this.expanded}>
      <header>
        <button
          type="button"
          class="filter-toggle"
          aria-expanded=${this.expanded}
          aria-controls="filter-content"
          @click=${() => filters.toggleExpanded()}
        >
          <pf-icon name="filter"></pf-icon>
          <span>Filters</span>
          ${count ? html`<wa-badge variant="brand">${count}</wa-badge>` : null}
          <pf-icon class="chevron" name="chevron-down"></pf-icon>
        </button>
        ${this.active
          ? html`<wa-button size="s" appearance="plain" @click=${() => filters.clearFilters()}>
              <pf-icon slot="start" name="x"></pf-icon>Clear all
            </wa-button>`
          : null}
      </header>
      <div id="filter-content" class="filter-content" ?hidden=${!this.expanded}>
        <div class="fields">
          ${this.renderSelect("Camera", "All cameras", criteria.camera, this.cameras, (camera) => filters.setCamera(camera))}
          ${this.renderSelect("Lens", "All lenses", criteria.lens, this.lenses, (lens) => filters.setLens(lens))}
          ${this.renderDate("Taken from", criteria.startDate, (date) => filters.setStartDate(date))}
          ${this.renderDate("Taken until", criteria.endDate, (date) => filters.setEndDate(date))}
        </div>
        <div class="tag-fields">
          ${this.renderTagSelect("Scenes", "Any scene", criteria.scenes, this.tagOptions.scenes, (tags) => filters.setScenes(tags))}
          ${this.renderTagSelect("Objects", "Any object", criteria.objects, this.tagOptions.objects, (tags) => filters.setObjects(tags))}
        </div>
        ${this.renderAttributes()}
      </div>
    </section>`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "pf-photo-filter-panel": PfPhotoFilterPanel;
  }
}
