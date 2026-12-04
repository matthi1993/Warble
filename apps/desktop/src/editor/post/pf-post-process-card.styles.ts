import { css } from "lit";

export const postProcessCardStyles = css`
  :host,
  .stack {
    display: grid;
    align-content: start;
    gap: var(--pf-space-2);
  }
  .enable-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 4px 8px;
    background: var(--pf-surface);
    border: 1px solid var(--pf-border);
    border-radius: var(--pf-radius-sm, 4px);
  }
  .mode-row {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 2px;
    padding: 2px;
    background: var(--pf-surface-2);
    border: 1px solid var(--pf-border);
    border-radius: var(--pf-radius-sm, 4px);
  }
  .mode-button {
    border: 0;
    border-radius: 2px;
    padding: 5px 8px;
    color: var(--pf-text-muted);
    background: transparent;
    font: inherit;
    cursor: pointer;
  }
  .mode-button[aria-pressed="true"] {
    color: var(--pf-text);
    background: var(--pf-surface);
  }
  .mode-button:disabled { cursor: default; opacity: 0.5; }
  .label {
    font-size: var(--pf-text-sm);
    font-weight: 500;
  }
  .enable-actions {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .revert-button {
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
  .revert-button:disabled { opacity: 0.4; cursor: default; }
  .dim {
    opacity: 0.5;
  }
`;
