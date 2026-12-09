import { css } from "lit";

export const postProcessCardStyles = css`
  :host,
  .stack {
    display: grid;
    align-content: start;
    gap: var(--pf-space-2);
  }
  .mode-row {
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
  .dim {
    opacity: 0.5;
  }
`;
