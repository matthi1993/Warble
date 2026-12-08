import { css } from "lit";

export const photoFilterPanelStyles = css`
  :host {
    display: block;
    /* Same width as the grid, so the breakpoints below match the grid's own container queries. */
    container-type: inline-size;
  }
  .filter-panel {
    border: 1px solid var(--pf-border);
    border-radius: var(--pf-radius-md);
    background: var(--pf-surface);
  }
  header {
    display: flex;
    align-items: center;
    gap: var(--pf-space-2);
    padding: 0 var(--pf-space-2) 0 0;
  }
  .filter-toggle {
    display: flex;
    align-items: center;
    gap: var(--pf-space-2);
    flex: 1 1 auto;
    min-height: 38px;
    padding: 0 var(--pf-space-3);
    border: 0;
    background: transparent;
    color: var(--pf-text);
    font: inherit;
    font-size: var(--pf-text-sm);
    font-weight: 600;
    text-align: left;
    cursor: pointer;
  }
  .filter-toggle:focus-visible { outline: 2px solid var(--pf-accent); outline-offset: -2px; }
  .filter-toggle pf-icon { color: var(--pf-text-muted); }
  .filter-toggle .chevron { margin-left: auto; transition: transform var(--pf-transition); }
  .filter-toggle[aria-expanded="false"] .chevron { transform: rotate(-90deg); }
  wa-badge { font-size: var(--pf-text-xs); }
  .filter-content {
    display: grid;
    gap: var(--pf-space-3);
    padding: var(--pf-space-3);
    border-top: 1px solid var(--pf-border);
  }
  .filter-content[hidden] { display: none; }
  .fields {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: var(--pf-space-3);
  }
  .tag-fields {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--pf-space-3);
  }
  .tag-count {
    color: var(--pf-text-muted);
    font-size: var(--pf-text-xs);
  }
  wa-select::part(form-control-label),
  wa-input::part(form-control-label),
  .field-label {
    margin-bottom: 4px;
    color: var(--pf-text-muted);
    font-size: var(--pf-text-xs);
    font-weight: 500;
  }
  .attributes {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    gap: var(--pf-space-4) var(--pf-space-6);
  }
  .field {
    display: grid;
    gap: 2px;
  }
  .chips {
    display: inline-flex;
    border: 1px solid var(--pf-border);
    border-radius: var(--pf-radius-sm);
    overflow: hidden;
  }
  .chip {
    min-height: 30px;
    padding: 0 12px;
    border: 0;
    background: var(--pf-surface-2);
    color: var(--pf-text-muted);
    font: inherit;
    font-size: var(--pf-text-xs);
    cursor: pointer;
    transition: background var(--pf-transition), color var(--pf-transition);
  }
  .chip + .chip { border-left: 1px solid var(--pf-border); }
  .chip:hover { color: var(--pf-text); }
  .chip[aria-pressed="true"] {
    background: var(--pf-accent-soft);
    color: var(--pf-accent);
  }
  .chip:focus-visible,
  .swatch:focus-visible { outline: 2px solid var(--pf-accent); outline-offset: 1px; }
  wa-rating {
    --symbol-color: var(--pf-border-strong);
    --symbol-color-active: var(--pf-accent);
    min-height: 30px;
    align-items: center;
  }
  .swatches {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 30px;
  }
  .swatch {
    width: 20px;
    height: 20px;
    padding: 0;
    border: 1px solid rgb(0 0 0 / 0.25);
    border-radius: var(--pf-radius-sm);
    background: var(--swatch);
    opacity: 0.4;
    cursor: pointer;
    transition: opacity var(--pf-transition), box-shadow var(--pf-transition);
  }
  .swatch:hover { opacity: 0.8; }
  .swatch[aria-pressed="true"] {
    opacity: 1;
    box-shadow: 0 0 0 2px var(--pf-surface), 0 0 0 3px var(--pf-text);
  }
  @media (pointer: coarse) {
    .filter-toggle { min-height: 44px; }
    .chip { min-height: 40px; }
    .swatch { width: 32px; height: 32px; }
  }
  @container (max-width: 800px) {
    .fields { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  }
  @container (max-width: 430px) {
    .fields,
    .tag-fields { grid-template-columns: 1fr; }
    .attributes { flex-direction: column; align-items: flex-start; }
  }
`;
