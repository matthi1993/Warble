import { css } from "lit";

export const taskDetailsStyles = css`
  :host {
    display: none;
  }
  :host([open]) {
    position: absolute;
    left: 0;
    bottom: calc(100% + 8px);
    z-index: 11000;
    display: block;
    width: min(430px, calc(100vw - 32px));
  }
  .popover {
    max-height: min(390px, calc(100vh - 72px));
    display: flex;
    flex-direction: column;
    overflow: hidden;
    border: 1px solid var(--pf-border);
    border-radius: var(--pf-radius-lg);
    background: var(--pf-surface);
    color: var(--pf-text);
    box-shadow: 0 12px 36px rgba(0, 0, 0, 0.34);
  }
  header {
    display: flex;
    align-items: center;
    padding: var(--pf-space-3) var(--pf-space-4);
    border-bottom: 1px solid var(--pf-border);
  }
  h2 { flex: 1; margin: 0; font-family: var(--pf-font-serif); font-size: var(--pf-text-base); font-weight: 600; }
  .count { color: var(--pf-text-muted); font-size: var(--pf-text-xs); }
  .tasks { overflow: auto; padding: var(--pf-space-1) var(--pf-space-4); }
  .task {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: var(--pf-space-1) var(--pf-space-3);
    padding: var(--pf-space-3) 0;
    border-bottom: 1px solid var(--pf-border);
  }
  .task.completed, .task.cancelled { opacity: 0.68; }
  .task:last-child { border-bottom: 0; }
  .label { min-width: 0; font-size: var(--pf-text-sm); font-weight: 600; }
  .target {
    overflow: hidden;
    color: var(--pf-text-muted);
    font-size: var(--pf-text-xs);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .meta { display: flex; align-items: center; gap: var(--pf-space-2); grid-row: 1 / span 2; grid-column: 2; }
  .priority {
    padding: 2px 6px;
    border-radius: 999px;
    background: var(--pf-surface-2);
    color: var(--pf-text-muted);
    font-size: 10px;
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }
  .priority.urgent, .priority.high { color: var(--pf-accent); }
  .workers { color: var(--pf-text-muted); font-size: var(--pf-text-xs); white-space: nowrap; }
  .status { color: var(--pf-text-muted); font-size: var(--pf-text-xs); text-transform: capitalize; }
  .empty { padding: var(--pf-space-6) var(--pf-space-4); color: var(--pf-text-muted); text-align: center; }
  .close {
    width: 26px;
    height: 26px;
    margin-left: var(--pf-space-2);
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: transparent;
    color: var(--pf-text-muted);
    font-size: 18px;
    line-height: 1;
    cursor: pointer;
  }
  .close:hover { background: var(--pf-surface-2); color: var(--pf-text); }
  @media (max-width: 600px) {
    :host([open]) {
      position: fixed;
      right: 12px;
      bottom: calc(44px + env(safe-area-inset-bottom));
      left: 12px;
      width: auto;
    }
  }
`;
