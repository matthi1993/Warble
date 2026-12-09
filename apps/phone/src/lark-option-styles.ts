import { css } from "lit";

/** Labeled groups of pill buttons, used for settings and sync choices. */
export const larkOptionStyles = css`
  .group { display: grid; gap: var(--pf-space-2); }
  .group-label {
    color: var(--pf-text-subtle);
    font-size: var(--pf-text-xs);
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }
  .options { display: flex; flex-wrap: wrap; gap: var(--pf-space-2); }
  .options button {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 36px;
    padding: 0 var(--pf-space-3);
    border: 1px solid var(--pf-border);
    border-radius: 999px;
    background: var(--pf-surface);
    color: var(--pf-text);
    font: inherit;
    font-size: var(--pf-text-sm);
  }
  .options button[aria-pressed="true"] {
    border-color: var(--pf-accent);
    background: var(--pf-accent);
    color: var(--pf-on-accent);
  }
  .swatch {
    width: 12px;
    height: 12px;
    border-radius: 50%;
    border: 1px solid rgb(128 128 128 / 60%);
  }
`;
