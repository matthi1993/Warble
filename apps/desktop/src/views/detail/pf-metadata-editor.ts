import { LitElement, html } from "lit";
import { customElement, property } from "lit/decorators.js";
import type { EditableMetadataField } from "@warble/library";
import { app } from "@app/composition/app";
import { MetadataEditorController } from "./metadata-editor-controller";
import { metadataEditorStyles } from "./pf-metadata-editor.styles";

const TEXT_FIELDS: readonly { key: Exclude<EditableMetadataField, "dateTaken">; label: string }[] = [
  { key: "artist", label: "Artist / photographer" },
  { key: "copyright", label: "Copyright" },
  { key: "cameraMake", label: "Camera make" },
  { key: "cameraModel", label: "Camera model" },
  { key: "lensModel", label: "Lens model" },
];

@customElement("pf-metadata-editor")
export class PfMetadataEditor extends LitElement {
  static styles = metadataEditorStyles;

  @property({ attribute: false })
  paths: string[] = [];

  private readonly editor = new MetadataEditorController(this, app.library.exif, app.platform.library);
  private readonly onKeyDown = (event: KeyboardEvent): void => this.editor.onKeyDown(event);

  connectedCallback(): void {
    super.connectedCallback();
    window.addEventListener("keydown", this.onKeyDown, true);
    this.editor.load();
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    window.removeEventListener("keydown", this.onKeyDown, true);
  }

  private setField(key: EditableMetadataField, event: Event): void {
    this.editor.setField(key, (event.target as HTMLElementTagNameMap["wa-input"]).value ?? "");
  }

  private renderFields() {
    const { editor } = this;
    return html`
      <wa-input
        type="datetime-local"
        step="1"
        label="Capture date and time"
        .value=${editor.fieldValue("dateTaken")}
        @change=${(event: Event) => this.setField("dateTaken", event)}
      ></wa-input>
      ${TEXT_FIELDS.map(({ key, label }) => html`<wa-input
        type="text"
        label=${label}
        .value=${editor.fieldValue(key)}
        placeholder=${editor.multiple ? "Leave unchanged" : ""}
        @input=${(event: Event) => this.setField(key, event)}
      ></wa-input>`)}
    `;
  }

  render() {
    const { editor } = this;
    const count = this.paths.length;
    return html`
      <div class="backdrop" @click=${() => editor.closeUnlessSaving()}></div>
      <section class="sheet" role="dialog" aria-modal="true" aria-labelledby="metadata-title">
        <header><h2 id="metadata-title">Edit metadata</h2><wa-button size="s" appearance="plain" aria-label="Close" @click=${() => editor.close()}>×</wa-button></header>
        <main>
          <p>${editor.multiple ? `Editing ${count} photos. Only fields you change will be applied to all selected photos. Clear a field to remove its value.` : "Changes are saved beside the photo; the original image is not modified."}</p>
          ${editor.loading ? html`<p>Loading metadata…</p>` : this.renderFields()}
          ${editor.error ? html`<p class="error" role="alert">${editor.error}</p>` : null}
        </main>
        <footer>
          <wa-button ?disabled=${editor.saving} @click=${() => editor.close()}>Cancel</wa-button>
          <wa-button variant="brand" appearance="accent" @click=${() => editor.save()} ?disabled=${editor.loading || editor.saving}>
            ${editor.saving ? "Saving…" : `Save${editor.multiple ? ` ${count} photos` : ""}`}
          </wa-button>
        </footer>
      </section>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "pf-metadata-editor": PfMetadataEditor;
  }
}
