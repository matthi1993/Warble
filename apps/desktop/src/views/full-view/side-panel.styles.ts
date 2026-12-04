import { css } from "lit";

export const sidePanelStyles = css`
  .save-options-backdrop {
    position: fixed;
    inset: 0;
    z-index: 100;
    display: grid;
    place-items: center;
    padding: 24px;
    background: rgb(0 0 0 / 0.55);
  }
  .save-options-dialog {
    display: grid;
    gap: var(--pf-space-3, 12px);
    width: min(360px, calc(100vw - 48px));
    padding: 20px;
    box-sizing: border-box;
    color: var(--pf-text);
    background: var(--pf-surface);
    border: 1px solid var(--pf-border);
    border-radius: 8px;
    box-shadow: 0 12px 48px rgb(0 0 0 / 0.35);
  }
  .save-options-dialog h2,
  .save-options-dialog p { margin: 0; }
  .save-options-dialog p { color: var(--pf-text-muted); font-size: var(--pf-text-sm); }
  .save-option { display: flex; align-items: center; gap: 10px; }
  .save-option input { width: 18px; height: 18px; accent-color: var(--pf-accent); }
  .save-options-actions { display: flex; justify-content: flex-end; gap: var(--pf-space-2); }
  .save-options-actions .primary { color: var(--pf-accent); }
  pf-edit-side-panel {
    flex: 0 0 280px;
    max-width: 90vw;
    background: var(--pf-surface);
    border-left: 1px solid var(--pf-border);
    color: var(--pf-text);
  }
  .edit-side-rail {
    flex: 0 0 32px;
    border-left: 1px solid var(--pf-border);
    background: var(--pf-surface);
    color: var(--pf-text);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--pf-space-1);
    padding-top: var(--pf-space-2);
    box-sizing: border-box;
    transition: opacity 200ms ease;
  }
  .edit-side-rail pf-icon-button[aria-pressed="true"] {
    color: var(--pf-accent);
  }
  :host(:not([edit-panel-open])) pf-edit-side-panel {
    display: none;
  }
  :host([immersive]) .edit-side-rail,
  :host([immersive]) pf-edit-side-panel {
    position: absolute;
    top: var(--pf-fv-toolbar-height, 48px);
    bottom: var(--pf-fv-footer-height, 48px);
    right: 0;
    z-index: 12;
    box-sizing: border-box;
  }
  :host([immersive]) .edit-side-rail {
    width: 32px;
  }
  :host([immersive][edit-panel-open]) .edit-side-rail {
    right: min(280px, 90vw);
  }
  :host([immersive]) pf-edit-side-panel {
    width: min(280px, 90vw);
  }
  :host([immersive][controls-hidden]) .edit-side-rail,
  :host([immersive][controls-hidden]) pf-edit-side-panel {
    opacity: 0;
    pointer-events: none;
  }
  .edit-enable-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 4px 8px;
    background: var(--pf-surface);
    border: 1px solid var(--pf-border);
    border-radius: var(--pf-radius-sm, 4px);
    font-size: var(--pf-text-sm);
  }
  .edit-tool-stack { display: grid; gap: var(--pf-space-2); }
  .edit-tool-stack.dim { opacity: 0.5; }
  .edit-enable-actions { display: inline-flex; align-items: center; gap: 6px; }
  .section-revert,
  .frame-revert {
    display: inline-grid;
    place-items: center;
    width: 24px;
    height: 24px;
    padding: 0;
    border: 0;
    color: var(--pf-text-muted);
    background: transparent;
    cursor: pointer;
  }
  .section-revert:disabled,
  .frame-revert:disabled { opacity: 0.4; cursor: default; }
  .edit-subtabs,
  .edit-mode-row {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 2px;
    padding: 2px;
    background: var(--pf-surface-2);
    border: 1px solid var(--pf-border);
    border-radius: var(--pf-radius-sm, 4px);
  }
  .edit-mode-row { grid-template-columns: 1fr 1fr 24px; }
  .edit-subtab,
  .edit-mode-button,
  .frame-option {
    border: 0;
    border-radius: 2px;
    padding: 6px 5px;
    color: var(--pf-text-muted);
    background: transparent;
    font: inherit;
    cursor: pointer;
  }
  .edit-subtab[aria-selected="true"],
  .edit-mode-button[aria-pressed="true"],
  .frame-option[aria-pressed="true"] {
    color: var(--pf-text);
    background: var(--pf-surface);
  }
  .edit-mode-button:disabled { cursor: default; opacity: 0.5; }
  .frame-section {
    display: grid;
    gap: var(--pf-space-1);
    padding: var(--pf-space-2);
    border: 1px solid var(--pf-border);
    border-radius: var(--pf-radius-sm, 4px);
  }
  .frame-label {
    color: var(--pf-text-muted);
    font-size: var(--pf-text-sm);
  }
  .frame-options { display: flex; flex-wrap: wrap; gap: 2px; }
  .frame-option { flex: 1 1 auto; }
  .color-option { display: inline-flex; align-items: center; justify-content: center; gap: 5px; }
  .frame-swatch {
    width: 10px;
    height: 10px;
    border: 1px solid var(--pf-border);
    border-radius: 50%;
  }
`;
