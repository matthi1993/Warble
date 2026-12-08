import { LitElement, html } from "lit";
import { customElement, property } from "lit/decorators.js";
import type { Album } from "@warble/library";
import { albumDialogStyles } from "./pf-album-dialog.styles";

@customElement("pf-album-dialog")
export class PfAlbumDialog extends LitElement {
  static styles = albumDialogStyles;

  @property({ attribute: false }) album!: Album | "new";
  @property({ type: String }) error = "";

  protected updated(changed: Map<string, unknown>): void {
    if (changed.has("album")) this.renderRoot.querySelector<HTMLElementTagNameMap["wa-input"]>("wa-input")?.focus();
  }

  private close(): void {
    this.dispatchEvent(new CustomEvent("dialog-close"));
  }

  private submit(event: SubmitEvent): void {
    event.preventDefault();
    const data = new FormData(event.currentTarget as HTMLFormElement);
    this.dispatchEvent(new CustomEvent("album-save", {
      detail: { name: String(data.get("name") ?? ""), description: String(data.get("description") ?? "") },
    }));
  }

  render() {
    const album = this.album;
    const creating = album === "new";
    const title = creating ? "Create album" : "Edit album";
    return html`
      <div class="album-dialog-backdrop" @click=${(event: MouseEvent) => {
        if (event.target === event.currentTarget) this.close();
      }}>
        <form class="album-dialog" role="dialog" aria-modal="true" aria-label=${title} @submit=${this.submit}>
          <h2>${title}</h2>
          <wa-input label="Name" name="name" required maxlength="200"
            .value=${creating ? "" : album.name} autofocus></wa-input>
          <wa-textarea label="Description" name="description"
            .value=${creating ? "" : album.description}></wa-textarea>
          ${this.error ? html`<p class="album-error" role="alert">${this.error}</p>` : null}
          <div class="album-dialog-actions">
            <wa-button @click=${() => this.close()}>Cancel</wa-button>
            <wa-button type="submit" variant="brand" appearance="accent">
              ${creating ? "Create album" : "Save changes"}
            </wa-button>
          </div>
        </form>
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "pf-album-dialog": PfAlbumDialog;
  }
}
