import { css } from "lit";

export const albumDialogStyles = css`
  :host {
    display: contents;
  }
  .album-dialog-backdrop {
    position: fixed;
    inset: 0;
    z-index: 10001;
    display: grid;
    place-items: center;
    padding: var(--pf-space-3);
    background: rgba(0, 0, 0, 0.55);
  }
  .album-dialog {
    display: flex;
    flex-direction: column;
    gap: var(--pf-space-3);
    width: min(100%, 400px);
    box-sizing: border-box;
    padding: var(--pf-space-4);
    border: 1px solid var(--pf-border);
    border-radius: var(--pf-radius-lg);
    background: var(--pf-surface);
    box-shadow: 0 16px 48px rgba(0, 0, 0, 0.3);
  }
  .album-dialog h2 { margin: 0; font-family: var(--pf-font-serif); font-size: var(--pf-text-lg); }
  .album-dialog-actions { display: flex; justify-content: flex-end; gap: var(--pf-space-2); }
  wa-textarea { --textarea-height: 85px; }
  .album-hint { margin: 0; color: var(--pf-text-muted); font-size: var(--pf-text-xs); }
  .album-error { margin: 0; color: var(--pf-danger, #e86a6a); font-size: var(--pf-text-sm); }
`;
