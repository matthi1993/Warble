import { css } from "lit";

export const sidebarSectionStyles = css`
  :host {
    display: block;
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
    margin: 0;
    padding: var(--pf-space-1) 0;
    overflow-y: auto;
    scrollbar-width: thin;
  }
  :host([hidden]) { display: none; }
  .empty {
    color: var(--pf-text-subtle);
    font-size: var(--pf-text-sm);
    line-height: 1.5;
    padding: var(--pf-space-2);
  }
  .section-actions { padding: var(--pf-space-2) var(--pf-space-2) 0; }
  .add-button {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    gap: var(--pf-space-2);
    padding: var(--pf-space-2) var(--pf-space-3);
    border: 1px dashed var(--pf-border-strong);
    border-radius: var(--pf-radius-md);
    background: transparent;
    color: var(--pf-text-muted);
    font: inherit;
    font-size: var(--pf-text-sm);
    cursor: pointer;
    transition: background var(--pf-transition), border-color var(--pf-transition), color var(--pf-transition);
  }
  .add-button:hover {
    border-color: var(--pf-accent);
    background: var(--pf-accent-soft);
    color: var(--pf-accent-hover);
  }
  button:focus-visible {
    outline: 2px solid var(--pf-accent);
    outline-offset: -2px;
  }
  .device-row {
    display: grid;
    grid-template-columns: 1rem minmax(0, 1fr) auto 24px;
    align-items: center;
    gap: var(--pf-space-1);
    padding-left: var(--pf-space-2);
    border-radius: var(--pf-radius-md);
    transition: background var(--pf-transition), color var(--pf-transition);
  }
  .device-row:hover { background: var(--pf-surface-hover); }
  .device-row.selected {
    background: var(--pf-accent-soft);
    color: var(--pf-accent-hover);
    box-shadow: inset 2px 0 var(--pf-accent);
  }
  .device-row.selected .device-main > pf-icon { color: var(--pf-accent); }
  .chevron {
    display: inline-flex;
    justify-content: center;
    font-size: 0.85rem;
    color: var(--pf-text-subtle);
    cursor: pointer;
  }
  .chevron.placeholder { visibility: hidden; }
  .device-main {
    display: grid;
    grid-template-columns: 18px minmax(0, 1fr);
    align-items: center;
    gap: var(--pf-space-2);
    padding: var(--pf-space-2) var(--pf-space-1);
    border: 0;
    background: transparent;
    color: inherit;
    text-align: left;
    font: inherit;
    cursor: pointer;
  }
  .device-main > pf-icon { color: var(--pf-text-muted); }
  .device-main:disabled { cursor: default; }
  .device-row span { min-width: 0; display: grid; gap: 2px; }
  .device-row strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--pf-text-sm); }
  .device-row small { color: var(--pf-text-subtle); font-size: var(--pf-text-xs); }
  .device-row .count {
    color: var(--pf-text-muted);
    font-size: var(--pf-text-xs);
    font-variant-numeric: tabular-nums;
  }
  .device-action {
    width: 24px;
    height: 24px;
    border: 0;
    border-radius: var(--pf-radius-sm);
    background: transparent;
    color: var(--pf-text-muted);
    cursor: pointer;
  }
  .device-folders {
    padding-left: var(--pf-space-3);
    margin: 2px 0 var(--pf-space-1);
  }
`;
