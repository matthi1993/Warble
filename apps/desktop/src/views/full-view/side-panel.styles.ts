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
  .save-options-dialog h2 { font-family: var(--pf-font-serif); }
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
  .edit-tool-stack { display: grid; gap: var(--pf-space-2); }
  .edit-tool-stack.dim { opacity: 0.5; }
  .edit-subtabs {
    --indicator-color: var(--pf-accent);
    --track-color: var(--pf-border);
    --track-width: 1px;
  }
  .edit-subtabs wa-tab::part(tab) {
    padding: 8px 12px;
    font-size: var(--pf-text-sm);
  }
  .edit-subtabs wa-tab-panel {
    --padding: var(--pf-space-2) 0 0;
  }
  .edit-subtabs wa-tab-panel::part(tab-panel) {
    display: grid;
    gap: var(--pf-space-2);
  }
  .scope-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--pf-space-2);
    min-height: 32px;
    padding: 0 var(--pf-space-2);
    border: 1px solid var(--pf-border);
    border-radius: var(--pf-radius-sm);
    background: var(--pf-surface-2);
    color: var(--pf-text-muted);
    font-size: var(--pf-text-xs);
  }
  .segmented {
    padding: var(--pf-space-2);
    border: 1px solid var(--pf-border);
    border-radius: var(--pf-radius-sm);
  }
  .segmented::part(form-control-label) {
    margin-bottom: 6px;
    color: var(--pf-text-muted);
    font-size: var(--pf-text-xs);
    font-weight: 500;
  }
  .segmented::part(form-control-input) {
    flex-wrap: nowrap;
  }
  .segmented wa-radio {
    flex: 1 1 0;
    justify-content: center;
    padding-inline: 4px;
    min-width: 0;
    font-size: var(--pf-text-xs);
  }
  .frame-swatch {
    display: inline-block;
    flex: 0 0 auto;
    width: 10px;
    height: 10px;
    margin-right: 5px;
    border: 1px solid var(--pf-border-strong);
    border-radius: 50%;
    vertical-align: -1px;
  }
`;
