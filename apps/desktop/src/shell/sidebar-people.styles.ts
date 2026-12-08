import { css } from "lit";

export const sidebarPeopleStyles = css`
  .person-row {
    display: flex;
    align-items: center;
    border-radius: var(--pf-radius-md);
  }
  .person-row:hover { background: var(--pf-surface-hover); }
  .person-row.selected {
    background: var(--pf-accent-soft);
    color: var(--pf-accent-hover);
    box-shadow: inset 2px 0 var(--pf-accent);
  }
  .person-main {
    display: flex;
    align-items: center;
    gap: var(--pf-space-2);
    flex: 1;
    min-width: 0;
    min-height: 40px;
    padding: var(--pf-space-1) var(--pf-space-2);
    box-sizing: border-box;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: var(--pf-text-sm);
    text-align: left;
    cursor: pointer;
  }
  pf-face-avatar { --avatar-size: 30px; }
  .person-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .person-name.unnamed { color: var(--pf-text-muted); font-style: italic; }
  .person-count { color: var(--pf-text-muted); font-size: var(--pf-text-xs); font-variant-numeric: tabular-nums; }
  .person-edit {
    flex: 0 0 auto;
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    margin-right: var(--pf-space-1);
    padding: 0;
    border: 0;
    border-radius: var(--pf-radius-sm);
    background: transparent;
    color: var(--pf-text-muted);
    cursor: pointer;
    opacity: 0;
  }
  .person-row:hover .person-edit, .person-edit:focus-visible { opacity: 1; }
  .person-edit:hover { color: var(--pf-text); background: var(--pf-surface-2); }
  @media (pointer: coarse) { .person-edit { opacity: 1; } }
`;
