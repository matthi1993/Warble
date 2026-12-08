import { LitElement, html } from "lit";
import { customElement, property } from "lit/decorators.js";
import type { Person } from "@warble/library";
import "@app/views/people/pf-face-avatar";
import { sidebarPeopleStyles } from "./sidebar-people.styles";
import { sidebarSectionStyles } from "./sidebar-section.styles";
import "@warble/ui/icons/pf-icon";

@customElement("pf-sidebar-people")
export class SidebarPeople extends LitElement {
  static styles = [sidebarSectionStyles, sidebarPeopleStyles];

  @property({ attribute: false }) people: Person[] = [];
  @property({ type: Number }) selectedId: number | null = null;
  @property({ type: Boolean }) active = false;

  private emit(name: string, id: number): void {
    this.dispatchEvent(new CustomEvent(name, { detail: { id }, bubbles: true, composed: true }));
  }

  private renderPerson(person: Person) {
    const selected = this.active && this.selectedId === person.id;
    const label = person.name ?? "Unnamed";
    return html`<div class=${`person-row ${selected ? "selected" : ""}`}
      @contextmenu=${(event: MouseEvent) => {
        event.preventDefault();
        this.emit("person-rename", person.id);
      }}>
      <button type="button" class="person-main" aria-current=${selected ? "page" : "false"}
        title=${`${label} · ${person.photoCount} photos`}
        @click=${() => this.emit("person-select", person.id)}>
        <pf-face-avatar .face=${person.avatar}></pf-face-avatar>
        <span class=${`person-name ${person.name ? "" : "unnamed"}`}>${label}</span>
        <span class="person-count">${person.photoCount.toLocaleString()}</span>
      </button>
      <button type="button" class="person-edit" aria-label=${person.name ? `Rename ${person.name}` : "Name this person"}
        title=${person.name ? "Rename" : "Name this person"}
        @click=${() => this.emit("person-rename", person.id)}>
        <pf-icon name="pencil"></pf-icon>
      </button>
    </div>`;
  }

  render() {
    return this.people.length
      ? this.people.map((person) => this.renderPerson(person))
      : html`<div class="empty">No people found yet. Faces are found while photo analysis is on (Settings → Performance).</div>`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "pf-sidebar-people": SidebarPeople;
  }
}
