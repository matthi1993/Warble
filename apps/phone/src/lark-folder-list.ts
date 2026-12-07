import { LitElement, css, html, nothing } from "lit";
import { customElement, property } from "lit/decorators.js";
import type { FolderProgress, MediaAlbum } from "@warble/sync";
import "@warble/ui/icons/pf-icon";

/**
 * Checklist of phone folders with how much of each selected folder is on the
 * computer; emits `album-toggle` with `{ id, selected }`.
 */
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
    .text { flex: 1; min-width: 0; display: flex; flex-direction: column; }
    .name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .synced {
      display: inline-flex;
      align-items: center;
      gap: var(--pf-space-1);
      color: var(--pf-text-subtle);
      font-size: var(--pf-text-sm);
      font-variant-numeric: tabular-nums;
    }
    .synced[data-done] { color: #22c55e; }
    .spinner {
      width: 11px;
      height: 11px;
      border: 2px solid var(--pf-border);
      border-top-color: var(--pf-accent);
      border-radius: 50%;
      animation: lark-folder-spin 0.9s linear infinite;
    }
    .count {
      color: var(--pf-text-subtle);
      font-size: var(--pf-text-sm);
      font-variant-numeric: tabular-nums;
    }
    .empty { margin: 0; color: var(--pf-text-muted); font-size: var(--pf-text-sm); }
    @keyframes lark-folder-spin { to { transform: rotate(360deg); } }
  `;

  /** null while loading. */
  @property({ attribute: false }) albums: MediaAlbum[] | null = null;
  @property({ attribute: false }) selected: string[] = [];
  /** Album id → synced counts from the latest sync cycle. */
  @property({ attribute: false }) progress: Record<string, FolderProgress> = {};
  /** Whether the phone is currently checking or sending selected media. */
  @property({ type: Boolean }) busy = false;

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
                @change=${(event: Event) => this.toggle(album.id, event.target as HTMLInputElement)} />
              <pf-icon name=${album.cameraRoll ? "image" : "folder"}></pf-icon>
              <span class="text">
                <span class="name">${album.name}</span>
                ${selected.has(album.id) ? this.syncedLine(this.progress[album.id], album.count) : nothing}
              </span>
              <span class="count">${album.count}</span>
            </label>
          </li>
        `)}
      </ul>
      ${selected.size === 0 ? html`<p class="empty">Choose at least one folder to sync.</p>` : nothing}
    `;
  }

  private syncedLine(progress: FolderProgress | undefined, albumCount: number) {
    const done = albumCount === 0 || !!progress && progress.total > 0 && progress.synced === progress.total;
    const total = progress?.total ?? albumCount;
    const synced = progress?.synced ?? 0;
    return html`
      <span class="synced" ?data-done=${done}>
        ${done
          ? html`<pf-icon name="check"></pf-icon>All synced`
          : html`<i class="spinner" role="status" aria-label=${this.busy ? "Folder syncing" : "Folder not fully synced"}></i>
              ${total > 0 ? `${synced} of ${total} synced` : "Waiting to sync"}`}
      </span>
    `;
  }

  private toggle(id: string, checkbox: HTMLInputElement): void {
    const selected = checkbox.checked;
    const album = this.albums?.find((item) => item.id === id);
    const name = album?.name ?? "this folder";
    const action = selected ? `start syncing "${name}" to your computer` : `stop syncing "${name}" to your computer`;
    if (!window.confirm(`Are you sure you want to ${action}?`)) {
      checkbox.checked = !selected;
      return;
    }
    this.dispatchEvent(new CustomEvent("album-toggle", { detail: { id, selected }, bubbles: true, composed: true }));
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "lark-folder-list": LarkFolderList;
  }
}
