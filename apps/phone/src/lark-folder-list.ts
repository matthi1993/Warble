import { LitElement, css, html, nothing } from "lit";
import { customElement, property } from "lit/decorators.js";
import type { MediaAlbum } from "@warble/sync";
import "@warble/ui/icons/pf-icon";

/** Checklist of phone folders; emits `album-toggle` with `{ id, selected }`. */
@customElement("lark-folder-list")
export class LarkFolderList extends LitElement {
  static styles = css`
    :host { display: block; }
    ul {
      list-style: none;
      margin: 0;
      padding: 0;
      border: 1px solid var(--pf-border);
      border-radius: var(--pf-radius-md);
      overflow: hidden;
    }
    li + li { border-top: 1px solid var(--pf-border); }
    label {
      display: flex;
      align-items: center;
      gap: var(--pf-space-3);
      min-height: 48px;
      padding: var(--pf-space-2) var(--pf-space-4);
      cursor: pointer;
    }
    label:active { background: var(--pf-surface-hover); }
    input {
      width: 20px;
      height: 20px;
      margin: 0;
      accent-color: var(--pf-accent);
    }
    pf-icon { color: var(--pf-text-muted); }
    .name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .count {
      color: var(--pf-text-subtle);
      font-size: var(--pf-text-sm);
      font-variant-numeric: tabular-nums;
    }
    .empty { margin: 0; color: var(--pf-text-muted); font-size: var(--pf-text-sm); }
  `;

  /** null while loading. */
  @property({ attribute: false }) albums: MediaAlbum[] | null = null;
  @property({ attribute: false }) selected: string[] = [];

  render() {
    if (this.albums === null) return html`<p class="empty">Loading folders…</p>`;
    if (this.albums.length === 0) {
      return html`<p class="empty">Warble Lark can't see any photos yet. Allow access to all photos to choose folders.</p>`;
    }
    const selected = new Set(this.selected);
    return html`
      <ul>
        ${this.albums.map((album) => html`
          <li>
            <label>
              <input type="checkbox" .checked=${selected.has(album.id)}
                @change=${(event: Event) => this.toggle(album.id, (event.target as HTMLInputElement).checked)} />
              <pf-icon name=${album.cameraRoll ? "image" : "folder"}></pf-icon>
              <span class="name">${album.name}</span>
              <span class="count">${album.count}</span>
            </label>
          </li>
        `)}
      </ul>
      ${selected.size === 0 ? html`<p class="empty">Choose at least one folder to sync.</p>` : nothing}
    `;
  }

  private toggle(id: string, selected: boolean): void {
    this.dispatchEvent(new CustomEvent("album-toggle", { detail: { id, selected }, bubbles: true, composed: true }));
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "lark-folder-list": LarkFolderList;
  }
}
