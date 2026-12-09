import { css } from "lit";

/** Look shared by the edit tabs and the frame card. */
export const editPanelStyles = css`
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
