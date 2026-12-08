import { LitElement, html } from "lit";
import { customElement, property } from "lit/decorators.js";
import type { Person } from "@warble/library";
import { albumDialogStyles } from "./pf-album-dialog.styles";

@customElement("pf-person-dialog")
export class PfPersonDialog extends LitElement {
  static styles = albumDialogStyles;

  @property({ attribute: false }) person!: Person;
  @property({ type: String }) error = "";

  protected updated(changed: Map<string, unknown>): void {
    if (changed.has("person")) this.renderRoot.querySelector<HTMLElementTagNameMap["wa-input"]>("wa-input")?.focus();
  }

  private close(): void {
    this.dispatchEvent(new CustomEvent("dialog-close"));
  }

  private submit(event: SubmitEvent): void {
    event.preventDefault();
    const data = new FormData(event.currentTarget as HTMLFormElement);
    this.dispatchEvent(new CustomEvent("person-save", { detail: { name: String(data.get("name") ?? "") } }));
  }

  render() {
    const title = this.person.name ? "Rename person" : "Name this person";
    return html`
      <div class="album-dialog-backdrop" @click=${(event: MouseEvent) => {
        if (event.target === event.currentTarget) this.close();
      }}>
        <form class="album-dialog" role="dialog" aria-modal="true" aria-label=${title} @submit=${this.submit}>
          <h2>${title}</h2>
          <wa-input label="Name" name="name" maxlength="200" .value=${this.person.name ?? ""} autofocus></wa-input>
          <p class="album-hint">Giving someone the name of another person merges the two.</p>
          ${this.error ? html`<p class="album-error" role="alert">${this.error}</p>` : null}
          <div class="album-dialog-actions">
            <wa-button @click=${() => this.close()}>Cancel</wa-button>
            <wa-button type="submit" variant="brand" appearance="accent">Save</wa-button>
          </div>
        </form>
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "pf-person-dialog": PfPersonDialog;
  }
}
